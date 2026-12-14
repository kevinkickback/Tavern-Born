use crate::{
    electron_profile::{windows as profile, ElectronProfile},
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
use windows_sys::Win32::{
    Foundation::{ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, ERROR_SUCCESS},
    Security::{
        GetTokenInformation, TokenElevation, TokenStatistics, TOKEN_ELEVATION, TOKEN_QUERY,
        TOKEN_STATISTICS,
    },
    Storage::FileSystem::{FILE_SHARE_READ, WRITE_DAC},
    System::{
        Registry::{
            RegCloseKey, RegCopyTreeW, RegCreateKeyExW, RegDeleteKeyExW, RegDeleteValueW,
            RegFlushKey, RegGetValueW, RegOpenKeyExW, RegQueryInfoKeyW, RegSetValueExW, HKEY,
            HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_QUERY_VALUE, KEY_READ, KEY_SET_VALUE,
            KEY_WOW64_64KEY, KEY_WRITE, REG_DWORD, REG_OPTION_NON_VOLATILE, REG_OPTION_OPEN_LINK,
            REG_SZ, RRF_NOEXPAND, RRF_RT_REG_DWORD, RRF_RT_REG_SZ,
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
const TAURI_EXECUTABLE: &str = "Tavern-Born.exe";
const TAURI_UNINSTALLER: &str = "uninstall.exe";
const TAURI_CUTOVER_DIRECTORY: &str = "Tavern-Born-Tauri";
const MAX_PATH_UNITS: usize = 32_768;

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

pub(crate) struct RegisteredSetup {
    pub(crate) scope: Scope,
    pub(crate) install_directory: PathBuf,
    pub(crate) source_profile: PathBuf,
}

pub(crate) fn registered_source() -> Option<RegisteredSetup> {
    match probe() {
        Probe::Candidate {
            scope,
            install_directory,
            source_profile,
            library: ElectronProfile::Found,
        } => Some(RegisteredSetup {
            scope,
            install_directory,
            source_profile,
        }),
        _ => None,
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
    let Some(marker) = RegistryKey::read(HKEY_LOCAL_MACHINE, MACHINE_CUTOVER_KEY)? else {
        return Ok(None);
    };
    if RegistryKey::read(HKEY_CURRENT_USER, TAURI_INSTALL_KEY)?.is_some()
        || RegistryKey::read(HKEY_CURRENT_USER, TAURI_UNINSTALL_KEY)?.is_some()
    {
        return Err(invalid());
    }
    let install = RegistryKey::read(HKEY_LOCAL_MACHINE, TAURI_INSTALL_KEY)?.ok_or_else(invalid)?;
    let uninstall =
        RegistryKey::read(HKEY_LOCAL_MACHINE, TAURI_UNINSTALL_KEY)?.ok_or_else(invalid)?;
    verify_machine_profile_install(
        &marker,
        &install,
        &uninstall,
        version,
        &std::env::current_exe()?,
    )
    .map(Some)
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
    let running = std::env::current_exe()?;
    let install = RegistryKey::read(HKEY_LOCAL_MACHINE, TAURI_INSTALL_KEY)?;
    let uninstall = RegistryKey::read(HKEY_LOCAL_MACHINE, TAURI_UNINSTALL_KEY)?;
    if machine_install_owns_path(install.as_ref(), uninstall.as_ref(), &running)? {
        return Err(invalid());
    }
    let install = RegistryKey::read(HKEY_CURRENT_USER, TAURI_INSTALL_KEY)?.ok_or_else(invalid)?;
    let uninstall =
        RegistryKey::read(HKEY_CURRENT_USER, TAURI_UNINSTALL_KEY)?.ok_or_else(invalid)?;
    let directory = install.string("")?;
    let directory = Path::new(&directory);
    let version = uninstall.string("DisplayVersion")?;
    if !check_receiver_registration(&uninstall, directory, &version)?
        || dunce::canonicalize(directory.join(TAURI_EXECUTABLE))? != dunce::canonicalize(running)?
    {
        return Err(invalid());
    }
    Ok(())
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

pub(crate) fn electron_install_version(setup: &RegisteredSetup) -> io::Result<String> {
    let installation = registration(&setup.scope)?.ok_or_else(invalid)?;
    if installation.directory.as_os_str() != setup.install_directory.as_os_str() {
        return Err(invalid());
    }
    Ok(installation.version)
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
    original: &Path,
    shadow: &Path,
    version: &str,
    publish: bool,
) -> io::Result<()> {
    if RegistryKey::read(HKEY_LOCAL_MACHINE, TAURI_UNINSTALL_KEY)?.is_some()
        || RegistryKey::read(HKEY_LOCAL_MACHINE, TAURI_INSTALL_KEY)?.is_some()
    {
        return Err(invalid());
    }
    let install = RegistryKey::write(TAURI_INSTALL_KEY)?;
    let uninstall = RegistryKey::write(TAURI_UNINSTALL_KEY)?;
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
    original: &Path,
    version: &str,
    rollback: uuid::Uuid,
    retire: bool,
) -> io::Result<()> {
    let live_install = RegistryKey::open(HKEY_CURRENT_USER, INSTALL_KEY, KEY_READ)?;
    let live_uninstall = RegistryKey::open(HKEY_CURRENT_USER, UNINSTALL_KEY, KEY_READ)?;
    let backup = format!(r"Software\tavernborn\Tavern-Born Electron Rollback\{rollback}");
    let keys = [
        (
            live_install.as_ref(),
            INSTALL_KEY,
            format!(r"{backup}\install"),
        ),
        (
            live_uninstall.as_ref(),
            UNINSTALL_KEY,
            format!(r"{backup}\uninstall"),
        ),
    ];
    let backup_install = RegistryKey::create_backup(&keys[0].2)?;
    let backup_uninstall = RegistryKey::create_backup(&keys[1].2)?;
    legacy_registration(
        live_install.as_ref().unwrap_or(&backup_install),
        live_uninstall.as_ref().unwrap_or(&backup_uninstall),
        original,
        version,
    )?;
    if !retire {
        if legacy_registration(&backup_install, &backup_uninstall, original, version).is_err() {
            for ((live, _, _), saved) in keys.iter().zip([&backup_install, &backup_uninstall]) {
                let live = live.ok_or_else(invalid)?;
                live.require_leaf()?;
                saved.require_leaf()?;
                registry_status(unsafe { RegCopyTreeW(live.0, null(), saved.0) })?;
            }
        }
        legacy_registration(&backup_install, &backup_uninstall, original, version)?;
        return registry_status(unsafe { RegFlushKey(backup_uninstall.0) });
    }
    legacy_registration(&backup_install, &backup_uninstall, original, version)?;
    registry_status(unsafe { RegFlushKey(backup_uninstall.0) })?;
    for (live, name, _) in keys {
        if live.is_some() {
            registry_status(unsafe {
                RegDeleteKeyExW(HKEY_CURRENT_USER, wide(name).as_ptr(), KEY_WOW64_64KEY, 0)
            })?;
        }
    }
    registry_status(unsafe { RegFlushKey(backup_uninstall.0) })
}

pub(crate) fn hide_electron_uninstaller(
    original: &Path,
    version: &str,
    rollback: uuid::Uuid,
    hide: bool,
) -> io::Result<()> {
    let live = RegistryKey::write(UNINSTALL_KEY)?;
    let install = RegistryKey::read(HKEY_CURRENT_USER, INSTALL_KEY)?.ok_or_else(invalid)?;
    legacy_registration(&install, &live, original, version)?;
    let saved = RegistryKey::read(
        HKEY_CURRENT_USER,
        &format!(r"Software\tavernborn\Tavern-Born Electron Rollback\{rollback}\uninstall"),
    )?
    .ok_or_else(invalid)?;
    legacy_registration(&install, &saved, original, version)?;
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
    install: &RegistryKey,
    uninstall: &RegistryKey,
    directory: &Path,
    version: &str,
) -> io::Result<()> {
    let installation = registration_values(install, uninstall, &Scope::CurrentUser)?;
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

    fn write(path: &str) -> io::Result<Self> {
        Self::open(HKEY_CURRENT_USER, path, KEY_QUERY_VALUE | KEY_SET_VALUE)?.ok_or_else(invalid)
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

    fn create_backup(path: &str) -> io::Result<Self> {
        let mut key = null_mut();
        registry_status(unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                wide(path).as_ptr(),
                0,
                null(),
                REG_OPTION_NON_VOLATILE,
                // RegCopyTreeW also copies the key's security descriptor.
                KEY_READ | KEY_WRITE | WRITE_DAC | KEY_WOW64_64KEY,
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
    let mut elevation = TOKEN_ELEVATION::default();
    // Use the structure corresponding to the requested token information class.
    unsafe { read_token(&current, TokenElevation, &mut elevation) }?;
    if elevation.TokenIsElevated != 0 {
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
