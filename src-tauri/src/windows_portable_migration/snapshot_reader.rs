use super::{canonical_uuid, invalid, MAX_BACKUP};
use crate::{
    setup_launcher::wait_for_browser_exit,
    setup_preparation::hex_digest,
    windows_acl::require_user_workspace,
    windows_paths::{child_dir, local_app_data, open_local_dir},
    windows_source_snapshot::{
        find_dir, require_same_directory, LOCAL_STORAGE, WEBVIEW2_PROFILE, WORKSPACE_PREFIX,
    },
};
use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, File, OpenOptions, OpenOptionsExt};
use sha2::{Digest, Sha256};
use std::{
    cell::RefCell,
    ffi::OsStr,
    io::{self, Read, Write},
    path::Path,
    rc::Rc,
    sync::mpsc,
};
use tauri::Url;
use webview2_com::{
    CoTaskMemPWSTR, CoreWebView2EnvironmentOptions, CreateCoreWebView2ControllerCompletedHandler,
    CreateCoreWebView2EnvironmentCompletedHandler,
    Microsoft::Web::WebView2::Win32::{
        CreateCoreWebView2EnvironmentWithOptions, ICoreWebView2Environment7,
        ICoreWebView2EnvironmentOptions, ICoreWebView2_13,
    },
    NavigationStartingEventHandler, NewWindowRequestedEventHandler, WebMessageReceivedEventHandler,
};
use windows::{
    core::{w, Interface, BOOL, HSTRING, PCWSTR, PWSTR},
    Win32::{
        Foundation::E_FAIL,
        System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
        UI::WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, DispatchMessageW, GetMessageW, PostQuitMessage,
            TranslateMessage, MSG, WINDOW_EX_STYLE, WS_OVERLAPPED,
        },
    },
};
use windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ;

pub(super) const FLAG: &str = "--read-windows-electron-snapshot-v2";
pub(super) const OUTPUT: &str = "reader-backup.json";
pub(super) const USER_DATA_FOLDER: &str = "WEBVIEW2_USER_DATA_FOLDER";
const HTML_FILE: &str = "snapshot-reader.html";
const HTML: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/windows-snapshot-reader.html"));
// LevelDB preserves manifests newer than the active one during ordinary cleanup, but removes
// recognized manifest names when it destroys the database, including an in-place reset.
const PREFERENCES_WITNESS: &str = "MANIFEST-18446744073709551615";
const WITNESS: &[u8] = b"Tavern Born Local Storage migration\n";

pub(super) fn from_launch(allowed: bool) -> Option<i32> {
    let flag = OsStr::new(FLAG);
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(flag) {
        return args.any(|arg| arg == flag).then_some(2);
    }
    let (Some(path), Some(mode), None) = (args.next(), args.next(), args.next()) else {
        return Some(2);
    };
    if !allowed && !crate::setup_launcher::is_native_setup_child() {
        return Some(2);
    }
    let preferences_only = match mode.to_str() {
        Some("indexeddb") => false,
        Some("preferences-only") => true,
        _ => return Some(2),
    };
    Some(match read(Path::new(&path), preferences_only) {
        Ok(true) => 0,
        Ok(false) => 3,
        Err(error) => {
            eprintln!("Tavern Born could not read the copied Windows profile: {error}");
            1
        }
    })
}

fn read(path: &Path, preferences_only: bool) -> Result<bool, Box<dyn std::error::Error>> {
    let root = local_app_data()?;
    let name = path
        .file_name()
        .and_then(OsStr::to_str)
        .ok_or_else(invalid)?;
    let suffix = name.strip_prefix(WORKSPACE_PREFIX).ok_or_else(invalid)?;
    if canonical_uuid(suffix)?.get_version_num() != 4 || path != root.join(name) {
        return Err(invalid().into());
    }
    // The environment takes precedence over a registry user-data override during creation.
    if std::env::var_os(USER_DATA_FOLDER).as_deref() != Some(path.as_os_str())
        || std::env::vars_os().any(|(key, _)| {
            let key = key.to_string_lossy().to_ascii_uppercase();
            key != USER_DATA_FOLDER && key.starts_with("WEBVIEW2_")
        })
    {
        return Err(invalid().into());
    }
    let directory = child_dir(&open_local_dir(&root)?, name)?.ok_or_else(invalid)?;
    require_user_workspace(&directory)?;
    let profile = find_dir(&directory, WEBVIEW2_PROFILE)?.ok_or_else(invalid)?;
    let original_preferences = find_dir(&profile, LOCAL_STORAGE)?;
    if let Some(preferences) = &original_preferences {
        let mut witness = preferences.open_with(
            PREFERENCES_WITNESS,
            OpenOptions::new()
                .write(true)
                .create_new(true)
                .follow(FollowSymlinks::No),
        )?;
        witness.write_all(WITNESS)?;
        witness.sync_all()?;
    }
    let mut entry = directory.open_with(
        HTML_FILE,
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .follow(FollowSymlinks::No),
    )?;
    entry.write_all(HTML)?;
    entry.sync_all()?;
    drop(entry);
    let pinned = directory.open_with(
        HTML_FILE,
        OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .follow(FollowSymlinks::No),
    )?;
    let mut readback = Vec::new();
    (&pinned)
        .take(HTML.len() as u64 + 1)
        .read_to_end(&mut readback)?;
    if readback != HTML {
        return Err(invalid().into());
    }
    let mut url = Url::from_file_path(path.join(HTML_FILE)).map_err(|_| invalid())?;
    let proof = original_preferences.as_ref().map(|_| uuid::Uuid::new_v4());
    let mut options = Vec::new();
    if preferences_only {
        options.push("preferences".to_owned());
    }
    if let Some(proof) = proof {
        options.push(format!("proof={proof}"));
    }
    if !options.is_empty() {
        url.set_fragment(Some(&options.join("&")));
    }
    let saved = read_webview(path, &url, directory.try_clone()?, &profile, false)?;
    require_same_directory(&directory, &open_local_dir(path)?)?;
    let current_profile = find_dir(&directory, WEBVIEW2_PROFILE)?.ok_or_else(invalid)?;
    require_same_directory(&profile, &current_profile)?;
    // Chromium may silently recreate a damaged preferences store. That would be a partial save.
    if let Some(original) = original_preferences {
        verify_preferences(&original, &current_profile).map_err(|_| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                "WebView2 reset the copied Electron preferences store.",
            )
        })?;
    }
    if let Some(proof) = proof {
        // A failed Local Storage read can expose an empty, memory-only map even when LevelDB
        // is never reset. Require our scratch-only key to survive a full browser restart.
        url.set_fragment(Some(&format!("verify={proof}")));
        read_webview(path, &url, directory, &current_profile, true).map_err(|_| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                "WebView2 could not verify persistent copied Electron preferences.",
            )
        })?;
    }
    Ok(saved)
}

fn verify_preferences(original: &Dir, profile: &Dir) -> io::Result<()> {
    let current = find_dir(profile, LOCAL_STORAGE)?.ok_or_else(invalid)?;
    require_same_directory(original, &current)?;
    let mut witness = Vec::new();
    current
        .open_with(
            PREFERENCES_WITNESS,
            OpenOptions::new().read(true).follow(FollowSymlinks::No),
        )?
        .take(WITNESS.len() as u64 + 1)
        .read_to_end(&mut witness)?;
    if witness != WITNESS {
        return Err(invalid());
    }
    Ok(())
}

fn read_webview(
    path: &Path,
    url: &Url,
    directory: Dir,
    profile: &Dir,
    verify: bool,
) -> Result<bool, Box<dyn std::error::Error>> {
    unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()? };
    let result = read_on_apartment_thread(path, url, directory, profile, verify);
    unsafe { CoUninitialize() };
    result
}

fn read_on_apartment_thread(
    path: &Path,
    url: &Url,
    directory: Dir,
    copied_profile: &Dir,
    verify: bool,
) -> Result<bool, Box<dyn std::error::Error>> {
    let folder = HSTRING::from(path.as_os_str());
    let options = CoreWebView2EnvironmentOptions::default();
    unsafe {
        options.set_additional_browser_arguments("--disable-background-networking".to_owned());
    }
    let options: ICoreWebView2EnvironmentOptions = options.into();
    let (send, receive) = mpsc::channel();
    CreateCoreWebView2EnvironmentCompletedHandler::wait_for_async_operation(
        Box::new(move |handler| unsafe {
            CreateCoreWebView2EnvironmentWithOptions(PCWSTR::null(), &folder, &options, &handler)
                .map_err(webview2_com::Error::WindowsError)
        }),
        Box::new(move |status, environment| {
            status?;
            send.send(environment).map_err(|_| E_FAIL.into())
        }),
    )?;
    let environment = receive.recv()?.ok_or_else(invalid)?;
    // Policy can override the requested folder. Check the actual location before opening a view.
    let mut actual = PWSTR::null();
    unsafe {
        environment
            .cast::<ICoreWebView2Environment7>()?
            .UserDataFolder(&mut actual)?
    };
    let actual = CoTaskMemPWSTR::from(actual).to_string();
    require_same_directory(&directory, &open_local_dir(Path::new(&actual))?)?;

    let parent = unsafe {
        CreateWindowExW(
            WINDOW_EX_STYLE::default(),
            w!("STATIC"),
            w!("Tavern Born"),
            WS_OVERLAPPED,
            0,
            0,
            1,
            1,
            None,
            None,
            None,
            None,
        )?
    };
    let (send, receive) = mpsc::channel();
    CreateCoreWebView2ControllerCompletedHandler::wait_for_async_operation(
        Box::new(move |handler| unsafe {
            environment
                .CreateCoreWebView2Controller(parent, &handler)
                .map_err(webview2_com::Error::WindowsError)
        }),
        Box::new(move |status, controller| {
            status?;
            send.send(controller).map_err(|_| E_FAIL.into())
        }),
    )?;
    let controller = receive.recv()?.ok_or_else(invalid)?;
    let view = unsafe { controller.CoreWebView2()? };
    let mut pid = 0;
    unsafe { view.BrowserProcessId(&mut pid)? };
    if pid == 0 {
        return Err(invalid().into());
    }
    let result = (|| {
        let profile = unsafe { view.cast::<ICoreWebView2_13>()?.Profile()? };
        let mut private = BOOL::default();
        let mut path = PWSTR::null();
        unsafe {
            profile.IsInPrivateModeEnabled(&mut private)?;
            profile.ProfilePath(&mut path)?;
        }
        let path = CoTaskMemPWSTR::from(path).to_string();
        if private.as_bool() {
            return Err(invalid().into());
        }
        require_same_directory(copied_profile, &open_local_dir(Path::new(&path))?)?;
        read_messages(&view, url, directory, verify)
    })();
    unsafe { controller.Close()? };
    drop(view);
    drop(controller);
    let _ = unsafe { DestroyWindow(parent) };
    wait_for_browser_exit(pid)?;
    result
}

fn read_messages(
    view: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2,
    url: &Url,
    directory: Dir,
    verify: bool,
) -> Result<bool, Box<dyn std::error::Error>> {
    let navigation_url = url.clone();
    let result_url = url.clone();
    let capture = Rc::new(RefCell::new(BackupOutput {
        directory,
        file: None,
        bytes: 0,
        digest: Sha256::new(),
    }));
    let capture_event = capture.clone();
    let result = Rc::new(RefCell::new(None));
    let result_event = result.clone();
    let (mut navigation_token, mut window_token, mut message_token) = (0, 0, 0);
    unsafe {
        let settings = view.Settings()?;
        settings.SetAreHostObjectsAllowed(false)?;
        settings.SetAreDevToolsEnabled(false)?;
        view.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let mut uri = PWSTR::null();
                    args.Uri(&mut uri)?;
                    args.SetCancel(!same_url(uri, &navigation_url))?;
                }
                Ok(())
            })),
            &mut navigation_token,
        )?;
        view.add_NewWindowRequested(
            &NewWindowRequestedEventHandler::create(Box::new(|_, args| {
                if let Some(args) = args {
                    args.SetHandled(true)?;
                }
                Ok(())
            })),
            &mut window_token,
        )?;
        view.add_WebMessageReceived(
            &WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
                if result_event.borrow().is_some() {
                    return Ok(());
                }
                let outcome = (|| {
                    let args = args.ok_or_else(invalid)?;
                    let mut uri = PWSTR::null();
                    args.Source(&mut uri)?;
                    if !same_url(uri, &result_url) {
                        return Err(invalid().into());
                    }
                    let mut text = PWSTR::null();
                    args.TryGetWebMessageAsString(&mut text)?;
                    let message = CoTaskMemPWSTR::from(text).to_string();
                    if verify {
                        return (message == "verified")
                            .then_some(Some(true))
                            .ok_or_else(|| invalid().into());
                    }
                    capture_event.borrow_mut().append(&message)
                })();
                match outcome {
                    Ok(None) => (),
                    outcome => {
                        result_event.replace(Some(outcome));
                        PostQuitMessage(0);
                    }
                }
                Ok(())
            })),
            &mut message_token,
        )?;
        view.Navigate(&HSTRING::from(url.as_str()))?;
        let mut message = MSG::default();
        while GetMessageW(&mut message, None, 0, 0).0 > 0 {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
        view.remove_WebMessageReceived(message_token)?;
        view.remove_NewWindowRequested(window_token)?;
        view.remove_NavigationStarting(navigation_token)?;
    }
    result
        .take()
        .ok_or_else(invalid)?
        .and_then(|state| state.ok_or_else(|| invalid().into()))
}

fn same_url(uri: PWSTR, expected: &Url) -> bool {
    Url::parse(&CoTaskMemPWSTR::from(uri).to_string()).is_ok_and(|url| url == *expected)
}

struct BackupOutput {
    directory: Dir,
    file: Option<File>,
    bytes: usize,
    digest: Sha256,
}

impl BackupOutput {
    fn append(&mut self, message: &str) -> Result<Option<bool>, Box<dyn std::error::Error>> {
        if message == "empty" && self.bytes == 0 {
            return Ok(Some(false));
        }
        if let Some(receipt) = message.strip_prefix("complete:") {
            if receipt
                != format!(
                    "{}:{}",
                    self.bytes,
                    hex_digest(&self.digest.clone().finalize())
                )
            {
                return Err(invalid().into());
            }
            self.file.take().ok_or_else(invalid)?.sync_all()?;
            return Ok(Some(true));
        }
        let data = message.strip_prefix("data:").ok_or_else(invalid)?;
        if data.is_empty()
            || data.len() > 32_768 * 3
            || self.bytes + data.len() > MAX_BACKUP as usize
        {
            return Err(invalid().into());
        }
        if self.file.is_none() {
            self.file = Some(
                self.directory.open_with(
                    OUTPUT,
                    OpenOptions::new()
                        .write(true)
                        .create_new(true)
                        .follow(FollowSymlinks::No),
                )?,
            );
        }
        self.file
            .as_mut()
            .ok_or_else(invalid)?
            .write_all(data.as_bytes())?;
        self.bytes += data.len();
        self.digest.update(data.as_bytes());
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_a_dropped_chunk_even_when_the_remaining_backup_is_valid_json() {
        let root =
            std::env::temp_dir().join(format!("tavern-born-backup-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let directory = Dir::open_ambient_dir(&root, cap_std::ambient_authority()).unwrap();
        let mut output = BackupOutput {
            directory,
            file: None,
            bytes: 0,
            digest: Sha256::new(),
        };
        let expected = r#"{"name":"A longer name"}"#;
        let incomplete = r#"{"name":"A name"}"#;
        output.append(&format!("data:{incomplete}")).unwrap();
        let digest = hex_digest(&Sha256::digest(expected.as_bytes()));
        assert!(output
            .append(&format!("complete:{}:{digest}", expected.len()))
            .is_err());
        assert!(output
            .append(&format!("complete:{}:{digest}", incomplete.len()))
            .is_err());
        drop(output.file.take());
        output.directory.remove_open_dir_all().unwrap();
    }
}
