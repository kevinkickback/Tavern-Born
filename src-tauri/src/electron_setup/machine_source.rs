//! Read the shared installation from the system registration. Profile lookup
//! and publisher writes belong to the callers and never provide the source path.

use super::{
    invalid, registration_values, LegacyInstallation, RegistryKey, Scope, HKEY_LOCAL_MACHINE,
    INSTALL_KEY, KEY_READ, TAURI_EXECUTABLE, UNINSTALLER, UNINSTALL_KEY,
};
use crate::{
    setup_launcher::verify_legacy_install_file,
    windows_acl::MachineProtection,
    windows_paths::{child_dir, open_checked_local_dir, wide},
    windows_source_snapshot::open_input,
};
use std::{io, os::windows::io::AsRawHandle, ptr::null_mut};
use windows_sys::Win32::{
    Foundation::ERROR_FILE_NOT_FOUND,
    Storage::FileSystem::FILE_SHARE_READ,
    System::Registry::{RegQueryValueExW, HKEY},
};

pub(super) fn read() -> io::Result<Option<LegacyInstallation>> {
    let install = open_machine_key(HKEY_LOCAL_MACHINE, INSTALL_KEY)?;
    let uninstall = open_machine_key(HKEY_LOCAL_MACHINE, UNINSTALL_KEY)?;
    let (install, uninstall) = match (install, uninstall) {
        (None, None) => return Ok(None),
        (Some(install), Some(uninstall)) => (install, uninstall),
        _ => return Err(invalid()),
    };
    let protection = MachineProtection::new()?;
    // The publisher's location comes only from the protected product key.
    // Windows can delegate writes to Uninstall entries. Treat the version and
    // command there as corroboration and verify the declared release from disk.
    protection.require_registry(install.0)?;
    let setup = registration_values(&install, &uninstall, &Scope::AllUsers)?;
    let directory = open_checked_local_dir(&setup.directory, |dir, volume_root| {
        protection.require_file(dir.as_raw_handle(), volume_root)
    })?;
    let resources = child_dir(&directory, "resources")?.ok_or_else(invalid)?;
    protection.require_file(resources.as_raw_handle(), false)?;
    let executable = open_input(&directory, TAURI_EXECUTABLE, FILE_SHARE_READ)?;
    let legacy_uninstaller = open_input(&directory, UNINSTALLER, FILE_SHARE_READ)?;
    let renderer = open_input(&resources, "app.asar", FILE_SHARE_READ)?;
    if legacy_uninstaller.metadata()?.len() == 0 {
        return Err(invalid());
    }
    for file in [&executable, &legacy_uninstaller, &renderer] {
        protection.require_file(file.as_raw_handle(), false)?;
    }
    verify_legacy_install_file(&setup.version, TAURI_EXECUTABLE, &executable)?;
    verify_legacy_install_file(&setup.version, "resources/app.asar", &renderer)?;
    Ok(Some(setup))
}

pub(super) fn open_machine_key(root: HKEY, path: &str) -> io::Result<Option<RegistryKey>> {
    let mut parent: Option<RegistryKey> = None;
    let link_name = wide("SymbolicLinkValue");
    for segment in path.split('\\') {
        let Some(key) =
            RegistryKey::open(parent.as_ref().map_or(root, |key| key.0), segment, KEY_READ)?
        else {
            return Ok(None);
        };
        // Opening one component without following its link prevents a link in
        // a middle segment from sending the lookup into a different registry tree.
        let status = unsafe {
            RegQueryValueExW(
                key.0,
                link_name.as_ptr(),
                null_mut(),
                null_mut(),
                null_mut(),
                null_mut(),
            )
        };
        if status != ERROR_FILE_NOT_FOUND {
            return Err(invalid());
        }
        parent = Some(key);
    }
    Ok(parent)
}
