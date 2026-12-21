use crate::window_close::WindowClose;
use semver::Version;
use serde::{Deserialize, Serialize};
use std::{
    sync::{Arc, Mutex as SyncMutex},
    time::Duration,
};
use tauri::{
    async_runtime::Mutex,
    ipc::Channel,
    utils::{config::BundleType, platform::bundle_type},
    AppHandle, State, Url,
};
use tauri_plugin_updater::{Config, Update, UpdaterExt};
use tokio_util::sync::CancellationToken;

const RELEASES: &str = "https://github.com/kevinkickback/Tavern-Born/releases";
const LATEST_RELEASE: &str =
    "https://api.github.com/repos/kevinkickback/Tavern-Born/releases/latest";
const MAX_UPDATE_BYTES: usize = 256 * 1024 * 1024;

#[derive(Default)]
pub struct AppUpdates {
    available: Mutex<Option<AvailableUpdate>>,
    downloading: SyncMutex<Option<CancellationToken>>,
}

struct AvailableUpdate {
    update: Update,
    bytes: Option<Arc<Vec<u8>>>,
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum UpdateStatus {
    Manual { version: String },
    Current,
    Available { version: String },
    Ready { version: String },
}

#[derive(Serialize, Clone, Copy)]
pub struct DownloadProgress {
    transferred: usize,
    total: Option<u64>,
}

fn package_target(os: &str, arch: &str, package: Option<BundleType>) -> Option<&'static str> {
    match (os, arch, package) {
        ("windows", "x86_64", Some(BundleType::Nsis)) => Some("windows-x86_64-nsis"),
        ("linux", "x86_64", Some(BundleType::AppImage)) => Some("linux-x86_64-appimage"),
        ("linux", "x86_64", Some(BundleType::Deb)) => Some("linux-x86_64-deb"),
        // AppKit Quit bypasses the window-close lease. Use release downloads
        // until the macOS replacement can survive or prevent that exit.
        _ => None,
    }
}

fn configured_target(app: &AppHandle) -> Option<&'static str> {
    if tauri::is_dev() || app.config().identifier != crate::APP_IDENTIFIER {
        return None;
    }
    let package = bundle_type();
    #[cfg(windows)]
    if package == Some(BundleType::Nsis)
        && crate::electron_setup::require_current_user_update_scope().is_err()
    {
        return None;
    }
    let config: Config =
        serde_json::from_value(app.config().plugins.0.get("updater")?.clone()).ok()?;
    if config.pubkey.is_empty()
        || config.endpoints.is_empty()
        || !config.endpoints.iter().all(release_host)
        || !config.require_signed_version
        || config.allow_downgrades
        || config.dangerous_insecure_transport_protocol
        || config.dangerous_accept_invalid_certs
        || config.dangerous_accept_invalid_hostnames
    {
        return None;
    }
    package_target(std::env::consts::OS, std::env::consts::ARCH, package)
}

fn secure_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
}

fn release_host(url: &Url) -> bool {
    secure_url(url)
        && url.host_str() == Some("github.com")
        && url
            .path()
            .starts_with("/kevinkickback/Tavern-Born/releases/")
}

fn is_release_asset(url: &Url) -> bool {
    release_host(url)
        && url
            .path()
            .starts_with("/kevinkickback/Tavern-Born/releases/download/")
}

fn accepts_artifact(
    url: &Url,
    signature: &str,
    metadata: &serde_json::Value,
    target: &str,
) -> bool {
    let path = url.path();
    let expected_type = match target {
        "windows-x86_64-nsis" => path.ends_with(".exe") || path.ends_with(".nsis.zip"),
        "linux-x86_64-appimage" => path.ends_with(".AppImage"),
        "linux-x86_64-deb" => path.ends_with(".deb"),
        _ => return false,
    };
    let Some(artifact) = metadata
        .get("platforms")
        .and_then(|platforms| platforms.get(target))
    else {
        return false;
    };
    is_release_asset(url)
        && expected_type
        && metadata.get("url").is_none()
        && metadata.get("signature").is_none()
        && artifact
            .get("url")
            .and_then(|value| value.as_str())
            .and_then(|value| Url::parse(value).ok())
            .as_ref()
            == Some(url)
        && artifact.get("signature").and_then(|value| value.as_str()) == Some(signature)
}

fn release_redirects(client: reqwest::ClientBuilder) -> reqwest::ClientBuilder {
    client.redirect(reqwest::redirect::Policy::custom(|attempt| {
        let url = attempt.url();
        if attempt.previous().len() < 5
            && (release_host(url)
                || (secure_url(url)
                    && url.host_str() == Some("release-assets.githubusercontent.com")))
        {
            attempt.follow()
        } else {
            attempt.error("Unexpected update redirect")
        }
    }))
}

#[derive(Deserialize)]
struct PublicRelease {
    tag_name: String,
}

impl PublicRelease {
    fn newer_version(&self, current: &Version) -> Result<Option<String>, semver::Error> {
        let version = Version::parse(self.tag_name.strip_prefix('v').unwrap_or(&self.tag_name))?;
        Ok(version
            .cmp_precedence(current)
            .is_gt()
            .then(|| version.to_string()))
    }
}

async fn check_public_release(current: &Version) -> Result<UpdateStatus, &'static str> {
    const CHECK_ERROR: &str = "Tavern Born could not check for updates.";
    // Manual-download builds do not enter the updater plugin, which initializes TLS.
    #[allow(deprecated, reason = "Match the existing Tauri updater TLS provider.")]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .user_agent("Tavern-Born")
        .build()
        .map_err(|_| CHECK_ERROR)?;
    let response = client
        .get(LATEST_RELEASE)
        .send()
        .await
        .map_err(|_| CHECK_ERROR)?;
    if !response.status().is_success() {
        return Err(CHECK_ERROR);
    }
    let json = response.bytes().await.map_err(|_| CHECK_ERROR)?;
    let release: PublicRelease = serde_json::from_slice(&json).map_err(|_| CHECK_ERROR)?;
    let version = release.newer_version(current).map_err(|_| CHECK_ERROR)?;
    Ok(
        version.map_or(UpdateStatus::Current, |version| UpdateStatus::Manual {
            version,
        }),
    )
}

#[tauri::command]
pub async fn check_app_update(
    app: AppHandle,
    state: State<'_, AppUpdates>,
) -> Result<UpdateStatus, &'static str> {
    let Some(target) = configured_target(&app) else {
        return check_public_release(&app.package_info().version).await;
    };
    let mut available = state
        .available
        .try_lock()
        .map_err(|_| "An app update is already in progress.")?;
    if let Some(ready) = available.as_ref().filter(|ready| ready.bytes.is_some()) {
        return Ok(UpdateStatus::Ready {
            version: ready.update.version.clone(),
        });
    }
    let builder = app
        .updater_builder()
        .target(target)
        .configure_client(release_redirects)
        // The Windows hook runs before ShellExecute. Keep the workspace visible
        // until the installer actually starts, including when elevation is declined.
        .on_before_exit(|| {})
        .timeout(Duration::from_secs(20));
    #[cfg(windows)]
    // NSIS scans the entire command for scope switches. Relaunch without the
    // original app arguments so they cannot change the installer scope.
    let builder = builder
        .restart_after_install(false)
        .clear_installer_args()
        .installer_args(["/CurrentUser", "/R"]);
    let updater = builder
        .build()
        .map_err(|_| "This app could not check for updates.")?;
    let next = updater
        .check()
        .await
        .map_err(|_| "Tavern Born could not check for updates.")?;
    let Some(update) = next else {
        *available = None;
        return Ok(UpdateStatus::Current);
    };
    if !accepts_artifact(
        &update.download_url,
        &update.signature,
        &update.raw_json,
        target,
    ) {
        *available = None;
        return Err("The available update does not match this installation.");
    }
    let version = update.version.clone();
    *available = Some(AvailableUpdate {
        update,
        bytes: None,
    });
    Ok(UpdateStatus::Available { version })
}

#[tauri::command]
pub async fn download_app_update(
    version: String,
    progress: Channel<DownloadProgress>,
    state: State<'_, AppUpdates>,
) -> Result<UpdateStatus, &'static str> {
    let mut available = state
        .available
        .try_lock()
        .map_err(|_| "An app update is already in progress.")?;
    let offered = available
        .as_mut()
        .filter(|pending| pending.update.version == version)
        .ok_or("Check for the update again before downloading it.")?;
    if offered.bytes.is_none() {
        let token = CancellationToken::new();
        let failure = "The update download could not be started.";
        *state.downloading.lock().map_err(|_| failure)? = Some(token.clone());
        let outcome = tokio::select! {
            biased;
            _ = token.cancelled() => Err("Download cancelled."),
            result = download(&offered.update, progress) => result,
        };
        *state.downloading.lock().map_err(|_| failure)? = None;
        let bytes = outcome?;
        offered.bytes = Some(Arc::new(bytes));
    }
    Ok(UpdateStatus::Ready { version })
}

async fn download(
    update: &Update,
    progress: Channel<DownloadProgress>,
) -> Result<Vec<u8>, &'static str> {
    let failed = "Tavern Born could not download the update. Try again.";
    let size_error = "The update exceeds the supported download size.";
    let client = release_redirects(reqwest::Client::builder())
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(240))
        .build()
        .map_err(|_| failed)?;
    progress
        .send(DownloadProgress {
            transferred: 0,
            total: None,
        })
        .map_err(|_| failed)?;
    let mut response = client
        .get(update.download_url.clone())
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| failed)?;
    let total = response.content_length();
    if total.is_some_and(|size| size > MAX_UPDATE_BYTES as u64) {
        return Err(size_error);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| failed)? {
        if chunk.len() > MAX_UPDATE_BYTES - bytes.len() {
            return Err(size_error);
        }
        bytes.extend_from_slice(&chunk);
        progress
            .send(DownloadProgress {
                transferred: bytes.len(),
                total,
            })
            .map_err(|_| failed)?;
    }
    update
        .verify(&bytes)
        .map_err(|_| "The downloaded update could not be verified.")?;
    Ok(bytes)
}

#[tauri::command]
pub fn cancel_app_update(state: State<'_, AppUpdates>) {
    if let Ok(active) = state.downloading.lock() {
        if let Some(token) = active.as_ref() {
            token.cancel();
        }
    }
}

#[tauri::command]
pub async fn install_app_update(
    version: String,
    app: AppHandle,
    state: State<'_, AppUpdates>,
    window_close: State<'_, WindowClose>,
) -> Result<(), &'static str> {
    let available = state
        .available
        .try_lock()
        .map_err(|_| "An app update is already in progress.")?;
    let offered = available
        .as_ref()
        .filter(|pending| pending.update.version == version)
        .ok_or("Download the update before installing it.")?;
    let bytes = offered
        .bytes
        .clone()
        .ok_or("Download the update before installing it.")?;
    let update = offered.update.clone();
    #[cfg(windows)]
    {
        crate::electron_setup::require_current_user_update_scope()
            .map_err(|_| "Use the releases page to update this Windows installation.")?;
        crate::setup_launcher::require_installation_ready()?;
    }
    let _window_lease = window_close.hold_for_update()?;
    let installed =
        tauri::async_runtime::spawn_blocking(move || update.install(bytes.as_slice())).await;
    match installed {
        Ok(Ok(())) => app.restart(),
        _ => Err("Tavern Born could not install the verified update. Try again."),
    }
}

#[tauri::command]
pub fn open_app_releases() -> Result<(), &'static str> {
    tauri_plugin_opener::open_url(RELEASES, None::<&str>)
        .map_err(|_| "Tavern Born could not open the releases page.")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_release_checks_semver_precedence_against_the_running_version() {
        let current = Version::parse("1.2.0+local").unwrap();
        let check = |tag_name: &str| {
            PublicRelease {
                tag_name: tag_name.to_owned(),
            }
            .newer_version(&current)
        };

        assert_eq!(check("v1.10.0").unwrap().as_deref(), Some("1.10.0"));
        assert_eq!(check("v1.2.0").unwrap(), None);
        assert_eq!(check("v1.1.0").unwrap(), None);
        assert!(check("nightly").is_err());
    }
    use serde_json::json;

    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    #[test]
    #[ignore = "Requires the two native bundles and disposable signature from the hosted rehearsal"]
    fn rehearse_macos_bundle_replacement() {
        use std::{env, fs, path::PathBuf};

        let runner_temp = fs::canonicalize(env::var_os("RUNNER_TEMP").unwrap()).unwrap();
        let scratch =
            fs::canonicalize(env::var_os("TAVERN_BORN_MACOS_REHEARSAL_DIR").unwrap()).unwrap();
        assert_eq!(scratch.parent(), Some(runner_temp.as_path()));
        assert!(scratch
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("tavern-born-signed-macos."));
        let executable = scratch.join("installed/Tavern-Born.app/Contents/MacOS/Tavern-Born");
        assert_eq!(fs::canonicalize(&executable).unwrap(), executable);

        let archive = PathBuf::from(env::var_os("TAVERN_BORN_MACOS_REHEARSAL_ARCHIVE").unwrap());
        let signature = fs::read_to_string(archive.with_extension("gz.sig")).unwrap();
        let next = env::var("TAVERN_BORN_MACOS_REHEARSAL_NEXT").unwrap();
        let filename = archive.file_name().unwrap().to_str().unwrap();
        let target = tauri_plugin_updater::target().unwrap();
        assert_eq!(target, "darwin-aarch64");
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.package_info_mut().version =
            Version::parse(&env::var("TAVERN_BORN_MACOS_REHEARSAL_CURRENT").unwrap()).unwrap();
        context.config_mut().plugins.0.insert(
            "updater".into(),
            json!({
                "pubkey": fs::read_to_string(scratch.join("update.key.pub")).unwrap().trim(),
                "endpoints": [format!("{RELEASES}/latest/download/tauri-updates.json")],
                "requireSignedVersion": true,
            }),
        );
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();
        let updater = app
            .updater_builder()
            .target(&target)
            .executable_path(executable)
            .build()
            .unwrap();
        let update = updater
            .restore_update(json!({
                "version": next,
                "platforms": { (target): {
                    "url": format!("{RELEASES}/download/v{next}/{filename}"),
                    "signature": signature.trim(),
                } },
            }))
            .unwrap()
            .unwrap();
        update.install(fs::read(&archive).unwrap()).unwrap();
    }

    const PUBLIC_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEY0N0E3OEQ3MEUyQzFGNTEKUldSUkh5d08xM2g2OUU3aU41L0l0aHY5K0h1dW56L2crbzBROTFzMytBMmsyVFE2M1QxLzRCbXQK";

    #[test]
    fn verifies_the_signature_against_both_the_payload_and_announced_version() {
        // Disposable fixture generated by the pinned CLI with signer sign --app-version 1.2.0.
        const SIGNATURE: &str = concat!(
            "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSUkh5d08xM2g2OUVuWFM5eFR1MVlNS3ozRktQK2JzQ2RWUjFTZHhWc3NVR0p4cUcvYWM5elc4US9GQjRGMHFZN3BOa0VMak8zTUJweExwTlpNOWRJSGZHWmkxbWV6NmdNPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk3MTA5MjYwCWZpbGU6",
            "c2lnbmVkLXRlc3QtcGF5bG9hZC5iaW4JdmVyc2lvbjoxLjIuMAp1UGJuU1RkMHgyeXJhYnpwRWdxSGlMRjk3UkJ4Q2tqNXg4TnZ3ZFFXbUN1Tmg2TFpwL0lxNC9oaUJ5T0hGeGdMdTRCbGZCOFlHd2xCQTIyTXdlUURCdz09Cg==",
        );
        let target = "windows-x86_64-nsis";
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().plugins.0.insert(
            "updater".into(),
            json!({
                "pubkey": PUBLIC_KEY,
                "requireSignedVersion": true,
                "endpoints": [format!("{RELEASES}/latest/download/tauri-updates.json")],
            }),
        );
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();
        let updater = app.updater_builder().target(target).build().unwrap();
        let mut release = json!({
            "version": "1.2.0",
            "platforms": { "windows-x86_64-nsis": {
                "url": format!("{RELEASES}/download/v1.2.0/Tavern-Born-setup.exe"),
                "signature": SIGNATURE,
            } },
        });
        let bytes = b"A local Tavern Born signed update test fixture.";
        let update = updater.restore_update(release.clone()).unwrap().unwrap();
        assert!(update.verify(bytes).is_ok());
        assert!(update.verify(b"changed bytes").is_err());
        release["version"] = json!("1.2.1");
        let wrong_version = updater.restore_update(release).unwrap().unwrap();
        assert!(wrong_version.verify(bytes).is_err());
    }

    #[test]
    fn windows_cutover_accepts_a_successor_after_a_linux_only_current_manifest() {
        let target = "windows-x86_64-nsis";
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.package_info_mut().version = Version::new(1, 2, 0);
        context.config_mut().plugins.0.insert(
            "updater".into(),
            json!({
                "pubkey": PUBLIC_KEY,
                "requireSignedVersion": true,
                "endpoints": [format!("{RELEASES}/latest/download/tauri-updates.json")],
            }),
        );
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();
        let updater = app.updater_builder().target(target).build().unwrap();
        let current = json!({
            "version": "1.2.0",
            "platforms": { "linux-x86_64-deb": {
                "url": format!("{RELEASES}/download/v1.2.0/Tavern-Born-1.2.0-linux-x64.deb"),
                "signature": "debian-signature",
            } },
        });
        assert!(updater.restore_update(current).unwrap().is_none());

        let successor = json!({
            "version": "1.2.1",
            "platforms": { "windows-x86_64-nsis": {
                "url": format!("{RELEASES}/download/v1.2.1/Tavern-Born-1.2.1-win-x64-setup.exe"),
                "signature": "windows-signature",
            } },
        });
        let update = updater.restore_update(successor).unwrap().unwrap();
        assert!(accepts_artifact(
            &update.download_url,
            &update.signature,
            &update.raw_json,
            target,
        ));
    }

    #[test]
    fn routes_identified_packages_without_installing_an_nsi_update_over_portable() {
        assert_eq!(package_target("windows", "x86_64", None), None);
        assert_eq!(
            package_target("windows", "x86_64", Some(BundleType::Nsis)),
            Some("windows-x86_64-nsis")
        );
        assert_eq!(
            package_target("linux", "x86_64", Some(BundleType::Deb)),
            Some("linux-x86_64-deb")
        );
        assert_eq!(
            package_target("linux", "x86_64", Some(BundleType::AppImage)),
            Some("linux-x86_64-appimage")
        );
        assert_eq!(
            package_target("macos", "aarch64", Some(BundleType::App)),
            None
        );
    }

    #[test]
    fn admits_only_the_requested_signed_asset_route_in_the_official_repository() {
        let asset = format!("{RELEASES}/download/v1.1.1/Tavern-Born-setup.exe");
        let signature = "staged-signature";
        let metadata =
            json!({"platforms": {"windows-x86_64-nsis": {"url": asset, "signature": signature}}});
        let url = Url::parse(&asset).unwrap();
        assert!(accepts_artifact(
            &url,
            signature,
            &metadata,
            "windows-x86_64-nsis"
        ));
        assert!(!accepts_artifact(
            &url,
            signature,
            &metadata,
            "linux-x86_64-appimage"
        ));
        let mut ambiguous = metadata.clone();
        ambiguous["url"] = json!(asset);
        ambiguous["signature"] = json!("another-signature");
        assert!(!accepts_artifact(
            &url,
            signature,
            &ambiguous,
            "windows-x86_64-nsis"
        ));
        assert!(!accepts_artifact(
            &url,
            signature,
            &json!({"url": asset}),
            "windows-x86_64-nsis"
        ));
        for (name, expected) in [
            ("Tavern-Born-1.1.1-windows-x64-updater.nsis.zip", true),
            ("Tavern-Born-1.1.1-windows-x64.zip", false),
        ] {
            let url = format!("{RELEASES}/download/v1.1.1/{name}");
            let metadata = json!({"platforms": { "windows-x86_64-nsis": {"url": url, "signature": signature}}});
            assert_eq!(
                accepts_artifact(
                    &Url::parse(&url).unwrap(),
                    signature,
                    &metadata,
                    "windows-x86_64-nsis",
                ),
                expected
            );
        }
        let unrelated =
            Url::parse("https://github.com/other/Tavern-Born/releases/download/v1.1.1/setup.exe")
                .unwrap();
        assert!(!accepts_artifact(
            &unrelated,
            signature,
            &metadata,
            "windows-x86_64-nsis"
        ));
    }
}
