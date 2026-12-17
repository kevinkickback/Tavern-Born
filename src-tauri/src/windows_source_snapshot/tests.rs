use super::*;
use std::{fs, os::windows::fs::OpenOptionsExt as StdOpenOptionsExt};

fn database(path: &Path, sample: &[u8]) {
    fs::create_dir_all(path).unwrap();
    fs::write(path.join("LOCK"), b"").unwrap();
    fs::write(path.join("CURRENT"), b"MANIFEST-000001\n").unwrap();
    fs::write(path.join("MANIFEST-000001"), sample).unwrap();
    fs::write(path.join("000003.log"), sample).unwrap();
    fs::write(path.join("LOG"), b"diagnostics").unwrap();
}

fn fixture() -> Workspace {
    Workspace::create(&local_app_data().unwrap()).unwrap()
}

#[test]
fn setup_excludes_the_released_singleton_even_without_a_saved_database() {
    let temp = fixture();
    let profile = temp.path.join(ELECTRON_PROFILE);
    let lockfile = profile.join("lockfile");
    let guard = SetupSourceGuard::acquire(&profile).unwrap();
    assert!(guard.snapshot().unwrap().is_none());
    let open_browser_lock = || {
        fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_DELETE_ON_CLOSE)
            .access_mode(GENERIC_WRITE | DELETE)
            .open(&lockfile)
    };
    assert!(open_browser_lock().is_err());
    assert!(SetupSourceGuard::acquire(&profile).is_err());
    drop(guard);
    assert!(!lockfile.exists());
    let browser = open_browser_lock().unwrap();
    assert!(SetupSourceGuard::acquire(&profile).is_err());
    drop(browser);
    assert!(SetupSourceGuard::acquire(&profile).is_ok());
}

#[test]
fn copies_both_stores_and_blobs_while_holding_the_existing_database_locks() {
    let temp = fixture();
    let root = &temp.path;
    let source = root.join("tavern-born");
    let indexed = source.join("IndexedDB").join(FILE_ORIGIN);
    let local = source.join("Local Storage/leveldb");
    let blob = source.join("IndexedDB").join(BLOB_ORIGIN).join("1/00/1");
    database(&indexed, b"characters");
    database(&local, b"preferences");
    fs::create_dir_all(blob.parent().unwrap()).unwrap();
    fs::write(&blob, b"portrait").unwrap();
    let profile = open_local_dir(&source).unwrap();
    // A writable open matches the exclusive sharing boundary Chromium uses.
    let writer = fs::OpenOptions::new()
        .write(true)
        .share_mode(FILE_SHARE_READ)
        .open(local.join("LOCK"))
        .unwrap();
    assert!(Snapshot::open(&profile).is_err());
    drop(writer);
    let mut snapshot = Snapshot::open(&profile).unwrap().unwrap();
    assert!(snapshot.indexed_db);
    let workspace = Workspace::create(root).unwrap();
    let copy = workspace.path.clone();
    snapshot.copy_to(workspace.directory()).unwrap();
    snapshot.recheck(&profile).unwrap();
    for path in [&indexed, &local] {
        let relative = path.strip_prefix(&source).unwrap();
        for name in ["CURRENT", "MANIFEST-000001", "000003.log"] {
            assert_eq!(
                fs::read(copy.join(relative).join(name)).unwrap(),
                fs::read(path.join(name)).unwrap()
            );
        }
        assert!(!copy.join(relative).join("LOCK").exists());
        assert!(!copy.join(relative).join("LOG").exists());
        assert!(fs::OpenOptions::new()
            .write(true)
            .open(path.join("LOCK"))
            .is_err());
    }
    assert_eq!(
        fs::read(copy.join(blob.strip_prefix(&source).unwrap())).unwrap(),
        b"portrait"
    );
    workspace.remove().unwrap();
    assert!(!copy.exists());
    assert_eq!(fs::read(&blob).unwrap(), b"portrait");
    drop(snapshot);
    assert!(fs::OpenOptions::new()
        .write(true)
        .open(local.join("LOCK"))
        .is_ok());
}

#[test]
fn checks_locks_even_when_local_storage_has_not_created_its_first_database() {
    let temp = fixture();
    let indexed = temp.path.join("IndexedDB").join(FILE_ORIGIN);
    database(&indexed, b"characters");
    let local = temp.path.join("Local Storage/leveldb");
    fs::create_dir_all(&local).unwrap();
    fs::write(local.join("LOCK"), b"").unwrap();
    fs::write(local.join("LOG"), b"startup").unwrap();
    let writer = fs::OpenOptions::new()
        .write(true)
        .share_mode(FILE_SHARE_READ)
        .open(local.join("LOCK"))
        .unwrap();
    assert!(Snapshot::open(temp.directory()).is_err());
    drop(writer);
    let snapshot = Snapshot::open(temp.directory()).unwrap().unwrap();
    assert!(snapshot.indexed_db);
    assert!(fs::OpenOptions::new()
        .write(true)
        .open(local.join("LOCK"))
        .is_err());
    snapshot.recheck(temp.directory()).unwrap();
    drop(snapshot);
    assert!(fs::OpenOptions::new()
        .write(true)
        .open(local.join("LOCK"))
        .is_ok());
}

#[test]
fn reports_removal_blocked_by_an_open_snapshot_file() {
    let temp = fixture();
    let workspace = Workspace::create(&temp.path).unwrap();
    let path = workspace.path.join("locked-copy");
    fs::write(&path, b"captured bytes").unwrap();
    let reader = fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(&path)
        .unwrap();
    assert!(workspace.remove().is_err());
    assert_eq!(fs::read(&path).unwrap(), b"captured bytes");
    drop(reader);
}

#[test]
fn distinguishes_preferences_only_from_busy_corrupt_and_changed_storage() {
    let temp = fixture();
    let root = &temp.path;
    let profile = open_local_dir(root).unwrap();
    assert!(Snapshot::open(&profile).unwrap().is_none());
    let local = root.join("Local Storage/leveldb");
    database(&local, b"preferences");
    let snapshot = Snapshot::open(&profile).unwrap().unwrap();
    assert!(!snapshot.indexed_db);
    // Local preferences alone could be captured, but a new character store invalidates it.
    let indexed = root.join("IndexedDB").join(FILE_ORIGIN);
    database(&indexed, b"newer characters");
    assert!(snapshot.recheck(&profile).is_err());
    drop(snapshot);
    fs::write(indexed.join("CURRENT"), b"MANIFEST-999999\n").unwrap();
    assert!(Snapshot::open(&profile).is_err());
    fs::write(indexed.join("CURRENT"), b"MANIFEST-000001\n").unwrap();
    fs::remove_file(indexed.join("LOCK")).unwrap();
    assert!(Snapshot::open(&profile).is_err());
    assert!(!indexed.join("LOCK").exists());
}

#[test]
fn refuses_external_hardlinks_and_reparse_points() {
    let temp = fixture();
    let root = &temp.path;
    let profile_path = root.join("profile");
    let indexed = profile_path.join("IndexedDB").join(FILE_ORIGIN);
    database(&indexed, b"characters");
    let outside = root.join("outside");
    fs::create_dir(&outside).unwrap();
    let outside_file = outside.join("source");
    fs::write(&outside_file, b"unrelated path").unwrap();
    fs::hard_link(&outside_file, indexed.join("000004.ldb")).unwrap();
    let profile = open_local_dir(&profile_path).unwrap();
    assert!(Snapshot::open(&profile).is_err());
    fs::remove_file(indexed.join("000004.ldb")).unwrap();
    let blob_root = profile_path.join("IndexedDB").join(BLOB_ORIGIN);
    let status = std::process::Command::new("node")
        .args([
            "-e",
            "require('node:fs').symlinkSync(process.argv[1], process.argv[2], 'junction')",
        ])
        .arg(&outside)
        .arg(&blob_root)
        .status()
        .unwrap();
    assert!(status.success());
    assert!(Snapshot::open(&profile).is_err());
    assert_eq!(fs::read(outside_file).unwrap(), b"unrelated path");
}

#[test]
#[ignore = "requires TAVERN_BORN_SNAPSHOT_TEST_ELECTRON pointing to an extracted Electron runtime"]
fn waits_for_real_chromium_storage_and_reopens_the_copy() {
    use std::{
        os::windows::process::CommandExt,
        process::{Child, Command, Stdio},
        thread,
        time::{Duration, Instant},
    };
    use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

    struct Browser(Child, PathBuf);
    impl Drop for Browser {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    impl Browser {
        fn wait_for(&mut self, ready: &Path) {
            let deadline = Instant::now() + Duration::from_secs(30);
            while !ready.is_file() {
                if let Some(status) = self.0.try_wait().unwrap() {
                    assert!(status.success() && ready.is_file());
                    break;
                }
                assert!(
                    Instant::now() < deadline,
                    "Chromium did not open the fixture"
                );
                thread::sleep(Duration::from_millis(40));
            }
        }

        fn close(self) {
            fs::write(&self.1, b"quit").unwrap();
            self.wait_for_exit();
        }

        fn wait_for_exit(mut self) {
            let deadline = Instant::now() + Duration::from_secs(15);
            loop {
                if let Some(status) = self.0.try_wait().unwrap() {
                    assert!(status.success());
                    break;
                }
                assert!(Instant::now() < deadline, "Chromium did not shut down");
                thread::sleep(Duration::from_millis(40));
            }
        }
    }

    let executable = std::env::var_os("TAVERN_BORN_SNAPSHOT_TEST_ELECTRON").unwrap();
    let temp = fixture();
    let root = &temp.path;
    fs::write(
        root.join("fixture.html"),
        "<!doctype html><title>Storage fixture</title>",
    )
    .unwrap();
    let limits = serde_json::json!({
        "READ_INDEXED_DB": true,
        "MAX_PACKAGED_LIBRARY_BYTES": 1024 * 1024,
        "MAX_PACKAGED_PROFILE_BYTES": 1024 * 1024,
        "PLAYER_STATE_KEYS": [],
        "LOCAL_STORAGE_HANDOFF_KEYS": ["tb.theme.accent"],
        "PENDING_LOCAL_PREFERENCES_KEY": "desktop-migration-local-preferences-v1",
        "GAME_DATA_SETTINGS_KEY": "game-data-storage",
    });
    let script = include_str!("../../../migration/profileHandoffSnapshot.js")
        .replace("{} /* snapshot limits */", &limits.to_string());
    fs::write(root.join("production-reader.js"), script).unwrap();
    fs::write(root.join("main.cjs"), r#"
        const { app, BrowserWindow } = require('electron');
        const fs = require('node:fs');
        const { join } = require('node:path');
        const mode = process.env.TB_SNAPSHOT_FIXTURE_MODE;
        app.whenReady().then(async () => {
          const window = new BrowserWindow({show: false});
          await window.loadFile(join(__dirname, 'fixture.html'));
          const read = () => {
            const script = fs.readFileSync(join(__dirname, 'production-reader.js'), 'utf8');
            const expression = script.replace(/^(\s*\/\/[^\n]*\n\s*);/, '$1');
            return window.webContents.executeJavaScriptInIsolatedWorld(1001, [{ code: `(() => {
              let upgrade;
              let opened = false;
              const originalOpen = indexedDB.open.bind(indexedDB);
              indexedDB.open = (...args) => {
                const request = originalOpen(...args);
                request.addEventListener('upgradeneeded', event => { upgrade = event.dataLoss; });
                request.addEventListener('success', () => { opened = true; });
                return request;
              };
              return (${expression}).then(
                payload => ({ payload, upgrade, opened }),
                error => ({ error: error.name, upgrade, opened }),
              );
            })()` }]);
          };
          if (mode === 'corrupt') {
            const result = await read();
            const repairAborted = result.error === 'AbortError' && result.upgrade === 'total';
            const openRefused = result.error === 'UnknownError' && result.upgrade === undefined;
            if (result.opened || (!repairAborted && !openRefused)) {
              throw Error('The reader did not reject a damaged IndexedDB before opening it: ' + JSON.stringify(result));
            }
            fs.writeFileSync(join(__dirname, mode + '.ready'), 'refused');
            return app.quit();
          }
          const result = await window.webContents.executeJavaScript(`(async (mode) => {
            const open = indexedDB.open('keyval-store');
            open.onupgradeneeded = () => open.result.createObjectStore('keyval');
            const db = await new Promise((resolve, reject) => {
              open.onsuccess = () => resolve(open.result);
              open.onerror = () => reject(open.error);
            });
            if (mode === 'write') {
              const tx = db.transaction('keyval', 'readwrite');
              const store = tx.objectStore('keyval');
              store.put({ name: 'Snapshot Hero', portrait: new Blob([new Uint8Array(262144).fill(31)]) }, 'character');
              store.put({ version: 0, state: { characters: [{ name: 'Snapshot Hero' }] } }, 'character-storage');
              store.put('snapshot-source-revision', 'character-storage-revision');
              await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
              localStorage.setItem('tb.theme.accent', 'rose');
            }
            const tx = db.transaction('keyval');
            const request = tx.objectStore('keyval').get('character');
            const value = await new Promise((resolve, reject) => {
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
            const portrait = new Uint8Array(await value.portrait.arrayBuffer());
            db.close();
            return [value.name, localStorage.getItem('tb.theme.accent'), portrait.length, portrait[0], portrait.at(-1)];
          })(${JSON.stringify(mode)})`);
          if (JSON.stringify(result) !== '["Snapshot Hero","rose",262144,31,31]') throw Error(JSON.stringify(result));
          if (mode === 'read') {
            const result = await read();
            const preferences = result.payload && JSON.parse(result.payload.playerState)['desktop-migration-local-preferences-v1'];
            if (!result.opened || result.upgrade || JSON.parse(result.payload.records).characters[0].name !== 'Snapshot Hero' || preferences['tb.theme.accent'] !== 'rose') {
              throw Error('The production reader did not reopen the saved character and preference');
            }
          }
          fs.writeFileSync(join(__dirname, mode + '.ready'), 'ready');
          const poll = setInterval(() => {
            if (fs.existsSync(join(__dirname, mode + '.quit'))) {
              clearInterval(poll);
              app.quit();
            }
          }, 20);
        }).catch(error => { console.error(error); app.exit(1); });
    "#).unwrap();
    let start = |profile: &Path, mode: &str| {
        Browser(
            Command::new(&executable)
                .arg(root.join("main.cjs"))
                .arg(format!("--user-data-dir={}", profile.display()))
                .env("TB_SNAPSHOT_FIXTURE_MODE", mode)
                .stdin(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .unwrap(),
            root.join(format!("{mode}.quit")),
        )
    };

    let source = root.join("source");
    let mut writer = start(&source, "write");
    writer.wait_for(&root.join("write.ready"));
    let profile = open_local_dir(&source).unwrap();
    match Snapshot::open(&profile) {
        Err(error) => assert_eq!(error.raw_os_error(), Some(32)),
        Ok(_) => panic!("the live Chromium database was not blocked"),
    }
    writer.close();

    let leveldb = PathBuf::from_iter(INDEXED_DB);
    let current = fs::read_to_string(source.join(&leveldb).join("CURRENT")).unwrap();
    let manifest = leveldb.join(current.strip_suffix('\n').unwrap());
    let original = fs::read(source.join(&manifest)).unwrap();

    let mut snapshot = Snapshot::open(&profile).unwrap().unwrap();
    assert!(snapshot.storage.iter().any(|(path, _)| *path == BLOBS));
    let target = Workspace::create(root).unwrap();
    snapshot.copy_to(target.directory()).unwrap();
    let mut reader = start(&target.path, "read");
    reader.wait_for(&root.join("read.ready"));
    reader.close();
    snapshot.recheck(&profile).unwrap();
    target.remove().unwrap();
    drop(snapshot);

    let mut snapshot = Snapshot::open(&profile).unwrap().unwrap();
    let damaged = Workspace::create(root).unwrap();
    snapshot.copy_to(damaged.directory()).unwrap();
    fs::write(damaged.path.join(&manifest), b"garbled Chromium manifest").unwrap();
    let mut reader = start(&damaged.path, "corrupt");
    reader.wait_for(&root.join("corrupt.ready"));
    reader.wait_for_exit();
    snapshot.recheck(&profile).unwrap();
    damaged.remove().unwrap();

    if let Some(executable) = std::env::var_os("TAVERN_BORN_SNAPSHOT_TEST_PACKAGED_READER") {
        drop(snapshot);
        let run_packaged = |workspace: Option<&Path>, mode: &str| {
            let mut command = Command::new(&executable);
            if let Some(workspace) = workspace {
                command
                    .arg("--read-windows-electron-snapshot-v1")
                    .arg(workspace)
                    .arg(mode);
            }
            let mut child = Browser(
                command
                    .env("LOCALAPPDATA", root)
                    .env("ELECTRON_NO_ATTACH_CONSOLE", "true")
                    .stdin(Stdio::null())
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn()
                    .unwrap(),
                root.join("unused.quit"),
            );
            let deadline = Instant::now() + Duration::from_secs(30);
            loop {
                if let Some(status) = child.0.try_wait().unwrap() {
                    break status.code();
                }
                assert!(Instant::now() < deadline, "Packaged reader did not exit");
                thread::sleep(Duration::from_millis(40));
            }
        };
        assert_eq!(run_packaged(None, "indexeddb"), Some(2));
        assert_eq!(run_packaged(Some(&source), "indexeddb"), Some(2));
        let redirected = root.join(format!("tavern-born-electron-snapshot-{}", Uuid::new_v4()));
        assert!(Command::new("node")
            .args([
                "-e",
                "require('node:fs').symlinkSync(process.argv[1], process.argv[2], 'junction')",
            ])
            .arg(&source)
            .arg(&redirected)
            .status()
            .unwrap()
            .success());
        assert_eq!(run_packaged(Some(&redirected), "indexeddb"), Some(2));
        fs::remove_dir(redirected).unwrap();
        assert!(!source.join("reader-backup.json").exists());
        let empty = Workspace::create(root).unwrap();
        assert_eq!(run_packaged(Some(&empty.path), "preferences-only"), Some(3));
        assert!(!empty.path.join("reader-backup.json").exists());
        empty.remove().unwrap();

        let mut snapshot = Snapshot::open(&profile).unwrap().unwrap();
        let packaged = Workspace::create(root).unwrap();
        snapshot.copy_to(packaged.directory()).unwrap();
        assert_eq!(run_packaged(Some(&packaged.path), "indexeddb"), Some(0));
        let backup_path = packaged.path.join("reader-backup.json");
        let bytes = fs::read(&backup_path).unwrap();
        let backup: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(backup["revision"], "snapshot-source-revision");
        let payload = &backup["payload"];
        assert_eq!(payload["kind"], "tavern-born-library-handoff");
        assert_eq!(payload["version"], 3);
        Uuid::parse_str(payload["id"].as_str().unwrap()).unwrap();
        assert_eq!(
            payload["characters"],
            serde_json::json!([{ "name": "Snapshot Hero" }])
        );
        assert_eq!(
            payload["playerState"]["desktop-migration-local-preferences-v1"]["tb.theme.accent"],
            "rose"
        );
        assert_eq!(run_packaged(Some(&packaged.path), "indexeddb"), Some(1));
        assert_eq!(fs::read(&backup_path).unwrap(), bytes);
        packaged.remove().unwrap();
        snapshot.recheck(&profile).unwrap();
        drop(snapshot);

        let mut snapshot = Snapshot::open(&profile).unwrap().unwrap();
        let damaged = Workspace::create(root).unwrap();
        snapshot.copy_to(damaged.directory()).unwrap();
        fs::write(damaged.path.join(&manifest), b"garbled Chromium manifest").unwrap();
        assert_eq!(run_packaged(Some(&damaged.path), "indexeddb"), Some(1));
        assert!(!damaged.path.join("reader-backup.json").exists());
        damaged.remove().unwrap();
        snapshot.recheck(&profile).unwrap();
        drop(snapshot);

        let mut snapshot = Snapshot::open(&profile).unwrap().unwrap();
        let preferences_only = Workspace::create(root).unwrap();
        snapshot.copy_to(preferences_only.directory()).unwrap();
        child_dir(preferences_only.directory(), "IndexedDB")
            .unwrap()
            .unwrap()
            .remove_open_dir_all()
            .unwrap();
        assert_eq!(
            run_packaged(Some(&preferences_only.path), "preferences-only"),
            Some(0)
        );
        let backup: serde_json::Value = serde_json::from_slice(
            &fs::read(preferences_only.path.join("reader-backup.json")).unwrap(),
        )
        .unwrap();
        assert!(backup["revision"].is_null());
        assert_eq!(backup["payload"]["characters"], serde_json::json!([]));
        assert_eq!(
            backup["payload"]["playerState"]["desktop-migration-local-preferences-v1"]
                ["tb.theme.accent"],
            "rose"
        );
        preferences_only.remove().unwrap();
        snapshot.recheck(&profile).unwrap();
        drop(snapshot);

        let mut snapshot = Snapshot::open(&profile).unwrap().unwrap();
        let damaged_preferences = Workspace::create(root).unwrap();
        snapshot.copy_to(damaged_preferences.directory()).unwrap();
        let local_leveldb = PathBuf::from_iter(LOCAL_STORAGE);
        let local_current =
            fs::read_to_string(source.join(&local_leveldb).join("CURRENT")).unwrap();
        let local_manifest = local_leveldb.join(local_current.strip_suffix('\n').unwrap());
        let original_local_manifest = fs::read(source.join(&local_manifest)).unwrap();
        fs::write(
            damaged_preferences.path.join(&local_manifest),
            b"garbled preferences manifest",
        )
        .unwrap();
        assert_eq!(
            run_packaged(Some(&damaged_preferences.path), "indexeddb"),
            Some(1)
        );
        assert!(!damaged_preferences.path.join("reader-backup.json").exists());
        damaged_preferences.remove().unwrap();
        snapshot.recheck(&profile).unwrap();
        assert_eq!(
            fs::read(source.join(local_manifest)).unwrap(),
            original_local_manifest
        );
    }
    assert_eq!(fs::read(source.join(manifest)).unwrap(), original);
}
