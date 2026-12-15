use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::{
    ambient_authority,
    fs::{Dir, MetadataExt, OpenOptions, OpenOptionsExt},
};
use std::{
    fs::{DirBuilder, File},
    io,
    os::unix::fs::DirBuilderExt,
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

pub(crate) struct ProfileLease {
    _file: File,
}

pub(crate) fn create_private_profile_directory(path: &Path) -> io::Result<()> {
    // A desktop umask such as 0002 would otherwise grant group write access.
    DirBuilder::new().recursive(true).mode(0o700).create(path)
}

pub(crate) fn reserve_profile(app: &AppHandle, terminal: bool) -> tauri::Result<Option<PathBuf>> {
    if tauri::is_dev() || app.config().identifier != crate::APP_IDENTIFIER {
        return Ok(None);
    }
    let path = app.path().app_local_data_dir()?;
    #[cfg(target_os = "linux")]
    // Match the existing WebKitGTK conversion before choosing the lease location.
    let path = PathBuf::from(path.to_string_lossy().as_ref());
    create_private_profile_directory(&path)?;
    let path = path.canonicalize()?;
    #[cfg(target_os = "linux")]
    if path.to_str().is_none() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "The resolved WebKit profile path must be valid UTF-8.",
        )
        .into());
    }
    let root = Dir::open_ambient_dir(&path, ambient_authority())?;
    let uid = unsafe { libc::geteuid() };
    let directory = root.dir_metadata()?;
    if directory.uid() != uid || directory.mode() & 0o022 != 0 {
        return Err(io::Error::from(io::ErrorKind::PermissionDenied).into());
    }
    let file = root.open_with(
        "desktop-profile.lock",
        OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .custom_flags(libc::O_NONBLOCK)
            .follow(FollowSymlinks::No),
    )?;
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.uid() != uid || metadata.mode() & 0o077 != 0 {
        return Err(io::Error::from(io::ErrorKind::PermissionDenied).into());
    }
    let file = file.into_std();
    lock_profile(&file, terminal)?;
    app.manage(ProfileLease { _file: file });
    Ok(Some(path))
}

fn lock_profile(file: &File, terminal: bool) -> io::Result<()> {
    // Tauri's normal restart spawns the successor just before the current process exits.
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match file.try_lock().map_err(io::Error::from) {
            Err(error)
                if !terminal
                    && error.kind() == io::ErrorKind::WouldBlock
                    && Instant::now() < deadline =>
            {
                thread::sleep(Duration::from_millis(50));
            }
            result => return result,
        }
    }
}
