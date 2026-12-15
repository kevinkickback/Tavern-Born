use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};

pub(crate) const RETAIN_SOURCE_FLAG: &str = "--retain-electron-source-fd";

pub(crate) fn retain_source_control() -> Result<OwnedFd, &'static str> {
    // The installer gives the receiver the write end held by the Electron
    // profile lock owner. The receiver owns it through terminal exit.
    let fd = 3;
    #[cfg(target_os = "linux")]
    let fd = crate::linux_appimage_migration::source_descriptor().unwrap_or(fd);
    let mut metadata = std::mem::MaybeUninit::<libc::stat>::uninit();
    if unsafe { libc::fstat(fd, metadata.as_mut_ptr()) } != 0 {
        return Err("The installer did not provide the Electron source control descriptor.");
    }
    let file_type = unsafe { metadata.assume_init() }.st_mode & libc::S_IFMT;
    if !matches!(file_type, libc::S_IFSOCK | libc::S_IFIFO) {
        return Err("The Electron source control descriptor is not a pipe or socket.");
    }
    if unsafe { libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) } != 0 {
        return Err("The receiver could not retain the Electron source control descriptor.");
    }
    let control = unsafe { OwnedFd::from_raw_fd(fd) };
    require_held_source(&control)?;
    Ok(control)
}

pub(crate) fn require_held_source(control: &OwnedFd) -> Result<(), &'static str> {
    let mut poll = libc::pollfd {
        fd: control.as_raw_fd(),
        // The control peer sends no data. Readability on a socket detects EOF
        // even on platforms that do not report it as a separate hangup.
        events: libc::POLLIN,
        revents: 0,
    };
    if unsafe { libc::poll(&mut poll, 1, 0) } != 0 {
        let message = "The Electron source lock is no longer available.";
        eprintln!("{message}");
        return Err(message);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::require_held_source;
    use std::os::unix::net::UnixStream;

    #[test]
    fn rejects_an_inherited_socket_whose_source_has_exited() {
        let (control, source) = UnixStream::pair().unwrap();
        let control = control.into();
        assert!(require_held_source(&control).is_ok());
        drop(source);
        assert!(require_held_source(&control).is_err());
    }
}
