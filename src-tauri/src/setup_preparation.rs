use crate::{
    electron_setup::{registered_source, require_installed_receiver, RegisteredSetup, Scope},
    profile_handoff::{
        read_launch_frame, HandoffMode, ProfileHandoff, SETUP_PROMOTION_FLAG,
        SETUP_SHARED_PROMOTION_FLAG, SETUP_VERIFICATION_FLAG,
    },
    windows_destination::IDENTIFIER,
    windows_paths::{child_dir, open_local_dir},
};
use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{MetadataExt, OpenOptions, OpenOptionsExt};
use serde::Deserialize;
use serde_json::value::RawValue;
use sha2::{Digest, Sha256};
use std::{
    ffi::OsStr,
    fs::File,
    io::{self, Read},
    path::Path,
};
use uuid::Uuid;
use windows_sys::Win32::Storage::FileSystem::{FILE_ATTRIBUTE_REPARSE_POINT, FILE_SHARE_READ};

const REPORT_LIMIT: u32 = 32 * 1024;
// Must match MAX_PACKAGED_CATALOG_PROFILE_BYTES in libraryHandoffProtocol.ts.
const PAYLOAD_LIMIT: usize = 124 * 1024 * 1024;
const BACKUP_LIMIT: usize = PAYLOAD_LIMIT + 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct SetupRequest<'a> {
    scope: Scope,
    install_directory: std::path::PathBuf,
    #[serde(borrow)]
    report: &'a RawValue,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Report<'a> {
    kind: &'a str,
    version: u32,
    #[serde(borrow)]
    source: Source<'a>,
    #[serde(borrow)]
    backup: ReportBackup<'a>,
    receiver_sha256: &'a str,
    #[serde(borrow)]
    destination: Destination<'a>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Source<'a> {
    profile: String,
    #[serde(borrow)]
    revision: &'a RawValue,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReportBackup<'a> {
    file: &'a str,
    sha256: &'a str,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Destination<'a> {
    id: &'a str,
    digest: &'a str,
    revision: &'a str,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Backup<'a> {
    #[serde(borrow)]
    revision: &'a RawValue,
    #[serde(borrow)]
    payload: &'a RawValue,
}

#[derive(Deserialize)]
struct Payload<'a> {
    kind: &'a str,
    version: u32,
    id: &'a str,
}

pub(crate) fn from_launch(
    identifier: &str,
    version: &str,
) -> Option<Result<ProfileHandoff, &'static str>> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let (mode, shared_promotion) = args.iter().find_map(|arg| match arg.to_str()? {
        SETUP_VERIFICATION_FLAG => Some((HandoffMode::Verify, false)),
        SETUP_PROMOTION_FLAG => Some((HandoffMode::Promote, false)),
        SETUP_SHARED_PROMOTION_FLAG => Some((HandoffMode::Promote, true)),
        _ => None,
    })?;
    if args.len() != 1 || tauri::is_dev() || identifier != IDENTIFIER {
        return Some(Err(
            "Setup migration requires the embedded Windows application and one mode.",
        ));
    }
    if std::env::vars_os().any(|(name, _)| {
        name.to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("WEBVIEW2_")
    }) {
        return Some(Err("Setup migration requires default WebView2 settings."));
    }
    Some(read_preparation(mode, version, shared_promotion))
}

fn read_preparation(
    mode: HandoffMode,
    version: &str,
    shared_promotion: bool,
) -> Result<ProfileHandoff, &'static str> {
    let frame = read_launch_frame(REPORT_LIMIT, mode != HandoffMode::Promote)?;
    let source = registered_source()
        .ok_or("Setup could not confirm a supported Electron installation and source.")?;
    if shared_promotion {
        // A standard desktop account must finish its own cold verification
        // before the protected installation changes hands through UAC.
        if source.scope != Scope::AllUsers
            || crate::setup_launcher::require_shared_promotion_supervisor().is_err()
        {
            return Err("Setup could not verify the shared migration supervisor.");
        }
    } else if mode == HandoffMode::Promote {
        require_installed_receiver(&source, version)
            .map_err(|_| "Setup could not confirm the installed Tauri application.")?;
    }
    let (backup, request, _) = verified_request(&frame, &source)?;
    Ok(ProfileHandoff::setup_preparation(mode, request, backup))
}

fn verified_request<'a>(
    frame: &'a [u8],
    source: &RegisteredSetup,
) -> Result<(File, Vec<u8>, Report<'a>), &'static str> {
    let report = bind_installation(frame, source)?;
    let receiver = running_receiver_sha256()
        .map_err(|_| "Setup could not verify the receiving executable.")?;
    if report.receiver_sha256 != receiver {
        return Err("The prepared migration used a different receiver.");
    }
    let (backup, bytes) = open_retained_backup(&source.source_profile, &report)
        .map_err(|_| "Setup could not open the matching retained backup.")?;
    let request = verification_request(&bytes, &report)?;
    Ok((backup, request, report))
}

pub(crate) fn expected_verification_receipt(
    frame: &[u8],
    source: &RegisteredSetup,
) -> Result<(File, String), &'static str> {
    let (backup, verified, report) = verified_request(frame, source)?;
    let destination = report.destination;
    let digest = hex_digest(&Sha256::digest(&verified));
    let prefix = format!(
        "TAVERN_BORN_HANDOFF_V2 {} {digest} {} ",
        destination.id, destination.revision
    );
    Ok((backup, prefix))
}

fn bind_installation<'a>(
    frame: &'a [u8],
    setup: &RegisteredSetup,
) -> Result<Report<'a>, &'static str> {
    let request: SetupRequest<'_> = serde_json::from_slice(frame)
        .map_err(|_| "Setup received an invalid migration verification request.")?;
    if request.scope != setup.scope
        || request.install_directory.as_os_str() != setup.install_directory.as_os_str()
    {
        return Err("The registered Electron installation changed during preparation.");
    }
    parse_report(request.report.get().as_bytes())
}

fn valid_sha256(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn canonical_uuid(value: &str) -> bool {
    Uuid::parse_str(value).is_ok_and(|uuid| uuid.to_string() == value)
}

fn parse_report(bytes: &[u8]) -> Result<Report<'_>, &'static str> {
    let error = "Setup received an invalid migration preparation result.";
    let report: Report<'_> = serde_json::from_slice(bytes).map_err(|_| error)?;
    let destination = &report.destination;
    let expected_generation = format!("library-backup-{}.json", destination.digest);
    if report.kind != "tavern-born-windows-preparation"
        || report.version != 1
        || !valid_sha256(report.receiver_sha256)
        || !valid_sha256(report.backup.sha256)
        || !valid_sha256(destination.digest)
        || !canonical_uuid(destination.id)
        || !canonical_uuid(destination.revision)
        || (report.backup.file != "library-backup.json"
            && report.backup.file != expected_generation)
        || serde_json::from_str::<Option<String>>(report.source.revision.get()).is_err()
    {
        return Err(error);
    }
    Ok(report)
}

fn running_receiver_sha256() -> io::Result<String> {
    sha256_file(File::open(std::env::current_exe()?)?)
}

pub(crate) fn sha256_file(mut file: impl Read) -> io::Result<String> {
    let mut hasher = Sha256::new();
    let mut buffer = [0; 64 * 1024];
    loop {
        let length = file.read(&mut buffer)?;
        if length == 0 {
            return Ok(hex_digest(&hasher.finalize()));
        }
        hasher.update(&buffer[..length]);
    }
}

pub(crate) fn hex_digest(digest: &[u8]) -> String {
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn open_retained_backup(source: &Path, report: &Report<'_>) -> io::Result<(File, Vec<u8>)> {
    let invalid = || io::Error::from(io::ErrorKind::InvalidData);
    let source_dir = open_local_dir(source)?;
    if dunce::canonicalize(source)?.as_os_str() != OsStr::new(&report.source.profile) {
        return Err(invalid());
    }
    let directory = child_dir(&source_dir, "tauri-migration")?.ok_or_else(invalid)?;
    read_backup_file(&directory, report.backup.file)
}

pub(crate) fn read_backup_file(
    directory: &cap_std::fs::Dir,
    name: &str,
) -> io::Result<(File, Vec<u8>)> {
    let invalid = || io::Error::from(io::ErrorKind::InvalidData);
    let mut backup = directory.open_with(
        name,
        OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .follow(FollowSymlinks::No),
    )?;
    let metadata = backup.metadata()?;
    if !metadata.is_file()
        || metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
        || metadata.len() > BACKUP_LIMIT as u64
    {
        return Err(invalid());
    }
    let mut bytes = Vec::new();
    (&mut backup)
        .take((BACKUP_LIMIT + 1) as u64)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 != metadata.len() {
        return Err(invalid());
    }
    Ok((backup.into_std(), bytes))
}

fn verification_request(bytes: &[u8], report: &Report<'_>) -> Result<Vec<u8>, &'static str> {
    let error = "The retained Electron backup does not match the preparation result.";
    if hex_digest(&Sha256::digest(bytes)) != report.backup.sha256 {
        return Err(error);
    }
    let backup: Backup<'_> = serde_json::from_slice(bytes).map_err(|_| error)?;
    let payload = backup.payload.get();
    if payload.len() > PAYLOAD_LIMIT
        || hex_digest(&Sha256::digest(payload.as_bytes())) != report.destination.digest
        || backup.revision.get() != report.source.revision.get()
    {
        return Err(error);
    }
    let identity: Payload<'_> = serde_json::from_str(payload).map_err(|_| error)?;
    let version_limit = match identity.version {
        1 => 64 * 1024 * 1024,
        2 | 3 => 112 * 1024 * 1024,
        4 => PAYLOAD_LIMIT,
        _ => return Err(error),
    };
    if identity.id != report.destination.id
        || identity.kind != "tavern-born-library-handoff"
        || payload.len() > version_limit
    {
        return Err(error);
    }
    // Send the original JSON bytes. Reserializing with Rust can change the payload digest.
    Ok(format!(
        r#"{{"revision":"{}","payload":{payload},"expectedDigest":"{}"}}"#,
        report.destination.revision, report.destination.digest
    )
    .into_bytes())
}

#[cfg(test)]
mod tests;
