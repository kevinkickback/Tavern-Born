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
                assert!(self.0.try_wait().unwrap().is_none());
                assert!(
                    Instant::now() < deadline,
                    "Chromium did not open the fixture"
                );
                thread::sleep(Duration::from_millis(40));
            }
        }

        fn close(mut self) {
            fs::write(&self.1, b"quit").unwrap();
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
    fs::write(root.join("main.cjs"), r#"
        const { app, BrowserWindow } = require('electron');
        const fs = require('node:fs');
        const { join } = require('node:path');
        const mode = process.env.TB_SNAPSHOT_FIXTURE_MODE;
        app.whenReady().then(async () => {
          const window = new BrowserWindow({show: false});
          await window.loadFile(join(__dirname, 'fixture.html'));
          const result = await window.webContents.executeJavaScript(`(async (mode) => {
            const open = indexedDB.open('keyval-store');
            open.onupgradeneeded = () => open.result.createObjectStore('keyval');
            const db = await new Promise((resolve, reject) => {
              open.onsuccess = () => resolve(open.result);
              open.onerror = () => reject(open.error);
            });
            if (mode === 'write') {
              const tx = db.transaction('keyval', 'readwrite');
              tx.objectStore('keyval').put({ name: 'Snapshot Hero', portrait: new Blob([new Uint8Array(262144).fill(31)]) }, 'character');
              await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
              localStorage.setItem('accent', 'rose');
            }
            const tx = db.transaction('keyval');
            const request = tx.objectStore('keyval').get('character');
            const value = await new Promise((resolve, reject) => {
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
            const portrait = new Uint8Array(await value.portrait.arrayBuffer());
            db.close();
            return [value.name, localStorage.getItem('accent'), portrait.length, portrait[0], portrait.at(-1)];
          })(${JSON.stringify(mode)})`);
          if (JSON.stringify(result) !== '["Snapshot Hero","rose",262144,31,31]') throw Error(JSON.stringify(result));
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

    let mut snapshot = Snapshot::open(&profile).unwrap().unwrap();
    assert!(snapshot.storage.iter().any(|(path, _)| *path == BLOBS));
    let target = Workspace::create(root).unwrap();
    snapshot.copy_to(target.directory()).unwrap();
    let mut reader = start(&target.path, "read");
    reader.wait_for(&root.join("read.ready"));
    reader.close();
    snapshot.recheck(&profile).unwrap();
}
