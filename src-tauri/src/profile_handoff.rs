use std::{
    io::{self, IsTerminal, Read, Write},
    mem,
    sync::{mpsc, Mutex},
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{ipc::Response, Manager, State, WebviewWindow};
use uuid::Uuid;

#[cfg(windows)]
struct ProfileLease {
    _file: std::fs::File,
    path: std::path::PathBuf,
    cutover_root: Option<std::path::PathBuf>,
}

// Keep this frame limit in step with the existing library backup/import limit.
const MAX_PAYLOAD_BYTES: u32 = 250 * 1024 * 1024;
const RECEIVE_TIMEOUT: Duration = Duration::from_secs(30);
pub(crate) const PROMOTION_READY: &str = "TAVERN_BORN_HANDOFF_READY_V1";
pub(crate) const PROMOTION_GRANT: &str = "TAVERN_BORN_HANDOFF_GRANT_V1";
pub(crate) const PROFILE_PROBE_FLAG: &str = "--probe-electron-profile";
pub(crate) const SETUP_VERIFICATION_FLAG: &str = "--verify-electron-setup-preparation";
pub(crate) const SETUP_PROMOTION_FLAG: &str = "--commit-electron-setup-preparation";
#[cfg(windows)]
pub(crate) const SETUP_SHARED_PROMOTION_FLAG: &str = "--commit-shared-electron-setup-preparation";
pub(crate) const SETUP_PREPARATION_FLAG: &str = "--prepare-electron-setup";

#[cfg(target_os = "macos")]
pub(crate) fn check_macos_transfer_launch(identifier: &str) -> Result<(), &'static str> {
    if identifier != crate::APP_IDENTIFIER || tauri::is_dev() {
        return Ok(());
    }
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.iter().any(|arg| arg == "--receive-electron-profile") {
        return Err("Use the macOS installer to transfer a legacy library.");
    }
    if args.iter().any(|arg| arg == "--stage-electron-profile")
        && !args
            .iter()
            .any(|arg| arg == crate::posix_source::RETAIN_SOURCE_FLAG)
    {
        return Err("The macOS installer must retain the Electron source while staging.");
    }
    Ok(())
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum HandoffMode {
    Open,
    Probe,
    Stage,
    #[cfg(windows)]
    #[serde(rename = "stage-setup")]
    StageSetup,
    Verify,
    Promote,
    #[cfg(unix)]
    Publish,
}

impl HandoffMode {
    pub fn terminal(self) -> bool {
        !matches!(self, Self::Open)
    }

    fn requires_grant(self) -> bool {
        match self {
            Self::Promote => true,
            #[cfg(target_os = "macos")]
            Self::Publish => true,
            _ => false,
        }
    }
}

enum Handoff {
    Idle,
    Unread(Vec<u8>),
    AuthorizingPromotion,
    AwaitingReceipt([u8; 32]),
    Failed(&'static str),
}

pub struct ProfileHandoff {
    pub mode: HandoffMode,
    handoff: Mutex<Handoff>,
    #[cfg(target_os = "linux")]
    appimage_sha256: Option<String>,
    #[cfg(target_os = "macos")]
    bundle_swap: Option<crate::macos_bundle_cutover::BundleSwap>,
    #[cfg(unix)]
    source_control: Option<std::os::fd::OwnedFd>,
    #[cfg(windows)]
    browser_pid: std::sync::atomic::AtomicU32,
    #[cfg(windows)]
    _setup_backup: Option<std::fs::File>,
}

#[cfg(windows)]
fn uses_separate_browser_profile(profile: &std::path::Path) -> bool {
    std::env::var_os("WEBVIEW2_USER_DATA_FOLDER")
        .filter(|path| std::path::Path::new(path).is_absolute())
        .and_then(|path| dunce::canonicalize(path).ok())
        .is_some_and(|overridden| {
            let expected = dunce::canonicalize(profile).unwrap_or_else(|_| profile.to_path_buf());
            !expected
                .to_string_lossy()
                .eq_ignore_ascii_case(&overridden.to_string_lossy())
        })
}

#[cfg(windows)]
pub fn reserve_default_profile(
    app: &tauri::AppHandle,
) -> tauri::Result<Option<std::path::PathBuf>> {
    use crate::windows_destination;

    let profile = app.path().app_local_data_dir()?;
    let cutover = windows_destination::is_cutover(app);
    let terminal = app.state::<ProfileHandoff>().mode.terminal();
    let file = if cutover {
        windows_destination::open(app, &profile)?
    } else {
        if !terminal && uses_separate_browser_profile(&profile) {
            return Ok(None);
        }
        std::fs::create_dir_all(&profile)?;
        std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(profile.join(windows_destination::LEASE_NAME))?
    };
    lock_profile(&file, cutover && !terminal)?;
    // Capture the candidate's resolved identity before WebView2 is started.
    let cutover_root = if cutover {
        Some(dunce::canonicalize(&profile)?)
    } else {
        None
    };
    app.manage(ProfileLease {
        _file: file,
        path: profile.clone(),
        cutover_root,
    });
    Ok(cutover.then_some(profile))
}

pub(crate) fn lock_profile(file: &std::fs::File, wait_for_release: bool) -> io::Result<()> {
    // An ordinary launch can overlap the previous process while it releases the profile.
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match file.try_lock().map_err(io::Error::from) {
            Err(error)
                if wait_for_release
                    && error.kind() == io::ErrorKind::WouldBlock
                    && Instant::now() < deadline =>
            {
                thread::sleep(Duration::from_millis(50));
            }
            result => return result,
        }
    }
}

impl ProfileHandoff {
    pub fn from_launch(identifier: &str, #[cfg(windows)] allow_profile_promotion: bool) -> Self {
        let mut request = std::env::args_os()
            .skip(1)
            .filter_map(|arg| match arg.to_str()? {
                "--receive-electron-profile" => Some(HandoffMode::Open),
                PROFILE_PROBE_FLAG => Some(HandoffMode::Probe),
                "--stage-electron-profile" => Some(HandoffMode::Stage),
                #[cfg(windows)]
                crate::setup_launcher::SETUP_RETRY_STAGE_FLAG => Some(HandoffMode::StageSetup),
                "--verify-electron-profile" => Some(HandoffMode::Verify),
                #[cfg(unix)]
                "--promote-electron-profile" => Some(HandoffMode::Promote),
                #[cfg(windows)]
                crate::windows_portable_migration::PROMOTION_FLAG if allow_profile_promotion => {
                    Some(HandoffMode::Promote)
                }
                #[cfg(target_os = "macos")]
                crate::macos_bundle_cutover::PUBLISH_FLAG => Some(HandoffMode::Publish),
                #[cfg(target_os = "linux")]
                "--publish-electron-appimage" => Some(HandoffMode::Publish),
                _ => None,
            });
        let requested = request.next();
        let mode = requested.unwrap_or(HandoffMode::Open);
        #[cfg(windows)]
        if mode == HandoffMode::StageSetup
            && (identifier != crate::APP_IDENTIFIER
                || !crate::setup_launcher::is_packaged_setup_receiver())
        {
            return Self::new(
                mode,
                Handoff::Failed("Setup could not confirm the private migration receiver."),
            );
        }
        #[cfg(unix)]
        let source_control = if std::env::args_os()
            .skip(1)
            .any(|arg| arg == crate::posix_source::RETAIN_SOURCE_FLAG)
        {
            let control = if mode.terminal() {
                crate::posix_source::retain_source_control()
            } else {
                Err("Retaining the Electron source requires a terminal transfer mode.")
            };
            match control {
                Ok(control) => Some(control),
                Err(error) => return Self::new(mode, Handoff::Failed(error)),
            }
        } else {
            None
        };
        #[cfg(unix)]
        if mode.requires_grant() && source_control.is_none() {
            return Self::new(
                mode,
                Handoff::Failed("The installer must retain the Electron source during promotion."),
            );
        }
        let handoff = if request.next().is_some() {
            Handoff::Failed("Pass only one character transfer mode.")
        } else if requested.is_none() {
            Handoff::Idle
        } else if tauri::is_dev()
            || (cfg!(unix) && mode.terminal() && identifier != crate::APP_IDENTIFIER)
        {
            Handoff::Failed("A character transfer requires the embedded Tauri app.")
        } else {
            match read_launch_frame(
                MAX_PAYLOAD_BYTES,
                cfg!(unix) && mode.terminal() && !mode.requires_grant(),
            ) {
                Ok(bytes) => Handoff::Unread(bytes),
                Err(message) => Handoff::Failed(message),
            }
        };
        #[cfg(target_os = "linux")]
        if mode == HandoffMode::Publish {
            if let Handoff::Unread(request) = handoff {
                return match crate::linux_appimage_cutover::read_request(&request) {
                    Ok((bytes, sha256)) => Self {
                        appimage_sha256: Some(sha256),
                        source_control,
                        ..Self::new(mode, Handoff::Unread(bytes))
                    },
                    Err(error) => Self::new(mode, Handoff::Failed(error)),
                };
            }
        }
        #[cfg(target_os = "macos")]
        if mode == HandoffMode::Publish {
            if let Handoff::Unread(request) = handoff {
                return match crate::macos_bundle_cutover::BundleSwap::prepare(&request) {
                    Ok((bundle_swap, frame)) => Self {
                        bundle_swap: Some(bundle_swap),
                        source_control,
                        ..Self::new(mode, Handoff::Unread(frame))
                    },
                    Err(error) => Self::new(mode, Handoff::Failed(error)),
                };
            }
        }
        Self {
            #[cfg(unix)]
            source_control,
            ..Self::new(mode, handoff)
        }
    }

    fn new(mode: HandoffMode, handoff: Handoff) -> Self {
        Self {
            mode,
            handoff: Mutex::new(handoff),
            #[cfg(target_os = "linux")]
            appimage_sha256: None,
            #[cfg(target_os = "macos")]
            bundle_swap: None,
            #[cfg(unix)]
            source_control: None,
            #[cfg(windows)]
            browser_pid: std::sync::atomic::AtomicU32::new(0),
            #[cfg(windows)]
            _setup_backup: None,
        }
    }

    #[cfg(windows)]
    pub(crate) fn setup_preparation(
        mode: HandoffMode,
        bytes: Vec<u8>,
        backup: std::fs::File,
    ) -> Self {
        let mut state = Self::new(mode, Handoff::Unread(bytes));
        state._setup_backup = Some(backup);
        state
    }

    #[cfg(windows)]
    fn browser_pid(&self) -> Result<u32, &'static str> {
        let pid = self.browser_pid.load(std::sync::atomic::Ordering::Acquire);
        if pid == 0 {
            return Err("The WebView2 profile could not be verified.");
        }
        Ok(pid)
    }

    fn authorize_promotion(
        &self,
        #[cfg(unix)] app: &tauri::AppHandle,
        bytes: &[u8],
        digest: &[u8; 32],
    ) -> Result<(), &'static str> {
        #[derive(Deserialize)]
        struct Payload {
            id: Uuid,
        }
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Request {
            payload: Payload,
            revision: Uuid,
            #[cfg(unix)]
            expected_digest: Option<String>,
        }
        let request: Request = serde_json::from_slice(bytes)
            .map_err(|_| "The promotion request has an invalid transfer or revision.")?;
        let digest: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
        let challenge = Uuid::new_v4();
        let ready = format!(
            "{PROMOTION_READY} {} {digest} {} {challenge}",
            request.payload.id, request.revision
        );
        #[cfg(windows)]
        let ready = format!("{ready} {}", self.browser_pid()?);
        write_receipt(&ready)?;

        // The installer sends a second frame only after checking readiness and source custody.
        let expected = format!("{PROMOTION_GRANT} {challenge}");
        let grant = read_launch_frame(expected.len() as u32, true)?;
        if grant != expected.as_bytes() {
            return Err("The installer did not authorize this library promotion.");
        }
        #[cfg(unix)]
        {
            let control = self
                .source_control
                .as_ref()
                .ok_or("The Electron source control descriptor is missing.")?;
            crate::posix_source::require_held_source(control)?;
            let sealed = crate::posix_activation::requires_seal();
            #[cfg(target_os = "linux")]
            let sealed = sealed || crate::linux_appimage_migration::source_descriptor().is_some();
            if self.mode == HandoffMode::Promote && sealed {
                let activation = crate::posix_activation::Activation {
                    id: request.payload.id,
                    digest: request
                        .expected_digest
                        .ok_or("The verified library digest is missing.")?,
                    revision: request.revision,
                    frame_sha256: digest,
                };
                crate::posix_activation::activate(app, control, activation, challenge, bytes)
                    .map_err(|error| {
                        eprintln!("The library activation paused: {error}");
                        "The installer could not verify the library activation."
                    })?;
            }
        }
        Ok(())
    }
}

pub(crate) fn read_launch_frame(limit: u32, require_eof: bool) -> Result<Vec<u8>, &'static str> {
    let (send, receive) = mpsc::sync_channel(1);
    thread::spawn(move || {
        let stdin = io::stdin();
        let result = if stdin.is_terminal() {
            Err("The character transfer requires a redirected input stream.")
        } else {
            read_frame(stdin.lock(), limit, require_eof)
        };
        let _ = send.send(result);
    });
    receive
        .recv_timeout(RECEIVE_TIMEOUT)
        .map_err(|_| "The character transfer did not arrive in time.")?
}

fn read_frame(
    mut input: impl Read,
    limit: u32,
    require_eof: bool,
) -> Result<Vec<u8>, &'static str> {
    // One frame: a big-endian u32 byte count followed by that many UTF-8 bytes.
    let mut header = [0; 4];
    input
        .read_exact(&mut header)
        .map_err(|_| "The character transfer header is missing or incomplete.")?;
    let size = u32::from_be_bytes(header);
    if size == 0 || size > limit {
        return Err("The character transfer has an invalid size.");
    }

    let mut bytes = Vec::new();
    (&mut input)
        .take(u64::from(size))
        .read_to_end(&mut bytes)
        .map_err(|_| "The character transfer could not be read.")?;
    if bytes.len() != size as usize {
        return Err("The character transfer was interrupted.");
    }
    if require_eof && !matches!(input.read(&mut [0]), Ok(0)) {
        return Err("Unexpected data after the transfer frame.");
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::{lock_profile, read_frame};
    use std::{fs::OpenOptions, io::ErrorKind, thread, time::Duration};

    #[test]
    fn ordinary_launch_can_wait_for_the_profile_while_terminal_handoffs_fail_fast() {
        let lease =
            std::env::temp_dir().join(format!("tb-profile-lease-{}.lock", uuid::Uuid::new_v4()));
        let owner = OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .open(&lease)
            .unwrap();
        let contender = OpenOptions::new()
            .read(true)
            .write(true)
            .open(&lease)
            .unwrap();
        owner.try_lock().unwrap();
        assert_eq!(
            lock_profile(&contender, false).unwrap_err().kind(),
            ErrorKind::WouldBlock
        );

        let release = thread::spawn(move || {
            thread::sleep(Duration::from_millis(200));
            drop(owner);
        });
        lock_profile(&contender, true).unwrap();
        release.join().unwrap();
        drop(contender);
        std::fs::remove_file(lease).unwrap();
    }

    #[test]
    fn setup_accepts_only_one_complete_bounded_input_frame() {
        assert_eq!(read_frame(&b"\0\0\0\x02{}"[..], 2, true).unwrap(), b"{}");
        assert!(read_frame(&b"\0\0\0\x02{}extra"[..], 2, true).is_err());
        assert!(read_frame(&b"\0\0\0\x03{}"[..], 4, true).is_err());
        assert!(read_frame(&b"\0\0\0\x02{}"[..], 1, true).is_err());
    }
}

#[cfg(windows)]
async fn verify_browser_profile(
    window: &WebviewWindow,
    cutover: bool,
) -> Result<u32, &'static str> {
    use crate::windows_destination;
    use webview2_com::{
        take_pwstr,
        Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment7, ICoreWebView2_13},
    };
    use windows_core::{Interface, BOOL, PWSTR};

    const CHECK_FAILED: &str = "The WebView2 profile could not be verified.";
    let lease = window.try_state::<ProfileLease>().ok_or(CHECK_FAILED)?;
    let expected = lease.path.clone();
    let cutover_root = lease.cutover_root.clone();
    let (send, receive) = mpsc::sync_channel(1);
    window
        .with_webview(move |webview| {
            // The WebView2 COM interfaces must be queried on the webview thread.
            let profile = unsafe {
                (|| {
                    let environment = webview.environment().cast::<ICoreWebView2Environment7>()?;
                    let mut folder = PWSTR::null();
                    environment.UserDataFolder(&mut folder)?;
                    let folder = take_pwstr(folder);
                    let browser = webview.controller().CoreWebView2()?;
                    let mut pid = 0;
                    browser.BrowserProcessId(&mut pid)?;
                    let subprofile = if cutover {
                        let profile = browser.cast::<ICoreWebView2_13>()?.Profile()?;
                        let mut private = BOOL::default();
                        profile.IsInPrivateModeEnabled(&mut private)?;
                        let mut path = PWSTR::null();
                        profile.ProfilePath(&mut path)?;
                        Some((
                            std::path::PathBuf::from(take_pwstr(path)),
                            private.as_bool(),
                        ))
                    } else {
                        None
                    };
                    Ok::<_, windows_core::Error>((folder, pid, subprofile))
                })()
            };
            let _ = send.send(profile);
        })
        .map_err(|_| CHECK_FAILED)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (folder, pid, subprofile) = receive
            .recv_timeout(Duration::from_secs(5))
            .map_err(|_| CHECK_FAILED)?
            .map_err(|_| CHECK_FAILED)?;
        let folder = dunce::canonicalize(folder).map_err(|_| CHECK_FAILED)?;
        let expected_root = match cutover_root {
            Some(root) => root,
            None => dunce::canonicalize(&expected).map_err(|_| CHECK_FAILED)?,
        };
        if folder != expected_root || pid == 0 {
            return Err("The receiver is using a different WebView2 profile.");
        }
        if let Some((path, private)) = subprofile {
            if private || windows_destination::verify_default_subprofile(&expected, path).is_err() {
                return Err("Tavern Born requires its persistent Windows browser profile.");
            }
        }
        Ok(pid)
    })
    .await
    .map_err(|_| CHECK_FAILED)?
}

#[tauri::command]
pub async fn read_profile_handoff(
    window: WebviewWindow,
    state: State<'_, ProfileHandoff>,
) -> Result<Response, &'static str> {
    if window.label() != "main" {
        return Err("The character transfer is restricted to the main window.");
    }
    #[cfg(unix)]
    if state.mode == HandoffMode::Stage {
        crate::posix_activation::require_unsealed(window.app_handle())?;
    }
    #[cfg(unix)]
    if let Some(control) = &state.source_control {
        crate::posix_source::require_held_source(control)?;
    }
    #[cfg(windows)]
    {
        let cutover = crate::windows_destination::is_cutover(window.app_handle());
        if cutover || state.mode.terminal() {
            state.browser_pid.store(
                verify_browser_profile(&window, cutover).await?,
                std::sync::atomic::Ordering::Release,
            );
        }
    }
    #[cfg(unix)]
    if state.mode.terminal()
        && window
            .try_state::<crate::posix_destination::ProfileLease>()
            .is_none()
    {
        return Err("The packaged migration could not reserve the Tauri profile.");
    }
    let (delivered, digest) = {
        let mut handoff = state
            .handoff
            .lock()
            .map_err(|_| "The character transfer is unavailable.")?;
        match &mut *handoff {
            Handoff::Idle => return Ok(Response::new(Vec::new())),
            Handoff::Unread(bytes) => {
                let delivered = mem::take(bytes);
                let digest = Sha256::digest(&delivered).into();
                if !state.mode.requires_grant() {
                    *handoff = Handoff::AwaitingReceipt(digest);
                    return Ok(Response::new(delivered));
                }
                *handoff = Handoff::AuthorizingPromotion;
                (delivered, digest)
            }
            Handoff::AuthorizingPromotion | Handoff::AwaitingReceipt(_) => {
                return Err("Restart the app from Electron to retry the transfer.");
            }
            Handoff::Failed(message) => {
                if state.mode.terminal() {
                    eprintln!("{message}");
                }
                return Err(*message);
            }
        }
    };
    let (delivered, authorization) = tauri::async_runtime::spawn_blocking({
        let app = window.app_handle().clone();
        move || {
            let authorization = app.state::<ProfileHandoff>().authorize_promotion(
                #[cfg(unix)]
                &app,
                &delivered,
                &digest,
            );
            (delivered, authorization)
        }
    })
    .await
    .map_err(|_| "The library promotion authorization was interrupted.")?;
    let mut handoff = state
        .handoff
        .lock()
        .map_err(|_| "The character transfer is unavailable.")?;
    if let Err(message) = authorization {
        *handoff = Handoff::Failed(message);
        eprintln!("{message}");
        return Err(message);
    }
    *handoff = Handoff::AwaitingReceipt(digest);
    Ok(Response::new(delivered))
}

#[tauri::command]
pub fn profile_handoff_mode(state: State<'_, ProfileHandoff>) -> HandoffMode {
    state.mode
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum HandoffStep {
    Read,
    Load,
    Transfer,
    Confirm,
    StageDecode,
    StageEnvelope,
    StageCharacters,
    StageDigest,
    StageCatalogStreamUnavailable,
    StageCatalogInflate,
    StageCatalogJson,
    StageCatalogShape,
    StageCatalogSettings,
    StageCatalogSource,
    StageCatalogFingerprint,
    StageCatalogLookups,
    StageWrite,
}

#[tauri::command]
pub fn abort_profile_handoff(
    window: WebviewWindow,
    state: State<'_, ProfileHandoff>,
    step: HandoffStep,
) {
    if window.label() != "main" {
        return;
    }
    if state.mode.terminal() {
        eprintln!("The migration renderer stopped at {step:?}.");
    }
    let active_transfer = state
        .handoff
        .lock()
        .map_or(true, |handoff| !matches!(*handoff, Handoff::Idle));
    if state.mode.terminal() || active_transfer {
        window.app_handle().exit(1);
    }
}

#[tauri::command]
pub fn finish_profile_handoff(
    window: WebviewWindow,
    state: State<'_, ProfileHandoff>,
    transfer_id: &str,
    revision: Option<&str>,
    probe_digest: Option<&str>,
) -> Result<(), &'static str> {
    if window.label() != "main" {
        return Err("The character transfer is restricted to the main window.");
    }
    #[cfg(unix)]
    if state.mode != HandoffMode::Promote {
        if let Some(control) = &state.source_control {
            crate::posix_source::require_held_source(control)?;
        }
    }
    let mut handoff = state
        .handoff
        .lock()
        .map_err(|_| "The character transfer is unavailable.")?;
    let Handoff::AwaitingReceipt(request_digest) = &*handoff else {
        return Err("There is no character transfer awaiting confirmation.");
    };
    let digest: String = request_digest
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    let receipt = if state.mode == HandoffMode::Probe {
        let candidate = match (transfer_id, revision, probe_digest) {
            ("empty", None, None) => String::from("empty"),
            #[cfg(any(windows, target_os = "macos"))]
            ("transferred" | "pending", None, None)
                if Sha256::digest(br#"{"installed":true}"#).as_slice()
                    == request_digest.as_slice() =>
            {
                transfer_id.to_owned()
            }
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            ("transferred" | "pending" | "existing" | "uncertain", None, None)
                if Sha256::digest(br#"{"installed":true,"classify":true}"#).as_slice()
                    == request_digest.as_slice() =>
            {
                transfer_id.to_owned()
            }
            (id, Some(revision), Some(prior_digest)) => {
                let id = Uuid::parse_str(id).map_err(|_| "The staged transfer ID is invalid.")?;
                let revision = Uuid::parse_str(revision)
                    .map_err(|_| "The staged library revision is invalid.")?;
                if prior_digest.len() != 64
                    || !prior_digest
                        .bytes()
                        .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
                {
                    return Err("The staged library digest is invalid.");
                }
                format!("{id} {prior_digest} {revision}")
            }
            _ => return Err("The destination probe is invalid."),
        };
        #[cfg(windows)]
        let receipt = format!(
            "TAVERN_BORN_HANDOFF_PROBE_V1 {digest} {candidate} {}",
            state.browser_pid()?
        );
        #[cfg(not(windows))]
        let receipt = format!("TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 {digest} {candidate}");
        receipt
    } else {
        if transfer_id.len() != 36
            || !transfer_id
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
        {
            return Err("The character transfer ID is invalid.");
        }
        if state.mode.terminal() {
            let revision = revision
                .and_then(|value| Uuid::parse_str(value).ok())
                .ok_or("The destination library revision is invalid.")?;
            #[cfg(windows)]
            let protocol = if state.mode == HandoffMode::Promote {
                "TAVERN_BORN_HANDOFF_COMMIT_V1"
            } else {
                "TAVERN_BORN_HANDOFF_V2"
            };
            #[cfg(windows)]
            let receipt = format!(
                "{protocol} {transfer_id} {digest} {revision} {}",
                state.browser_pid()?
            );
            #[cfg(not(windows))]
            let receipt = {
                let (protocol, suffix) = match state.mode {
                    HandoffMode::Stage => ("TAVERN_BORN_POSIX_HANDOFF_STAGE_V1", String::new()),
                    HandoffMode::Verify => ("TAVERN_BORN_POSIX_HANDOFF_VERIFY_V1", String::new()),
                    HandoffMode::Promote => ("TAVERN_BORN_POSIX_HANDOFF_COMMIT_V1", String::new()),
                    #[cfg(target_os = "macos")]
                    HandoffMode::Publish => {
                        let swap = state
                            .bundle_swap
                            .as_ref()
                            .ok_or("The macOS bundle replacement is missing.")?;
                        let control = state
                            .source_control
                            .as_ref()
                            .ok_or("The Electron source is unavailable.")?;
                        swap.publish(|| crate::posix_source::require_held_source(control))?;
                        ("TAVERN_BORN_MAC_HANDOFF_PUBLISH_V1", String::new())
                    }
                    #[cfg(target_os = "linux")]
                    HandoffMode::Publish => {
                        let hash = state
                            .appimage_sha256
                            .as_deref()
                            .ok_or("The migration package digest is missing.")?;
                        crate::linux_appimage_cutover::publish(window.app_handle(), hash)?;
                        ("TAVERN_BORN_LINUX_HANDOFF_PUBLISH_V1", format!(" {hash}"))
                    }
                    _ => return Err("The terminal transfer mode is invalid."),
                };
                format!("{protocol} {transfer_id} {digest} {revision}{suffix}")
            };
            receipt
        } else {
            format!("TAVERN_BORN_HANDOFF_V1 {transfer_id} {digest}")
        }
    };
    write_receipt(&receipt)?;
    *handoff = Handoff::Idle;
    drop(handoff);
    if state.mode.terminal() {
        window.app_handle().exit(0);
    }
    Ok(())
}

fn write_receipt(receipt: &str) -> Result<(), &'static str> {
    let mut stdout = io::stdout().lock();
    writeln!(stdout, "{receipt}")
        .and_then(|_| stdout.flush())
        .map_err(|_| "The character transfer receipt could not be sent.")
}
