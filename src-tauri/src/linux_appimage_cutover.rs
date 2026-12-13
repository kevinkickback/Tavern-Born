use cap_fs_ext::{DirExt, FollowSymlinks, OpenOptionsFollowExt};
use cap_std::{
    ambient_authority,
    fs::{
        Dir, DirBuilder, DirBuilderExt, File, MetadataExt, OpenOptions, OpenOptionsExt,
        Permissions, PermissionsExt,
    },
};
use serde::Deserialize;
use serde_json::value::RawValue;
use sha2::{Digest, Sha256};
use std::{
    io::{self, Read, Write},
    os::fd::{AsRawFd, FromRawFd, OwnedFd},
    path::{Path, PathBuf},
};
use tauri::{
    utils::{config::BundleType, platform::bundle_type},
    AppHandle, Manager,
};

const MAX_BYTES: u64 = 256 * 1024 * 1024;
const IMAGE: &str = "Tavern-Born.AppImage";

pub(crate) const RETAIN_SOURCE_FLAG: &str = "--retain-electron-source-fd";

pub(crate) fn retain_source_control() -> Result<OwnedFd, &'static str> {
    // The package controller gives the receiver the write end held by the
    // real Electron profile lock owner. The direct process owns it through exit.
    const FD: libc::c_int = 3;
    let mut metadata = std::mem::MaybeUninit::<libc::stat>::uninit();
    if unsafe { libc::fstat(FD, metadata.as_mut_ptr()) } != 0 {
        return Err("The AppImage did not receive the Electron source control descriptor.");
    }
    let file_type = unsafe { metadata.assume_init() }.st_mode & libc::S_IFMT;
    if !matches!(file_type, libc::S_IFSOCK | libc::S_IFIFO) {
        return Err("The Electron source control descriptor is not a pipe or socket.");
    }
    if unsafe { libc::fcntl(FD, libc::F_SETFD, libc::FD_CLOEXEC) } != 0 {
        return Err("The AppImage could not retain the Electron source control descriptor.");
    }
    let control = unsafe { OwnedFd::from_raw_fd(FD) };
    require_held_source(&control)?;
    Ok(control)
}

pub(crate) fn require_held_source(control: &OwnedFd) -> Result<(), &'static str> {
    let mut poll = libc::pollfd {
        fd: control.as_raw_fd(),
        events: 0,
        revents: 0,
    };
    if unsafe { libc::poll(&mut poll, 1, 0) } != 0 {
        let message = "The Electron source lock is no longer available.";
        eprintln!("{message}");
        return Err(message);
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Publication<'a> {
    app_image_sha256: &'a str,
    #[serde(borrow)]
    verification: &'a RawValue,
}

pub(crate) fn read_request(bytes: &[u8]) -> Result<(Vec<u8>, String), &'static str> {
    let error = "The Linux cutover request is invalid.";
    let request: Publication<'_> = serde_json::from_slice(bytes).map_err(|_| error)?;
    if request.app_image_sha256.len() != 64
        || !request
            .app_image_sha256
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err(error);
    }
    Ok((
        request.verification.get().as_bytes().to_vec(),
        request.app_image_sha256.into(),
    ))
}

pub(crate) fn publish(app: &AppHandle, expected: &str) -> Result<(), &'static str> {
    let error = "The verified AppImage could not be placed in your application folder.";
    if bundle_type() != Some(BundleType::AppImage) {
        return Err("Run the AppImage supplied by the update.");
    }
    let source = std::env::var_os("APPIMAGE").ok_or("Run the AppImage supplied by the update.")?;
    let source = PathBuf::from(source);
    if !source.is_absolute() {
        return Err("The update AppImage path is invalid.");
    }
    let data = app.path().data_dir().map_err(|_| error)?;
    let parent = source.parent().ok_or(error)?;
    let source_dir = Dir::open_ambient_dir(parent, ambient_authority()).map_err(|_| error)?;
    let data = Dir::open_ambient_dir(data, ambient_authority()).map_err(|_| error)?;
    let uid = unsafe { libc::geteuid() };
    if !owned_directory(&data, uid).map_err(|_| error)? {
        return Err(error);
    }
    const DIRECTORY: &str = "tavern-born";
    match data.create_dir_with(DIRECTORY, DirBuilder::new().mode(0o700)) {
        Ok(()) => (),
        Err(failure) if failure.kind() == io::ErrorKind::AlreadyExists => (),
        Err(_) => return Err(error),
    }
    let root = data.open_dir_nofollow(DIRECTORY).map_err(|_| error)?;
    if !owned_directory(&root, uid).map_err(|_| error)? {
        return Err(error);
    }
    let source_name = source.file_name().ok_or(error)?;
    install_image(
        &root,
        open_image(&source_dir, source_name).map_err(|_| error)?,
        expected,
        uid,
    )
    .map_err(|_| error)?;
    // The installed name and the application directory both have to survive a restart.
    data.open(".")
        .and_then(|dir| dir.sync_all())
        .map_err(|_| error)
}

fn owned_directory(directory: &Dir, uid: u32) -> io::Result<bool> {
    let metadata = directory.dir_metadata()?;
    Ok(metadata.uid() == uid && metadata.mode() & 0o022 == 0)
}

fn open_image(dir: &Dir, name: impl AsRef<Path>) -> io::Result<File> {
    let file = dir.open_with(
        name,
        OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NONBLOCK)
            .follow(FollowSymlinks::No),
    )?;
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.len() > MAX_BYTES {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(file)
}

fn copy_image(mut input: File, mut output: impl Write, expected: &str) -> io::Result<()> {
    let mut header = [0; 11];
    input.read_exact(&mut header)?;
    if &header[..4] != b"\x7fELF" || &header[8..] != b"AI\x02" {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut hash = Sha256::new();
    hash.update(header);
    output.write_all(&header)?;
    let mut input = input.take(MAX_BYTES + 1 - header.len() as u64);
    let mut buffer = [0; 64 * 1024];
    loop {
        let count = input.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        let bytes = &buffer[..count];
        hash.update(bytes);
        output.write_all(bytes)?;
    }
    let digest: String = hash
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if input.limit() == 0 || digest != expected {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(())
}

fn verify_existing_image(file: File, expected: &str, uid: u32) -> io::Result<()> {
    let metadata = file.metadata()?;
    if metadata.uid() != uid || metadata.mode() & 0o100 == 0 || metadata.mode() & 0o022 != 0 {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    copy_image(file, io::sink(), expected)
}

fn install_image(root: &Dir, source: File, expected: &str, uid: u32) -> io::Result<()> {
    match open_image(root, IMAGE) {
        Ok(existing) => {
            verify_existing_image(existing, expected, uid)?;
            return root.open(".")?.sync_all();
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => (),
        Err(error) => return Err(error),
    }
    let temporary = format!(".appimage-{}.pending", uuid::Uuid::new_v4());
    let mut staging = root.open_with(
        &temporary,
        OpenOptions::new().write(true).create_new(true).mode(0o700),
    )?;
    let result = (|| {
        copy_image(source, &mut staging, expected)?;
        staging.set_permissions(Permissions::from_mode(0o700))?;
        staging.sync_all()?;
        match root.hard_link(&temporary, root, IMAGE) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                verify_existing_image(open_image(root, IMAGE)?, expected, uid)
            }
            Err(error) => Err(error),
        }
    })();
    let _ = root.remove_file(&temporary);
    result?;
    root.open(".")?.sync_all()
}
