use cap_fs_ext::{DirExt, FollowSymlinks, OpenOptionsFollowExt};
use cap_std::{
    ambient_authority,
    fs::{Dir, OpenOptions, OpenOptionsExt},
};
use std::{
    fs,
    io::{self, Read, Write},
    os::unix::fs::MetadataExt,
    path::Path,
    process::{Command, Stdio},
};
use tauri::{AppHandle, Manager};

use crate::linux_appimage_migration::EmptyLegacyProfile;

pub(crate) const INSTALLED_BINARY: &str = "/usr/bin/tavern-born";
const READER: &str = "/usr/lib/tavern-born/debian-migration/migrate.py";
const PYTHON: &str = "/usr/lib/tavern-born/debian-migration/python/bin/python3.14";
const MARKER: &str = "electron-debian-transfer-v1";
const LEASE: &str = "electron-debian-transfer.lock";
type DatabaseIdentity = (u64, u64);

/// Complete the one-time desktop-user transfer before this app leases its WebKit profile.
pub(crate) fn before_open(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let uid = unsafe { libc::getuid() };
    if uid == 0
        || uid != unsafe { libc::geteuid() }
        || tauri::is_dev()
        || std::env::args_os().len() != 1
        || app.config().identifier != crate::APP_IDENTIFIER
        || std::env::current_exe()? != Path::new(INSTALLED_BINARY)
    {
        return Ok(());
    }
    let destination = app.path().app_local_data_dir()?;
    let destination = Path::new(destination.to_str().ok_or("invalid Debian profile path")?);
    if let Some(root) = open_destination(destination, uid)? {
        if crate::posix_activation::has_seal(&root)? || completed(&root)? {
            return Ok(());
        }
    }
    if !trusted_package_file(Path::new(PYTHON), true)
        || !trusted_package_file(Path::new(READER), false)
    {
        return Err("the Debian save reader is missing or cannot be verified".into());
    }

    crate::posix_destination::create_private_profile_directory(destination)?;
    let root = open_destination(destination, uid)?.ok_or("the Debian profile is missing")?;
    let _lease = reserve_transfer(&root, uid)?;
    if crate::posix_activation::has_seal(&root)? || completed(&root)? {
        return Ok(());
    }
    let status = Command::new(PYTHON)
        .args(["-I", "-B", READER, INSTALLED_BINARY])
        .arg(app.path().config_dir()?)
        .arg(destination)
        .arg("debian")
        .env_remove(crate::linux_appimage_migration::SOURCE_FD)
        .env_remove("TAURI_WEBVIEW_AUTOMATION")
        .stdin(Stdio::null())
        .status()?;
    match status.code() {
        Some(0) if crate::posix_activation::has_seal(&root)? => (),
        Some(0) => return Ok(()),
        Some(10) => {
            app.manage(EmptyLegacyProfile);
            return Ok(());
        }
        Some(75) => return Err(io::Error::from(io::ErrorKind::WouldBlock).into()),
        _ => return Err(format!("the Debian save reader exited with {status}").into()),
    }
    let database =
        find_local_database(&root, None)?.ok_or("the verified browser database is missing")?;
    record_completion(&root, database)?;
    Ok(())
}

fn trusted_package_file(path: &Path, executable: bool) -> bool {
    if !fs::symlink_metadata(path).is_ok_and(|metadata| {
        metadata.is_file()
            && metadata.uid() == 0
            && metadata.mode() & 0o6022 == 0
            && (!executable || metadata.mode() & 0o111 != 0)
    }) {
        return false;
    }
    path.ancestors().skip(1).all(|parent| {
        fs::symlink_metadata(parent).is_ok_and(|metadata| {
            metadata.is_dir() && metadata.uid() == 0 && metadata.mode() & 0o022 == 0
        })
    })
}

fn open_destination(path: &Path, uid: u32) -> io::Result<Option<Dir>> {
    use cap_std::fs::MetadataExt;

    let root = match Dir::open_ambient_dir(path, ambient_authority()) {
        Ok(root) => root,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    let metadata = root.dir_metadata()?;
    if metadata.uid() != uid || metadata.mode() & 0o022 != 0 {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(Some(root))
}

fn reserve_transfer(root: &Dir, uid: u32) -> io::Result<fs::File> {
    let lock = root
        .open_with(
            LEASE,
            OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .mode(0o600)
                .custom_flags(libc::O_NONBLOCK)
                .follow(FollowSymlinks::No),
        )?
        .into_std();
    let metadata = lock.metadata()?;
    if !metadata.is_file() || metadata.uid() != uid || metadata.mode() & 0o077 != 0 {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    lock.try_lock().map_err(io::Error::from)?;
    Ok(lock)
}

fn completed(root: &Dir) -> io::Result<bool> {
    let marker = match root.open_with(
        MARKER,
        OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NONBLOCK)
            .follow(FollowSymlinks::No),
    ) {
        Ok(marker) => marker,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error),
    };
    let metadata = marker.metadata()?;
    if !metadata.is_file() || metadata.len() > 64 {
        return Ok(false);
    }
    let mut bytes = Vec::new();
    marker.take(64).read_to_end(&mut bytes)?;
    let identity = std::str::from_utf8(&bytes).ok().and_then(|value| {
        let (device, inode) = value.trim_end().split_once(':')?;
        Some((device.parse().ok()?, inode.parse().ok()?))
    });
    match identity {
        Some(identity) => Ok(find_local_database(root, Some(identity))?.is_some()),
        None => Ok(false),
    }
}

fn find_local_database(
    root: &Dir,
    expected: Option<DatabaseIdentity>,
) -> io::Result<Option<DatabaseIdentity>> {
    // WebKitGTK uses either the unified store or its earlier GTK-specific layout.
    for name in ["storage", "databases/indexeddb"] {
        match root.open_dir_nofollow(name) {
            Ok(storage) => {
                if let Some(identity) = find_indexed_db(&storage, 5, expected)? {
                    return Ok(Some(identity));
                }
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => (),
            Err(error) => return Err(error),
        }
    }
    Ok(None)
}

fn find_indexed_db(
    root: &Dir,
    depth: u8,
    expected: Option<DatabaseIdentity>,
) -> io::Result<Option<DatabaseIdentity>> {
    use cap_std::fs::MetadataExt;

    for entry in root.entries()? {
        let entry = entry?;
        let kind = entry.file_type()?;
        if kind.is_file() && entry.file_name() == "IndexedDB.sqlite3" {
            let metadata = entry.metadata()?;
            let identity = (metadata.dev(), metadata.ino());
            if metadata.len() > 0 && expected.is_none_or(|expected| expected == identity) {
                return Ok(Some(identity));
            }
        }
        if kind.is_dir() && depth > 0 {
            if let Some(identity) = find_indexed_db(
                &root.open_dir_nofollow(entry.file_name())?,
                depth - 1,
                expected,
            )? {
                return Ok(Some(identity));
            }
        }
    }
    Ok(None)
}

fn record_completion(root: &Dir, (device, inode): DatabaseIdentity) -> io::Result<()> {
    let temp = format!(".{MARKER}-{}", uuid::Uuid::new_v4());
    let mut file = root.open_with(
        &temp,
        OpenOptions::new().write(true).create_new(true).mode(0o600),
    )?;
    let saved = (|| {
        writeln!(file, "{device}:{inode}")?;
        file.sync_all()?;
        root.rename(&temp, root, MARKER)?;
        root.open(".")?.sync_all()
    })();
    if saved.is_err() {
        let _ = root.remove_file(temp);
    }
    saved
}
