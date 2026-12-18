#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app_updates;
#[cfg(debug_assertions)]
mod devtools;
mod electron_profile;
#[cfg(windows)]
mod electron_setup;
mod file_export;
mod included_srd;
#[cfg(target_os = "linux")]
mod linux_appimage_cutover;
#[cfg(target_os = "linux")]
mod linux_appimage_migration;
#[cfg(target_os = "linux")]
mod linux_debian_migration;
#[cfg(target_os = "linux")]
mod linux_debian_relaunch;
mod local_catalog;
#[cfg(target_os = "macos")]
mod macos_bundle_cutover;
#[cfg(target_os = "macos")]
mod macos_quit;
mod posix_activation;
#[cfg(unix)]
mod posix_destination;
#[cfg(unix)]
mod posix_source;
mod profile_handoff;
#[cfg(windows)]
mod setup_launcher;
#[cfg(windows)]
mod setup_preparation;
mod window_close;
#[cfg(windows)]
mod windows_acl;
#[cfg(windows)]
mod windows_destination;
#[cfg(windows)]
mod windows_paths;
#[cfg(windows)]
mod windows_portable_migration;
#[cfg(windows)]
mod windows_source_snapshot;

use app_updates::{
    cancel_app_update, check_app_update, download_app_update, install_app_update,
    open_app_releases, AppUpdates,
};
use electron_profile::inspect_electron_profile;
use file_export::{begin_export, cancel_export, write_export_chunk, FileExports};
use included_srd::{included_srd_manifest, read_included_srd};
use local_catalog::{
    approve_local_catalog, begin_local_catalog, discard_local_catalog, end_local_catalog,
    pick_local_catalog, read_local_catalog, verify_local_catalog, LocalCatalog,
};
use profile_handoff::{
    abort_profile_handoff, finish_profile_handoff, profile_handoff_mode, read_profile_handoff,
    ProfileHandoff,
};
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent},
    Manager, Url, WebviewUrl, WebviewWindowBuilder,
};
#[cfg(windows)]
use tauri_plugin_window_controls::WindowControlsBuilderExt;
use window_close::{resolve_window_close, watch_window_close, WindowClose};

pub(crate) const APP_IDENTIFIER: &str = "com.tavernborn.app";
#[cfg(target_os = "macos")]
const QUIT_MENU_ID: &str = "tavern-born-quit";

#[cfg(target_os = "macos")]
fn guarded_macos_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, MenuItemKind};

    let menu = Menu::default(app)?;
    let Some(MenuItemKind::Submenu(app_menu)) = menu.items()?.into_iter().next() else {
        return Err(tauri::Error::UnexpectedMenuKind);
    };
    let items = app_menu.items()?;
    let Some(MenuItemKind::Predefined(quit)) = items.last() else {
        return Err(tauri::Error::UnexpectedMenuKind);
    };
    let quit_item = MenuItem::with_id(app, QUIT_MENU_ID, quit.text()?, true, Some("CmdOrCtrl+Q"))?;
    app_menu.remove(quit)?;
    app_menu.append(&quit_item)?;
    Ok(menu)
}

fn can_open_external_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.has_host()
        && url.username().is_empty()
        && url.password().is_none()
}

#[tauri::command]
fn open_external_link(url: Url) -> Result<(), &'static str> {
    if !can_open_external_url(&url) {
        return Err("Only HTTPS links without credentials can be opened.");
    }
    tauri_plugin_opener::open_url(url.as_str(), None::<&str>)
        .map_err(|_| "The link could not be opened in your browser.")
}

#[cfg(test)]
mod external_link_tests {
    use super::*;

    #[test]
    fn only_opens_https_without_embedded_credentials() {
        assert!(can_open_external_url(
            &Url::parse("https://github.com/kevinkickback/Tavern-Born").unwrap()
        ));
        for url in [
            "http://github.com/kevinkickback/Tavern-Born",
            "https://user:secret@example.org/",
            "file:///tmp/example",
            "mailto:help@example.org",
        ] {
            assert!(!can_open_external_url(&Url::parse(url).unwrap()), "{url}");
        }
    }
}

fn main() {
    #[cfg(target_os = "linux")]
    if let Err(error) = linux_debian_relaunch::relaunch_from_electron() {
        eprintln!("Tavern Born could not restart after the Debian update: {error}");
        std::process::exit(1);
    }
    #[cfg(not(windows))]
    if std::env::args_os().skip(1).any(|arg| {
        arg == profile_handoff::SETUP_VERIFICATION_FLAG
            || arg == profile_handoff::SETUP_PROMOTION_FLAG
            || arg == profile_handoff::SETUP_PREPARATION_FLAG
    }) {
        eprintln!("Setup migration requires Windows.");
        std::process::exit(1);
    }

    #[cfg(target_os = "macos")]
    if macos_bundle_cutover::check_upgrade_launch() {
        return;
    }

    let context = tauri::generate_context!();
    #[cfg(target_os = "macos")]
    if let Err(error) = profile_handoff::check_macos_transfer_launch(&context.config().identifier) {
        eprintln!("{error}");
        std::process::exit(1);
    }
    #[cfg(target_os = "macos")]
    if let Some(result) = macos_bundle_cutover::place_from_launch(&context.config().identifier) {
        if let Err(error) = result {
            eprintln!("Tavern Born could not place the macOS app bundle: {error}");
            std::process::exit(1);
        }
        return;
    }
    #[cfg(windows)]
    let version = context.package_info().version.to_string();
    #[cfg(windows)]
    if let Some(result) =
        setup_launcher::publisher_from_launch(&context.config().identifier, &version)
    {
        if let Err(error) = result {
            eprintln!("Tavern Born could not publish the verified shared installation: {error}");
            std::process::exit(1);
        }
        return;
    }
    #[cfg(windows)]
    if let Some(status) = electron_setup::probe_from_launch() {
        std::process::exit(status);
    }
    #[cfg(windows)]
    if let Some(status) = windows_source_snapshot::from_launch() {
        std::process::exit(status);
    }
    #[cfg(windows)]
    let profile_migration = match windows_portable_migration::authorize(context.config(), &version)
    {
        Ok(migration) => migration,
        Err(error) => {
            eprintln!("Tavern Born could not verify the Windows profile migration: {error}");
            stop_incomplete_shared_migration()
        }
    };
    #[cfg(windows)]
    if let Some(status) =
        windows_portable_migration::reader_from_launch(profile_migration.is_some())
    {
        std::process::exit(status);
    }
    #[cfg(windows)]
    let profile_worker =
        windows_portable_migration::worker_from_launch(profile_migration.is_some())
            .unwrap_or_else(|_| std::process::exit(1));
    #[cfg(windows)]
    let updater_public_key = context
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|updater| updater.get("pubkey"))
        .and_then(serde_json::Value::as_str);
    #[cfg(windows)]
    if let Some(result) = setup_launcher::from_launch(
        &context.config().identifier,
        &version,
        profile_worker,
        updater_public_key,
    ) {
        if let Err(error) = result {
            eprintln!("{error}");
            std::process::exit(1);
        }
        return;
    }
    #[cfg(windows)]
    let windows_source_empty = match profile_migration.as_ref().map_or(Ok(false), |migration| {
        windows_portable_migration::on_launch(context.config(), &version, migration)
    }) {
        Ok(empty) => empty,
        Err(error) => {
            eprintln!("Tavern Born paused the Windows save transfer: {error}");
            if matches!(
                profile_migration,
                Some(windows_portable_migration::Migration::Machine { .. })
            ) {
                stop_incomplete_shared_migration();
            }
            false
        }
    };
    #[cfg(windows)]
    let handoff = match setup_preparation::from_launch(&context.config().identifier, &version) {
        Some(Ok(handoff)) => handoff,
        Some(Err(error)) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
        None => ProfileHandoff::from_launch(
            &context.config().identifier,
            profile_worker
                || matches!(
                    profile_migration,
                    Some(windows_portable_migration::Migration::Portable)
                ),
        ),
    };
    #[cfg(not(windows))]
    let handoff = ProfileHandoff::from_launch(&context.config().identifier);
    // Finder may launch the staged app while the installer waits for approval.
    // Only the installer can start its transfer or publication modes.
    #[cfg(target_os = "macos")]
    if !handoff.mode.terminal() {
        if macos_bundle_cutover::opened_staged_app() {
            return;
        }
        if macos_bundle_cutover::opened_from_uninstalled_volume() {
            if let Err(error) = macos_bundle_cutover::show_install_instructions(context) {
                eprintln!("Tavern Born could not show its macOS install instructions: {error}");
            }
            return;
        }
    }
    #[cfg(windows)]
    drop(profile_migration);

    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_window_controls::init());
    #[cfg(windows)]
    let builder = if handoff.mode.terminal() {
        builder
    } else {
        use tauri_plugin_window_state::StateFlags;
        builder.plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .with_filter(|label| label == "main")
                .build(),
        )
    };
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(guarded_macos_menu)
        .on_menu_event(|app, event| {
            if event.id() == QUIT_MENU_ID {
                // AppKit's predefined Quit bypasses the main window's draft guard.
                if let Some(window) = app.get_webview_window("main") {
                    if let Err(error) = window.close() {
                        eprintln!("Tavern Born could not request window close: {error}");
                    }
                }
            }
        });
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(handoff)
        .manage(FileExports::default())
        .manage(WindowClose::default())
        .manage(AppUpdates::default())
        .on_page_load(|webview, event| {
            if webview.label() == "main" && event.event() == PageLoadEvent::Started {
                #[cfg(target_os = "linux")]
                if let Err(error) = webview.window().set_decorations(true) {
                    eprintln!("Tavern Born could not restore the Linux title bar: {error}");
                }
                webview.state::<LocalCatalog>().reset();
                webview.state::<FileExports>().reset();
                webview.state::<WindowClose>().reset();
            }
        })
        .invoke_handler(tauri::generate_handler![
            read_profile_handoff,
            posix_activation::read_posix_activation,
            posix_activation::read_posix_activation_frame,
            finish_profile_handoff,
            profile_handoff_mode,
            abort_profile_handoff,
            inspect_electron_profile,
            included_srd_manifest,
            read_included_srd,
            pick_local_catalog,
            discard_local_catalog,
            approve_local_catalog,
            begin_local_catalog,
            verify_local_catalog,
            end_local_catalog,
            read_local_catalog,
            begin_export,
            write_export_chunk,
            cancel_export,
            watch_window_close,
            resolve_window_close,
            check_app_update,
            download_app_update,
            cancel_app_update,
            install_app_update,
            open_app_releases,
            open_external_link
        ])
        .setup(move |app| {
            #[cfg(target_os = "linux")]
            if !app.state::<ProfileHandoff>().mode.terminal() {
                if let Err(error) = linux_appimage_migration::before_open(app.handle()) {
                    if error
                        .downcast_ref::<std::io::Error>()
                        .is_some_and(|error| error.kind() == std::io::ErrorKind::WouldBlock)
                    {
                        app.handle().exit(0);
                        return Ok(());
                    }
                    app.manage(linux_appimage_migration::Paused);
                    eprintln!("Tavern Born paused the AppImage save transfer: {error}");
                }
                if let Err(error) = linux_debian_migration::before_open(app.handle()) {
                    if error
                        .downcast_ref::<std::io::Error>()
                        .is_some_and(|error| error.kind() == std::io::ErrorKind::WouldBlock)
                    {
                        app.handle().exit(0);
                        return Ok(());
                    }
                    app.manage(linux_appimage_migration::Paused);
                    eprintln!("Tavern Born paused the Debian save transfer: {error}");
                }
            }
            #[cfg(windows)]
            if windows_source_empty {
                app.manage(windows_portable_migration::EmptyLegacyProfile);
            }
            #[cfg(windows)]
            let cutover_profile = profile_handoff::reserve_default_profile(app.handle())?;
            #[cfg(unix)]
            let persistent_profile = match posix_destination::reserve_profile(
                app.handle(),
                app.state::<ProfileHandoff>().mode.terminal(),
            ) {
                Err(tauri::Error::Io(error)) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    app.handle()
                        .exit(i32::from(app.state::<ProfileHandoff>().mode.terminal()));
                    return Ok(());
                }
                result => result?,
            };
            app.manage(LocalCatalog::new(
                app.path()
                    .app_local_data_dir()?
                    .join("local-catalog-grants"),
            ));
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

            let title = if app.config().identifier == APP_IDENTIFIER && !tauri::is_dev() {
                "Tavern Born"
            } else {
                "Tavern Born (Tauri Preview)"
            };
            let visible = !app.state::<ProfileHandoff>().mode.terminal();
            #[cfg(target_os = "macos")]
            if visible {
                if let Err(error) = macos_quit::install(app.handle()) {
                    eprintln!("{error}");
                }
            }
            let inspector_enabled = cfg!(debug_assertions) && tauri::is_dev() && visible;
            #[cfg(debug_assertions)]
            let react_inspector =
                inspector_enabled.then(|| devtools::ReactInspector::new(&app_url));
            let window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title(title)
                    .inner_size(1280.0, 800.0)
                    .min_inner_size(1080.0, 768.0)
                    .visible(visible)
                    .devtools(inspector_enabled)
                    .on_navigation(move |url| {
                        url.scheme() == app_url.scheme()
                            && url.host_str() == app_url.host_str()
                            && url.port_or_known_default() == app_url.port_or_known_default()
                            && url.username().is_empty()
                            && url.password().is_none()
                    })
                    .on_new_window(|_, _| NewWindowResponse::Deny);
            #[cfg(windows)]
            let window = window.window_controls_height(32);
            #[cfg(target_os = "macos")]
            let window = window
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true);
            #[cfg(windows)]
            let window = match cutover_profile {
                Some(profile) => window.data_directory(profile).use_https_scheme(false),
                None => window,
            };
            #[cfg(target_os = "linux")]
            let window = match persistent_profile {
                Some(profile) => window.data_directory(profile),
                None => window,
            };
            #[cfg(all(unix, not(target_os = "linux")))]
            let _ = persistent_profile;
            #[cfg(debug_assertions)]
            let window = match &react_inspector {
                Some(inspector) => window.initialization_script(inspector.initialization_script()),
                None => window,
            };

            let _window = window.build()?;
            #[cfg(debug_assertions)]
            if let Some(inspector) = react_inspector {
                _window.open_devtools();
                if let Err(error) = inspector.open(app) {
                    eprintln!("Could not open React Developer Tools: {error}");
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                window.state::<WindowClose>().handle(event);
                #[cfg(debug_assertions)]
                if matches!(event, tauri::WindowEvent::Destroyed) {
                    devtools::close_react_inspector(window.app_handle());
                }
            }
        })
        .run(context)
        .expect("Tavern Born's Tauri preview could not start");
}

#[cfg(windows)]
fn stop_incomplete_shared_migration() -> ! {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};

    let title = windows_paths::wide("Tavern Born");
    let message = windows_paths::wide(
        "Tavern Born could not finish the shared installation update. Keep the existing installation and backup files and retry the update.",
    );
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            message.as_ptr(),
            title.as_ptr(),
            MB_OK | MB_ICONERROR,
        )
    };
    std::process::exit(1)
}
