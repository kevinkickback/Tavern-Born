use serde::{Deserialize, Serialize};
use tauri::{ipc::Response, WebviewWindow};
use uuid::Uuid;

#[derive(Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Activation {
    pub(crate) id: Uuid,
    pub(crate) digest: String,
    pub(crate) revision: Uuid,
    pub(crate) frame_sha256: String,
}

const UNAVAILABLE: &str = "The library activation could not be verified.";

#[derive(Serialize)]
pub(crate) struct ActivationStatus {
    seal: Option<Activation>,
    required: bool,
    paused: bool,
}

#[tauri::command]
pub fn read_posix_activation(window: WebviewWindow) -> Result<ActivationStatus, &'static str> {
    if window.label() != "main" {
        return Err(UNAVAILABLE);
    }
    #[cfg(unix)]
    return Ok(ActivationStatus {
        seal: platform::read(window.app_handle()).map_err(|_| UNAVAILABLE)?,
        paused: {
            #[cfg(target_os = "linux")]
            {
                window
                    .app_handle()
                    .try_state::<crate::linux_appimage_migration::Paused>()
                    .is_some()
            }
            #[cfg(not(target_os = "linux"))]
            {
                false
            }
        },
        required: requires_seal() || {
            #[cfg(target_os = "linux")]
            {
                crate::linux_appimage_migration::is_appimage()
            }
            #[cfg(not(target_os = "linux"))]
            {
                false
            }
        },
    });
    #[cfg(not(unix))]
    Ok(ActivationStatus {
        seal: None,
        required: false,
        paused: false,
    })
}

#[tauri::command]
pub async fn read_posix_activation_frame(window: WebviewWindow) -> Result<Response, &'static str> {
    if window.label() != "main" {
        return Err(UNAVAILABLE);
    }
    #[cfg(unix)]
    return tauri::async_runtime::spawn_blocking(move || platform::read_frame(window.app_handle()))
        .await
        .map_err(|_| UNAVAILABLE)?
        .map(Response::new)
        .map_err(|_| UNAVAILABLE);
    #[cfg(not(unix))]
    Err(UNAVAILABLE)
}

#[cfg(unix)]
pub(crate) use platform::activate;

#[cfg(target_os = "linux")]
pub(crate) fn has_seal(root: &cap_std::fs::Dir) -> std::io::Result<bool> {
    Ok(platform::read_seal(root)?.is_some())
}

#[cfg(unix)]
pub(crate) fn requires_seal() -> bool {
    #[cfg(target_os = "macos")]
    return true;
    #[cfg(target_os = "linux")]
    return std::env::current_exe().is_ok_and(|exe| {
        exe == std::path::Path::new(crate::linux_debian_migration::INSTALLED_BINARY)
    });
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    false
}

#[cfg(unix)]
pub(crate) fn require_unsealed(app: &tauri::AppHandle) -> Result<(), &'static str> {
    if platform::read(app).map_err(|_| UNAVAILABLE)?.is_some() {
        return Err("The installer already activated this library.");
    }
    Ok(())
}
#[cfg(unix)]
use tauri::Manager;

#[cfg(unix)]
mod platform {
    use super::Activation;
    use crate::posix_destination::ProfileLease;
    use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
    use cap_std::fs::{Dir, File, MetadataExt, OpenOptions, OpenOptionsExt};
    use sha2::{Digest, Sha256};
    use std::{
        io::{self, Read, Write},
        mem::{size_of, MaybeUninit},
        os::fd::{AsRawFd, OwnedFd},
        time::{Duration, Instant},
    };
    use tauri::{AppHandle, Manager};
    use uuid::Uuid;

    const SEAL: &str = "electron-library-activation.json";
    const FRAME: &str = "electron-library-verification.json";
    const PREPARING: &str = ".electron-library-verification.pending";
    const MAX_SEAL: u64 = 512;
    const MAX_FRAME: u64 = 250 * 1024 * 1024;

    fn invalid() -> io::Error {
        io::ErrorKind::InvalidData.into()
    }

    fn is_hash(hash: &str) -> bool {
        hash.len() == 64
            && hash
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    }

    fn hash(bytes: &[u8]) -> String {
        Sha256::digest(bytes)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect()
    }

    fn private_file(root: &Dir, name: &str, maximum: u64) -> io::Result<File> {
        let file = root.open_with(
            name,
            OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NONBLOCK)
                .follow(FollowSymlinks::No),
        )?;
        let metadata = file.metadata()?;
        if !metadata.is_file()
            || metadata.uid() != unsafe { libc::geteuid() }
            || metadata.mode() & 0o077 != 0
            || metadata.len() > maximum
        {
            return Err(invalid());
        }
        Ok(file)
    }

    pub(super) fn read_seal(root: &Dir) -> io::Result<Option<Activation>> {
        let file = match private_file(root, SEAL, MAX_SEAL) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error),
        };
        let mut bytes = Vec::new();
        file.take(MAX_SEAL + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_SEAL {
            return Err(invalid());
        }
        let seal: Activation = serde_json::from_slice(&bytes).map_err(io::Error::other)?;
        if !is_hash(&seal.digest) || !is_hash(&seal.frame_sha256) {
            return Err(invalid());
        }
        Ok(Some(seal))
    }

    pub(super) fn read(app: &AppHandle) -> io::Result<Option<Activation>> {
        let Some(lease) = app.try_state::<ProfileLease>() else {
            return Ok(None);
        };
        read_seal(&lease.root)
    }

    pub(super) fn read_frame(app: &AppHandle) -> io::Result<Vec<u8>> {
        let lease = app.try_state::<ProfileLease>().ok_or_else(invalid)?;
        let root = &lease.root;
        let seal = read_seal(root)?.ok_or_else(invalid)?;
        let mut bytes = Vec::new();
        private_file(root, FRAME, MAX_FRAME)?
            .take(MAX_FRAME + 1)
            .read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_FRAME || hash(&bytes) != seal.frame_sha256 {
            return Err(invalid());
        }
        root.open(".")?.sync_all()?;
        Ok(bytes)
    }

    fn prepare(root: &Dir, bytes: &[u8]) -> io::Result<()> {
        // The destination lease excludes another receiver. An interrupted
        // write can leave only this one private scratch file.
        match private_file(root, PREPARING, MAX_FRAME) {
            Ok(stale) => {
                drop(stale);
                root.remove_file(PREPARING)?;
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => (),
            Err(error) => return Err(error),
        }
        let mut file = root.open_with(
            PREPARING,
            OpenOptions::new().write(true).create_new(true).mode(0o600),
        )?;
        let result = (|| {
            file.write_all(bytes)?;
            file.sync_all()?;
            root.rename(PREPARING, root, FRAME)?;
            root.open(".")?.sync_all()
        })();
        let _ = root.remove_file(PREPARING);
        result
    }

    fn check_unix_stream(fd: libc::c_int) -> io::Result<()> {
        let mut peer = MaybeUninit::<libc::sockaddr_storage>::zeroed();
        let mut peer_size = size_of::<libc::sockaddr_storage>() as libc::socklen_t;
        let mut socket_type: libc::c_int = 0;
        let mut type_size = size_of::<libc::c_int>() as libc::socklen_t;
        if unsafe { libc::getpeername(fd, peer.as_mut_ptr().cast(), &mut peer_size) } != 0
            || unsafe { peer.assume_init_ref() }.ss_family as libc::c_int != libc::AF_UNIX
            || unsafe {
                libc::getsockopt(
                    fd,
                    libc::SOL_SOCKET,
                    libc::SO_TYPE,
                    (&mut socket_type as *mut libc::c_int).cast(),
                    &mut type_size,
                )
            } != 0
            || socket_type != libc::SOCK_STREAM
        {
            return Err(invalid());
        }
        Ok(())
    }

    fn poll_until(fd: libc::c_int, events: libc::c_short, deadline: Instant) -> io::Result<()> {
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(io::ErrorKind::TimedOut.into());
            }
            let mut state = libc::pollfd {
                fd,
                events,
                revents: 0,
            };
            let count = unsafe { libc::poll(&mut state, 1, remaining.as_millis().max(1) as i32) };
            if count > 0 && state.revents & events != 0 {
                return Ok(());
            }
            if count == 0 {
                return Err(io::ErrorKind::TimedOut.into());
            }
            if count > 0 || io::Error::last_os_error().kind() != io::ErrorKind::Interrupted {
                return Err(invalid());
            }
        }
    }

    fn exchange(control: &OwnedFd, request: &[u8], expected: &[u8]) -> io::Result<()> {
        let fd = control.as_raw_fd();
        check_unix_stream(fd)?;
        let deadline = Instant::now() + Duration::from_secs(30);
        let mut pending = request;
        while !pending.is_empty() {
            poll_until(fd, libc::POLLOUT, deadline)?;
            let written = unsafe {
                libc::send(
                    fd,
                    pending.as_ptr().cast(),
                    pending.len(),
                    libc::MSG_DONTWAIT,
                )
            };
            if written <= 0 {
                let error = io::Error::last_os_error();
                if written < 0
                    && matches!(
                        error.kind(),
                        io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
                    )
                {
                    continue;
                }
                return Err(invalid());
            }
            pending = &pending[written as usize..];
        }
        let mut reply = [0; 256];
        let mut offset = 0;
        while offset < expected.len() {
            poll_until(fd, libc::POLLIN, deadline)?;
            let received = unsafe {
                libc::recv(
                    fd,
                    reply[offset..].as_mut_ptr().cast(),
                    reply.len() - offset,
                    libc::MSG_DONTWAIT,
                )
            };
            if received <= 0 {
                let error = io::Error::last_os_error();
                if received < 0
                    && matches!(
                        error.kind(),
                        io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
                    )
                {
                    continue;
                }
                return Err(invalid());
            }
            offset += received as usize;
            if !expected.starts_with(&reply[..offset]) {
                return Err(invalid());
            }
        }
        Ok(())
    }

    pub(crate) fn activate(
        app: &AppHandle,
        control: &OwnedFd,
        activation: Activation,
        challenge: Uuid,
        frame: &[u8],
    ) -> io::Result<()> {
        let lease = app.try_state::<ProfileLease>().ok_or_else(invalid)?;
        let root = &lease.root;
        if !is_hash(&activation.digest) || hash(frame) != activation.frame_sha256 {
            return Err(invalid());
        }
        if let Some(existing) = read_seal(root)? {
            if existing != activation {
                return Err(invalid());
            }
        } else {
            prepare(root, frame)?;
        }
        let directory = root.dir_metadata()?;
        let request = format!(
            "TAVERN_BORN_SEAL_SOURCE_V1 {challenge} {} {} {} {} {} {}\n",
            activation.frame_sha256,
            directory.dev(),
            directory.ino(),
            activation.id,
            activation.digest,
            activation.revision,
        );
        let receipt = format!(
            "TAVERN_BORN_SOURCE_SEALED_V1 {challenge} {}\n",
            activation.frame_sha256
        );
        // An owner can disappear after publishing. The exact durable record,
        // not the lifetime of that process or delivery of its ACK, admits activation.
        let reply = exchange(control, request.as_bytes(), receipt.as_bytes());
        if read_seal(root)?.as_ref() != Some(&activation) {
            reply?;
            return Err(invalid());
        }
        let saved = private_file(root, FRAME, MAX_FRAME)?;
        let mut saved = saved.take(MAX_FRAME + 1);
        let mut digest = Sha256::new();
        let mut buffer = [0; 64 * 1024];
        let mut size = 0;
        loop {
            let count = saved.read(&mut buffer)?;
            if count == 0 {
                break;
            }
            size += count;
            digest.update(&buffer[..count]);
        }
        if size != frame.len() || digest.finalize() != Sha256::digest(frame) {
            return Err(invalid());
        }
        root.open(".")?.sync_all()
    }
}
