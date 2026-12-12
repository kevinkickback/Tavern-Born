use crate::electron_profile::{windows as profile, ElectronProfile};
use cap_std::{ambient_authority, fs::Dir};
use serde::Serialize;
use std::{
    ffi::{OsStr, OsString},
    io::{self, Write},
    mem::size_of_val,
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Component, Path, PathBuf, Prefix},
    ptr::{null, null_mut},
};
use windows_sys::{
    core::GUID,
    Win32::{
        Foundation::{ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, ERROR_SUCCESS, HANDLE},
        Security::{
            GetTokenInformation, TokenElevation, TokenStatistics, TOKEN_ACCESS_MASK,
            TOKEN_DUPLICATE, TOKEN_ELEVATION, TOKEN_IMPERSONATE, TOKEN_QUERY, TOKEN_STATISTICS,
        },
        Storage::FileSystem::{
            GetDriveTypeW, GetFinalPathNameByHandleW, QueryDosDeviceW, VOLUME_NAME_GUID,
        },
        System::{
            Com::{CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED},
            Registry::{
                RegCloseKey, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER,
                HKEY_LOCAL_MACHINE, KEY_QUERY_VALUE, KEY_WOW64_64KEY, REG_OPTION_OPEN_LINK,
                RRF_NOEXPAND, RRF_RT_REG_SZ,
            },
            Threading::{
                GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
            },
            WindowsProgramming::DRIVE_FIXED,
        },
        UI::{
            Shell::{
                FOLDERID_RoamingAppData, SHGetKnownFolderPath, KF_FLAG_DEFAULT_PATH,
                KF_FLAG_DONT_VERIFY,
            },
            WindowsAndMessaging::{GetShellWindow, GetWindowThreadProcessId},
        },
    },
};

// The GUID and these filenames come from the published v1.0.0 x64 NSIS package.
const INSTALL_KEY: &str = r"Software\df1921d0-4f60-5c4b-ba87-b02e97f2d204";
const UNINSTALL_KEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Uninstall\df1921d0-4f60-5c4b-ba87-b02e97f2d204";
const UNINSTALLER: &str = "Uninstall Tavern-Born.exe";
const MAX_PATH_UNITS: usize = 32_768;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Scope {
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

fn wide(value: impl AsRef<OsStr>) -> Vec<u16> {
    value.as_ref().encode_wide().chain([0]).collect()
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
        String::from_utf16(decoded).map_err(|_| invalid())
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
    if version != "1.0.0" || command != expected {
        return Err(invalid());
    }
    let dir = open_local_dir(path)?;
    let resources = profile::child_dir(&dir, "resources")?.ok_or_else(invalid)?;
    for (parent, name) in [
        (&dir, "Tavern-Born.exe"),
        (&dir, UNINSTALLER),
        (&resources, "app.asar"),
    ] {
        if !profile::metadata(parent, name)?.is_some_and(|item| item.is_file() && item.len() != 0) {
            return Err(invalid());
        }
    }
    Ok(())
}

fn local_components(path: &Path) -> io::Result<(PathBuf, Vec<&OsStr>)> {
    let mut components = path.components();
    let (Some(Component::Prefix(prefix)), Some(Component::RootDir)) =
        (components.next(), components.next())
    else {
        return Err(invalid());
    };
    let Prefix::Disk(_) = prefix.kind() else {
        return Err(invalid());
    };
    let mut root = prefix.as_os_str().to_owned();
    root.push("\\");
    let root = PathBuf::from(root);
    let mut rebuilt = root.clone();
    let mut names = Vec::new();
    for component in components {
        let Component::Normal(name) = component else {
            return Err(invalid());
        };
        let text = name.to_str().ok_or_else(invalid)?;
        if text.ends_with(['.', ' ']) || text.chars().any(|ch| ch < ' ' || "<>:\"/|?*".contains(ch))
        {
            return Err(invalid());
        }
        rebuilt.push(name);
        names.push(name);
    }
    // Reject separators or dot segments normalized away by Components.
    if names.is_empty() || path.as_os_str() != rebuilt.as_os_str() {
        return Err(invalid());
    }
    Ok((root, names))
}

fn open_local_dir(path: &Path) -> io::Result<Dir> {
    let (root, names) = local_components(path)?;
    let drive = wide(&root);
    let letter = [drive[0], drive[1], 0];
    let mut mapping = [0u16; 512];
    if unsafe { QueryDosDeviceW(letter.as_ptr(), mapping.as_mut_ptr(), mapping.len() as u32) } == 0
    {
        return Err(io::Error::last_os_error());
    }
    let current_mapping = mapping
        .split(|unit| *unit == 0)
        .next()
        .ok_or_else(invalid)?;
    let device = String::from_utf16(current_mapping).map_err(|_| invalid())?;
    // A DOS alias can name a subdirectory, hiding ancestors that we never walked.
    if !device
        .strip_prefix(r"\Device\")
        .is_some_and(|name| !name.is_empty() && !name.contains('\\'))
        || unsafe { GetDriveTypeW(drive.as_ptr()) } != DRIVE_FIXED
    {
        return Err(invalid());
    }
    // An ambient open is used only for the validated drive root. Walk each
    // remaining component relative to an opened parent without following links.
    let mut opened = Dir::open_ambient_dir(root, ambient_authority())?;
    let mut resolved = [0u16; 50]; // \\?\Volume{xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx}\ plus NUL
    let len = unsafe {
        GetFinalPathNameByHandleW(
            opened.as_raw_handle(),
            resolved.as_mut_ptr(),
            resolved.len() as u32,
            VOLUME_NAME_GUID,
        )
    } as usize;
    let name =
        String::from_utf16(resolved.get(..len).ok_or_else(invalid)?).map_err(|_| invalid())?;
    let guid = name
        .strip_prefix(r"\\?\Volume{")
        .and_then(|path| path.strip_suffix("}\\"));
    if !guid.is_some_and(|guid| uuid::Uuid::parse_str(guid).is_ok()) {
        return Err(invalid());
    }
    for name in names {
        opened = profile::child_dir(&opened, name)?.ok_or_else(invalid)?;
    }
    Ok(opened)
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

struct ShellApartment;

impl ShellApartment {
    fn enter() -> io::Result<Self> {
        let status = unsafe { CoInitializeEx(null_mut(), COINIT_APARTMENTTHREADED as u32) };
        if status < 0 {
            return Err(invalid());
        }
        Ok(Self)
    }
}

impl Drop for ShellApartment {
    fn drop(&mut self) {
        // Both S_OK and S_FALSE must be paired with CoUninitialize on this thread.
        unsafe { CoUninitialize() };
    }
}

fn known_folder(token: &OwnedHandle, id: &GUID, flags: i32) -> io::Result<PathBuf> {
    let mut value = null_mut();
    let status =
        unsafe { SHGetKnownFolderPath(id, flags as u32, token.as_raw_handle(), &mut value) };
    let result = if status < 0 || value.is_null() {
        Err(invalid())
    } else {
        // The API supplies a null-terminated, CoTaskMem-allocated UTF-16 string.
        let len = (0..MAX_PATH_UNITS).find(|&index| unsafe { *value.add(index) == 0 });
        len.filter(|&len| len != 0).map_or_else(
            || Err(invalid()),
            |len| {
                let units = unsafe { std::slice::from_raw_parts(value, len) };
                Ok(PathBuf::from(OsString::from_wide(units)))
            },
        )
    };
    unsafe { CoTaskMemFree(value.cast()) };
    result
}

fn open_token(process: HANDLE, rights: TOKEN_ACCESS_MASK) -> io::Result<OwnedHandle> {
    let mut token = null_mut();
    if unsafe { OpenProcessToken(process, rights, &mut token) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { OwnedHandle::from_raw_handle(token) })
}

fn current_token() -> io::Result<OwnedHandle> {
    // The Known Folder API needs an impersonatable token for explicit user lookup.
    open_token(
        unsafe { GetCurrentProcess() },
        TOKEN_QUERY | TOKEN_IMPERSONATE | TOKEN_DUPLICATE,
    )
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
