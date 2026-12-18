use std::{env, fs, path::Path, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=../resources/srd");
    println!("cargo:rerun-if-changed=../scripts/embed-tauri-srd.mjs");
    println!("cargo:rerun-if-changed=../scripts/check-bundle-budget.mjs");
    println!("cargo:rerun-if-changed=../src/lib/5etools/bundledManifest.ts");
    println!("cargo:rerun-if-env-changed=TAVERN_BORN_PORTABLE_MIGRATION");
    println!("cargo:rerun-if-env-changed=TAVERN_BORN_MACHINE_PROFILE_MIGRATION");
    println!("cargo:rerun-if-changed=windows-app.manifest");

    let output = env::var_os("OUT_DIR").expect("Cargo did not provide an output directory");
    let embedded = Command::new("node")
        .arg("../scripts/embed-tauri-srd.mjs")
        .arg(&output)
        .status()
        .expect("Node is required to prepare the Included SRD during the Tauri build");
    assert!(embedded.success(), "Could not prepare Tauri's Included SRD");

    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        prepare_machine_publisher(Path::new(&output));
        if env::var("TAVERN_BORN_PORTABLE_MIGRATION").as_deref() == Ok("1")
            || env::var("TAVERN_BORN_MACHINE_PROFILE_MIGRATION").as_deref() == Ok("1")
        {
            println!("cargo:rerun-if-changed=../scripts/embed-windows-snapshot-reader.mjs");
            println!("cargo:rerun-if-changed=../migration/profileHandoffSnapshot.js");
            println!("cargo:rerun-if-changed=../package-lock.json");
            let reader = Command::new("node")
                .arg("../scripts/embed-windows-snapshot-reader.mjs")
                .arg(&output)
                .status()
                .expect("Node is required to compile the Windows migration reader");
            assert!(
                reader.success(),
                "Could not prepare the Windows migration reader"
            );
        } else {
            fs::write(Path::new(&output).join("windows-snapshot-reader.html"), b"")
                .expect("Could not prepare the empty Windows reader asset");
        }
    }

    let attributes = tauri_build::Attributes::new()
        .windows_attributes(
            tauri_build::WindowsAttributes::new()
                .app_manifest(include_str!("windows-app.manifest")),
        )
        .app_manifest(tauri_build::AppManifest::new().commands(&[
            "read_profile_handoff",
            "read_posix_activation",
            "read_posix_activation_frame",
            "finish_profile_handoff",
            "profile_handoff_mode",
            "abort_profile_handoff",
            "inspect_electron_profile",
            "included_srd_manifest",
            "read_included_srd",
            "pick_local_catalog",
            "discard_local_catalog",
            "approve_local_catalog",
            "begin_local_catalog",
            "verify_local_catalog",
            "end_local_catalog",
            "read_local_catalog",
            "begin_export",
            "write_export_chunk",
            "cancel_export",
            "watch_window_close",
            "resolve_window_close",
            "check_app_update",
            "download_app_update",
            "cancel_app_update",
            "install_app_update",
            "open_app_releases",
            "open_external_link",
        ]));
    tauri_build::try_build(attributes)
        .expect("Tavern Born's Tauri application manifest could not be built");
}

fn prepare_machine_publisher(output: &Path) {
    const SETUP: &str = "TAVERN_BORN_MACHINE_PUBLISHER_SETUP";
    const RECEIVER: &str = "TAVERN_BORN_MACHINE_PUBLISHER_RECEIVER_SHA256";
    const UNINSTALLER: &str = "TAVERN_BORN_MACHINE_PUBLISHER_UNINSTALLER";
    println!("cargo:rerun-if-env-changed={SETUP}");
    println!("cargo:rerun-if-env-changed={RECEIVER}");
    println!("cargo:rerun-if-env-changed={UNINSTALLER}");
    let executable = output.join("machine-publisher-setup.exe");
    let identity = output.join("machine-publisher-receiver.txt");
    let uninstaller = output.join("machine-publisher-uninstaller.exe");
    match (
        env::var_os(SETUP),
        env::var_os(RECEIVER),
        env::var_os(UNINSTALLER),
    ) {
        (None, None, None) => {
            fs::write(executable, []).expect("write the empty machine publisher payload");
            fs::write(identity, []).expect("write the empty machine publisher identity");
            fs::write(uninstaller, []).expect("write the empty machine uninstaller");
        }
        (Some(setup), Some(digest), Some(uninstall)) => {
            // The publisher is launched through UAC from the verified update
            // workspace. Resolve load-time system DLLs only from System32.
            println!("cargo:rustc-link-arg-bin=tavern-born-tauri-preview=/DEPENDENTLOADFLAG:0x800");
            let setup = Path::new(&setup);
            let metadata = fs::metadata(setup).expect("read the machine installer");
            assert!(metadata.is_file() && (1..=256 * 1024 * 1024).contains(&metadata.len()));
            let digest = digest
                .to_str()
                .expect("read the installed receiver identity");
            assert!(
                digest.len() == 64
                    && digest
                        .bytes()
                        .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
            );
            println!("cargo:rerun-if-changed={}", setup.display());
            let uninstall = Path::new(&uninstall);
            println!("cargo:rerun-if-changed={}", uninstall.display());
            let bytes = fs::read(uninstall).expect("read the machine uninstaller");
            assert!(bytes.starts_with(b"MZ") && bytes.len() <= 1024 * 1024);
            fs::copy(setup, executable).expect("embed the paired machine installer");
            fs::write(identity, digest).expect("embed the paired machine receiver identity");
            fs::write(uninstaller, bytes).expect("embed the paired machine uninstaller");
        }
        _ => panic!(
            "the machine publisher requires its installer, receiver identity, and uninstaller"
        ),
    }
}
