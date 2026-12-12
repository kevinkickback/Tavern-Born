fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new()
                .commands(&["read_profile_handoff", "finish_profile_handoff"]),
        ),
    )
    .expect("Tavern Born's Tauri application manifest could not be built");
}
