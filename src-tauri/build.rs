use std::{env, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=../resources/srd");
    println!("cargo:rerun-if-changed=../scripts/embed-tauri-srd.mjs");
    println!("cargo:rerun-if-changed=../scripts/check-bundle-budget.mjs");
    println!("cargo:rerun-if-changed=../src/lib/5etools/bundledManifest.ts");
    println!("cargo:rerun-if-env-changed=TAVERN_BORN_PORTABLE_READER_DIGEST");

    let output = env::var_os("OUT_DIR").expect("Cargo did not provide an output directory");
    let embedded = Command::new("node")
        .arg("../scripts/embed-tauri-srd.mjs")
        .arg(output)
        .status()
        .expect("Node is required to prepare the Included SRD during the Tauri build");
    assert!(embedded.success(), "Could not prepare Tauri's Included SRD");

    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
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
        ]),
    ))
    .expect("Tavern Born's Tauri application manifest could not be built");
}
