use crate::{
    electron_profile::{windows as profile, ElectronProfile},
    windows_acl::MachineProtection,
    windows_paths::{
        child_dir, current_token, default_roaming_app_data, metadata, open_local_dir, open_token,
        wide,
    },
    windows_source_snapshot::open_input,
};
use cap_std::fs::{Dir, File};
use serde::{Deserialize, Serialize};
use std::{
    ffi::OsStr,
    io::{self, Write},
    mem::size_of_val,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    path::{Path, PathBuf},
    ptr::{null, null_mut},
};
use windows_sys::Wdk::System::Registry::NtDeleteKey;
use windows_sys::Win32::{
    Foundation::{
        RtlNtStatusToDosError, ERROR_FILE_NOT_FOUND, ERROR_NO_MORE_ITEMS, ERROR_PATH_NOT_FOUND,
        ERROR_SUCCESS,
    },
    Security::{
        GetTokenInformation, TokenElevation, TokenStatistics, TOKEN_ELEVATION, TOKEN_QUERY,
        TOKEN_STATISTICS,
    },
    Storage::FileSystem::{DELETE, FILE_SHARE_READ, WRITE_DAC},
    System::{
        Registry::{
            RegCloseKey, RegCopyTreeW, RegCreateKeyExW, RegDeleteKeyExW, RegDeleteTreeW,
            RegDeleteValueW, RegEnumValueW, RegFlushKey, RegGetValueW, RegOpenKeyExW,
            RegQueryInfoKeyW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE,
            KEY_CREATE_SUB_KEY, KEY_QUERY_VALUE, KEY_READ, KEY_SET_VALUE, KEY_WOW64_64KEY,
            KEY_WRITE, REG_DWORD, REG_OPTION_NON_VOLATILE, REG_OPTION_OPEN_LINK, REG_SZ,
            RRF_NOEXPAND, RRF_RT_REG_DWORD, RRF_RT_REG_SZ,
        },
        Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
    },
    UI::WindowsAndMessaging::{GetShellWindow, GetWindowThreadProcessId},
};

// The published v1.0.0 and v1.1.0 x64 NSIS packages use this GUID and layout.
const INSTALL_KEY: &str = r"Software\df1921d0-4f60-5c4b-ba87-b02e97f2d204";
const UNINSTALL_KEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Uninstall\df1921d0-4f60-5c4b-ba87-b02e97f2d204";
const UNINSTALLER: &str = "Uninstall Tavern-Born.exe";
const TAURI_UNINSTALL_KEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Tavern-Born";
const TAURI_INSTALL_KEY: &str = r"Software\tavernborn\Tavern-Born";
const MACHINE_CUTOVER_KEY: &str = r"Software\tavernborn\Tavern-Born Machine Cutover";
const VENDOR_KEY: &str = r"Software\tavernborn";
const ROLLBACK_KEY: &str = "Tavern-Born Electron Rollback";
const TAURI_EXECUTABLE: &str = "Tavern-Born.exe";
const TAURI_UNINSTALLER: &str = "uninstall.exe";
const TAURI_CUTOVER_DIRECTORY: &str = "Tavern-Born-Tauri";
const MAX_PATH_UNITS: usize = 32_768;
const WEBVIEW2_MACHINE_CLIENT: &str =
    r"Software\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";

mod machine_source;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Scope {
    CurrentUser,
    AllUsers,
}

impl Scope {
    fn registry_root(&self) -> HKEY {
        match self {
            Self::CurrentUser => HKEY_CURRENT_USER,
            Self::AllUsers => HKEY_LOCAL_MACHINE,
        }
    }

    fn uninstall_argument(&self) -> &'static str {
        match self {
            Self::CurrentUser => "/currentuser",
            Self::AllUsers => "/allusers",
        }
    }

    pub(crate) fn require_writer(self) -> io::Result<()> {
        if self == Self::AllUsers && !elevated(&current_token()?)? {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        Ok(())
    }

    fn open_key(self, path: &str, access: u32) -> io::Result<Option<RegistryKey>> {
        match self {
            Self::CurrentUser => RegistryKey::open(HKEY_CURRENT_USER, path, access),
            Self::AllUsers if matches!(path, UNINSTALL_KEY | TAURI_UNINSTALL_KEY) => {
                machine_source::corroborating_key(path, KEY_READ | access)
            }
            Self::AllUsers => machine_source::protected_key(path, KEY_READ | access),
        }
    }

    fn rollback_key(self, id: uuid::Uuid, leaf: &str) -> io::Result<RegistryKey> {
        // Windows copies registry security with the data.
        let access = KEY_READ | KEY_WRITE | WRITE_DAC;
        if self == Self::CurrentUser {
            return RegistryKey::create(
                HKEY_CURRENT_USER,
                &format!(r"{VENDOR_KEY}\{ROLLBACK_KEY}\{id}\{leaf}"),
                access,
            );
        }
        let vendor = self
            .open_key(VENDOR_KEY, KEY_CREATE_SUB_KEY)?
            .ok_or_else(invalid)?;
        let protection = MachineProtection::new()?;
        let namespace = create_protected_child(
            &vendor,
            ROLLBACK_KEY,
            KEY_READ | KEY_CREATE_SUB_KEY,
            &protection,
        )?;
        let record = create_protected_child(
            &namespace,
            &id.to_string(),
            KEY_READ | KEY_CREATE_SUB_KEY,
            &protection,
        )?;
        create_protected_child(&record, leaf, access | DELETE, &protection)
    }
}

#[derive(Debug, PartialEq, Eq)]
struct LegacyInstallation {
    scope: Scope,
    directory: PathBuf,
    version: String,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(
    tag = "status",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
enum Probe {
    InteractiveUserRequired,
    NoRegistration {
        library: ElectronProfile,
    },
    AmbiguousRegistration,
    UncertainRegistration,
    UncertainProfile,
    Candidate {
        scope: Scope,
        install_directory: PathBuf,
        source_profile: PathBuf,
        library: ElectronProfile,
    },
}

pub fn probe_from_launch() -> Option<i32> {
    let flag = OsStr::new("--probe-electron-setup");
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(flag) {
        return args.any(|arg| arg == flag).then_some(2);
    }
    if args.next().is_some() {
        return Some(2);
    }
    let mut output = io::stdout().lock();
    let result = serde_json::to_writer(&mut output, &probe())
        .map_err(io::Error::other)
        .and_then(|()| writeln!(output));
    Some(i32::from(result.is_err()))
}

fn probe() -> Probe {
    let Ok(Some(token)) = desktop_user_token() else {
        return Probe::InteractiveUserRequired;
    };
    let user = installed_registration(&Scope::CurrentUser);
    let machine = machine_source::read();
    resolve(user, machine, || inspect_profile(&token))
}

#[derive(PartialEq, Eq)]
pub(crate) struct RegisteredSetup {
    pub(crate) scope: Scope,
    pub(crate) install_directory: PathBuf,
    pub(crate) source_profile: PathBuf,
}

pub(crate) fn registered_source() -> Option<RegisteredSetup> {
    registered_setup_with_library(ElectronProfile::Found)
}

pub(crate) fn unlaunched_user_setup() -> Option<RegisteredSetup> {
    registered_setup_with_library(ElectronProfile::Absent)
        .filter(|setup| setup.scope == Scope::CurrentUser)
}

fn registered_setup_with_library(expected: ElectronProfile) -> Option<RegisteredSetup> {
    match probe() {
        Probe::Candidate {
            scope,
            install_directory,
            source_profile,
            library,
        } if library == expected => Some(RegisteredSetup {
            scope,
            install_directory,
            source_profile,
        }),
        _ => None,
    }
}

/// A retained Electron profile requires proof of a completed transfer before reinstalling.
pub(crate) fn standard_setup_requires_transfer_receipt() -> io::Result<bool> {
    let Probe::NoRegistration { library } = probe() else {
        return Err(invalid());
    };
    if RegistryKey::read(HKEY_LOCAL_MACHINE, TAURI_INSTALL_KEY)?.is_some()
        || RegistryKey::read(HKEY_LOCAL_MACHINE, TAURI_UNINSTALL_KEY)?.is_some()
    {
        return Err(invalid());
    }
    match (
        RegistryKey::read(HKEY_CURRENT_USER, TAURI_INSTALL_KEY)?,
        RegistryKey::read(HKEY_CURRENT_USER, TAURI_UNINSTALL_KEY)?,
    ) {
        (None, None) => match library {
            ElectronProfile::Absent => Ok(false),
            ElectronProfile::Found => Ok(true),
            ElectronProfile::Uncertain => Err(invalid()),
        },
        (Some(install), Some(uninstall)) => {
            let directory = install.string("")?;
            let directory = Path::new(&directory);
            let version = uninstall.string("DisplayVersion")?;
            verify_receiver_install(
                &uninstall,
                directory,
                &version,
                &directory.join(TAURI_EXECUTABLE),
            )?;
            Ok(false)
        }
        _ => Err(invalid()),
    }
}

pub(crate) fn shared_source_without_library() -> Option<PathBuf> {
    match probe() {
        Probe::Candidate {
            scope: Scope::AllUsers,
            install_directory,
            library: ElectronProfile::Absent,
            ..
        } => Some(install_directory),
        _ => None,
    }
}

pub(crate) fn require_interactive_desktop() -> io::Result<()> {
    desktop_user_token()?.map(|_| ()).ok_or_else(invalid)
}

pub(crate) fn require_desktop_library_absent() -> io::Result<()> {
    let token = desktop_user_token()?.ok_or_else(invalid)?;
    if inspect_profile(&token)?.1 != ElectronProfile::Absent {
        return Err(invalid());
    }
    Ok(())
}

pub(crate) fn require_shared_webview2() -> io::Result<()> {
    // Microsoft's machine-wide Evergreen registration. A per-user Runtime
    // cannot support an alternate desktop account after a shared takeover.
    let registration = machine_source::protected_key(WEBVIEW2_MACHINE_CLIENT, KEY_READ)?;
    let version = registration.map(|key| key.string("pv")).transpose()?;
    let parts: Option<Vec<u32>> = version
        .as_deref()
        .and_then(|version| version.split('.').map(|part| part.parse().ok()).collect());
    if parts.is_some_and(|parts| parts.len() == 4 && parts != [0, 0, 0, 0]) {
        Ok(())
    } else {
        Err(io::Error::new(
            io::ErrorKind::NotFound,
            "WebView2 is required for all Windows accounts",
        ))
    }
}

pub(crate) fn require_installed_receiver(setup: &RegisteredSetup, version: &str) -> io::Result<()> {
    let running = std::env::current_exe()?;
    let destination = replacement_location(setup)?;
    let running = dunce::canonicalize(running)?;
    let expected = dunce::canonicalize(destination.join(TAURI_EXECUTABLE));
    let directory = if expected.is_ok_and(|expected| running == expected) {
        &destination
    } else {
        &setup.install_directory
    };
    let register = tauri_registration(setup)?.ok_or_else(invalid)?;
    verify_receiver_install(&register, directory, version, &running)
}

/// A machine publisher records the cutover outside the versioned NSIS keys, so
/// every desktop account can transfer its own retained profile even after a later update.
pub(crate) fn machine_profile_install(version: &str) -> io::Result<Option<File>> {
    if desktop_user_token()?.is_none() {
        return Ok(None);
    }
    let running = dunce::canonicalize(std::env::current_exe()?)?;
    if verified_personal_install(&running, version) && !machine_claims_path(&running) {
        return Ok(None);
    }
    let marker = machine_source::corroborating_key(MACHINE_CUTOVER_KEY, KEY_READ)?;
    let marker_location = marker
        .as_ref()
        .map(|key| key.optional_string("InstallLocation"))
        .transpose()?
        .flatten();
    if !names_running_executable(marker_location.as_deref(), &running)? {
        // The original shared EXE can already be Tauri while the native
        // registration still points to the staging folder.
        let legacy = machine_source::protected_key(INSTALL_KEY, KEY_READ)?;
        let legacy_location = legacy
            .map(|key| key.string("InstallLocation"))
            .transpose()?;
        if names_running_executable(legacy_location.as_deref(), &running)? {
            return Err(invalid());
        }
        return Ok(None);
    }
    if RegistryKey::read(HKEY_CURRENT_USER, TAURI_INSTALL_KEY)?.is_some()
        || RegistryKey::read(HKEY_CURRENT_USER, TAURI_UNINSTALL_KEY)?.is_some()
    {
        return Err(invalid());
    }
    verify_machine_profile_at(&marker.ok_or_else(invalid)?, &running, version).map(Some)
}

fn verified_personal_install(running: &Path, version: &str) -> bool {
    (|| -> io::Result<()> {
        let root = HKEY_CURRENT_USER;
        let product = RegistryKey::read(root, TAURI_INSTALL_KEY)?.ok_or_else(invalid)?;
        let uninstall = RegistryKey::read(root, TAURI_UNINSTALL_KEY)?.ok_or_else(invalid)?;
        verify_receiver_install(
            &uninstall,
            Path::new(&product.string("")?),
            version,
            running,
        )
    })()
    .is_ok()
}

fn machine_claims_path(running: &Path) -> bool {
    [
        (TAURI_INSTALL_KEY, ""),
        (MACHINE_CUTOVER_KEY, "InstallLocation"),
        (INSTALL_KEY, "InstallLocation"),
    ]
    .into_iter()
    .any(|(key, value)| {
        machine_source::corroborating_key(key, KEY_READ)
            .ok()
            .flatten()
            .and_then(|key| key.optional_string(value).ok().flatten())
            .is_some_and(|path| names_running_executable(Some(&path), running).unwrap_or(false))
    })
}

pub(crate) fn verified_machine_install_at(running: &Path, version: &str) -> io::Result<File> {
    let marker =
        machine_source::protected_key(MACHINE_CUTOVER_KEY, KEY_READ)?.ok_or_else(invalid)?;
    verify_machine_profile_at(&marker, running, version)
}

/// The completed shared install is owned by the protected product and cutover
/// keys. The Apps & Features entry can corroborate that location.
pub(crate) fn shared_successor_directory() -> io::Result<Option<PathBuf>> {
    let scope = Scope::AllUsers;
    let Some(marker) = scope.open_key(MACHINE_CUTOVER_KEY, KEY_READ)? else {
        return Ok(None);
    };
    if scope.open_key(INSTALL_KEY, KEY_READ)?.is_some() {
        return Ok(None);
    }
    let directory = PathBuf::from(marker.string("InstallLocation")?);
    let install = scope
        .open_key(TAURI_INSTALL_KEY, KEY_READ)?
        .ok_or_else(invalid)?;
    if marker.string("ProtocolVersion")? != "1"
        || Path::new(&install.string("")?).as_os_str() != directory.as_os_str()
    {
        return Err(invalid());
    }
    machine_source::protected_directory(&directory, &MachineProtection::new()?)?;
    Ok(Some(directory))
}

pub(crate) struct SharedSuccessorRegistration {
    marker: RegistryKey,
    uninstall: RegistryKey,
    directory: PathBuf,
}

impl SharedSuccessorRegistration {
    pub(crate) fn open(directory: &Path) -> io::Result<Self> {
        let scope = Scope::AllUsers;
        scope.require_writer()?;
        if shared_successor_directory()?.as_deref() != Some(directory) {
            return Err(invalid());
        }
        let rights = KEY_READ | KEY_SET_VALUE;
        Ok(Self {
            marker: scope
                .open_key(MACHINE_CUTOVER_KEY, rights)?
                .ok_or_else(invalid)?,
            uninstall: scope
                .open_key(TAURI_UNINSTALL_KEY, rights)?
                .ok_or_else(invalid)?,
            directory: directory.to_owned(),
        })
    }

    pub(crate) fn state(&self) -> io::Result<(String, String)> {
        let version = self.uninstall.string("DisplayVersion")?;
        if !check_receiver_registration(&self.uninstall, &self.directory, &version)?
            || self.uninstall.string("DisplayIcon")?
                != format!("\"{}\"", self.directory.join(TAURI_EXECUTABLE).display())
        {
            return Err(invalid());
        }
        Ok((version, self.marker.string("ImageSha256")?))
    }

    pub(crate) fn protected_version(&self, original_version: &str) -> io::Result<String> {
        Ok(self
            .marker
            .optional_string("ImageVersion")?
            .unwrap_or_else(|| original_version.to_owned()))
    }

    pub(crate) fn publish(&self, old: (&str, &str), new: (&str, &str)) -> io::Result<()> {
        let (version, digest) = self.state()?;
        if (version.as_str() != old.0 && version.as_str() != new.0)
            || (digest.as_str() != old.1 && digest.as_str() != new.1)
        {
            return Err(invalid());
        }
        self.uninstall.set_string("DisplayVersion", new.0)?;
        registry_status(unsafe { RegFlushKey(self.uninstall.0) })?;
        self.marker.set_string("ImageVersion", new.0)?;
        self.marker.set_string("ImageSha256", new.1)?;
        registry_status(unsafe { RegFlushKey(self.marker.0) })
    }
}

fn verify_machine_profile_at(
    marker: &RegistryKey,
    running: &Path,
    version: &str,
) -> io::Result<File> {
    let install =
        machine_source::protected_key(TAURI_INSTALL_KEY, KEY_READ)?.ok_or_else(invalid)?;
    let uninstall =
        machine_source::corroborating_key(TAURI_UNINSTALL_KEY, KEY_READ)?.ok_or_else(invalid)?;
    let protection = MachineProtection::new()?;
    protection.require_registry(marker.0)?;
    let directory =
        machine_source::protected_directory(Path::new(&install.string("")?), &protection)?;
    let uninstaller = open_input(&directory, TAURI_UNINSTALLER, FILE_SHARE_READ)?;
    protection.require_file(uninstaller.as_raw_handle(), false)?;
    let binary = verify_machine_profile_install(marker, &install, &uninstall, version, running)?;
    protection.require_file(binary.as_raw_handle(), false)?;
    Ok(binary)
}

fn names_running_executable(location: Option<&str>, running: &Path) -> io::Result<bool> {
    let Some(location) = location else {
        return Ok(false);
    };
    match dunce::canonicalize(Path::new(location).join(TAURI_EXECUTABLE)) {
        Ok(path) => Ok(path == running),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

pub(crate) fn record_machine_profile_install(
    original: &Path,
    version: &str,
    expected_digest: &str,
) -> io::Result<()> {
    let scope = Scope::AllUsers;
    scope.require_writer()?;
    let install = scope
        .open_key(TAURI_INSTALL_KEY, KEY_READ)?
        .ok_or_else(invalid)?;
    let uninstall = scope
        .open_key(TAURI_UNINSTALL_KEY, KEY_READ)?
        .ok_or_else(invalid)?;
    if Path::new(&install.string("")?).as_os_str() != original.as_os_str() {
        return Err(invalid());
    }
    let protection = MachineProtection::new()?;
    let directory = machine_source::protected_directory(original, &protection)?;
    let binary = open_input(&directory, TAURI_EXECUTABLE, FILE_SHARE_READ)?;
    let uninstaller = open_input(&directory, TAURI_UNINSTALLER, FILE_SHARE_READ)?;
    for file in [&binary, &uninstaller] {
        protection.require_file(file.as_raw_handle(), false)?;
    }
    let digest = crate::setup_preparation::sha256_file(binary)?;
    if digest != expected_digest {
        return Err(invalid());
    }
    verify_receiver_install(
        &uninstall,
        original,
        version,
        &original.join(TAURI_EXECUTABLE),
    )?;
    let vendor = scope
        .open_key(VENDOR_KEY, KEY_CREATE_SUB_KEY)?
        .ok_or_else(invalid)?;
    let marker = create_protected_child(
        &vendor,
        "Tavern-Born Machine Cutover",
        KEY_READ | KEY_SET_VALUE,
        &protection,
    )?;
    write_machine_profile_marker(&marker, original, &digest)
}

fn write_machine_profile_marker(
    marker: &RegistryKey,
    original: &Path,
    digest: &str,
) -> io::Result<()> {
    let fields = [
        ("InstallLocation", original.to_str().ok_or_else(invalid)?),
        ("ImageSha256", digest),
        ("ProtocolVersion", "1"),
    ];
    // Validate all fields before filling any gaps from an interrupted write.
    for (name, expected) in fields {
        if marker
            .optional_string(name)?
            .is_some_and(|actual| actual != expected)
        {
            return Err(invalid());
        }
    }
    for (name, value) in fields {
        marker.set_string(name, value)?;
    }
    registry_status(unsafe { RegFlushKey(marker.0) })
}

fn verify_machine_profile_install(
    marker: &RegistryKey,
    install: &RegistryKey,
    uninstall: &RegistryKey,
    version: &str,
    running: &Path,
) -> io::Result<File> {
    let location = install.string("")?;
    if marker.string("ProtocolVersion")? != "1" || marker.string("InstallLocation")? != location {
        return Err(invalid());
    }
    let location = Path::new(&location);
    let directory = open_local_dir(location)?;
    let binary = open_input(&directory, TAURI_EXECUTABLE, FILE_SHARE_READ)?;
    verify_receiver_install(uninstall, location, version, running)?;
    if marker.string("ImageSha256")? != crate::setup_preparation::sha256_file(binary.try_clone()?)?
    {
        return Err(invalid());
    }
    Ok(binary)
}

pub(crate) fn is_machine_native_install(running: &Path) -> bool {
    (|| -> io::Result<()> {
        let install =
            RegistryKey::read(HKEY_LOCAL_MACHINE, TAURI_INSTALL_KEY)?.ok_or_else(invalid)?;
        let uninstall =
            RegistryKey::read(HKEY_LOCAL_MACHINE, TAURI_UNINSTALL_KEY)?.ok_or_else(invalid)?;
        let location = install.string("")?;
        let version = uninstall.string("DisplayVersion")?;
        verify_receiver_install(&uninstall, Path::new(&location), &version, running)
    })()
    .is_ok()
}

/// Automatic Setup updates are scoped to a verified current-user installation.
pub(crate) fn require_current_user_update_scope() -> io::Result<()> {
    let installed = verified_current_user_update_executable()?;
    if installed != dunce::canonicalize(std::env::current_exe()?)? {
        return Err(invalid());
    }
    Ok(())
}

/// Setup runs from a temporary payload and verifies the registered executable separately.
pub(crate) fn verified_current_user_update_executable() -> io::Result<PathBuf> {
    let install = RegistryKey::read(HKEY_CURRENT_USER, TAURI_INSTALL_KEY)?.ok_or_else(invalid)?;
    let uninstall =
        RegistryKey::read(HKEY_CURRENT_USER, TAURI_UNINSTALL_KEY)?.ok_or_else(invalid)?;
    let directory = install.string("")?;
    let directory = Path::new(&directory);
    let version = uninstall.string("DisplayVersion")?;
    let executable = directory.join(TAURI_EXECUTABLE);
    verify_receiver_install(&uninstall, directory, &version, &executable)?;

    let machine_install = RegistryKey::read(HKEY_LOCAL_MACHINE, TAURI_INSTALL_KEY)?;
    let machine_uninstall = RegistryKey::read(HKEY_LOCAL_MACHINE, TAURI_UNINSTALL_KEY)?;
    if machine_install_owns_path(
        machine_install.as_ref(),
        machine_uninstall.as_ref(),
        &executable,
    )? {
        return Err(invalid());
    }
    dunce::canonicalize(executable)
}

// Either native machine registration can reserve the path during installation.
fn machine_install_owns_path(
    install: Option<&RegistryKey>,
    uninstall: Option<&RegistryKey>,
    running: &Path,
) -> io::Result<bool> {
    let location = install
        .map(|key| key.optional_string(""))
        .transpose()?
        .flatten();
    let uninstall_location = uninstall
        .map(|key| key.optional_string("InstallLocation"))
        .transpose()?
        .flatten();
    let running = dunce::canonicalize(running)?;
    for directory in location.as_deref().into_iter().chain(
        uninstall_location
            .as_deref()
            .and_then(|value| value.strip_prefix('"')?.strip_suffix('"')),
    ) {
        let candidate = Path::new(directory).join(TAURI_EXECUTABLE);
        match dunce::canonicalize(candidate) {
            Ok(path) if path == running => return Ok(true),
            Ok(_) => (),
            Err(error) if error.kind() == io::ErrorKind::NotFound => (),
            Err(error) => return Err(error),
        }
    }
    Ok(false)
}

fn replacement_location(setup: &RegisteredSetup) -> io::Result<PathBuf> {
    staging_location(&setup.install_directory)
}

pub(crate) fn staging_location(original: &Path) -> io::Result<PathBuf> {
    let parent = original.parent().ok_or_else(invalid)?;
    if original
        .file_name()
        .is_none_or(|name| name.eq_ignore_ascii_case(OsStr::new(TAURI_CUTOVER_DIRECTORY)))
    {
        return Err(invalid());
    }
    Ok(parent.join(TAURI_CUTOVER_DIRECTORY))
}

pub(crate) fn electron_install_version(scope: Scope, directory: &Path) -> io::Result<String> {
    let installation = match scope {
        Scope::CurrentUser => registration(&scope)?,
        Scope::AllUsers => {
            let install = scope.open_key(INSTALL_KEY, KEY_READ)?.ok_or_else(invalid)?;
            let uninstall = scope
                .open_key(UNINSTALL_KEY, KEY_READ)?
                .ok_or_else(invalid)?;
            Some(registration_values(&install, &uninstall, &scope)?)
        }
    }
    .ok_or_else(invalid)?;
    if installation.directory.as_os_str() != directory.as_os_str() {
        return Err(invalid());
    }
    Ok(installation.version)
}

pub(crate) fn verified_legacy_machine_directory() -> io::Result<PathBuf> {
    Scope::AllUsers.require_writer()?;
    Ok(machine_source::read()?.ok_or_else(invalid)?.directory)
}

pub(crate) fn machine_recovery_directory() -> io::Result<Option<PathBuf>> {
    let scope = Scope::AllUsers;
    let legacy = scope.open_key(INSTALL_KEY, KEY_READ)?;
    let location = if let Some(legacy) = legacy {
        Some(legacy.string("InstallLocation")?)
    } else {
        scope
            .open_key(TAURI_INSTALL_KEY, KEY_READ)?
            .map(|key| key.string(""))
            .transpose()?
    };
    location
        .map(|location| {
            let directory = PathBuf::from(location);
            machine_source::protected_directory(&directory, &MachineProtection::new()?)?;
            Ok(directory)
        })
        .transpose()
}

pub(crate) fn plan_machine_replacement(
    original: &Path,
    version: &str,
) -> io::Result<(PathBuf, bool)> {
    let scope = Scope::AllUsers;
    scope.require_writer()?;
    let target = staging_location(original)?;
    let parent = machine_source::protected_directory(
        target.parent().ok_or_else(invalid)?,
        &MachineProtection::new()?,
    )?;
    let existing = scope.open_key(TAURI_UNINSTALL_KEY, KEY_READ)?;
    check_replacement(&parent, target, existing, version)
}

pub(crate) fn recovery_location() -> io::Result<Option<(PathBuf, String)>> {
    if desktop_user_token()?.is_none()
        || RegistryKey::read(HKEY_LOCAL_MACHINE, INSTALL_KEY)?.is_some()
        || RegistryKey::read(HKEY_LOCAL_MACHINE, UNINSTALL_KEY)?.is_some()
    {
        return Ok(None);
    }
    let (Some(install), Some(uninstall)) = (
        RegistryKey::read(HKEY_CURRENT_USER, INSTALL_KEY)?,
        RegistryKey::read(HKEY_CURRENT_USER, UNINSTALL_KEY)?,
    ) else {
        return Ok(None);
    };
    let installation = registration_values(&install, &uninstall, &Scope::CurrentUser)?;
    Ok(Some((installation.directory, installation.version)))
}

pub(crate) fn native_registration(
    scope: Scope,
    original: &Path,
    shadow: &Path,
    version: &str,
    publish: bool,
) -> io::Result<()> {
    scope.require_writer()?;
    if scope == Scope::CurrentUser
        && (RegistryKey::read(HKEY_LOCAL_MACHINE, TAURI_UNINSTALL_KEY)?.is_some()
            || RegistryKey::read(HKEY_LOCAL_MACHINE, TAURI_INSTALL_KEY)?.is_some())
    {
        return Err(invalid());
    }
    let rights = KEY_QUERY_VALUE | KEY_SET_VALUE;
    let install = scope
        .open_key(TAURI_INSTALL_KEY, rights)?
        .ok_or_else(invalid)?;
    let uninstall = scope
        .open_key(TAURI_UNINSTALL_KEY, rights)?
        .ok_or_else(invalid)?;
    if uninstall.string("MainBinaryName")? != TAURI_EXECUTABLE
        || uninstall.string("DisplayVersion")? != version
    {
        return Err(invalid());
    }
    let quoted = |path: &Path| format!("\"{}\"", path.display());
    let fields = [
        (
            &install,
            "",
            original.display().to_string(),
            shadow.display().to_string(),
        ),
        (
            &uninstall,
            "InstallLocation",
            quoted(original),
            quoted(shadow),
        ),
        (
            &uninstall,
            "DisplayIcon",
            quoted(&original.join(TAURI_EXECUTABLE)),
            quoted(&shadow.join(TAURI_EXECUTABLE)),
        ),
        (
            &uninstall,
            "UninstallString",
            quoted(&original.join(TAURI_UNINSTALLER)),
            quoted(&shadow.join(TAURI_UNINSTALLER)),
        ),
    ];
    for (key, field, destination, staged) in &fields {
        let value = key.string(field)?;
        if value != *destination && value != *staged {
            return Err(invalid());
        }
    }
    if !publish {
        return Ok(());
    }
    for (key, field, destination, _) in &fields {
        if key.string(field)? != *destination {
            key.set_string(field, destination)?;
        }
    }
    registry_status(unsafe { RegFlushKey(uninstall.0) })?;
    if install.string("")? != original.display().to_string()
        || uninstall.string("DisplayIcon")? != quoted(&original.join(TAURI_EXECUTABLE))
    {
        return Err(invalid());
    }
    verify_receiver_install(
        &uninstall,
        original,
        version,
        &original.join(TAURI_EXECUTABLE),
    )
}

pub(crate) fn retire_electron_registration(
    scope: Scope,
    original: &Path,
    version: &str,
    rollback: uuid::Uuid,
    retire: bool,
) -> io::Result<()> {
    scope.require_writer()?;
    let access = if retire && scope == Scope::AllUsers {
        KEY_READ | DELETE
    } else {
        KEY_READ
    };
    let live_install = scope.open_key(INSTALL_KEY, access)?;
    let live_uninstall = scope.open_key(UNINSTALL_KEY, access)?;
    let keys = [
        (live_install.as_ref(), INSTALL_KEY),
        (live_uninstall.as_ref(), UNINSTALL_KEY),
    ];
    let backup_install = scope.rollback_key(rollback, "install")?;
    let backup_uninstall = scope.rollback_key(rollback, "uninstall")?;
    let completion = (scope == Scope::AllUsers)
        .then(|| scope.rollback_key(rollback, "state"))
        .transpose()?;
    let complete = match &completion {
        Some(key) => match key.optional_string("Complete")?.as_deref() {
            Some("1") => true,
            None => false,
            _ => return Err(invalid()),
        },
        None => true,
    };
    legacy_registration(
        scope,
        live_install.as_ref().unwrap_or(&backup_install),
        live_uninstall.as_ref().unwrap_or(&backup_uninstall),
        original,
        version,
    )?;
    if !retire {
        if !complete
            || legacy_registration(scope, &backup_install, &backup_uninstall, original, version)
                .is_err()
        {
            for ((live, _), saved) in keys.iter().zip([&backup_install, &backup_uninstall]) {
                let live = live.ok_or_else(invalid)?;
                live.require_leaf()?;
                saved.require_leaf()?;
                if scope == Scope::AllUsers {
                    // A delegated uninstall key's security belongs to the live
                    // Windows registration. The protected copy keeps its own ACL.
                    registry_status(unsafe { RegDeleteTreeW(saved.0, null()) })?;
                    copy_registry_leaf_values(live, saved)?;
                } else {
                    registry_status(unsafe { RegCopyTreeW(live.0, null(), saved.0) })?;
                }
            }
        }
        legacy_registration(scope, &backup_install, &backup_uninstall, original, version)?;
        if let Some(completion) = completion {
            registry_status(unsafe { RegFlushKey(backup_install.0) })?;
            registry_status(unsafe { RegFlushKey(backup_uninstall.0) })?;
            completion.set_string("Complete", "1")?;
            return registry_status(unsafe { RegFlushKey(completion.0) });
        }
        return registry_status(unsafe { RegFlushKey(backup_uninstall.0) });
    }
    if !complete {
        return Err(invalid());
    }
    legacy_registration(scope, &backup_install, &backup_uninstall, original, version)?;
    registry_status(unsafe { RegFlushKey(backup_uninstall.0) })?;
    for (live, name) in keys {
        if let Some(live) = live {
            if scope == Scope::AllUsers {
                // The opened leaf is the validated registration. A path-based
                // delete would reopen it in the delegated uninstall tree.
                delete_open_leaf(live)?;
            } else {
                registry_status(unsafe {
                    RegDeleteKeyExW(
                        scope.registry_root(),
                        wide(name).as_ptr(),
                        KEY_WOW64_64KEY,
                        0,
                    )
                })?;
            }
        }
    }
    registry_status(unsafe { RegFlushKey(backup_uninstall.0) })
}

fn copy_registry_leaf_values(source: &RegistryKey, destination: &RegistryKey) -> io::Result<()> {
    let mut name = [0u16; 16_384];
    let mut value = vec![0u8; 64 * 1024];
    for index in 0..128 {
        let mut name_len = name.len() as u32;
        let mut value_len = value.len() as u32;
        let mut kind = 0;
        let status = unsafe {
            RegEnumValueW(
                source.0,
                index,
                name.as_mut_ptr(),
                &mut name_len,
                null_mut(),
                &mut kind,
                value.as_mut_ptr(),
                &mut value_len,
            )
        };
        if status == ERROR_NO_MORE_ITEMS {
            return Ok(());
        }
        registry_status(status)?;
        *name.get_mut(name_len as usize).ok_or_else(invalid)? = 0;
        registry_status(unsafe {
            RegSetValueExW(
                destination.0,
                name.as_ptr(),
                0,
                kind,
                value.as_ptr(),
                value_len,
            )
        })?;
    }
    Err(invalid())
}

fn delete_open_leaf(key: &RegistryKey) -> io::Result<()> {
    key.require_leaf()?;
    let status = unsafe { NtDeleteKey(key.0) };
    if status == 0 {
        Ok(())
    } else {
        registry_status(unsafe { RtlNtStatusToDosError(status) })
    }
}

pub(crate) fn hide_electron_uninstaller(
    scope: Scope,
    original: &Path,
    version: &str,
    rollback: uuid::Uuid,
    hide: bool,
) -> io::Result<()> {
    scope.require_writer()?;
    let live = scope
        .open_key(UNINSTALL_KEY, KEY_QUERY_VALUE | KEY_SET_VALUE)?
        .ok_or_else(invalid)?;
    let install = scope
        .open_key(INSTALL_KEY, KEY_QUERY_VALUE)?
        .ok_or_else(invalid)?;
    legacy_registration(scope, &install, &live, original, version)?;
    let saved = scope
        .open_key(
            &format!(r"{VENDOR_KEY}\{ROLLBACK_KEY}\{rollback}\uninstall"),
            KEY_QUERY_VALUE,
        )?
        .ok_or_else(invalid)?;
    legacy_registration(scope, &install, &saved, original, version)?;
    let field = wide("SystemComponent");
    let mut value = 0u32;
    let mut size = size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(
            saved.0,
            null(),
            field.as_ptr(),
            RRF_RT_REG_DWORD,
            null_mut(),
            (&raw mut value).cast(),
            &mut size,
        )
    };
    if status != ERROR_FILE_NOT_FOUND {
        registry_status(status)?;
    }
    if hide || status == ERROR_SUCCESS {
        if hide {
            value = 1;
        }
        registry_status(unsafe {
            RegSetValueExW(
                live.0,
                field.as_ptr(),
                0,
                REG_DWORD,
                (&raw const value).cast(),
                size_of::<u32>() as u32,
            )
        })?;
    } else {
        let result = unsafe { RegDeleteValueW(live.0, field.as_ptr()) };
        if result != ERROR_FILE_NOT_FOUND {
            registry_status(result)?;
        }
    }
    registry_status(unsafe { RegFlushKey(live.0) })
}

fn legacy_registration(
    scope: Scope,
    install: &RegistryKey,
    uninstall: &RegistryKey,
    directory: &Path,
    version: &str,
) -> io::Result<()> {
    let installation = registration_values(install, uninstall, &scope)?;
    if installation.directory.as_os_str() != directory.as_os_str()
        || installation.version != version
    {
        return Err(invalid());
    }
    Ok(())
}

/// Keep the working Electron installation in place while Setup prepares its replacement.
pub(crate) fn plan_replacement(
    setup: &RegisteredSetup,
    version: &str,
) -> io::Result<(PathBuf, bool)> {
    let target = replacement_location(setup)?;
    let parent = open_local_dir(target.parent().ok_or_else(invalid)?)?;
    check_replacement(&parent, target, tauri_registration(setup)?, version)
}

fn check_replacement(
    parent: &Dir,
    target: PathBuf,
    registered: Option<RegistryKey>,
    version: &str,
) -> io::Result<(PathBuf, bool)> {
    match (metadata(parent, TAURI_CUTOVER_DIRECTORY)?, registered) {
        (_, None) => Ok((target, false)),
        (Some(_), Some(registration)) => {
            if !check_receiver_registration(&registration, &target, version)? {
                return Ok((target, false));
            }
            verify_receiver_install(
                &registration,
                &target,
                version,
                &target.join(TAURI_EXECUTABLE),
            )?;
            Ok((target, true))
        }
        (None, Some(_)) => Err(invalid()),
    }
}

fn tauri_registration(setup: &RegisteredSetup) -> io::Result<Option<RegistryKey>> {
    let (selected, other) = match setup.scope {
        Scope::CurrentUser => (HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE),
        Scope::AllUsers => (HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER),
    };
    if RegistryKey::read(other, TAURI_UNINSTALL_KEY)?.is_some() {
        return Err(invalid());
    }
    RegistryKey::read(selected, TAURI_UNINSTALL_KEY)
}

fn verify_receiver_install(
    register: &RegistryKey,
    directory: &Path,
    version: &str,
    running: &Path,
) -> io::Result<()> {
    let dir = open_local_dir(directory)?;
    let expected = directory.join(TAURI_EXECUTABLE);
    if !check_receiver_registration(register, directory, version)?
        || !metadata(&dir, TAURI_EXECUTABLE)?.is_some_and(|file| file.is_file())
        || !metadata(&dir, TAURI_UNINSTALLER)?.is_some_and(|file| file.is_file())
        || dunce::canonicalize(running)? != dunce::canonicalize(expected)?
    {
        return Err(invalid());
    }
    Ok(())
}

fn check_receiver_registration(
    register: &RegistryKey,
    directory: &Path,
    version: &str,
) -> io::Result<bool> {
    let fields = [
        ("MainBinaryName", TAURI_EXECUTABLE.to_owned()),
        ("DisplayVersion", version.to_owned()),
        ("InstallLocation", format!("\"{}\"", directory.display())),
        (
            "UninstallString",
            format!("\"{}\"", directory.join(TAURI_UNINSTALLER).display()),
        ),
    ];
    let mut complete = true;
    for (name, expected) in fields {
        match register.optional_string(name)? {
            Some(actual) if actual == expected => (),
            Some(_) => return Err(invalid()),
            None => complete = false,
        }
    }
    Ok(complete)
}

fn resolve(
    user: io::Result<Option<LegacyInstallation>>,
    machine: io::Result<Option<LegacyInstallation>>,
    inspect: impl FnOnce() -> io::Result<(PathBuf, ElectronProfile)>,
) -> Probe {
    let installation = match (user, machine) {
        (Ok(None), Ok(None)) => None,
        (Ok(Some(install)), Ok(None)) | (Ok(None), Ok(Some(install))) => Some(install),
        (Ok(Some(_)), Ok(Some(_))) => return Probe::AmbiguousRegistration,
        _ => return Probe::UncertainRegistration,
    };
    let Ok((source_profile, library @ (ElectronProfile::Found | ElectronProfile::Absent))) =
        inspect()
    else {
        return Probe::UncertainProfile;
    };
    match installation {
        None => Probe::NoRegistration { library },
        Some(installation) => Probe::Candidate {
            scope: installation.scope,
            install_directory: installation.directory,
            source_profile,
            library,
        },
    }
}

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

struct RegistryKey(HKEY);

impl RegistryKey {
    fn read(root: HKEY, path: &str) -> io::Result<Option<Self>> {
        Self::open(root, path, KEY_QUERY_VALUE)
    }

    fn open(root: HKEY, path: &str, access: u32) -> io::Result<Option<Self>> {
        let mut key = null_mut();
        let error = unsafe {
            RegOpenKeyExW(
                root,
                wide(path).as_ptr(),
                REG_OPTION_OPEN_LINK,
                access | KEY_WOW64_64KEY,
                &mut key,
            )
        };
        match error {
            ERROR_SUCCESS => Ok(Some(Self(key))),
            ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => Ok(None),
            code => Err(io::Error::from_raw_os_error(code as i32)),
        }
    }

    fn create(root: HKEY, path: &str, access: u32) -> io::Result<Self> {
        let mut key = null_mut();
        registry_status(unsafe {
            RegCreateKeyExW(
                root,
                wide(path).as_ptr(),
                0,
                null(),
                REG_OPTION_NON_VOLATILE,
                access | KEY_WOW64_64KEY,
                null(),
                &mut key,
                null_mut(),
            )
        })?;
        Ok(Self(key))
    }

    fn set_string(&self, name: &str, value: &str) -> io::Result<()> {
        let value = wide(value);
        registry_status(unsafe {
            RegSetValueExW(
                self.0,
                wide(name).as_ptr(),
                0,
                REG_SZ,
                value.as_ptr().cast(),
                (value.len() * size_of::<u16>()) as u32,
            )
        })
    }

    fn require_leaf(&self) -> io::Result<()> {
        let mut subkeys = 0;
        registry_status(unsafe {
            RegQueryInfoKeyW(
                self.0,
                null_mut(),
                null_mut(),
                null_mut(),
                &mut subkeys,
                null_mut(),
                null_mut(),
                null_mut(),
                null_mut(),
                null_mut(),
                null_mut(),
                null_mut(),
            )
        })?;
        if subkeys != 0 {
            return Err(invalid());
        }
        Ok(())
    }

    fn string(&self, name: &str) -> io::Result<String> {
        self.optional_string(name)?.ok_or_else(invalid)
    }

    fn optional_string(&self, name: &str) -> io::Result<Option<String>> {
        let mut value = vec![0u16; MAX_PATH_UNITS];
        let mut bytes = (value.len() * size_of_val(&value[0])) as u32;
        let error = unsafe {
            RegGetValueW(
                self.0,
                null(),
                wide(name).as_ptr(),
                RRF_RT_REG_SZ | RRF_NOEXPAND,
                null_mut(),
                value.as_mut_ptr().cast(),
                &mut bytes,
            )
        };
        if error == ERROR_FILE_NOT_FOUND {
            return Ok(None);
        }
        if error != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(error as i32));
        }
        let decoded = value
            .get(..bytes as usize / 2)
            .and_then(|units| units.strip_suffix(&[0]))
            .ok_or_else(invalid)?;
        if bytes % 2 != 0 || decoded.is_empty() || decoded.contains(&0) {
            return Err(invalid());
        }
        String::from_utf16(decoded).map(Some).map_err(|_| invalid())
    }
}

fn create_protected_child(
    parent: &RegistryKey,
    name: &str,
    access: u32,
    protection: &MachineProtection,
) -> io::Result<RegistryKey> {
    if RegistryKey::open(parent.0, name, KEY_READ)?.is_none() {
        // The created handle is never used to write. The exact child is
        // reopened without following a registry link.
        drop(RegistryKey::create(parent.0, name, access)?);
    }
    let key = RegistryKey::open(parent.0, name, access)?.ok_or_else(invalid)?;
    machine_source::require_not_link(&key)?;
    protection.require_registry(key.0)?;
    Ok(key)
}

fn registry_status(status: u32) -> io::Result<()> {
    if status == ERROR_SUCCESS {
        Ok(())
    } else {
        Err(io::Error::from_raw_os_error(status as i32))
    }
}

impl Drop for RegistryKey {
    fn drop(&mut self) {
        unsafe { RegCloseKey(self.0) };
    }
}

fn registration(scope: &Scope) -> io::Result<Option<LegacyInstallation>> {
    read_registration(scope.registry_root(), INSTALL_KEY, UNINSTALL_KEY, scope)
}

fn installed_registration(scope: &Scope) -> io::Result<Option<LegacyInstallation>> {
    let Some(installation) = registration(scope)? else {
        return Ok(None);
    };
    require_installed_files(&installation.directory)?;
    Ok(Some(installation))
}

fn read_registration(
    root: HKEY,
    install: &str,
    uninstall: &str,
    scope: &Scope,
) -> io::Result<Option<LegacyInstallation>> {
    let (install, uninstall) = match (
        RegistryKey::read(root, install)?,
        RegistryKey::read(root, uninstall)?,
    ) {
        (None, None) => return Ok(None),
        (Some(install), Some(uninstall)) => (install, uninstall),
        _ => return Err(invalid()),
    };
    registration_values(&install, &uninstall, scope).map(Some)
}

// Recovery needs a verified registration even when the old executable is temporarily absent.
fn registration_values(
    install: &RegistryKey,
    uninstall: &RegistryKey,
    scope: &Scope,
) -> io::Result<LegacyInstallation> {
    let directory = PathBuf::from(install.string("InstallLocation")?);
    let version = uninstall.string("DisplayVersion")?;
    let command = uninstall.string("UninstallString")?;
    // Verify the producer's literal command and never parse or execute it.
    let expected = format!(
        "\"{}\" {}",
        directory.join(UNINSTALLER).display(),
        scope.uninstall_argument()
    );
    if !matches!(version.as_str(), "1.0.0" | "1.1.0") || command != expected {
        return Err(invalid());
    }
    Ok(LegacyInstallation {
        scope: *scope,
        directory,
        version,
    })
}

fn require_installed_files(path: &Path) -> io::Result<()> {
    let dir = open_local_dir(path)?;
    let resources = child_dir(&dir, "resources")?.ok_or_else(invalid)?;
    for (parent, name) in [
        (&dir, "Tavern-Born.exe"),
        (&dir, UNINSTALLER),
        (&resources, "app.asar"),
    ] {
        if !metadata(parent, name)?.is_some_and(|item| item.is_file() && item.len() != 0) {
            return Err(invalid());
        }
    }
    Ok(())
}

fn inspect_profile(token: &OwnedHandle) -> io::Result<(PathBuf, ElectronProfile)> {
    let roaming = default_roaming_app_data(token)?;
    let opened = open_local_dir(&roaming)?;
    let library = profile::inspect_roaming(&opened)?;
    Ok((roaming.join(profile::ELECTRON_PROFILE), library))
}

fn desktop_user_token() -> io::Result<Option<OwnedHandle>> {
    let current = current_token()?;
    if elevated(&current)? {
        return Ok(None);
    }
    let shell = unsafe { GetShellWindow() };
    let mut pid = 0;
    if shell.is_null() || unsafe { GetWindowThreadProcessId(shell, &mut pid) } == 0 {
        return Ok(None);
    }
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if process.is_null() {
        return Err(io::Error::last_os_error());
    }
    let process = unsafe { OwnedHandle::from_raw_handle(process) };
    let shell_token = open_token(process.as_raw_handle(), TOKEN_QUERY)?;
    let mut source = TOKEN_STATISTICS::default();
    let mut desktop = TOKEN_STATISTICS::default();
    unsafe {
        read_token(&current, TokenStatistics, &mut source)?;
        read_token(&shell_token, TokenStatistics, &mut desktop)?;
    }
    // AuthenticationId is the logon session, shared by the shell and an updater
    // started by that user. A different logon by the same account is insufficient.
    let same_logon = source.AuthenticationId.LowPart == desktop.AuthenticationId.LowPart
        && source.AuthenticationId.HighPart == desktop.AuthenticationId.HighPart;
    Ok(same_logon.then_some(current))
}

fn elevated(token: &OwnedHandle) -> io::Result<bool> {
    let mut elevation = TOKEN_ELEVATION::default();
    // SAFETY: TOKEN_ELEVATION corresponds to TokenElevation.
    unsafe { read_token(token, TokenElevation, &mut elevation) }?;
    Ok(elevation.TokenIsElevated != 0)
}

// T must be the fixed-size Win32 structure for this information class.
unsafe fn read_token<T>(handle: &OwnedHandle, class: i32, value: &mut T) -> io::Result<()> {
    let mut written = 0;
    let len = size_of_val(value) as u32;
    if unsafe {
        GetTokenInformation(
            handle.as_raw_handle(),
            class,
            std::ptr::from_mut(value).cast(),
            len,
            &mut written,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    if written != len {
        return Err(invalid());
    }
    Ok(())
}

#[cfg(test)]
mod tests;
