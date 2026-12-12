#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod included_srd;
mod profile_handoff;

use included_srd::{included_srd_manifest, read_included_srd};
use profile_handoff::{finish_profile_handoff, read_profile_handoff, ProfileHandoff};
use tauri::{webview::NewWindowResponse, Url, WebviewUrl, WebviewWindowBuilder};

fn main() {
    tauri::Builder::default()
        .manage(ProfileHandoff::from_launch())
        .invoke_handler(tauri::generate_handler![
            read_profile_handoff,
            finish_profile_handoff,
            included_srd_manifest,
            read_included_srd
        ])
        .setup(|app| {
            let app_url = if tauri::is_dev() {
                app.config()
                    .build
                    .dev_url
                    .clone()
                    .ok_or("The Tauri development URL is missing.")?
            } else if cfg!(target_os = "windows") {
                Url::parse("http://tauri.localhost")?
            } else {
                Url::parse("tauri://localhost")?
            };

            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Tavern Born (Tauri Preview)")
                .inner_size(1280.0, 800.0)
                .on_navigation(move |url| {
                    url.scheme() == app_url.scheme()
                        && url.host_str() == app_url.host_str()
                        && url.port_or_known_default() == app_url.port_or_known_default()
                        && url.username().is_empty()
                        && url.password().is_none()
                })
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Tavern Born's Tauri preview could not start");
}
