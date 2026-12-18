use super::{invalid, open_shared_file, payload_acl, reservation, InstalledApp, EXECUTABLE};
use crate::{
    electron_setup::{
        electron_install_version, hide_electron_uninstaller, is_machine_native_install,
        native_registration, record_machine_profile_install, recovery_location,
        retire_electron_registration, staging_location, Scope,
    },
    setup_preparation::sha256_file,
    windows_acl::MachineProtection,
    windows_paths::{child_dir, metadata, open_checked_local_dir, open_local_dir, wide},
};
use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, File, MetadataExt, OpenOptions, OpenOptionsExt};
use serde::{Deserialize, Serialize};
use sha2::Digest;
use std::{
    collections::BTreeMap,
    io::{self, Read, Seek, SeekFrom, Write},
    mem::offset_of,
    os::windows::io::AsRawHandle,
    path::{Path, PathBuf},
};
use tauri::utils::{config::BundleType, platform::bundle_type};
use windows_sys::Win32::{
    Foundation::{ERROR_UNABLE_TO_MOVE_REPLACEMENT_2, GENERIC_READ},
    Storage::FileSystem::{
        FileDispositionInfo, FileRenameInfo, GetFileInformationByHandle, MoveFileExW, ReplaceFileW,
        SetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, DELETE,
        FILE_ATTRIBUTE_REPARSE_POINT, FILE_DISPOSITION_INFO, FILE_RENAME_INFO, FILE_SHARE_READ,
        MOVEFILE_WRITE_THROUGH,
    },
};

const UNINSTALLER: &str = "uninstall.exe";
const JOURNAL: &str = "journal.json";
const DISPLACED: &str = "previous-executable.exe";
const REGISTERED: &str = "registered";
const COMPLETE: &str = "complete";
const MAX_JOURNAL_BYTES: u64 = 16 * 1024;
const RELEASE_FILES: &str = include_str!("electron-release-files.json");
type Inventory = BTreeMap<String, FileIdentity>;

mod successor;

#[derive(Clone, PartialEq, Eq, Deserialize, Serialize)]
struct FileIdentity(u64, String);

impl FileIdentity {
    fn read(file: &File) -> io::Result<Self> {
        let mut reader = file;
        reader.seek(SeekFrom::Start(0))?;
        Ok(Self(file.metadata()?.len(), sha256_file(reader)?))
    }

    fn matches(&self, file: &File) -> io::Result<bool> {
        Ok(file.metadata()?.len() == self.0 && Self::read(file)? == *self)
    }

    fn require(&self, directory: &Dir, name: &str) -> io::Result<()> {
        if !self.matches(&open_shared_file(directory, name)?)? {
            return Err(invalid());
        }
        Ok(())
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
struct DirectoryIdentity(u32, u32, u32);

impl DirectoryIdentity {
    fn read(directory: &Dir) -> io::Result<Self> {
        let mut identity = BY_HANDLE_FILE_INFORMATION::default();
        if unsafe { GetFileInformationByHandle(directory.as_raw_handle(), &mut identity) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(Self(
            identity.dwVolumeSerialNumber,
            identity.nFileIndexHigh,
            identity.nFileIndexLow,
        ))
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Journal {
    original: PathBuf,
    directory: DirectoryIdentity,
    electron_version: String,
    native_version: String,
    executable: FileIdentity,
    uninstaller: FileIdentity,
    rollback: uuid::Uuid,
    ownership: String,
}

pub(super) struct Publication {
    scope: Scope,
    original: PathBuf,
    directory: Dir,
    backup_path: PathBuf,
    backup: Dir,
    _lock: File,
}

impl Publication {
    pub(super) fn resume_machine(
        original: &Path,
        version: &str,
        expected_digest: &str,
    ) -> io::Result<bool> {
        let scope = Scope::AllUsers;
        scope.require_writer()?;
        let Some(publication) = Self::open(scope, original, false)? else {
            return Ok(false);
        };
        let Some(journal) = publication.journal()? else {
            return Ok(false);
        };
        publication.check_journal(&journal, version)?;
        if journal.executable.1 != expected_digest {
            return Err(invalid());
        }
        let inventory = inventory(&journal.electron_version)?;
        if metadata(&publication.directory, EXECUTABLE)?.is_none() {
            if publication.has_marker(REGISTERED)? {
                return Err(invalid());
            }
            let rollback = child_dir(&publication.backup, "electron")?.ok_or_else(invalid)?;
            require_verified_file(scope, &inventory[EXECUTABLE], &rollback, EXECUTABLE)?;
            require_verified_file(
                scope,
                &inventory[EXECUTABLE],
                &publication.backup,
                DISPLACED,
            )?;
            restore_displaced(&publication.backup, original, &inventory[EXECUTABLE])?;
            hide_electron_uninstaller(
                scope,
                original,
                &journal.electron_version,
                journal.rollback,
                false,
            )?;
            return Ok(false);
        }
        let image = open_verified_file(scope, &publication.directory, EXECUTABLE)?;
        if inventory[EXECUTABLE].matches(&image)? {
            return Ok(false);
        }
        if !journal.executable.matches(&image)? {
            return Err(invalid());
        }
        if !publication.has_marker(COMPLETE)? {
            publication.finish(&journal, &inventory, version)?;
        }
        Ok(true)
    }

    pub(super) fn stage_machine_installer(
        &self,
        bytes: &[u8],
        receiver: &File,
        receiver_sha256: &str,
    ) -> io::Result<(PathBuf, File, File)> {
        const SETUP: &str = "shared-setup-thin.exe";
        const RECEIVER: &str = "shared-receiver.exe";
        if self.scope != Scope::AllUsers || bytes.is_empty() {
            return Err(invalid());
        }
        if metadata(&self.backup, SETUP)?.is_none() {
            self.save(SETUP, bytes)?;
        }
        let image = open_verified_file(self.scope, &self.backup, SETUP)?;
        let expected = FileIdentity(
            bytes.len() as u64,
            super::hex_digest(&sha2::Sha256::digest(bytes)),
        );
        if !expected.matches(&image)? {
            return Err(invalid());
        }
        let identity = FileIdentity(receiver.metadata()?.len(), receiver_sha256.to_owned());
        save_copy(
            self.scope,
            receiver,
            &identity,
            &self.backup,
            &self.backup_path,
            RECEIVER,
        )?;
        let payload = open_verified_file(self.scope, &self.backup, RECEIVER)?;
        if !identity.matches(&payload)? {
            return Err(invalid());
        }
        Ok((self.backup_path.join(SETUP), image, payload))
    }

    pub(super) fn prepare(
        scope: Scope,
        directory: &Path,
        native_version: &str,
    ) -> io::Result<Self> {
        scope.require_writer()?;
        let electron_version = electron_install_version(scope, directory)?;
        let publication = Self::open(scope, directory, true)?.ok_or_else(invalid)?;
        let inventory = inventory(&electron_version)?;
        require_verified_file(
            scope,
            &inventory[EXECUTABLE],
            &publication.directory,
            EXECUTABLE,
        )?;
        if let Some(journal) = publication.journal()? {
            publication.check_journal(&journal, native_version)?;
            if journal.electron_version != electron_version {
                return Err(invalid());
            }
            if metadata(&publication.directory, UNINSTALLER)?.is_some() {
                require_verified_file(
                    scope,
                    &journal.uninstaller,
                    &publication.directory,
                    UNINSTALLER,
                )?;
            }
        } else if metadata(&publication.directory, UNINSTALLER)?.is_some() {
            return Err(io::ErrorKind::AlreadyExists.into());
        }
        Ok(publication)
    }

    // The caller verifies the library commit or guards the absence of legacy data.
    pub(super) fn publish(
        self,
        version: &str,
        ownership: &[u8],
        staged: InstalledApp,
        require_source: impl FnOnce() -> io::Result<()>,
    ) -> io::Result<InstalledApp> {
        let shadow = staging_location(&self.original)?;
        if staged.executable != shadow.join(EXECUTABLE) {
            return Err(invalid());
        }
        native_registration(self.scope, &self.original, &shadow, version, false)?;
        let electron_version = electron_install_version(self.scope, &self.original)?;
        let ownership = std::str::from_utf8(ownership).map_err(|_| invalid())?;
        let uninstall = open_verified_file(self.scope, &staged._directory, UNINSTALLER)?;
        require_file_protection(self.scope, &staged._binary)?;
        let executable = FileIdentity::read(&staged._binary)?;
        let uninstaller = FileIdentity::read(&uninstall)?;
        let journal = match self.journal()? {
            Some(journal) => {
                self.check_journal(&journal, version)?;
                if journal.electron_version != electron_version
                    || journal.executable != executable
                    || journal.uninstaller != uninstaller
                    || journal.ownership != ownership
                {
                    return Err(invalid());
                }
                journal
            }
            None => {
                let journal = Journal {
                    original: self.original.clone(),
                    directory: DirectoryIdentity::read(&self.directory)?,
                    electron_version,
                    native_version: version.to_owned(),
                    executable,
                    uninstaller,
                    rollback: uuid::Uuid::new_v4(),
                    ownership: ownership.to_owned(),
                };
                let bytes = serde_json::to_vec(&journal).map_err(|_| invalid())?;
                self.save(JOURNAL, &bytes)?;
                journal
            }
        };

        let inventory = inventory(&journal.electron_version)?;
        let rollback = private_child(self.scope, &self.backup, "electron")?;
        let old = open_verified_file(self.scope, &self.directory, EXECUTABLE)?;
        save_copy(
            self.scope,
            &old,
            &inventory[EXECUTABLE],
            &rollback,
            &self.backup_path.join("electron"),
            EXECUTABLE,
        )?;

        // Keep the old executable at the same path until both backup and native uninstaller exist.
        if metadata(&self.directory, UNINSTALLER)?.is_none() {
            self.check_directory(&journal)?;
            self.publish_uninstaller(&uninstall, &journal.uninstaller)?;
        }
        require_verified_file(
            self.scope,
            &journal.uninstaller,
            &self.directory,
            UNINSTALLER,
        )?;
        retire_electron_registration(
            self.scope,
            &journal.original,
            &journal.electron_version,
            journal.rollback,
            false,
        )?;
        write_staged(
            self.scope,
            &self.backup,
            |file| copy_into(&staged._binary, &journal.executable, file),
            |stage| {
                self.check_directory(&journal)?;
                if !inventory[EXECUTABLE].matches(&old)? {
                    return Err(invalid());
                }
                hide_electron_uninstaller(
                    self.scope,
                    &journal.original,
                    &journal.electron_version,
                    journal.rollback,
                    true,
                )?;
                let swapped = require_source().and_then(|()| {
                    drop(old);
                    replace_executable(
                        &self.backup_path.join(stage),
                        &self.original.join(EXECUTABLE),
                        &self.backup_path.join(DISPLACED),
                    )
                });
                if let Err(error) = swapped {
                    if error.raw_os_error() == Some(ERROR_UNABLE_TO_MOVE_REPLACEMENT_2 as i32) {
                        // This error can leave the original name vacant. Use
                        // the same verified recovery as an interrupted launch.
                        self.check_directory(&journal)?;
                        restore_displaced(&self.backup, &self.original, &inventory[EXECUTABLE])?;
                    }
                    if require_verified_file(
                        self.scope,
                        &inventory[EXECUTABLE],
                        &self.directory,
                        EXECUTABLE,
                    )
                    .is_ok()
                    {
                        hide_electron_uninstaller(
                            self.scope,
                            &journal.original,
                            &journal.electron_version,
                            journal.rollback,
                            false,
                        )?;
                    }
                    return Err(error);
                }
                // Retain any concurrent replacement without publishing the
                // native registration or retiring the Electron installation.
                require_verified_file(self.scope, &inventory[EXECUTABLE], &self.backup, DISPLACED)
            },
        )?;

        drop(uninstall);
        drop(staged);
        // At this point the shortcut opens the new executable. An interruption here
        // is recovered on its next launch using the already durable journal.
        let binary = open_verified_file(self.scope, &self.directory, EXECUTABLE)?;
        if !journal.executable.matches(&binary)? {
            return Err(invalid());
        }
        if let Err(error) = self.finish(&journal, &inventory, version) {
            if self.scope == Scope::AllUsers {
                return Err(error);
            }
            eprintln!("Tavern Born installation cleanup will retry on next launch: {error}");
        }
        Ok(InstalledApp {
            executable: self.original.join(EXECUTABLE),
            _directory: self.directory,
            _binary: binary,
        })
    }

    fn open(scope: Scope, original: &Path, create: bool) -> io::Result<Option<Self>> {
        let directory = open_directory(scope, original)?;
        let DirectoryIdentity(volume, high, low) = DirectoryIdentity::read(&directory)?;
        let prefix = match scope {
            Scope::CurrentUser => ".tavern-born-electron-rollback",
            Scope::AllUsers => ".tavern-born-shared-electron-rollback",
        };
        let name = format!("{prefix}-{volume:08x}-{high:08x}{low:08x}");
        let parent = original.parent().ok_or_else(invalid)?;
        let parent_dir = match open_directory(scope, parent) {
            Ok(parent) => parent,
            Err(_) if !create && parent.parent().is_none() => return Ok(None),
            Err(error) => return Err(error),
        };
        let Some(backup) = (if create {
            Some(private_child(scope, &parent_dir, &name)?)
        } else {
            child_dir(&parent_dir, &name)?
        }) else {
            return Ok(None);
        };
        require_protection(scope, &directory)?;
        require_protection(scope, &backup)?;
        let lock = backup.open_with(
            "publication.lock",
            OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .share_mode(0)
                .follow(FollowSymlinks::No),
        )?;
        let info = lock.metadata()?;
        if !info.is_file() || info.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err(invalid());
        }
        require_file_protection(scope, &lock)?;
        Ok(Some(Self {
            scope,
            original: original.to_owned(),
            directory,
            backup_path: parent.join(name),
            backup,
            _lock: lock,
        }))
    }

    fn journal(&self) -> io::Result<Option<Journal>> {
        if metadata(&self.backup, JOURNAL)?.is_none() {
            return Ok(None);
        }
        let mut bytes = Vec::new();
        open_verified_file(self.scope, &self.backup, JOURNAL)?
            .take(MAX_JOURNAL_BYTES + 1)
            .read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_JOURNAL_BYTES {
            return Err(invalid());
        }
        serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|_| invalid())
    }

    fn check_directory(&self, journal: &Journal) -> io::Result<()> {
        if DirectoryIdentity::read(&open_directory(self.scope, &journal.original)?)?
            != journal.directory
            || DirectoryIdentity::read(&self.directory)? != journal.directory
            || DirectoryIdentity::read(&open_directory(self.scope, &self.backup_path)?)?
                != DirectoryIdentity::read(&self.backup)?
        {
            return Err(invalid());
        }
        Ok(())
    }

    fn check_journal(&self, journal: &Journal, version: &str) -> io::Result<()> {
        if version != journal.native_version {
            return Err(invalid());
        }
        self.check_directory(journal)
    }

    fn finish(&self, journal: &Journal, inventory: &Inventory, version: &str) -> io::Result<()> {
        self.check_directory(journal)?;
        let shadow = staging_location(&journal.original)?;
        let rollback = private_child(self.scope, &self.backup, "electron")?;
        let rollback_path = self.backup_path.join("electron");
        require_verified_file(self.scope, &inventory[EXECUTABLE], &rollback, EXECUTABLE)?;
        if !self.has_marker(REGISTERED)? {
            self.check_journal(journal, version)?;
            require_verified_file(self.scope, &journal.executable, &self.directory, EXECUTABLE)?;
            require_verified_file(
                self.scope,
                &journal.uninstaller,
                &self.directory,
                UNINSTALLER,
            )?;
            // A concurrent replacement between the check and the switch is
            // retained here even if the installer stopped before restoring it.
            let displaced = open_verified_file(self.scope, &self.backup, DISPLACED)?;
            if !inventory[EXECUTABLE].matches(&displaced)? {
                return Err(invalid());
            }
            native_registration(
                self.scope,
                &journal.original,
                &shadow,
                &journal.native_version,
                true,
            )?;
            if self.scope == Scope::AllUsers {
                record_machine_profile_install(
                    &journal.original,
                    &journal.native_version,
                    &journal.executable.1,
                )?;
            }
            self.save(REGISTERED, b"1\n")?;
        }
        retire_electron_registration(
            self.scope,
            &journal.original,
            &journal.electron_version,
            journal.rollback,
            true,
        )?;
        for (relative, identity) in inventory {
            if relative != EXECUTABLE {
                archive_verified_file(
                    self.scope,
                    &self.directory,
                    &rollback,
                    &rollback_path,
                    relative,
                    identity,
                )?;
            }
        }
        if metadata(&self.backup, DISPLACED)?.is_some() {
            let displaced = open_for_cleanup(&self.backup, DISPLACED)?;
            if inventory[EXECUTABLE].matches(&displaced)? {
                mark_for_deletion(&displaced)?;
            }
        }
        self.save(COMPLETE, b"1\n")?;

        // Only the files from the unchanged private reservation may be retired.
        // The new install and its backup are already independent of this scratch directory.
        if let Ok(reserved) = reservation::reopen(self.scope, &shadow, journal.ownership.as_bytes())
        {
            for (name, identity) in [
                (EXECUTABLE, &journal.executable),
                (UNINSTALLER, &journal.uninstaller),
            ] {
                if let Ok(file) = open_for_cleanup(&reserved, name) {
                    if identity.matches(&file).unwrap_or(false) {
                        let _ = mark_for_deletion(&file);
                    }
                }
            }
            if metadata(&reserved, EXECUTABLE).is_ok_and(|value| value.is_none())
                && metadata(&reserved, UNINSTALLER).is_ok_and(|value| value.is_none())
            {
                let _ = reserved.remove_file(reservation::MARKER);
                let _ = reserved.remove_open_dir();
            }
        }
        Ok(())
    }

    fn save(&self, name: &str, bytes: &[u8]) -> io::Result<()> {
        write_staged(
            self.scope,
            &self.backup,
            |file| file.write_all(bytes),
            |stage| rename(&self.backup_path.join(stage), &self.backup_path.join(name)),
        )
    }

    fn has_marker(&self, name: &str) -> io::Result<bool> {
        if metadata(&self.backup, name)?.is_none() {
            return Ok(false);
        }
        if self.scope == Scope::AllUsers {
            let mut bytes = Vec::new();
            open_verified_file(self.scope, &self.backup, name)?
                .take(3)
                .read_to_end(&mut bytes)?;
            if bytes != b"1\n" {
                return Err(invalid());
            }
        }
        Ok(true)
    }

    fn publish_uninstaller(&self, file: &File, identity: &FileIdentity) -> io::Result<()> {
        write_staged(
            self.scope,
            &self.backup,
            |staged| copy_into(file, identity, staged),
            |stage| {
                rename(
                    &self.backup_path.join(stage),
                    &self.original.join(UNINSTALLER),
                )
            },
        )
    }
}

pub(super) fn resume(version: &str) -> io::Result<()> {
    let Some(publication) = running_publication()? else {
        return Ok(());
    };
    if publication.has_marker(COMPLETE)? {
        return Ok(());
    }
    if let Some(journal) = publication.journal()? {
        publication.finish(&journal, &inventory(&journal.electron_version)?, version)?;
    }
    Ok(())
}

pub(super) fn registration_pending() -> io::Result<bool> {
    let Some(publication) = running_publication()? else {
        return Ok(false);
    };
    Ok(metadata(&publication.backup, JOURNAL)?.is_some()
        && metadata(&publication.backup, REGISTERED)?.is_none())
}

pub(super) fn recover_missing_executable(
    version: &str,
    require_payload: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    let Some((directory, electron_version)) = recovery_location()? else {
        return Ok(());
    };
    let installed = open_local_dir(&directory)?;
    if metadata(&installed, EXECUTABLE)?.is_some() {
        return Ok(());
    }
    require_payload()?;
    let publication =
        Publication::open(Scope::CurrentUser, &directory, false)?.ok_or_else(invalid)?;
    let journal = publication.journal()?.ok_or_else(invalid)?;
    publication.check_journal(&journal, version)?;
    if journal.electron_version != electron_version
        || metadata(&publication.backup, REGISTERED)?.is_some()
    {
        return Err(invalid());
    }
    let rollback = child_dir(&publication.backup, "electron")?.ok_or_else(invalid)?;
    let inventory = inventory(&electron_version)?;
    inventory[EXECUTABLE].require(&rollback, EXECUTABLE)?;
    journal.uninstaller.require(&installed, UNINSTALLER)?;
    publication.check_directory(&journal)?;
    restore_displaced(&publication.backup, &directory, &inventory[EXECUTABLE])?;
    hide_electron_uninstaller(
        Scope::CurrentUser,
        &journal.original,
        &electron_version,
        journal.rollback,
        false,
    )
}

fn restore_displaced(backup: &Dir, installed: &Path, expected: &FileIdentity) -> io::Result<()> {
    let displaced = open_for_cleanup(backup, DISPLACED)?;
    if !expected.matches(&displaced)? {
        return Err(invalid());
    }
    // A handle-based rename preserves the verified file's identity and refuses
    // to overwrite an executable that appeared after recovery began.
    let name = wide(installed.join(EXECUTABLE));
    let byte_len = size_of_val(name.as_slice());
    let buffer_len = offset_of!(FILE_RENAME_INFO, FileName) + byte_len;
    let mut buffer = vec![0usize; buffer_len.div_ceil(size_of::<usize>())];
    let rename = buffer.as_mut_ptr().cast::<FILE_RENAME_INFO>();
    if unsafe {
        // The aligned zeroed header requests no replacement and an absolute
        // path. The allocated tail includes the entire UTF-16 name.
        (*rename).FileNameLength = (byte_len - size_of::<u16>()) as u32;
        std::ptr::copy_nonoverlapping(
            name.as_ptr(),
            (&raw mut (*rename).FileName).cast::<u16>(),
            name.len(),
        );
        SetFileInformationByHandle(
            displaced.as_raw_handle(),
            FileRenameInfo,
            rename.cast(),
            buffer_len as u32,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn running_publication() -> io::Result<Option<Publication>> {
    if bundle_type() != Some(BundleType::Nsis) {
        return Ok(None);
    }
    let executable = std::env::current_exe()?;
    if !executable
        .file_name()
        .is_some_and(|name| name.eq_ignore_ascii_case(EXECUTABLE))
        || is_machine_native_install(&executable)
    {
        return Ok(None);
    }
    let path = executable.parent().ok_or_else(invalid)?;
    Publication::open(Scope::CurrentUser, path, false)
}

fn inventory(version: &str) -> io::Result<Inventory> {
    let mut releases: BTreeMap<String, Inventory> =
        serde_json::from_str(RELEASE_FILES).map_err(|_| invalid())?;
    let files = releases.remove(version).ok_or_else(invalid)?;
    if !files.contains_key(EXECUTABLE) {
        return Err(invalid());
    }
    Ok(files)
}

pub(crate) fn verify_legacy_install_file(
    version: &str,
    relative: &str,
    file: &File,
) -> io::Result<()> {
    if !inventory(version)?
        .get(relative)
        .ok_or_else(invalid)?
        .matches(file)?
    {
        return Err(invalid());
    }
    Ok(())
}

pub(super) fn open_directory(scope: Scope, path: &Path) -> io::Result<Dir> {
    match scope {
        Scope::CurrentUser => open_local_dir(path),
        Scope::AllUsers => {
            let protection = MachineProtection::new()?;
            open_checked_local_dir(path, |directory, volume_root| {
                protection.require_file(directory.as_raw_handle(), volume_root)
            })
        }
    }
}

pub(super) fn require_protection(scope: Scope, directory: &Dir) -> io::Result<()> {
    match scope {
        Scope::CurrentUser => payload_acl::require_private(directory),
        Scope::AllUsers => MachineProtection::new()?.require_output_directory(directory),
    }
}

fn private_child(scope: Scope, parent: &Dir, name: &str) -> io::Result<Dir> {
    if scope == Scope::AllUsers {
        require_protection(scope, parent)?;
    }
    match parent.create_dir(name) {
        Ok(()) => (),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => (),
        Err(error) => return Err(error),
    }
    let directory = child_dir(parent, name)?.ok_or_else(invalid)?;
    require_protection(scope, &directory)?;
    Ok(directory)
}

fn write_staged(
    scope: Scope,
    directory: &Dir,
    write: impl FnOnce(&mut File) -> io::Result<()>,
    publish: impl FnOnce(&str) -> io::Result<()>,
) -> io::Result<()> {
    let name = format!(".part-{}", uuid::Uuid::new_v4());
    let mut file = directory.open_with(
        &name,
        OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .share_mode(0),
    )?;
    let result = require_file_protection(scope, &file)
        .and_then(|_| write(&mut file))
        .and_then(|_| file.sync_all());
    drop(file);
    let result = result.and_then(|_| publish(&name));
    if result.is_err() {
        let _ = directory.remove_file(name);
    }
    result
}

pub(super) fn require_file_protection(scope: Scope, file: &File) -> io::Result<()> {
    if scope == Scope::AllUsers {
        MachineProtection::new()?.require_file(file.as_raw_handle(), false)?;
    }
    Ok(())
}

pub(super) fn open_verified_file(
    scope: Scope,
    directory: &Dir,
    name: impl AsRef<Path>,
) -> io::Result<File> {
    let file = open_shared_file(directory, name)?;
    require_file_protection(scope, &file)?;
    Ok(file)
}

fn require_verified_file(
    scope: Scope,
    identity: &FileIdentity,
    directory: &Dir,
    name: &str,
) -> io::Result<()> {
    if !identity.matches(&open_verified_file(scope, directory, name)?)? {
        return Err(invalid());
    }
    Ok(())
}

fn copy_into(mut source: &File, identity: &FileIdentity, backup: &mut File) -> io::Result<()> {
    source.seek(SeekFrom::Start(0))?;
    if io::copy(&mut source, backup)? != identity.0 || !identity.matches(backup)? {
        return Err(invalid());
    }
    Ok(())
}

fn save_copy(
    scope: Scope,
    source: &File,
    identity: &FileIdentity,
    backup: &Dir,
    backup_path: &Path,
    name: &str,
) -> io::Result<()> {
    if metadata(backup, name)?.is_none() {
        write_staged(
            scope,
            backup,
            |file| copy_into(source, identity, file),
            |stage| {
                if DirectoryIdentity::read(&open_directory(scope, backup_path)?)?
                    != DirectoryIdentity::read(backup)?
                {
                    return Err(invalid());
                }
                rename(&backup_path.join(stage), &backup_path.join(name))
            },
        )?;
    }
    require_verified_file(scope, identity, backup, name)
}

pub(crate) fn rename(source: &Path, destination: &Path) -> io::Result<()> {
    if unsafe {
        MoveFileExW(
            wide(source).as_ptr(),
            wide(destination).as_ptr(),
            MOVEFILE_WRITE_THROUGH,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn replace_executable(staged: &Path, original: &Path, displaced: &Path) -> io::Result<()> {
    match std::fs::symlink_metadata(displaced) {
        Ok(_) => return Err(io::ErrorKind::AlreadyExists.into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => (),
        Err(error) => return Err(error),
    }
    // Preserve the actual replaced file and the original shortcut tracking identity.
    if unsafe {
        ReplaceFileW(
            wide(original).as_ptr(),
            wide(staged).as_ptr(),
            wide(displaced).as_ptr(),
            0,
            std::ptr::null(),
            std::ptr::null(),
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn archive_verified_file(
    scope: Scope,
    root: &Dir,
    backup: &Dir,
    backup_path: &Path,
    relative: &str,
    identity: &FileIdentity,
) -> io::Result<()> {
    let mut parts = relative.split('/').peekable();
    let mut live = root.try_clone()?;
    let mut directories = Vec::new();
    while let Some(part) = parts.next() {
        if parts.peek().is_none() {
            let file = match open_for_cleanup(&live, part) {
                Ok(file) => file,
                Err(error)
                    if matches!(
                        error.kind(),
                        io::ErrorKind::NotFound | io::ErrorKind::InvalidData
                    ) =>
                {
                    return Ok(())
                }
                Err(error) => return Err(error),
            };
            if !identity.matches(&file)? {
                return Ok(());
            }
            let mut saved = backup.try_clone()?;
            let mut path = backup_path.to_owned();
            for directory in directories {
                saved = private_child(scope, &saved, directory)?;
                path.push(directory);
            }
            save_copy(scope, &file, identity, &saved, &path, part)?;
            return mark_for_deletion(&file);
        }
        live = match child_dir(&live, part) {
            Ok(Some(directory)) => directory,
            Ok(None) => return Ok(()),
            Err(error) if error.kind() == io::ErrorKind::InvalidData => return Ok(()),
            Err(error) => return Err(error),
        };
        directories.push(part);
    }
    Err(invalid())
}

fn open_for_cleanup(directory: &Dir, name: &str) -> io::Result<File> {
    if !metadata(directory, name)?.is_some_and(|info| info.is_file()) {
        return Err(io::ErrorKind::NotFound.into());
    }
    let file = directory.open_with(
        name,
        OpenOptions::new()
            .read(true)
            .access_mode(GENERIC_READ | DELETE)
            .share_mode(FILE_SHARE_READ)
            .follow(FollowSymlinks::No),
    )?;
    let info = file.metadata()?;
    if !info.is_file() || info.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(invalid());
    }
    Ok(file)
}

fn mark_for_deletion(file: &File) -> io::Result<()> {
    let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
    if unsafe {
        SetFileInformationByHandle(
            file.as_raw_handle(),
            FileDispositionInfo,
            (&raw const disposition).cast(),
            size_of::<FILE_DISPOSITION_INFO>() as u32,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let path = dunce::canonicalize(std::env::temp_dir())
                .unwrap()
                .join(format!(
                    "Tavern Born publication test {}",
                    uuid::Uuid::new_v4()
                ));
            std::fs::create_dir(&path).unwrap();
            super::super::tests::make_private(&path);
            Self(path)
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn replacing_the_executable_keeps_the_exact_displaced_bytes() {
        let fixture = Fixture::new();
        let original = fixture.0.join(EXECUTABLE);
        let staged = fixture.0.join("staged.exe");
        let displaced = fixture.0.join(DISPLACED);
        std::fs::write(&original, b"previous application").unwrap();
        std::fs::write(&staged, b"verified native application").unwrap();
        replace_executable(&staged, &original, &displaced).unwrap();
        assert_eq!(
            std::fs::read(&original).unwrap(),
            b"verified native application"
        );
        assert_eq!(std::fs::read(&displaced).unwrap(), b"previous application");
        std::fs::write(&staged, b"another application").unwrap();
        assert!(replace_executable(&staged, &original, &displaced).is_err());
        assert_eq!(
            std::fs::read(&original).unwrap(),
            b"verified native application"
        );
        assert_eq!(std::fs::read(&displaced).unwrap(), b"previous application");
    }

    #[test]
    fn recovery_moves_only_the_verified_displaced_file_into_a_vacant_install() {
        let fixture = Fixture::new();
        let live = fixture.0.join("original");
        let backup = fixture.0.join("backup");
        std::fs::create_dir(&live).unwrap();
        std::fs::create_dir(&backup).unwrap();
        let saved = open_local_dir(&backup).unwrap();
        let displaced = backup.join(DISPLACED);
        let original = live.join(EXECUTABLE);
        std::fs::write(&displaced, b"released bytes").unwrap();
        let identity = FileIdentity::read(&open_shared_file(&saved, DISPLACED).unwrap()).unwrap();

        std::fs::write(&displaced, b"modified byte!").unwrap();
        assert!(restore_displaced(&saved, &live, &identity).is_err());
        assert_eq!(std::fs::read(&displaced).unwrap(), b"modified byte!");
        assert!(!original.exists());

        std::fs::write(&displaced, b"released bytes").unwrap();
        std::fs::write(&original, b"concurrent executable").unwrap();
        assert!(restore_displaced(&saved, &live, &identity).is_err());
        assert_eq!(std::fs::read(&original).unwrap(), b"concurrent executable");
        assert_eq!(std::fs::read(&displaced).unwrap(), b"released bytes");
        std::fs::remove_file(&original).unwrap();
        restore_displaced(&saved, &live, &identity).unwrap();
        assert_eq!(std::fs::read(&original).unwrap(), b"released bytes");
        assert!(!displaced.exists());
    }

    #[test]
    fn cleanup_archives_exact_bytes_and_preserves_modified_and_unknown_files() {
        let fixture = Fixture::new();
        let live = fixture.0.join("original");
        let backup = fixture.0.join("rollback");
        std::fs::create_dir_all(live.join("resources")).unwrap();
        std::fs::create_dir(&backup).unwrap();
        std::fs::write(live.join("resources/app.asar"), b"released bytes").unwrap();
        std::fs::write(live.join("resources/modified"), b"modified byte!").unwrap();
        std::fs::write(live.join("resources/custom"), b"released bytes").unwrap();
        let root = open_local_dir(&live).unwrap();
        let rollback = open_local_dir(&backup).unwrap();
        let resources = child_dir(&root, "resources").unwrap().unwrap();
        let identity =
            FileIdentity::read(&open_shared_file(&resources, "app.asar").unwrap()).unwrap();
        for attempt in 0..2 {
            archive_verified_file(
                Scope::CurrentUser,
                &root,
                &rollback,
                &backup,
                "resources/app.asar",
                &identity,
            )
            .unwrap_or_else(|error| {
                panic!(
                    "cleanup attempt {attempt}: {error}; live exists={}, backup exists={}",
                    live.join("resources/app.asar").exists(),
                    backup.join("resources/app.asar").exists()
                )
            });
            archive_verified_file(
                Scope::CurrentUser,
                &root,
                &rollback,
                &backup,
                "resources/modified",
                &identity,
            )
            .unwrap();
        }
        assert!(!live.join("resources/app.asar").exists());
        assert_eq!(
            std::fs::read(backup.join("resources/app.asar")).unwrap(),
            b"released bytes"
        );
        assert_eq!(
            std::fs::read(live.join("resources/modified")).unwrap(),
            b"modified byte!"
        );
        assert!(!backup.join("resources/modified").exists());
        assert!(live.join("resources/custom").exists());
        assert!(!backup.join("resources/custom").exists());
    }

    #[test]
    fn an_existing_different_rollback_copy_prevents_cleanup() {
        let fixture = Fixture::new();
        let live = fixture.0.join("original");
        let backup = fixture.0.join("rollback");
        std::fs::create_dir(&live).unwrap();
        std::fs::create_dir(&backup).unwrap();
        std::fs::write(live.join("app.asar"), b"released bytes").unwrap();
        std::fs::write(backup.join("app.asar"), b"unexpected").unwrap();
        let root = open_local_dir(&live).unwrap();
        let rollback = open_local_dir(&backup).unwrap();
        let identity = FileIdentity::read(&open_shared_file(&root, "app.asar").unwrap()).unwrap();
        assert!(archive_verified_file(
            Scope::CurrentUser,
            &root,
            &rollback,
            &backup,
            "app.asar",
            &identity
        )
        .is_err());
        assert_eq!(
            std::fs::read(live.join("app.asar")).unwrap(),
            b"released bytes"
        );
        assert_eq!(
            std::fs::read(backup.join("app.asar")).unwrap(),
            b"unexpected"
        );
    }
}
