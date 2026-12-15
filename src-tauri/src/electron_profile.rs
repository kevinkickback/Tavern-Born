use cap_std::{ambient_authority, fs::Dir};
use serde::Serialize;
use std::{
    io,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

#[cfg(windows)]
use crate::windows_paths::{child_dir, metadata};
#[cfg(unix)]
use unix::{child_dir, metadata};

pub(crate) const ELECTRON_PROFILE: &str = "tavern-born";
pub(crate) const FILE_ORIGIN: &str = "file__0.indexeddb.leveldb";
pub(crate) const BLOB_ORIGIN: &str = "file__0.indexeddb.blob";

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ElectronProfile {
    Absent,
    Found,
    Uncertain,
}

#[tauri::command]
pub async fn inspect_electron_profile(app: AppHandle) -> ElectronProfile {
    if tauri::is_dev() {
        return ElectronProfile::Absent;
    }
    #[cfg(windows)]
    if app
        .try_state::<crate::windows_portable_migration::EmptyLegacyProfile>()
        .is_some()
    {
        return ElectronProfile::Absent;
    }
    #[cfg(target_os = "linux")]
    if app
        .try_state::<crate::linux_appimage_migration::EmptyLegacyProfile>()
        .is_some()
    {
        return ElectronProfile::Absent;
    }
    tauri::async_runtime::spawn_blocking(move || {
        // Electron uses the per-user config root, including XDG_CONFIG_HOME on Linux.
        #[cfg(target_os = "linux")]
        if std::env::var_os("XDG_CONFIG_HOME")
            .is_some_and(|root| !root.is_empty() && !Path::new(&root).is_absolute())
        {
            // Chromium can use a relative override, which Tauri ignores.
            return ElectronProfile::Uncertain;
        }
        app.path()
            .config_dir()
            .map_or(ElectronProfile::Uncertain, |path| inspect(&path))
    })
    .await
    .unwrap_or(ElectronProfile::Uncertain)
}

pub(crate) fn inspect(config: &Path) -> ElectronProfile {
    if !config.is_absolute() {
        return ElectronProfile::Uncertain;
    }
    let root = match Dir::open_ambient_dir(config, ambient_authority()) {
        Ok(root) => root,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return inspect_missing_root(config),
        Err(_) => return ElectronProfile::Uncertain,
    };
    let mut result = ElectronProfile::Absent;
    // Package and product names can differ on a case-sensitive filesystem.
    for name in [ELECTRON_PROFILE, "Tavern-Born"] {
        match inspect_user_profile(&root, name) {
            Ok(ElectronProfile::Absent) => {}
            Ok(ElectronProfile::Found) => result = ElectronProfile::Found,
            Ok(ElectronProfile::Uncertain) | Err(_) => return ElectronProfile::Uncertain,
        }
    }
    result
}

fn inspect_missing_root(config: &Path) -> ElectronProfile {
    // A missing config path can be under a disconnected or dangling link.
    let config: PathBuf = config.components().collect();
    for ancestor in config.ancestors() {
        match std::fs::symlink_metadata(ancestor) {
            Ok(_) if std::fs::metadata(ancestor).is_ok_and(|info| info.is_dir()) => {
                return ElectronProfile::Absent;
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {}
            _ => break,
        }
    }
    ElectronProfile::Uncertain
}

fn inspect_user_profile(root: &Dir, name: &str) -> io::Result<ElectronProfile> {
    let Some(profile) = child_dir(root, name)? else {
        return Ok(ElectronProfile::Absent);
    };
    let indexed_db = inspect_indexed_db(&profile)?;
    if indexed_db != ElectronProfile::Absent {
        return Ok(indexed_db);
    }
    // Local preferences can exist before a character database was ever opened.
    if let Some(storage) = child_dir(&profile, "Local Storage")? {
        if let Some(database) = child_dir(&storage, "leveldb")? {
            return inspect_marker(&database);
        }
    }
    Ok(ElectronProfile::Absent)
}

fn inspect_indexed_db(profile: &Dir) -> io::Result<ElectronProfile> {
    let Some(indexed_db) = child_dir(profile, "IndexedDB")? else {
        return Ok(ElectronProfile::Absent);
    };
    let blobs = metadata(&indexed_db, BLOB_ORIGIN)?;
    if blobs.as_ref().is_some_and(|info| !info.is_dir()) {
        return Ok(ElectronProfile::Uncertain);
    }
    let Some(database) = child_dir(&indexed_db, FILE_ORIGIN)? else {
        return Ok(if blobs.is_some() {
            ElectronProfile::Uncertain
        } else {
            ElectronProfile::Absent
        });
    };
    inspect_marker(&database)
}

fn inspect_marker(database: &Dir) -> io::Result<ElectronProfile> {
    // Metadata is a routing hint. Only the Electron bridge reads the library.
    Ok(
        if metadata(database, "CURRENT")?.is_some_and(|info| info.is_file() && info.len() > 0) {
            ElectronProfile::Found
        } else {
            ElectronProfile::Uncertain
        },
    )
}

#[cfg(unix)]
mod unix {
    use cap_fs_ext::DirExt;
    use cap_std::fs::{Dir, Metadata};
    use std::io;

    pub(super) fn metadata(parent: &Dir, name: &str) -> io::Result<Option<Metadata>> {
        match parent.symlink_metadata(name) {
            Ok(info) if !info.is_symlink() => Ok(Some(info)),
            Ok(_) => Err(io::ErrorKind::InvalidData.into()),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(err) => Err(err),
        }
    }

    pub(super) fn child_dir(parent: &Dir, name: &str) -> io::Result<Option<Dir>> {
        let Some(info) = metadata(parent, name)? else {
            return Ok(None);
        };
        if !info.is_dir() {
            return Err(io::ErrorKind::InvalidData.into());
        }
        parent.open_dir_nofollow(name).map(Some)
    }
}

#[cfg(windows)]
pub(crate) mod windows {
    pub(crate) use super::ELECTRON_PROFILE;
    use super::{inspect_user_profile, Dir, ElectronProfile};
    use std::io;

    pub(crate) fn inspect_roaming(roaming: &Dir) -> io::Result<ElectronProfile> {
        inspect_user_profile(roaming, ELECTRON_PROFILE)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{env, fs};
    use uuid::Uuid;

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let path = env::temp_dir().join(format!("tavern-born-discovery-{}", Uuid::new_v4()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn matches_the_fixed_file_origin_and_leaves_the_marker_unchanged() {
        let fixture = Fixture::new();
        assert_eq!(inspect(&fixture.0), ElectronProfile::Absent);
        let indexed_db = fixture.0.join(ELECTRON_PROFILE).join("IndexedDB");
        fs::create_dir_all(indexed_db.join("http_localhost_5173.indexeddb.leveldb")).unwrap();
        assert_eq!(inspect(&fixture.0), ElectronProfile::Absent);

        let database = indexed_db.join(FILE_ORIGIN);
        fs::create_dir(&database).unwrap();
        assert_eq!(inspect(&fixture.0), ElectronProfile::Uncertain);
        let marker = database.join("CURRENT");
        fs::write(&marker, b"MANIFEST-000001\n").unwrap();
        assert_eq!(inspect(&fixture.0), ElectronProfile::Found);
        assert_eq!(fs::read(marker).unwrap(), b"MANIFEST-000001\n");
    }

    #[test]
    fn treats_blob_only_data_and_wrong_path_types_as_inconclusive() {
        let fixture = Fixture::new();
        let indexed_db = fixture.0.join(ELECTRON_PROFILE).join("IndexedDB");
        fs::create_dir_all(indexed_db.join(BLOB_ORIGIN)).unwrap();
        assert_eq!(inspect(&fixture.0), ElectronProfile::Uncertain);
        fs::remove_dir(indexed_db.join(BLOB_ORIGIN)).unwrap();
        fs::write(indexed_db.join(FILE_ORIGIN), b"directory expected").unwrap();
        assert_eq!(inspect(&fixture.0), ElectronProfile::Uncertain);
    }

    #[test]
    fn detects_preferences_under_the_packaged_name_and_treats_a_missing_root_as_new() {
        let fixture = Fixture::new();
        let config = fixture.0.join("new-config");
        assert_eq!(inspect(&config), ElectronProfile::Absent);
        let database = config
            .join("Tavern-Born")
            .join("Local Storage")
            .join("leveldb");
        fs::create_dir_all(&database).unwrap();
        assert_eq!(inspect(&config), ElectronProfile::Uncertain);
        fs::write(database.join("CURRENT"), b"MANIFEST-000001\n").unwrap();
        assert_eq!(inspect(&config), ElectronProfile::Found);
    }

    #[cfg(windows)]
    #[test]
    fn windows_discovery_does_not_treat_preferences_only_as_an_absent_profile() {
        let fixture = Fixture::new();
        let path = fixture
            .0
            .join(ELECTRON_PROFILE)
            .join("Local Storage")
            .join("leveldb");
        let roaming = Dir::open_ambient_dir(&fixture.0, ambient_authority()).unwrap();
        assert_eq!(
            windows::inspect_roaming(&roaming).unwrap(),
            ElectronProfile::Absent
        );
        fs::create_dir_all(&path).unwrap();
        assert_eq!(
            windows::inspect_roaming(&roaming).unwrap(),
            ElectronProfile::Uncertain
        );
        fs::write(path.join("CURRENT"), b"MANIFEST-000001\n").unwrap();
        assert_eq!(
            windows::inspect_roaming(&roaming).unwrap(),
            ElectronProfile::Found
        );
    }

    #[test]
    fn refuses_a_profile_link_even_if_its_target_has_a_valid_layout() {
        let fixture = Fixture::new();
        let outside = Fixture::new();
        let database = outside.0.join("IndexedDB").join(FILE_ORIGIN);
        fs::create_dir_all(&database).unwrap();
        fs::write(database.join("CURRENT"), b"MANIFEST-000001\n").unwrap();
        let junction = fixture.0.join(ELECTRON_PROFILE);
        #[cfg(windows)]
        assert!(std::process::Command::new("node")
            .args([
                "-e",
                "require('node:fs').symlinkSync(process.argv[1], process.argv[2], 'junction')",
            ])
            .arg(&outside.0)
            .arg(&junction)
            .status()
            .unwrap()
            .success());
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.0.join(ELECTRON_PROFILE), &junction).unwrap();

        let result = inspect(&fixture.0);
        #[cfg(windows)]
        fs::remove_dir(junction).unwrap();
        assert_eq!(result, ElectronProfile::Uncertain);
    }

    #[test]
    fn treats_a_config_root_under_an_unavailable_link_as_inconclusive() {
        let fixture = Fixture::new();
        let target = fixture.0.join("config-volume");
        let link = fixture.0.join("linked-volume");
        fs::create_dir(&target).unwrap();
        #[cfg(windows)]
        assert!(std::process::Command::new("node")
            .args([
                "-e",
                "require('node:fs').symlinkSync(process.argv[1], process.argv[2], 'junction')",
            ])
            .arg(&target)
            .arg(&link)
            .status()
            .unwrap()
            .success());
        #[cfg(unix)]
        std::os::unix::fs::symlink(&target, &link).unwrap();
        let config = link.join("config");
        assert_eq!(inspect(&config), ElectronProfile::Absent);
        fs::remove_dir(target).unwrap();
        assert_eq!(inspect(&config), ElectronProfile::Uncertain);
        assert_eq!(inspect(&link.join(".")), ElectronProfile::Uncertain);
        #[cfg(windows)]
        fs::remove_dir(link).unwrap();
    }
}
