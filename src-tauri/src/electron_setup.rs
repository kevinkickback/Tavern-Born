use crate::{
    electron_profile::{windows as profile, ElectronProfile},
    windows_paths::{
        child_dir, current_token, known_folder, metadata, open_local_dir, open_token, wide,
        ShellApartment,
    },
};
use cap_std::fs::Dir;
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
    System::{
        Registry::{
            RegCloseKey, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE,
            KEY_QUERY_VALUE, KEY_WOW64_64KEY, REG_OPTION_OPEN_LINK, RRF_NOEXPAND, RRF_RT_REG_SZ,
        },
        Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
    },
    UI::{
        Shell::{FOLDERID_RoamingAppData, KF_FLAG_DEFAULT_PATH, KF_FLAG_DONT_VERIFY},
        WindowsAndMessaging::{GetShellWindow, GetWindowThreadProcessId},
    },
};

// The published v1.0.0 and v1.1.0 x64 NSIS packages use this GUID and layout.
const INSTALL_KEY: &str = r"Software\df1921d0-4f60-5c4b-ba87-b02e97f2d204";
const UNINSTALL_KEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Uninstall\df1921d0-4f60-5c4b-ba87-b02e97f2d204";
const UNINSTALLER: &str = "Uninstall Tavern-Born.exe";
const TAURI_UNINSTALL_KEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Tavern-Born";
const TAURI_EXECUTABLE: &str = "Tavern-Born.exe";
const TAURI_UNINSTALLER: &str = "uninstall.exe";
const TAURI_CUTOVER_DIRECTORY: &str = "Tavern-Born-Tauri";
const MAX_PATH_UNITS: usize = 32_768;

#[derive(Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Scope {
    CurrentUser,
    AllUsers,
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
    let user = read_scope(
        HKEY_CURRENT_USER,
        INSTALL_KEY,
        UNINSTALL_KEY,
        &Scope::CurrentUser,
    );
    let machine = read_scope(
        HKEY_LOCAL_MACHINE,
        INSTALL_KEY,
        UNINSTALL_KEY,
        &Scope::AllUsers,
    );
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

fn replacement_location(setup: &RegisteredSetup) -> io::Result<PathBuf> {
    let parent = setup.install_directory.parent().ok_or_else(invalid)?;
    if setup
        .install_directory
        .file_name()
        .is_none_or(|name| name.eq_ignore_ascii_case(OsStr::new(TAURI_CUTOVER_DIRECTORY)))
    {
        return Err(invalid());
    }
    Ok(parent.join(TAURI_CUTOVER_DIRECTORY))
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
    user: io::Result<Option<PathBuf>>,
    machine: io::Result<Option<PathBuf>>,
    inspect: impl FnOnce() -> io::Result<(PathBuf, ElectronProfile)>,
) -> Probe {
    let installation = match (user, machine) {
        (Ok(None), Ok(None)) => None,
        (Ok(Some(path)), Ok(None)) => Some((Scope::CurrentUser, path)),
        (Ok(None), Ok(Some(path))) => Some((Scope::AllUsers, path)),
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
        Some((scope, install_directory)) => Probe::Candidate {
            scope,
            install_directory,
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
        let mut key = null_mut();
        let error = unsafe {
            RegOpenKeyExW(
                root,
                wide(path).as_ptr(),
                REG_OPTION_OPEN_LINK,
                KEY_QUERY_VALUE | KEY_WOW64_64KEY,
                &mut key,
            )
        };
        match error {
            ERROR_SUCCESS => Ok(Some(Self(key))),
            ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => Ok(None),
            code => Err(io::Error::from_raw_os_error(code as i32)),
        }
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

impl Drop for RegistryKey {
    fn drop(&mut self) {
        unsafe { RegCloseKey(self.0) };
    }
}

fn read_scope(
    root: HKEY,
    install: &str,
    uninstall: &str,
    scope: &Scope,
) -> io::Result<Option<PathBuf>> {
    let (install, uninstall) = match (
        RegistryKey::read(root, install)?,
        RegistryKey::read(root, uninstall)?,
    ) {
        (None, None) => return Ok(None),
        (Some(install), Some(uninstall)) => (install, uninstall),
        _ => return Err(invalid()),
    };
    let path = PathBuf::from(install.string("InstallLocation")?);
    let version = uninstall.string("DisplayVersion")?;
    let command = uninstall.string("UninstallString")?;
    validate_install(&path, scope, &version, &command)?;
    Ok(Some(path))
}

fn validate_install(path: &Path, scope: &Scope, version: &str, command: &str) -> io::Result<()> {
    let argument = match scope {
        Scope::CurrentUser => "/currentuser",
        Scope::AllUsers => "/allusers",
    };
    // Verify the producer's literal command and never parse or execute it.
    let expected = format!("\"{}\" {argument}", path.join(UNINSTALLER).display());
    if !matches!(version, "1.0.0" | "1.1.0") || command != expected {
        return Err(invalid());
    }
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
    let _apartment = ShellApartment::enter()?;
    let roaming = known_folder(token, &FOLDERID_RoamingAppData, KF_FLAG_DONT_VERIFY)?;
    let default = known_folder(
        token,
        &FOLDERID_RoamingAppData,
        KF_FLAG_DEFAULT_PATH | KF_FLAG_DONT_VERIFY,
    )?;
    if roaming.as_os_str() != default.as_os_str() {
        return Err(invalid());
    }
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
