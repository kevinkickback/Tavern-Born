use std::{
    fs,
    io::{self, Write},
    os::{
        fd::{AsRawFd, FromRawFd, OwnedFd},
        unix::{fs::FileTypeExt, process::CommandExt},
    },
    path::Path,
    process::Command,
    time::{Duration, Instant},
};

use crate::linux_debian_migration::INSTALLED_BINARY;

const LEGACY_BINARY: &str = "/opt/Tavern-Born/tavern-born";

/// Match Electron's Linux restart request while using only the installed Tauri entry.
pub(crate) fn relaunch_from_electron() -> io::Result<()> {
    let mut arguments = std::env::args_os().skip(1);
    if !arguments
        .next()
        .is_some_and(|arg| arg == "--type=relauncher")
    {
        return Ok(());
    }
    const SYNC_FD: libc::c_int = 3;
    let valid_request = arguments.next().is_some_and(|arg| arg == "--no-sandbox")
        && arguments.next().is_some_and(|arg| arg == "---")
        && arguments.next().is_some_and(|arg| {
            arg == LEGACY_BINARY || arg == INSTALLED_BINARY || arg == "tavern-born"
        });
    if !valid_request
        || unsafe { libc::getuid() } == 0
        || std::env::current_exe()? != Path::new(INSTALLED_BINARY)
        || !fs::metadata("/proc/self/fd/3")?.file_type().is_fifo()
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }

    // Electron waits for a NUL on fd 3 before exiting. Keep a pidfd before
    // acknowledging so PID reuse cannot redirect the wait or start early.
    let parent = unsafe { libc::getppid() };
    if parent <= 1 {
        return Err(io::ErrorKind::NotConnected.into());
    }
    let pidfd = unsafe { libc::syscall(libc::SYS_pidfd_open, parent, 0) };
    if pidfd < 0 {
        return Err(io::Error::last_os_error());
    }
    let pidfd = unsafe { OwnedFd::from_raw_fd(pidfd as libc::c_int) };
    if unsafe { libc::getppid() } != parent {
        return Err(io::ErrorKind::NotConnected.into());
    }
    let mut sync = unsafe { fs::File::from_raw_fd(SYNC_FD) };
    sync.write_all(b"\0")?;
    drop(sync);

    let mut poll = libc::pollfd {
        fd: pidfd.as_raw_fd(),
        events: libc::POLLIN,
        revents: 0,
    };
    let deadline = Instant::now() + Duration::from_secs(180);
    loop {
        let remaining = deadline
            .saturating_duration_since(Instant::now())
            .as_millis() as i32;
        let result = unsafe { libc::poll(&mut poll, 1, remaining) };
        if result > 0 && poll.revents & (libc::POLLIN | libc::POLLHUP) != 0 {
            return Err(Command::new(INSTALLED_BINARY).exec());
        }
        if result >= 0 {
            return Err(io::ErrorKind::TimedOut.into());
        }
        let error = io::Error::last_os_error();
        if error.kind() != io::ErrorKind::Interrupted {
            return Err(error);
        }
    }
}
