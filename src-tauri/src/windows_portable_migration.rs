mod snapshot_reader;

use crate::{
    electron_profile::ELECTRON_PROFILE,
    profile_handoff::PROFILE_PROBE_FLAG,
    setup_launcher::{
        canonical_pid, prepare_child_command, publish_without_replacing, receipt_pid, run_child,
        wait_for_browser_exit, wait_for_success, SETUP_RETRY_STAGE_FLAG,
    },
    setup_preparation::{hex_digest, read_backup_file, sha256_file},
    windows_acl::{create_user_workspace, require_private, require_user_workspace},
    windows_paths::{
        child_dir, current_token, default_roaming_app_data, local_app_data, metadata,
        open_local_dir,
    },
    windows_source_snapshot::{
        open_input, require_same_directory, SetupSourceLease, SourceLease, WEBVIEW2_PROFILE,
    },
    APP_IDENTIFIER,
};
use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, File, OpenOptions, OpenOptionsExt};
use serde::Deserialize;
use serde_json::value::RawValue;
use sha2::{Digest, Sha256};
use std::{
    io::{self, Read, Write},
    os::windows::{
        fs::OpenOptionsExt as StdOpenOptionsExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
        process::{ChildExt, CommandExt},
    },
    path::Path,
    process::{Command, Stdio},
    ptr::{from_ref, null},
    time::{Duration, Instant},
};
use tauri::utils::{
    config::{AppDirectoriesOverride, BundleType},
    platform::bundle_type,
};
use uuid::Uuid;
use windows_sys::Win32::{
    Storage::FileSystem::{FILE_SHARE_READ, FILE_SHARE_WRITE},
    System::{
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        Threading::{ResumeThread, CREATE_NO_WINDOW, CREATE_SUSPENDED},
    },
};

const BACKUPS: &str = "Tavern Born Electron Backups";
const COMPLETED: &str = ".electron-portable-migrated-v1";
const COMPLETED_BYTES: &[u8] = b"completed\n";
const MAX_PAYLOAD: u32 = 124 * 1024 * 1024;
const MAX_BACKUP: u32 = MAX_PAYLOAD + 1024;
const MAX_RESTAGE: u32 = 2 * MAX_PAYLOAD + 1024;
const TIMEOUT: Duration = Duration::from_secs(120);
pub(crate) const PROMOTION_FLAG: &str = "--commit-electron-portable-migration";
pub(crate) const PROFILE_WORKER_FLAG: &str = "--windows-profile-migration-worker";
pub(crate) struct EmptyLegacyProfile;

pub(crate) enum Migration {
    Portable,
    Machine { _image: File },
}

enum Stage {
    New,
    Resume(Uuid),
    Replace {
        _retained: File,
        bytes: Vec<u8>,
        revision: Uuid,
    },
}

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

pub(crate) fn authorize(config: &tauri::Config, version: &str) -> io::Result<Option<Migration>> {
    if tauri::is_dev() || config.identifier != APP_IDENTIFIER {
        return Ok(None);
    }
    match bundle_type() {
        None if option_env!("TAVERN_BORN_PORTABLE_MIGRATION") == Some("1") => {
            Ok(Some(Migration::Portable))
        }
        Some(BundleType::Nsis)
            if option_env!("TAVERN_BORN_MACHINE_PROFILE_MIGRATION") == Some("1")
                && config.app.app_directories_override.is_none() =>
        {
            crate::electron_setup::machine_profile_install(version)
                .map(|image| image.map(|_image| Migration::Machine { _image }))
        }
        _ => Ok(None),
    }
}

pub(crate) fn reader_from_launch(allowed: bool) -> Option<i32> {
    snapshot_reader::from_launch(allowed)
}

pub(crate) fn worker_from_launch(allowed: bool) -> io::Result<bool> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if !args.iter().any(|arg| arg == PROFILE_WORKER_FLAG) {
        return Ok(false);
    }
    let [worker, mode] = args.as_slice() else {
        return Err(invalid());
    };
    if !allowed
        || worker != PROFILE_WORKER_FLAG
        || !matches!(
            mode.to_str(),
            Some(
                "--probe-electron-profile"
                    | "--stage-electron-profile"
                    | "--verify-electron-profile"
                    | PROMOTION_FLAG
            )
        )
    {
        return Err(invalid());
    }
    Ok(true)
}

pub(crate) fn on_launch(
    config: &tauri::Config,
    version: &str,
    migration: &Migration,
) -> io::Result<bool> {
    if std::env::args_os().len() != 1 {
        return Ok(false);
    }
    if std::env::vars_os().any(|(key, value)| {
        !value.is_empty()
            && key
                .to_string_lossy()
                .to_ascii_uppercase()
                .starts_with("WEBVIEW2_")
    }) {
        return Err(invalid());
    }
    let local = local_app_data()?;
    let (roaming, destination, backup_root) = match &config.app.app_directories_override {
        None => (
            default_roaming_app_data(&current_token()?)?,
            local.join(APP_IDENTIFIER),
            local,
        ),
        // Just like the embedded WebView2 location, local qualification uses literal build paths.
        Some(AppDirectoriesOverride::Directories(dirs)) => {
            let destination = dirs
                .local_data
                .clone()
                .filter(|path| path.is_absolute())
                .ok_or_else(invalid)?;
            let backup_root = destination.parent().ok_or_else(invalid)?.to_path_buf();
            let roaming = dirs
                .config
                .clone()
                .filter(|path| path.is_absolute())
                .ok_or_else(invalid)?;
            (roaming, destination, backup_root)
        }
        _ => return Err(invalid()),
    };
    if destination.file_name().and_then(|name| name.to_str()) != Some(APP_IDENTIFIER) {
        return Err(invalid());
    }
    let root = open_local_dir(destination.parent().ok_or_else(invalid)?)?;
    if let Some(profile) = child_dir(&root, APP_IDENTIFIER)? {
        if read_backup(&profile, COMPLETED).is_ok_and(|(_, contents)| contents == COMPLETED_BYTES) {
            return Ok(false);
        }
    }
    if child_dir(&open_local_dir(&roaming)?, ELECTRON_PROFILE)?.is_none() {
        return Ok(false);
    }
    let backup_dir = private_backups(&backup_root)?;
    let backup_path = backup_root.join(BACKUPS);
    let lock = backup_dir
        .open_with(
            ".migration.lock",
            OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
                .follow(FollowSymlinks::No),
        )?
        .into_std();
    match lock.try_lock() {
        Ok(()) => (),
        // The other launch opens the main window when it finishes the transfer.
        Err(std::fs::TryLockError::WouldBlock) => std::process::exit(0),
        Err(error) => return Err(error.into()),
    }
    let executable = dunce::canonicalize(std::env::current_exe()?)?;
    let machine = matches!(migration, Migration::Machine { .. });
    if machine {
        match probe_destination(&executable, br#"{"installed":true}"#)?.as_str() {
            "transferred" => {
                let profile = child_dir(&root, APP_IDENTIFIER)?.ok_or_else(invalid)?;
                retain_backup(&profile, &destination, COMPLETED, COMPLETED_BYTES)?;
                return Ok(false);
            }
            "pending" => (),
            _ => return Err(invalid()),
        }
    }
    let Some(mut source) = SourceLease::open(&roaming)? else {
        return Ok(true);
    };
    let pending = probe(&executable)?;
    let Some(captured) = capture(&executable, &mut source)? else {
        return Ok(true);
    };
    let latest = Backup::parse(&captured)?;
    let (_retained, bytes, stage) = if let Some((id, digest, revision)) = pending {
        let (file, bytes) = read_backup(&backup_dir, &backup_name(&digest))?;
        let prior = Backup::parse(&bytes)?;
        if prior.fields.id != id || prior.digest() != digest {
            return Err(invalid());
        }
        if prior.same_source(&latest) {
            (file, bytes, Stage::Resume(revision))
        } else {
            let latest_file = retain_backup(
                &backup_dir,
                &backup_path,
                &backup_name(&latest.digest()),
                &captured,
            )?;
            (
                latest_file,
                captured,
                Stage::Replace {
                    _retained: file,
                    bytes,
                    revision,
                },
            )
        }
    } else {
        let file = retain_backup(
            &backup_dir,
            &backup_path,
            &backup_name(&latest.digest()),
            &captured,
        )?;
        (file, captured, Stage::New)
    };
    let backup = Backup::parse(&bytes)?;
    source.recheck()?;
    let digest = backup.digest();
    let revision = match &stage {
        Stage::New => stage_library(&executable, backup.fields.id, backup.payload.get())?,
        Stage::Resume(revision) => *revision,
        Stage::Replace {
            bytes, revision, ..
        } => {
            let prior = Backup::parse(bytes)?;
            let restage = format!(
                r#"{{"payload":{},"previous":{{"revision":"{revision}","payload":{}}}}}"#,
                backup.payload.get(),
                prior.payload.get()
            );
            stage_library(&executable, backup.fields.id, &restage)?
        }
    };
    let request = format!(
        r#"{{"revision":"{revision}","expectedDigest":"{digest}","payload":{}}}"#,
        backup.payload.get()
    );
    let suffix = format!(
        "{} {} {revision} ",
        backup.fields.id,
        hex_digest(&Sha256::digest(request.as_bytes()))
    );
    let checked = receive(&executable, "--verify-electron-profile", request.as_bytes())?;
    receipt_pid(&checked, &format!("TAVERN_BORN_HANDOFF_V2 {suffix}")).ok_or_else(invalid)?;
    let committed = run_receiver(
        &executable,
        &[PROFILE_WORKER_FLAG, PROMOTION_FLAG],
        request.as_bytes(),
        || {
            let _image = if machine {
                Some(crate::electron_setup::machine_profile_install(version)?.ok_or_else(invalid)?)
            } else {
                None
            };
            source.recheck()
        },
        Some(&suffix),
    )?;
    receipt_pid(
        &committed,
        &format!("TAVERN_BORN_HANDOFF_COMMIT_V1 {suffix}"),
    )
    .ok_or_else(invalid)?;
    let profile = child_dir(&root, APP_IDENTIFIER)?.ok_or_else(invalid)?;
    retain_backup(&profile, &destination, COMPLETED, COMPLETED_BYTES)?;
    Ok(false)
}

fn stage_library(executable: &Path, id: Uuid, request: &str) -> io::Result<Uuid> {
    let receipt = receive(executable, "--stage-electron-profile", request.as_bytes())?;
    let digest = hex_digest(&Sha256::digest(request.as_bytes()));
    let prefix = format!("TAVERN_BORN_HANDOFF_V2 {id} {digest} ");
    let (revision, _) = line(&receipt)?
        .strip_prefix(&prefix)
        .and_then(|value| value.split_once(' '))
        .ok_or_else(invalid)?;
    canonical_uuid(revision)
}

fn receive(executable: &Path, mode: &str, bytes: &[u8]) -> io::Result<Vec<u8>> {
    run_receiver(
        executable,
        &[PROFILE_WORKER_FLAG, mode],
        bytes,
        || Ok(()),
        None,
    )
}

fn run_receiver(
    executable: &Path,
    args: &[&str],
    bytes: &[u8],
    require_source: impl FnMut() -> io::Result<()>,
    promotion: Option<&str>,
) -> io::Result<Vec<u8>> {
    let mut command = Command::new(executable);
    prepare_child_command(&mut command);
    command
        .args(args)
        .current_dir(executable.parent().ok_or_else(invalid)?)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());
    let (_job, child) = spawn_contained(command)?;
    let max_input = if matches!(
        args.last(),
        Some(&"--stage-electron-profile" | &SETUP_RETRY_STAGE_FLAG)
    ) {
        MAX_RESTAGE
    } else {
        MAX_BACKUP
    };
    let receipt = run_child(child, bytes, TIMEOUT, max_input, require_source, promotion)?;
    let (_, pid) = line(&receipt)?.rsplit_once(' ').ok_or_else(invalid)?;
    wait_for_browser_exit(canonical_pid(pid).ok_or_else(invalid)?)?;
    Ok(receipt)
}

fn line(receipt: &[u8]) -> io::Result<&str> {
    std::str::from_utf8(receipt)
        .ok()
        .and_then(|line| line.strip_suffix('\n'))
        .ok_or_else(invalid)
}

fn canonical_uuid(value: &str) -> io::Result<Uuid> {
    Uuid::parse_str(value)
        .ok()
        .filter(|id| id.to_string() == value)
        .ok_or_else(invalid)
}

fn probe(executable: &Path) -> io::Result<Option<(Uuid, String, Uuid)>> {
    let candidate = probe_destination(executable, br#"{"resume":true}"#)?;
    parse_probe(&candidate)
}

fn parse_probe(candidate: &str) -> io::Result<Option<(Uuid, String, Uuid)>> {
    if candidate == "empty" {
        return Ok(None);
    }
    let [id, digest, revision] = candidate
        .split(' ')
        .collect::<Vec<_>>()
        .try_into()
        .map_err(|_| invalid())?;
    if digest.len() != 64
        || !digest
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
    {
        return Err(invalid());
    }
    Ok(Some((
        canonical_uuid(id)?,
        digest.to_owned(),
        canonical_uuid(revision)?,
    )))
}

// An interruption before staging leaves the backup durable but no receipt to find it.
// Derive the Setup ID from the exact source envelope so that retry reuses those bytes.
fn stable_setup_backup(bytes: &[u8]) -> io::Result<Vec<u8>> {
    let backup = Backup::parse(bytes)?;
    let original = format!(r#""id":"{}""#, backup.fields.id);
    let template = std::str::from_utf8(bytes).map_err(|_| invalid())?;
    if template.matches(&original).count() != 1 {
        return Err(invalid());
    }
    let placeholder = r#""id":"00000000-0000-0000-0000-000000000000""#;
    let normalized = template.replacen(&original, placeholder, 1);
    let digest: [u8; 16] = Sha256::digest(normalized.as_bytes())[..16]
        .try_into()
        .map_err(|_| invalid())?;
    let id = uuid::Builder::from_custom_bytes(digest).into_uuid();
    Ok(template
        .replacen(&original, &format!(r#""id":"{id}""#), 1)
        .into_bytes())
}

pub(crate) fn stage_setup(
    executable: &Path,
    expected_receiver: &str,
    source: &mut SetupSourceLease<'_>,
) -> io::Result<serde_json::Value> {
    let receiver = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(executable)?;
    if sha256_file(&receiver)? != expected_receiver {
        return Err(invalid());
    }
    let source_profile = source.path().to_owned();
    let profile = open_local_dir(&source_profile)?;
    let backup_path = source_profile.join("tauri-migration");
    if child_dir(&profile, "tauri-migration")?.is_none() {
        match create_user_workspace(&backup_path) {
            Ok(()) => (),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => (),
            Err(error) => return Err(error),
        }
    }
    let backups = child_dir(&profile, "tauri-migration")?.ok_or_else(invalid)?;
    require_private(&backups)?;
    let probe_input = br#"{"resume":true}"#;
    let probe_receipt = run_receiver(
        executable,
        &[PROFILE_PROBE_FLAG],
        probe_input,
        || source.recheck(),
        None,
    )?;
    let probe_digest = hex_digest(&Sha256::digest(probe_input));
    let prefix = format!("TAVERN_BORN_HANDOFF_PROBE_V1 {probe_digest} ");
    let candidate = line(&probe_receipt)?
        .strip_prefix(&prefix)
        .and_then(|body| body.rsplit_once(' '))
        .map(|(value, _)| value)
        .ok_or_else(invalid)?;
    let pending = parse_probe(candidate)?;
    let capture = capture(executable, source.storage())?;
    let source_empty = capture.is_none();
    let captured = match capture {
        Some(bytes) => stable_setup_backup(&bytes)?,
        // A recognized on-disk profile can legitimately have no supported saved state.
        // Verify its empty library through the normal receipt path. A never-launched
        // profile takes the separate installer route without a migration receipt.
        None => stable_setup_backup(
            br#"{"revision":null,"payload":{"kind":"tavern-born-library-handoff","version":1,"id":"00000000-0000-0000-0000-000000000000","characters":[],"unsupportedCharacters":[]}}"#,
        )?,
    };
    let latest = Backup::parse(&captured)?;
    let prior = pending
        .map(|(id, digest, revision)| -> io::Result<_> {
            let generation = backup_name(&digest);
            let (name, file, bytes) = match read_backup_file(&backups, &generation) {
                Ok((file, bytes)) => (generation, file, bytes),
                Err(error) if error.kind() == io::ErrorKind::NotFound => {
                    let first = "library-backup.json".to_owned();
                    let (file, bytes) = read_backup_file(&backups, &first)?;
                    (first, file, bytes)
                }
                Err(error) => return Err(error),
            };
            let backup = Backup::parse(&bytes)?;
            if backup.fields.id != id || backup.digest() != digest {
                return Err(invalid());
            }
            let same = backup.same_source(&latest);
            Ok((name, file, bytes, revision, same))
        })
        .transpose()?;
    if source_empty && prior.as_ref().is_some_and(|(_, _, _, _, same)| !same) {
        return Err(invalid());
    }
    let (name, _pin, bytes, revision) = match &prior {
        Some((name, file, bytes, revision, true)) => {
            (name.clone(), file.try_clone()?, bytes.as_slice(), *revision)
        }
        previous => {
            let name = backup_name(&latest.digest());
            let file = retain_backup(&backups, &backup_path, &name, &captured)?;
            let restage;
            let payload = if let Some((_, _, bytes, revision, _)) = previous {
                let older = Backup::parse(bytes)?;
                restage = format!(
                    r#"{{"payload":{},"previous":{{"revision":"{revision}","payload":{}}}}}"#,
                    latest.payload.get(),
                    older.payload.get()
                );
                restage.as_str()
            } else {
                latest.payload.get()
            };
            let receipt = run_receiver(
                executable,
                &[SETUP_RETRY_STAGE_FLAG],
                payload.as_bytes(),
                || source.recheck(),
                None,
            )?;
            let digest = hex_digest(&Sha256::digest(payload.as_bytes()));
            let prefix = format!("TAVERN_BORN_HANDOFF_V2 {} {digest} ", latest.fields.id);
            let revision = line(&receipt)?
                .strip_prefix(&prefix)
                .and_then(|body| body.split_once(' '))
                .map(|(value, _)| value)
                .ok_or_else(invalid)
                .and_then(canonical_uuid)?;
            (name, file.into_std(), captured.as_slice(), revision)
        }
    };
    let backup = Backup::parse(bytes)?;
    let raw: std::collections::BTreeMap<&str, &RawValue> =
        serde_json::from_slice(bytes).map_err(|_| invalid())?;
    let source_revision = raw.get("revision").ok_or_else(invalid)?;
    source.recheck()?;
    if sha256_file(std::fs::File::open(executable)?)? != expected_receiver {
        return Err(invalid());
    }
    Ok(serde_json::json!({
        "kind": "tavern-born-windows-preparation",
        "version": 1,
        "source": {"profile": dunce::canonicalize(source_profile)?, "revision": source_revision},
        "backup": {"file": name, "sha256": hex_digest(&Sha256::digest(bytes))},
        "receiverSha256": expected_receiver,
        "destination": {"id": backup.fields.id, "digest": backup.digest(), "revision": revision},
    }))
}

pub(crate) fn require_transferred_setup_profile(executable: &Path) -> io::Result<()> {
    let root = open_local_dir(&local_app_data()?)?;
    if child_dir(&root, APP_IDENTIFIER)?.is_none() {
        return Err(invalid());
    }
    let input = br#"{"installed":true}"#;
    // A reinstall has no active package registration to authorize the migration worker.
    // Use the read-only probe, without a worker flag that could stage or promote a transfer.
    let receipt = run_receiver(executable, &[PROFILE_PROBE_FLAG], input, || Ok(()), None)?;
    let prefix = format!(
        "TAVERN_BORN_HANDOFF_PROBE_V1 {} transferred ",
        hex_digest(&Sha256::digest(input))
    );
    receipt_pid(&receipt, &prefix)
        .map(|_| ())
        .ok_or_else(invalid)
}

fn probe_destination(executable: &Path, input: &[u8]) -> io::Result<String> {
    let receipt = receive(executable, PROFILE_PROBE_FLAG, input)?;
    let prefix = format!(
        "TAVERN_BORN_HANDOFF_PROBE_V1 {} ",
        hex_digest(&Sha256::digest(input))
    );
    line(&receipt)?
        .strip_prefix(&prefix)
        .and_then(|line| line.rsplit_once(' '))
        .map(|(candidate, _)| candidate.to_owned())
        .ok_or_else(invalid)
}

fn capture(executable: &Path, source: &mut SourceLease) -> io::Result<Option<Vec<u8>>> {
    let workspace = source.copy_to_profile(WEBVIEW2_PROFILE)?;
    let mut command = Command::new(executable);
    prepare_child_command(&mut command);
    command
        .current_dir(executable.parent().ok_or_else(invalid)?)
        .arg(snapshot_reader::FLAG)
        .arg(&workspace.path)
        .env(snapshot_reader::USER_DATA_FOLDER, &workspace.path)
        .arg(if source.indexed_db() {
            "indexeddb"
        } else {
            "preferences-only"
        })
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::inherit());
    let (job, mut child) = spawn_contained(command)?;
    let status = wait_for_success(&mut child, Instant::now() + Duration::from_secs(45));
    let empty = status.is_err() && child.try_wait()?.and_then(|status| status.code()) == Some(3);
    drop(job);
    workspace.recheck()?;
    source.recheck()?;
    let backup = if empty {
        if metadata(workspace.directory(), snapshot_reader::OUTPUT)?.is_some() {
            return Err(invalid());
        }
        None
    } else {
        status?;
        Some(read_backup(workspace.directory(), snapshot_reader::OUTPUT)?.1)
    };
    workspace.remove()?;
    Ok(backup)
}

fn spawn_contained(mut command: Command) -> io::Result<(OwnedHandle, std::process::Child)> {
    let job = unsafe { CreateJobObjectW(null(), null()) };
    if job.is_null() {
        return Err(io::Error::last_os_error());
    }
    let job = unsafe { OwnedHandle::from_raw_handle(job) };
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if unsafe {
        SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            from_ref(&limits).cast(),
            std::mem::size_of_val(&limits) as u32,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    command.creation_flags(CREATE_NO_WINDOW | CREATE_SUSPENDED);
    let mut child = command.spawn()?;
    if unsafe { AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) } == 0
        || unsafe { ResumeThread(child.main_thread_handle().as_raw_handle()) } != 1
    {
        let error = io::Error::last_os_error();
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    Ok((job, child))
}

fn private_backups(root: &Path) -> io::Result<Dir> {
    let parent = open_local_dir(root)?;
    require_private(&parent)?;
    if child_dir(&parent, BACKUPS)?.is_none() {
        match create_user_workspace(&root.join(BACKUPS)) {
            Ok(()) => (),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => (),
            Err(error) => return Err(error),
        }
    }
    let directory = child_dir(&parent, BACKUPS)?.ok_or_else(invalid)?;
    require_user_workspace(&directory)?;
    Ok(directory)
}

fn read_backup(directory: &Dir, name: &str) -> io::Result<(File, Vec<u8>)> {
    let file = open_input(directory, name, FILE_SHARE_READ)?;
    let length = file.metadata()?.len();
    if length > u64::from(MAX_BACKUP) {
        return Err(invalid());
    }
    let mut bytes = Vec::new();
    (&file)
        .take(u64::from(MAX_BACKUP) + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 != length {
        return Err(invalid());
    }
    Ok((file, bytes))
}

fn retain_backup(directory: &Dir, path: &Path, name: &str, bytes: &[u8]) -> io::Result<File> {
    let pending = format!(".pending-{}", Uuid::new_v4());
    let mut file =
        directory.open_with(&pending, OpenOptions::new().write(true).create_new(true))?;
    let result = file.write_all(bytes).and_then(|_| file.sync_all());
    drop(file);
    let result = result.and_then(|_| {
        require_same_directory(directory, &open_local_dir(path)?)?;
        publish_without_replacing(&path.join(&pending), &path.join(name))
    });
    if let Err(error) = result {
        directory.remove_file(&pending)?;
        if error.kind() != io::ErrorKind::AlreadyExists {
            return Err(error);
        }
    }
    let (file, check) = read_backup(directory, name)?;
    if check != bytes {
        return Err(invalid());
    }
    Ok(file)
}

fn backup_name(digest: &str) -> String {
    format!("library-backup-{digest}.json")
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope<'a> {
    revision: Option<String>,
    #[serde(borrow)]
    payload: &'a RawValue,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Fields<'a> {
    kind: &'a str,
    id: Uuid,
    version: u32,
    characters: &'a RawValue,
    unsupported_characters: &'a RawValue,
    #[serde(borrow)]
    player_state: Option<&'a RawValue>,
    #[serde(borrow)]
    catalog: Option<&'a RawValue>,
}

struct Backup<'a> {
    revision: Option<String>,
    payload: &'a RawValue,
    fields: Fields<'a>,
}

impl<'a> Backup<'a> {
    fn parse(bytes: &'a [u8]) -> io::Result<Self> {
        let Envelope { revision, payload } =
            serde_json::from_slice(bytes).map_err(|_| invalid())?;
        let fields: Fields<'_> = serde_json::from_str(payload.get()).map_err(|_| invalid())?;
        let limit = match fields.version {
            1 => 64 * 1024 * 1024,
            2 | 3 => 112 * 1024 * 1024,
            4 => MAX_PAYLOAD,
            _ => return Err(invalid()),
        };
        if fields.kind != "tavern-born-library-handoff" || payload.get().len() > limit as usize {
            return Err(invalid());
        }
        Ok(Self {
            revision,
            payload,
            fields,
        })
    }

    fn digest(&self) -> String {
        hex_digest(&Sha256::digest(self.payload.get().as_bytes()))
    }

    fn same_source(&self, other: &Self) -> bool {
        let fields = &self.fields;
        let current = &other.fields;
        self.revision == other.revision
            && fields.version == current.version
            && fields.characters.get() == current.characters.get()
            && fields.unsupported_characters.get() == current.unsupported_characters.get()
            && fields.player_state.map(RawValue::get) == current.player_state.map(RawValue::get)
            && fields.catalog.map(RawValue::get) == current.catalog.map(RawValue::get)
    }
}

#[cfg(test)]
mod setup_backup_tests {
    use super::*;

    #[test]
    fn setup_retries_reuse_the_same_generation_and_separate_changed_source() {
        let captured = |id, revision| {
            format!(
                r#"{{"revision":"{revision}","payload":{{"kind":"tavern-born-library-handoff","version":1,"id":"{id}","characters":[],"unsupportedCharacters":[]}}}}"#
            )
        };
        let first = Uuid::new_v4();
        let second = Uuid::new_v4();
        let generation = stable_setup_backup(captured(first, "unchanged").as_bytes()).unwrap();
        assert_eq!(
            generation,
            stable_setup_backup(captured(second, "unchanged").as_bytes()).unwrap()
        );
        assert_ne!(
            generation,
            stable_setup_backup(captured(second, "changed").as_bytes()).unwrap()
        );
        assert_ne!(Backup::parse(&generation).unwrap().fields.id, first);
    }
}
