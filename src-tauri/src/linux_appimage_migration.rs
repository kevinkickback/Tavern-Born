use std::{
    io,
    process::{Command, Stdio},
};
use tauri::{
    utils::{config::BundleType, platform::bundle_type},
    AppHandle, Manager,
};

pub(crate) struct EmptyLegacyProfile;
pub(crate) struct Paused;

pub(crate) const SOURCE_FD: &str = "TAVERN_BORN_APPIMAGE_SOURCE_FD";

pub(crate) fn is_appimage() -> bool {
    bundle_type() == Some(BundleType::AppImage)
}

pub(crate) fn before_open(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    if !is_appimage()
        || tauri::is_dev()
        || std::env::args_os().len() != 1
        || app.config().identifier != crate::APP_IDENTIFIER
    {
        return Ok(());
    }
    let uid = unsafe { libc::getuid() };
    if uid == 0 || uid != unsafe { libc::geteuid() } {
        return Ok(());
    }

    let executable = std::env::current_exe()?;
    let bin = executable
        .parent()
        .ok_or("The AppImage executable directory is missing.")?;
    let reader = bin.join("../lib/tavern-born/appimage-migration");
    let config = app.path().config_dir()?;
    let destination = app.path().app_local_data_dir()?;
    let status = Command::new(reader.join("python/bin/python3"))
        .arg("-I")
        .arg("-B")
        .arg(reader.join("migrate.py"))
        .arg(executable)
        .arg(config)
        .arg(destination)
        .env_remove(SOURCE_FD)
        // WebKit automation belongs to the ordinary visible desktop window.
        // Terminal verification windows close as soon as their receipt is saved.
        .env_remove("TAURI_WEBVIEW_AUTOMATION")
        .stdin(Stdio::null())
        .status()?;
    match status.code() {
        Some(0) => Ok(()),
        Some(10) => {
            app.manage(EmptyLegacyProfile);
            Ok(())
        }
        Some(75) => Err(io::Error::from(io::ErrorKind::WouldBlock).into()),
        _ => Err(
            "Close the old Tavern Born and reopen the AppImage to retry the save transfer.".into(),
        ),
    }
}

pub(crate) fn source_descriptor() -> Option<libc::c_int> {
    let installed_debian = std::env::current_exe().is_ok_and(|exe| {
        exe == std::path::Path::new(crate::linux_debian_migration::INSTALLED_BINARY)
    });
    if !installed_debian && !is_appimage() {
        return None;
    }
    std::env::var(SOURCE_FD)
        .ok()?
        .parse()
        .ok()
        .filter(|fd| *fd >= 3)
}
