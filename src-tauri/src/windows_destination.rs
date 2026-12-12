use crate::windows_paths::{child_dir, local_app_data, open_local_dir};
use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, OpenOptions, OpenOptionsExt};
use std::{
    ffi::OsStr,
    fs::File,
    io,
    path::{Path, PathBuf},
};
use tauri::{utils::config::AppDirectoriesOverride, AppHandle};
use windows_sys::Win32::Storage::FileSystem::{FILE_SHARE_READ, FILE_SHARE_WRITE};

pub(crate) const IDENTIFIER: &str = "com.tavernborn.app";
const PROFILE_ERROR: &str = "Tavern Born's Windows data directory could not be verified.";
const WEBVIEW_DATA: &str = "EBWebView";
const DEFAULT_PROFILE: &str = "Default";
pub const LEASE_NAME: &str = ".tavern-born-profile.lock";

pub fn is_cutover(app: &AppHandle) -> bool {
    app.config().identifier == IDENTIFIER && !tauri::is_dev()
}

pub fn open(app: &AppHandle, destination: &Path) -> io::Result<File> {
    if std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_some_and(|value| !value.is_empty()) {
        return Err(io::Error::other(PROFILE_ERROR));
    }
    let expected = match &app.config().app.app_directories_override {
        None => local_app_data()?.join(IDENTIFIER),
        // The local qualification overlay embeds a literal, isolated profile.
        Some(AppDirectoriesOverride::Directories(dirs)) => dirs
            .local_data
            .as_ref()
            .filter(|path| path.is_absolute())
            .ok_or_else(|| io::Error::other(PROFILE_ERROR))?
            .clone(),
        Some(AppDirectoriesOverride::Root(_)) => return Err(io::Error::other(PROFILE_ERROR)),
    };
    if destination.as_os_str() != expected.as_os_str()
        || destination.file_name() != Some(OsStr::new(IDENTIFIER))
    {
        return Err(io::Error::other(PROFILE_ERROR));
    }
    let parent = destination
        .parent()
        .ok_or_else(|| io::Error::other(PROFILE_ERROR))?;
    let parent = open_local_dir(parent)?;
    let directory = match child_dir(&parent, IDENTIFIER)? {
        Some(directory) => directory,
        None => {
            match parent.create_dir(IDENTIFIER) {
                Ok(()) => (),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => (),
                Err(error) => return Err(error),
            }
            child_dir(&parent, IDENTIFIER)?.ok_or_else(|| io::Error::other(PROFILE_ERROR))?
        }
    };
    verify_storage_directories(&directory)?;
    let file = directory.open_with(
        LEASE_NAME,
        OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .follow(FollowSymlinks::No),
    )?;
    Ok(file.into_std())
}

pub fn verify_default_subprofile(root: &Path, actual: PathBuf) -> io::Result<()> {
    verify_storage_directories(&open_local_dir(root)?)?;
    let expected = dunce::canonicalize(root.join(WEBVIEW_DATA).join(DEFAULT_PROFILE))?;
    if dunce::canonicalize(actual)?.as_os_str() != expected.as_os_str() {
        return Err(io::Error::other(PROFILE_ERROR));
    }
    Ok(())
}

fn verify_storage_directories(directory: &Dir) -> io::Result<()> {
    let Some(browser) = child_dir(directory, WEBVIEW_DATA)? else {
        return Ok(());
    };
    let Some(default) = child_dir(&browser, DEFAULT_PROFILE)? else {
        return Ok(());
    };
    // A nested redirect can keep the COM profile path unchanged while moving app storage.
    if let Some(indexed) = child_dir(&default, "IndexedDB")? {
        child_dir(&indexed, "http_tauri.localhost_0.indexeddb.leveldb")?;
        child_dir(&indexed, "http_tauri.localhost_0.indexeddb.blob")?;
    }
    if let Some(local) = child_dir(&default, "Local Storage")? {
        child_dir(&local, "leveldb")?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::windows::ffi::OsStrExt};

    #[test]
    fn compares_the_same_profile_when_its_subpath_requires_a_verbatim_prefix() {
        let temp = dunce::canonicalize(std::env::temp_dir()).unwrap();
        let base = temp.join(format!("tb-profile-{}", uuid::Uuid::new_v4()));
        let base_len = base.as_os_str().encode_wide().count();
        let root = base.join("a".repeat(250usize.saturating_sub(base_len + 1)));
        let profile = root.join(WEBVIEW_DATA).join(DEFAULT_PROFILE);
        fs::create_dir_all(&profile).unwrap();
        let actual = dunce::canonicalize(&profile).unwrap();
        let leased = dunce::canonicalize(&root).unwrap();
        let result = verify_default_subprofile(&root, actual.clone());
        for directory in [profile, root.join(WEBVIEW_DATA), root, base] {
            fs::remove_dir(directory).unwrap();
        }
        assert_ne!(
            actual.as_os_str(),
            leased.join(WEBVIEW_DATA).join(DEFAULT_PROFILE).as_os_str()
        );
        result.unwrap();
    }
}
