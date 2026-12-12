use serde::Serialize;
use tauri::AppHandle;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ElectronProfile {
    #[cfg(windows)]
    Absent,
    #[cfg(windows)]
    Found,
    #[cfg(windows)]
    Uncertain,
    #[cfg(not(windows))]
    Unsupported,
}

#[tauri::command]
pub async fn inspect_electron_profile(app: AppHandle) -> ElectronProfile {
    #[cfg(windows)]
    {
        use tauri::Manager;
        if tauri::is_dev() {
            return ElectronProfile::Absent;
        }
        tauri::async_runtime::spawn_blocking(move || {
            app.path()
                .data_dir()
                .map_or(ElectronProfile::Uncertain, |path| windows::inspect(&path))
        })
        .await
        .unwrap_or(ElectronProfile::Uncertain)
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        ElectronProfile::Unsupported
    }
}

#[cfg(windows)]
pub(crate) mod windows {
    use super::ElectronProfile;
    use cap_fs_ext::DirExt;
    use cap_std::{
        ambient_authority,
        fs::{Dir, Metadata, MetadataExt},
    };
    use std::{io, path::Path};
    use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;

    pub(crate) const ELECTRON_PROFILE: &str = "tavern-born";
    const FILE_ORIGIN: &str = "file__0.indexeddb.leveldb";
    const BLOB_ORIGIN: &str = "file__0.indexeddb.blob";

    pub fn inspect(roaming: &Path) -> ElectronProfile {
        inspect_known_layout(roaming).unwrap_or(ElectronProfile::Uncertain)
    }

    fn plain(metadata: &Metadata) -> bool {
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0
    }

    pub(crate) fn metadata(parent: &Dir, name: impl AsRef<Path>) -> io::Result<Option<Metadata>> {
        match parent.symlink_metadata(name) {
            Ok(info) if plain(&info) => Ok(Some(info)),
            Ok(_) => Err(io::ErrorKind::InvalidData.into()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        }
    }

    pub(crate) fn child_dir(parent: &Dir, name: impl AsRef<Path>) -> io::Result<Option<Dir>> {
        let name = name.as_ref();
        let Some(info) = metadata(parent, name)? else {
            return Ok(None);
        };
        if !info.is_dir() {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let opened = parent.open_dir_nofollow(name)?;
        if !plain(&opened.dir_metadata()?) {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(Some(opened))
    }

    fn inspect_known_layout(roaming: &Path) -> io::Result<ElectronProfile> {
        let roaming = Dir::open_ambient_dir(roaming, ambient_authority())?;
        inspect_roaming(&roaming)
    }

    pub(crate) fn inspect_roaming(roaming: &Dir) -> io::Result<ElectronProfile> {
        let Some(profile) = child_dir(roaming, ELECTRON_PROFILE)? else {
            return Ok(ElectronProfile::Absent);
        };
        let Some(indexed_db) = child_dir(&profile, "IndexedDB")? else {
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
        // Metadata is a routing hint. Only the Electron bridge reads the library.
        Ok(
            if metadata(&database, "CURRENT")?.is_some_and(|info| info.is_file() && info.len() > 0)
            {
                ElectronProfile::Found
            } else {
                ElectronProfile::Uncertain
            },
        )
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::{env, fs, path::PathBuf, process::Command};
        use uuid::Uuid;

        struct Fixture(PathBuf);

        impl Fixture {
            fn new() -> Self {
                let path =
                    env::temp_dir().join(format!("tavern-born-discovery-{}", Uuid::new_v4()));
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
        fn refuses_a_profile_junction_even_if_its_target_has_a_valid_layout() {
            let fixture = Fixture::new();
            let outside = Fixture::new();
            let database = outside.0.join("IndexedDB").join(FILE_ORIGIN);
            fs::create_dir_all(&database).unwrap();
            fs::write(database.join("CURRENT"), b"MANIFEST-000001\n").unwrap();
            let junction = fixture.0.join(ELECTRON_PROFILE);
            assert!(Command::new("node")
                .args([
                    "-e",
                    "require('node:fs').symlinkSync(process.argv[1], process.argv[2], 'junction')",
                ])
                .arg(&outside.0)
                .arg(&junction)
                .status()
                .unwrap()
                .success());

            let result = inspect(&fixture.0);
            fs::remove_dir(junction).unwrap();
            assert_eq!(result, ElectronProfile::Uncertain);
        }
    }
}
