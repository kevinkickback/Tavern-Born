use cap_fs_ext::DirExt;
use cap_std::{
    ambient_authority,
    fs::{Dir, Metadata, MetadataExt},
};
use std::{
    ffi::{OsStr, OsString},
    io,
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Component, Path, PathBuf, Prefix},
    ptr::null_mut,
};
use windows_sys::{
    core::GUID,
    Win32::{
        Foundation::HANDLE,
        Security::{TOKEN_ACCESS_MASK, TOKEN_DUPLICATE, TOKEN_IMPERSONATE, TOKEN_QUERY},
        Storage::FileSystem::{
            GetDriveTypeW, GetFinalPathNameByHandleW, QueryDosDeviceW,
            FILE_ATTRIBUTE_REPARSE_POINT, VOLUME_NAME_GUID,
        },
        System::{
            Com::{CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED},
            Threading::{GetCurrentProcess, OpenProcessToken},
            WindowsProgramming::DRIVE_FIXED,
        },
        UI::Shell::{
            FOLDERID_LocalAppData, FOLDERID_RoamingAppData, SHGetKnownFolderPath,
            KF_FLAG_DEFAULT_PATH, KF_FLAG_DONT_VERIFY,
        },
    },
};

const MAX_PATH_UNITS: usize = 32_768;

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

pub(crate) fn wide(value: impl AsRef<OsStr>) -> Vec<u16> {
    value.as_ref().encode_wide().chain([0]).collect()
}

fn plain(metadata: &Metadata) -> bool {
    metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0
}

pub(crate) fn metadata(parent: &Dir, name: impl AsRef<Path>) -> io::Result<Option<Metadata>> {
    match parent.symlink_metadata(name) {
        Ok(info) if plain(&info) => Ok(Some(info)),
        Ok(_) => Err(io::ErrorKind::InvalidData.into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

pub(crate) fn child_dir(parent: &Dir, name: impl AsRef<Path>) -> io::Result<Option<Dir>> {
    let name = name.as_ref();
    let Some(info) = metadata(parent, name)? else {
        return Ok(None);
    };
    if !info.is_dir() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let opened = parent.open_dir_nofollow(name)?;
    if !plain(&opened.dir_metadata()?) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(Some(opened))
}

pub(crate) fn local_components(path: &Path) -> io::Result<(PathBuf, Vec<&OsStr>)> {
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

pub(crate) fn open_local_dir(path: &Path) -> io::Result<Dir> {
    open_checked_local_dir(path, |_, _| Ok(()))
}

pub(crate) fn open_checked_local_dir(
    path: &Path,
    mut check: impl FnMut(&Dir, bool) -> io::Result<()>,
) -> io::Result<Dir> {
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
    check(&opened, true)?;
    for name in names {
        opened = child_dir(&opened, name)?.ok_or_else(invalid)?;
        check(&opened, false)?;
    }
    Ok(opened)
}

pub(crate) fn local_app_data() -> io::Result<PathBuf> {
    let _apartment = ShellApartment::enter()?;
    known_folder(
        &current_token()?,
        &FOLDERID_LocalAppData,
        KF_FLAG_DONT_VERIFY,
    )
}

pub(crate) fn default_roaming_app_data(token: &OwnedHandle) -> io::Result<PathBuf> {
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
    Ok(roaming)
}

pub(crate) struct ShellApartment;

impl ShellApartment {
    pub(crate) fn enter() -> io::Result<Self> {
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

pub(crate) fn known_folder(token: &OwnedHandle, id: &GUID, flags: i32) -> io::Result<PathBuf> {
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

pub(crate) fn open_token(process: HANDLE, rights: TOKEN_ACCESS_MASK) -> io::Result<OwnedHandle> {
    let mut token = null_mut();
    if unsafe { OpenProcessToken(process, rights, &mut token) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { OwnedHandle::from_raw_handle(token) })
}

pub(crate) fn current_token() -> io::Result<OwnedHandle> {
    // The Known Folder API needs an impersonatable token for explicit user lookup.
    open_token(
        unsafe { GetCurrentProcess() },
        TOKEN_QUERY | TOKEN_IMPERSONATE | TOKEN_DUPLICATE,
    )
}
