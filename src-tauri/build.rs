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
        if env::var("TAVERN_BORN_PORTABLE_MIGRATION").as_deref() == Ok("1")
            || env::var("TAVERN_BORN_MACHINE_PROFILE_MIGRATION").as_deref() == Ok("1")
        {
            println!("cargo:rerun-if-changed=../scripts/embed-windows-snapshot-reader.mjs");
            println!("cargo:rerun-if-changed=../electron/profileHandoffSnapshot.js");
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
        ]));
    tauri_build::try_build(attributes)
        .expect("Tavern Born's Tauri application manifest could not be built");
}
