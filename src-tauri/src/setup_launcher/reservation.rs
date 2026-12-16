use super::{
    invalid,
    publication::{
        open_directory, open_verified_file, require_file_protection, require_protection,
    },
    EXECUTABLE,
};
use crate::{
    electron_setup::Scope,
    windows_paths::{child_dir, wide},
};
use cap_std::fs::{Dir, OpenOptions};
use std::{
    ffi::OsStr,
    io::{self, Read, Write},
    path::Path,
};
use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_WRITE_THROUGH};

pub(super) const MARKER: &str = "tavern-born-setup-reservation.json";

pub(super) fn reopen(scope: Scope, target: &Path, expected: &[u8]) -> io::Result<Dir> {
    verify(scope, open_directory(scope, target)?, expected)
}

pub(super) fn reserve(scope: Scope, target: &Path, expected: &[u8]) -> io::Result<Dir> {
    let parent = target.parent().ok_or_else(invalid)?;
    let parent_dir = open_directory(scope, parent)?;
    if scope == Scope::AllUsers {
        require_protection(scope, &parent_dir)?;
    }
    if let Some(directory) = child_dir(&parent_dir, target.file_name().ok_or_else(invalid)?)? {
        return verify(scope, directory, expected);
    }
    let name = format!(".tavern-born-setup-{}", uuid::Uuid::new_v4());
    let staged = parent.join(&name);
    parent_dir.create_dir(&name)?;
    let result = (|| {
        let directory = child_dir(&parent_dir, &name)?.ok_or_else(invalid)?;
        require_protection(scope, &directory)?;
        let mut marker = directory.open_with(
            MARKER,
            OpenOptions::new().read(true).write(true).create_new(true),
        )?;
        require_file_protection(scope, &marker)?;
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
        reopen(scope, target, expected)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(staged.join(MARKER));
        let _ = std::fs::remove_dir(&staged);
    }
    result
}

fn verify(scope: Scope, directory: Dir, expected: &[u8]) -> io::Result<Dir> {
    require_protection(scope, &directory)?;
    let mut bytes = Vec::new();
    open_verified_file(scope, &directory, MARKER)?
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
        if name != OsStr::new(MARKER) {
            let _ = open_verified_file(scope, &directory, name)?;
        }
    }
    Ok(directory)
}
