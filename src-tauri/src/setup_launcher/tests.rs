use super::*;
use std::fs;

#[test]
fn native_update_has_fixed_arguments_and_rejects_cancellation_or_failure() {
    let native = StandardSetup::from_option(std::ffi::OsStr::new("--tauri-update")).unwrap();
    assert_eq!(native, StandardSetup::TauriUpdate);
    assert_eq!(
        native.installer_args(),
        ["/CurrentUser", "/P", "/UPDATE", "/R"]
    );
    assert!(native.accepts_exit_code(Some(0)));
    for code in [Some(1), Some(2), None] {
        assert!(!native.accepts_exit_code(code));
    }
    assert!(StandardSetup::from_option(std::ffi::OsStr::new("--tauri-update /S")).is_none());
    let interactive = StandardSetup::from_option(std::ffi::OsStr::new("--standard-setup")).unwrap();
    assert_eq!(interactive.installer_args(), ["/CurrentUser"]);
    assert!(interactive.accepts_exit_code(Some(1)));
    let silent =
        StandardSetup::from_option(std::ffi::OsStr::new("--silent-standard-setup")).unwrap();
    assert_eq!(silent.installer_args(), ["/CurrentUser", "/S"]);
    assert!(!silent.accepts_exit_code(Some(1)));
}

struct BridgeLayout(PathBuf);

impl BridgeLayout {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("tb-setup-launch-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        make_private(&root);
        Self(root)
    }

    fn write(&self) -> String {
        let bridge = self.0.join(BRIDGE_DIR);
        fs::create_dir_all(bridge.join("resources/tauri-migration")).unwrap();
        fs::write(self.0.join(EXECUTABLE), b"tauri receiver").unwrap();
        let mut catalog = serde_json::Map::new();
        let files = [
            (EXECUTABLE, &b"bridge executable"[..]),
            (BRIDGE_RECEIVER, &b"tauri receiver"[..]),
            (BRIDGE_RENDERER, &b"renderer resources"[..]),
        ];
        for (path, content) in files {
            fs::write(bridge.join(path), content).unwrap();
            catalog.insert(
                path.to_owned(),
                serde_json::json!({
                    "bytes": content.len(), "sha256": hex_digest(&Sha256::digest(content)),
                }),
            );
        }
        let manifest =
            serde_json::to_vec(&serde_json::json!({ "version": 1, "files": catalog })).unwrap();
        fs::write(self.0.join(MANIFEST_FILE), &manifest).unwrap();
        hex_digest(&Sha256::digest(&manifest))
    }
}

pub(super) fn make_private(root: &Path) {
    let user = format!(
        "{}\\{}:(OI)(CI)F",
        std::env::var("USERDOMAIN").unwrap(),
        std::env::var("USERNAME").unwrap()
    );
    let access = Command::new("icacls.exe")
        .arg(root)
        .args(["/grant:r", &user, "/inheritance:r"])
        .output()
        .unwrap();
    assert!(
        access.status.success(),
        "{}",
        String::from_utf8_lossy(&access.stderr)
    );
}

impl Drop for BridgeLayout {
    fn drop(&mut self) {
        let root = &self.0;
        let bridge = root.join(BRIDGE_DIR);
        for path in [
            root.join(EXECUTABLE),
            root.join(MANIFEST_FILE),
            root.join(INSTALLER),
            root.join("unlisted.dll"),
            bridge.join(EXECUTABLE),
            bridge.join(BRIDGE_RENDERER),
            bridge.join(BRIDGE_RECEIVER),
            bridge.join("unlisted.dll"),
        ] {
            let _ = fs::remove_file(path);
        }
        for dir in [
            bridge.join("resources/tauri-migration"),
            bridge.join("resources"),
            bridge,
            root.clone(),
        ] {
            let _ = fs::remove_dir(dir);
        }
    }
}

#[test]
fn pins_each_bridge_file_and_rejects_substitution_or_extra_files() {
    let layout = BridgeLayout::new();
    let digest = layout.write();
    let dir = open_local_dir(&layout.0).unwrap();
    let executable = layout.0.join(EXECUTABLE);
    let bridge = layout.0.join(BRIDGE_DIR);
    let renderer = bridge.join(BRIDGE_RENDERER);
    let pinned = attest_bridge(&dir, &digest, &executable).unwrap();
    assert!(fs::OpenOptions::new().write(true).open(&renderer).is_err());
    drop(pinned);
    assert!(attest_bridge(&dir, &"0".repeat(64), &executable).is_err());
    fs::write(
        layout.0.join("unlisted.dll"),
        b"extra file next to verifier",
    )
    .unwrap();
    assert!(attest_bridge(&dir, &digest, &executable).is_err());
    fs::remove_file(layout.0.join("unlisted.dll")).unwrap();
    fs::write(bridge.join("unlisted.dll"), b"extra file").unwrap();
    assert!(attest_bridge(&dir, &digest, &executable).is_err());
    fs::remove_file(bridge.join("unlisted.dll")).unwrap();
    fs::write(&renderer, b"different content!").unwrap();
    assert!(attest_bridge(&dir, &digest, &executable).is_err());
    fs::write(&renderer, b"renderer resources").unwrap();
    let broadened = Command::new("icacls.exe")
        .arg(&bridge)
        .args(["/grant:r", "*S-1-1-0:(OI)(CI)M"])
        .output()
        .unwrap();
    assert!(broadened.status.success());
    assert!(attest_bridge(&dir, &digest, &executable).is_err());
}

#[test]
fn pins_the_manifest_bound_inner_installer_until_preflight_finishes() {
    let layout = BridgeLayout::new();
    let bridge_only = layout.write();
    let directory = open_local_dir(&layout.0).unwrap();
    let executable = layout.0.join(EXECUTABLE);
    let installer = layout.0.join(INSTALLER);
    let contents = b"pinned installer fixture";
    let manifest = layout.0.join(MANIFEST_FILE);
    fs::write(&installer, contents).unwrap();
    assert!(attest_bridge(&directory, &bridge_only, &executable).is_err());
    let mut v2: serde_json::Value = serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
    v2["version"] = 2.into();
    v2["installer"] = serde_json::json!({
        "bytes": contents.len(),
        "sha256": hex_digest(&Sha256::digest(contents))
    });
    let bytes = serde_json::to_vec(&v2).unwrap();
    fs::write(manifest, &bytes).unwrap();
    let digest = hex_digest(&Sha256::digest(bytes));
    let pinned = attest_bridge(&directory, &digest, &executable).unwrap();
    assert!(fs::OpenOptions::new().write(true).open(&installer).is_err());
    assert!(fs::remove_file(&installer).is_err());
    drop(pinned);
    fs::write(&installer, b"other installer fixture!").unwrap();
    assert!(attest_bridge(&directory, &digest, &executable).is_err());
}

#[test]
fn native_setup_pins_the_exact_flat_payload_and_refuses_an_electron_tree() {
    let layout = BridgeLayout::new();
    let receiver = b"native supervisor fixture";
    let installer = b"paired installer fixture";
    fs::write(layout.0.join(EXECUTABLE), receiver).unwrap();
    fs::write(layout.0.join(INSTALLER), installer).unwrap();
    let artifact = |bytes: &[u8]| serde_json::json!({"bytes": bytes.len(), "sha256": hex_digest(&Sha256::digest(bytes))});
    let bytes = serde_json::to_vec(&serde_json::json!({
        "version": 4,
        "receiver": artifact(receiver),
        "installer": artifact(installer)
    }))
    .unwrap();
    fs::write(layout.0.join(MANIFEST_FILE), &bytes).unwrap();
    let digest = hex_digest(&Sha256::digest(&bytes));
    let directory = open_local_dir(&layout.0).unwrap();
    let executable = layout.0.join(EXECUTABLE);
    let attested = attest_bridge(&directory, &digest, &executable).unwrap();
    assert_eq!(
        attested.native_receiver,
        Some(hex_digest(&Sha256::digest(receiver)))
    );
    assert!(fs::OpenOptions::new()
        .write(true)
        .open(&executable)
        .is_err());
    assert!(fs::remove_file(layout.0.join(INSTALLER)).is_err());
    drop(attested);
    fs::create_dir(layout.0.join(BRIDGE_DIR)).unwrap();
    assert!(attest_bridge(&directory, &digest, &executable).is_err());
    fs::remove_dir(layout.0.join(BRIDGE_DIR)).unwrap();
    fs::write(layout.0.join(INSTALLER), b"changed installer bytes").unwrap();
    assert!(attest_bridge(&directory, &digest, &executable).is_err());
}

#[test]
fn reopens_only_its_own_reservation_and_preserves_unrelated_files() {
    let layout = BridgeLayout::new();
    let target = layout.0.join("replacement");
    let owner = b"verified replacement identity";
    let scope = Scope::CurrentUser;
    assert!(reservation::reopen(scope, &target, owner).is_err());
    let reservation = reservation::reserve(scope, &target, owner).unwrap();
    drop(reservation);
    fs::write(target.join(EXECUTABLE), b"partial application data").unwrap();
    assert!(reservation::reopen(scope, &target, owner).is_ok());
    assert!(reservation::reopen(scope, &target, b"a different update").is_err());
    assert!(reservation::reserve(scope, &target, owner).is_ok());
    assert!(reservation::reserve(scope, &target, b"a different update").is_err());
    let unrelated = target.join("unrelated.txt");
    fs::write(&unrelated, b"keep").unwrap();
    assert!(reservation::reserve(scope, &target, owner).is_err());
    assert_eq!(fs::read(&unrelated).unwrap(), b"keep");
    fs::remove_file(unrelated).unwrap();
    fs::remove_file(target.join(EXECUTABLE)).unwrap();
    fs::remove_file(target.join(reservation::MARKER)).unwrap();
    fs::remove_dir(target).unwrap();
}

#[test]
fn accepts_only_one_exact_verification_receipt_with_a_browser_pid() {
    let prefix = "TAVERN_BORN_HANDOFF_V2 id digest revision ";
    assert_eq!(
        receipt_pid(format!("{prefix}123\n").as_bytes(), prefix),
        Some(123)
    );
    for suffix in ["0\n", "+123\n", "123\nother output", "123", "123\n\n"] {
        assert_eq!(
            receipt_pid(format!("{prefix}{suffix}").as_bytes(), prefix),
            None
        );
    }
    assert_eq!(receipt_pid(b"wrong prefix 123\n", prefix), None);
}

#[test]
fn promotion_grant_requires_readiness_for_the_exact_staged_library() {
    let suffix = "transfer frame-digest revision ";
    let challenge = uuid::Uuid::new_v4();
    let ready = format!("{PROMOTION_READY} {suffix}{challenge} 123\n");
    assert_eq!(
        promotion_challenge(ready.as_bytes(), suffix),
        Some((challenge, 123))
    );
    assert_eq!(
        promotion_challenge(ready.as_bytes(), "transfer frame-digest unrelated "),
        None
    );
    assert_eq!(
        promotion_challenge(format!("{ready}extra\n").as_bytes(), suffix),
        None
    );
}

#[test]
fn reads_a_complete_report_while_the_sender_keeps_its_pipe_open() {
    let mut stdout = io::Cursor::new(b"\r\n{\"report\":true}\ntrailing".as_slice());
    assert_eq!(
        read_preparation_line(&mut stdout).unwrap(),
        b"{\"report\":true}\n"
    );
    let mut remaining = String::new();
    stdout.read_to_string(&mut remaining).unwrap();
    assert_eq!(remaining, "trailing");
    assert!(read_preparation_line(&mut io::Cursor::new(b"{}".as_slice())).is_err());
    let mut over_limit = vec![b' '; MAX_REQUEST as usize];
    over_limit.push(b'\n');
    assert!(read_preparation_line(&mut io::Cursor::new(over_limit)).is_err());
}

#[test]
fn job_supervisor_ends_descendants_when_the_supervisor_exits() {
    const MODE: &str = "TB_TEST_SETUP_JOB_MODE";
    const INVOCATION_RESULT: &str = "TB_TEST_SETUP_ACTIVATION_RESULT";
    const TEST: &str =
        "setup_launcher::tests::job_supervisor_ends_descendants_when_the_supervisor_exits";
    let this = std::env::current_exe().unwrap();
    match std::env::var(MODE).as_deref() {
        Ok("worker") => thread::sleep(Duration::from_secs(30)),
        Ok("activated") => {
            thread::sleep(Duration::from_millis(300));
            fs::write(std::env::var_os(INVOCATION_RESULT).unwrap(), b"still open").unwrap();
        }
        Ok("supervisor") => {
            own_child_processes(true).unwrap();
            let child = Command::new(&this)
                .args(["--exact", TEST])
                .env(MODE, "worker")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            Command::new(&this)
                .args(["--exact", TEST])
                .env(MODE, "activated")
                .creation_flags(CREATE_BREAKAWAY_FROM_JOB)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let mut stdout = io::stdout().lock();
            writeln!(stdout, "setup-worker {}", child.id()).unwrap();
            stdout.flush().unwrap();
            std::process::exit(0);
        }
        _ => {
            let layout = BridgeLayout::new();
            let result = layout.0.join("activation.txt");
            let output = Command::new(this)
                .args(["--exact", TEST, "--nocapture"])
                .env(MODE, "supervisor")
                .env(INVOCATION_RESULT, &result)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            let text = String::from_utf8(output.stdout).unwrap();
            let pid = text
                .lines()
                .find_map(|line| line.strip_prefix("setup-worker "))
                .unwrap()
                .parse::<u32>()
                .unwrap();
            wait_for_browser_exit(pid).unwrap();
            let deadline = Instant::now() + Duration::from_secs(5);
            while !result.exists() && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(50));
            }
            assert_eq!(fs::read(&result).unwrap(), b"still open");
            fs::remove_file(result).unwrap();
        }
    }
}
