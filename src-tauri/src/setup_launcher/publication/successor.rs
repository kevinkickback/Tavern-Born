use super::{
    copy_into, invalid, metadata, open_verified_file, private_child, require_verified_file,
    save_copy, wide, write_staged, FileIdentity, Publication, Scope, COMPLETE, EXECUTABLE,
    MAX_JOURNAL_BYTES, UNINSTALLER,
};
use crate::electron_setup::{verified_machine_install_at, SharedSuccessorRegistration};
use cap_std::fs::File;
use serde::{Deserialize, Serialize};
use sha2::Digest;
use std::{
    io::{self, Read, Write},
    path::Path,
};
use windows_sys::Win32::Storage::FileSystem::{
    MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
};

const PENDING: &str = "shared-successor.json";

#[derive(Deserialize, Serialize)]
struct Successor {
    rollback: uuid::Uuid,
    old_version: String,
    new_version: String,
    old_image: FileIdentity,
    new_image: FileIdentity,
    old_uninstaller: FileIdentity,
    new_uninstaller: FileIdentity,
}

impl Publication {
    pub(in crate::setup_launcher) fn publish_successor(
        original: &Path,
        version: &str,
        receiver: &File,
        uninstaller: &[u8],
        grant: impl FnOnce() -> io::Result<()>,
    ) -> io::Result<bool> {
        if uninstaller.is_empty() {
            return Err(invalid());
        }
        let scope = Scope::AllUsers;
        scope.require_writer()?;
        // Share the original publication lock with legacy cutover and repair.
        let publication = Self::open(scope, original, false)?.ok_or_else(invalid)?;
        let cutover = publication.journal()?.ok_or_else(invalid)?;
        publication.check_directory(&cutover)?;
        if !publication.has_marker(COMPLETE)? {
            // The marker can exist while the original cutover is still
            // archiving Electron. Let its existing same-image repair resume.
            return Ok(false);
        }
        let register = SharedSuccessorRegistration::open(original)?;
        let (registered_version, registered_digest) = register.state()?;
        let protected_version = register.protected_version(&cutover.native_version)?;
        let new_image = FileIdentity::read(receiver)?;
        let new_uninstaller = FileIdentity(
            uninstaller.len() as u64,
            super::super::hex_digest(&sha2::Sha256::digest(uninstaller)),
        );
        let old_image = open_verified_file(scope, &publication.directory, EXECUTABLE)?;
        let old_uninstaller = open_verified_file(scope, &publication.directory, UNINSTALLER)?;
        let pending = if metadata(&publication.backup, PENDING)?.is_some() {
            let mut bytes = Vec::new();
            open_verified_file(scope, &publication.backup, PENDING)?
                .take(MAX_JOURNAL_BYTES + 1)
                .read_to_end(&mut bytes)?;
            if bytes.len() as u64 > MAX_JOURNAL_BYTES {
                return Err(invalid());
            }
            let pending: Successor = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
            if pending.new_version != version
                || pending.new_image != new_image
                || pending.new_uninstaller != new_uninstaller
                || (registered_version != pending.old_version && registered_version != version)
                || (protected_version != pending.old_version && protected_version != version)
                || (registered_digest != pending.old_image.1 && registered_digest != new_image.1)
                || (!pending.old_image.matches(&old_image)? && !new_image.matches(&old_image)?)
                || (!pending.old_uninstaller.matches(&old_uninstaller)?
                    && !new_uninstaller.matches(&old_uninstaller)?)
            {
                return Err(invalid());
            }
            pending
        } else {
            if protected_version != registered_version {
                return Err(invalid());
            }
            let installed =
                verified_machine_install_at(&original.join(EXECUTABLE), &registered_version)?;
            if registered_version == version {
                return if new_image.matches(&installed)?
                    && new_uninstaller.matches(&old_uninstaller)?
                {
                    Ok(true)
                } else {
                    Err(invalid())
                };
            }
            let installed_version =
                semver::Version::parse(&registered_version).map_err(|_| invalid())?;
            let requested_version = semver::Version::parse(version).map_err(|_| invalid())?;
            if requested_version <= installed_version {
                return Err(invalid());
            }
            let pending = Successor {
                rollback: uuid::Uuid::new_v4(),
                old_version: registered_version,
                new_version: version.to_owned(),
                old_image: FileIdentity::read(&installed)?,
                new_image,
                old_uninstaller: FileIdentity::read(&old_uninstaller)?,
                new_uninstaller,
            };
            let backup_name = format!("native-{}", pending.rollback);
            let backup = private_child(scope, &publication.backup, &backup_name)?;
            let backup_path = publication.backup_path.join(backup_name);
            for (name, file, identity) in [
                (EXECUTABLE, &installed, &pending.old_image),
                (UNINSTALLER, &old_uninstaller, &pending.old_uninstaller),
            ] {
                save_copy(scope, file, identity, &backup, &backup_path, name)?;
            }
            publication.save(
                PENDING,
                &serde_json::to_vec(&pending).map_err(|_| invalid())?,
            )?;
            pending
        };
        let backup = private_child(
            scope,
            &publication.backup,
            &format!("native-{}", pending.rollback),
        )?;
        require_verified_file(scope, &pending.old_image, &backup, EXECUTABLE)?;
        require_verified_file(scope, &pending.old_uninstaller, &backup, UNINSTALLER)?;
        grant()?;

        // A live application can prevent replacement. Leave the journal and
        // both backups available so the same signed Setup can finish on retry.
        for (name, file, identity) in [
            (EXECUTABLE, old_image, &pending.new_image),
            (UNINSTALLER, old_uninstaller, &pending.new_uninstaller),
        ] {
            if identity.matches(&file)? {
                continue;
            }
            write_staged(
                scope,
                &publication.directory,
                |stage| {
                    if name == EXECUTABLE {
                        copy_into(receiver, identity, stage)
                    } else {
                        stage.write_all(uninstaller)?;
                        if identity.matches(stage)? {
                            Ok(())
                        } else {
                            Err(invalid())
                        }
                    }
                },
                |stage| {
                    publication.check_directory(&cutover)?;
                    drop(file);
                    if unsafe {
                        MoveFileExW(
                            wide(original.join(stage)).as_ptr(),
                            wide(original.join(name)).as_ptr(),
                            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
                        )
                    } == 0
                    {
                        return Err(io::Error::last_os_error());
                    }
                    Ok(())
                },
            )?;
        }
        let image = open_verified_file(scope, &publication.directory, EXECUTABLE)?;
        let uninstall = open_verified_file(scope, &publication.directory, UNINSTALLER)?;
        if !pending.new_image.matches(&image)? || !pending.new_uninstaller.matches(&uninstall)? {
            return Err(invalid());
        }
        register.publish(
            (&pending.old_version, &pending.old_image.1),
            (version, &pending.new_image.1),
        )?;
        verified_machine_install_at(&original.join(EXECUTABLE), version)?;
        publication.backup.remove_file(PENDING)?;
        Ok(true)
    }
}
