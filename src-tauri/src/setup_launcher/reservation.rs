use super::{invalid, open_shared_file, payload_acl, EXECUTABLE};
use crate::windows_paths::{child_dir, open_local_dir, wide};
use cap_std::fs::{Dir, OpenOptions};
use std::{
    ffi::OsStr,
    io::{self, Read, Write},
    path::Path,
};
use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_WRITE_THROUGH};

pub(super) const MARKER: &str = "tavern-born-setup-reservation.json";

pub(super) fn reopen(target: &Path, expected: &[u8]) -> io::Result<Dir> {
    verify(open_local_dir(target)?, expected)
}

pub(super) fn reserve(target: &Path, expected: &[u8]) -> io::Result<Dir> {
    let parent = target.parent().ok_or_else(invalid)?;
    let parent_dir = open_local_dir(parent)?;
    if let Some(directory) = child_dir(&parent_dir, target.file_name().ok_or_else(invalid)?)? {
        return verify(directory, expected);
    }
    let staged = parent.join(format!(".tavern-born-setup-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&staged)?;
    let result = (|| {
        let directory = open_local_dir(&staged)?;
        payload_acl::require_private(&directory)?;
        let mut marker =
            directory.open_with(MARKER, OpenOptions::new().write(true).create_new(true))?;
        marker.write_all(expected)?;
        marker.sync_all()?;
        drop(marker);
        drop(directory);
        // Publish the prebuilt reservation with no replace, even if another writer won.
        if unsafe {
            MoveFileExW(
                wide(&staged).as_ptr(),
                wide(target).as_ptr(),
                MOVEFILE_WRITE_THROUGH,
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        reopen(target, expected)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(staged.join(MARKER));
        let _ = std::fs::remove_dir(&staged);
    }
    result
}

fn verify(directory: Dir, expected: &[u8]) -> io::Result<Dir> {
    payload_acl::require_private(&directory)?;
    let mut bytes = Vec::new();
    open_shared_file(&directory, MARKER)?
        .take(expected.len() as u64 + 1)
        .read_to_end(&mut bytes)?;
    if bytes != expected {
        return Err(invalid());
    }
    // The pinned native package writes these files in its install directory.
    for entry in directory.entries()? {
        let name = entry?.file_name();
        if ![MARKER, EXECUTABLE, "uninstall.exe"]
            .iter()
            .any(|allowed| name == OsStr::new(allowed))
        {
            return Err(invalid());
        }
        let _ = open_shared_file(&directory, name)?;
    }
    Ok(directory)
}
