use crate::{
    electron_setup::{
        electron_install_version, plan_replacement, registered_source, unlaunched_user_setup,
        RegisteredSetup, Scope,
    },
    profile_handoff::{
        read_launch_frame, PROFILE_PROBE_FLAG, PROMOTION_GRANT, PROMOTION_READY,
        SETUP_PREPARATION_FLAG, SETUP_PROMOTION_FLAG, SETUP_SHARED_PROMOTION_FLAG,
        SETUP_VERIFICATION_FLAG,
    },
    setup_preparation::{expected_verification_receipt, hex_digest, sha256_file},
    windows_acl as payload_acl,
    windows_destination::IDENTIFIER,
    windows_paths::{child_dir, local_app_data, metadata, open_local_dir},
    windows_source_snapshot::SetupSourceGuard,
};
use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, File, MetadataExt, OpenOptions, OpenOptionsExt};
use serde::Deserialize;
use serde_json::value::RawValue;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    ffi::{OsStr, OsString},
    io::{self, BufRead, BufReader, Read, Write},
    os::windows::{
        ffi::OsStringExt,
        io::{AsRawHandle, FromRawHandle, IntoRawHandle, OwnedHandle},
        process::CommandExt,
    },
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::mpsc::{sync_channel, Receiver},
    thread,
    time::{Duration, Instant},
};
use tokio::{
    io::AsyncWriteExt,
    net::windows::named_pipe::{NamedPipeServer, ServerOptions},
    time::timeout,
};
use windows_sys::Win32::{
    Foundation::{ERROR_INVALID_PARAMETER, INVALID_HANDLE_VALUE, WAIT_OBJECT_0, WAIT_TIMEOUT},
    Storage::FileSystem::{FILE_ATTRIBUTE_REPARSE_POINT, FILE_SHARE_READ},
    System::{
        Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        },
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_BREAKAWAY_OK, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        Pipes::GetNamedPipeClientProcessId,
        Threading::{
            GetCurrentProcess, OpenProcess, QueryFullProcessImageNameW, WaitForSingleObject,
            CREATE_BREAKAWAY_FROM_JOB, CREATE_NO_WINDOW, PROCESS_QUERY_LIMITED_INFORMATION,
            PROCESS_SYNCHRONIZE,
        },
    },
};

mod installer_manifest;
mod machine;
mod publication;
mod reservation;
pub(crate) use machine::publisher_from_launch;
pub(crate) use publication::rename as publish_without_replacing;
pub(crate) use publication::verify_legacy_install_file;

const MANIFEST_FILE: &str = "bridge-manifest.json";
const BRIDGE_DIR: &str = "electron-bridge";
const SETUP_WORKSPACES: &str = "Tavern Born Setup";
const EXECUTABLE: &str = "Tavern-Born.exe";
const INSTALLER: &str = "tauri-setup.exe";
const SETUP_INSTALLATION_FLAG: &str = "--install-electron-setup-replacement";
const BRIDGE_RECEIVER: &str = "resources/tauri-migration/tavern-born-tauri-preview.exe";
const BRIDGE_RENDERER: &str = "resources/app.asar";
pub(crate) const SETUP_RETRY_STAGE_FLAG: &str = "--stage-electron-setup-retry";
const MAX_REQUEST: u32 = 32 * 1024;
const MAX_MANIFEST: u64 = 256 * 1024;
const MAX_FILES: usize = 2048;
const MAX_TREE_BYTES: u64 = 768 * 1024 * 1024;
const MAX_INSTALLER_BYTES: u64 = 256 * 1024 * 1024;
const MAX_DEPTH: usize = 16;
const SOURCE_RELEASE: &[u8] = b"TAVERN_BORN_RELEASE_SOURCE_V1\n";

struct HeldSource {
    child: Child,
    pipe: NamedPipeServer,
    report: ChildOutput,
    trailing: ChildOutput,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Request {
    scope: Scope,
    install_directory: PathBuf,
    bridge_manifest_sha256: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    version: u32,
    #[serde(default)]
    files: BTreeMap<String, Artifact>,
    receiver: Option<Artifact>,
    installer: Option<Artifact>,
    machine_publisher: Option<Artifact>,
    publisher_signature: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Artifact {
    bytes: u64,
    sha256: String,
}

struct InspectionBudget {
    entries: usize,
    bytes: u64,
}

struct PinnedBridge {
    _files: Vec<File>,
    includes_installer: bool,
    native_receiver: Option<String>,
    publisher_signature: Option<String>,
}

struct InstalledApp {
    executable: PathBuf,
    _directory: Dir,
    _binary: File,
}

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

pub(crate) fn from_launch(
    identifier: &str,
    version: &str,
    profile_worker: bool,
    updater_public_key: Option<&str>,
) -> Option<Result<(), &'static str>> {
    if profile_worker {
        return None;
    }
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    // A destination-only probe must not resume installation or write registration.
    if args.len() == 1 && args[0] == PROFILE_PROBE_FLAG {
        return None;
    }
    let terminal_handoff = args.iter().any(|arg| {
        [
            SETUP_INSTALLATION_FLAG,
            SETUP_PREPARATION_FLAG,
            SETUP_VERIFICATION_FLAG,
            SETUP_PROMOTION_FLAG,
            SETUP_SHARED_PROMOTION_FLAG,
            SETUP_RETRY_STAGE_FLAG,
        ]
        .iter()
        .any(|flag| arg == *flag)
    });
    if !terminal_handoff && !tauri::is_dev() && identifier == IDENTIFIER {
        if let Err(error) = publication::resume(version) {
            eprintln!("Tavern Born could not finish the Windows installation handoff: {error}");
        }
    }
    let install = args.iter().find_map(|arg| match arg.to_str()? {
        SETUP_INSTALLATION_FLAG => Some(true),
        SETUP_PREPARATION_FLAG => Some(false),
        _ => None,
    })?;
    if tauri::is_dev() || identifier != IDENTIFIER {
        return Some(Err(
            "Setup preparation requires one mode and the embedded Windows application.",
        ));
    }
    Some(if install {
        prepare_from_installer(&args, version, updater_public_key)
    } else if args.len() == 1 {
        read_launch_frame(MAX_REQUEST, true)
            .and_then(|bytes| {
                serde_json::from_slice(&bytes)
                    .map_err(|_| "Setup received an invalid preparation request.")
            })
            .and_then(|request| prepare(request, None, None))
    } else {
        Err("Setup preparation requires one mode.")
    })
}

pub(crate) fn require_shared_promotion_supervisor() -> io::Result<()> {
    let executable = std::env::current_exe()?;
    let workspace = executable.parent().ok_or_else(invalid)?;
    validate_payload_path(workspace)?;
    if executable.file_name() != Some(OsStr::new(EXECUTABLE)) {
        return Err(invalid());
    }
    let parents = windows_process_parents()?;
    let supervisor = *parents.get(&std::process::id()).ok_or_else(invalid)?;
    require_process_image(supervisor, &executable)
}

pub(crate) fn require_installation_ready() -> Result<(), &'static str> {
    match publication::registration_pending() {
        Ok(false) => Ok(()),
        Ok(true) | Err(_) => {
            Err("Restart Tavern Born to finish the previous update before installing another.")
        }
    }
}

pub(crate) fn is_packaged_setup_receiver() -> bool {
    if !std::env::vars_os().any(|(name, _)| {
        name.to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("WEBVIEW2_")
    }) && is_native_setup_child()
    {
        return true;
    }
    (|| -> io::Result<()> {
        let executable = std::env::current_exe()?;
        let workspace = executable.ancestors().nth(4).ok_or_else(invalid)?;
        if executable
            != workspace
                .join(BRIDGE_DIR)
                .join(BRIDGE_RECEIVER.replace('/', "\\"))
            || registered_source().is_none()
            || std::env::vars_os().any(|(name, _)| {
                name.to_string_lossy()
                    .to_ascii_uppercase()
                    .starts_with("WEBVIEW2_")
            })
        {
            return Err(invalid());
        }
        validate_payload_path(workspace)?;
        let root = open_local_dir(workspace)?;
        payload_acl::require_private(&root)?;
        let supervisor = open_shared_file(&root, EXECUTABLE)?;
        let receiver = open_shared_file(
            &open_local_dir(executable.parent().ok_or_else(invalid)?)?,
            executable.file_name().ok_or_else(invalid)?,
        )?;
        if sha256_file(supervisor)? != sha256_file(receiver)? {
            return Err(invalid());
        }
        let parents = windows_process_parents()?;
        let bridge = *parents.get(&std::process::id()).ok_or_else(invalid)?;
        let setup = *parents.get(&bridge).ok_or_else(invalid)?;
        require_process_image(bridge, &workspace.join(BRIDGE_DIR).join(EXECUTABLE))?;
        require_process_image(setup, &workspace.join(EXECUTABLE))?;
        Ok(())
    })()
    .is_ok()
}

pub(crate) fn is_native_setup_child() -> bool {
    (|| -> io::Result<()> {
        let executable = std::env::current_exe()?;
        let workspace = executable.parent().ok_or_else(invalid)?;
        validate_payload_path(workspace)?;
        if executable.file_name() != Some(OsStr::new(EXECUTABLE)) || registered_source().is_none() {
            return Err(invalid());
        }
        let directory = open_local_dir(workspace)?;
        payload_acl::require_private(&directory)?;
        let manifest = open_shared_file(&directory, MANIFEST_FILE)?;
        let mut bytes = Vec::new();
        manifest.take(MAX_MANIFEST + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_MANIFEST {
            return Err(invalid());
        }
        let digest = hex_digest(&Sha256::digest(&bytes));
        let pinned = attest_bridge(&directory, &digest, &executable)?;
        if pinned.native_receiver.is_none() {
            return Err(invalid());
        }
        let parent = *windows_process_parents()?
            .get(&std::process::id())
            .ok_or_else(invalid)?;
        require_process_image(parent, &executable)
    })()
    .is_ok()
}

fn windows_process_parents() -> io::Result<BTreeMap<u32, u32>> {
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    let snapshot = unsafe { OwnedHandle::from_raw_handle(snapshot) };
    let mut current = PROCESSENTRY32W {
        dwSize: size_of::<PROCESSENTRY32W>() as u32,
        ..PROCESSENTRY32W::default()
    };
    if unsafe { Process32FirstW(snapshot.as_raw_handle(), &mut current) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let mut parents = BTreeMap::new();
    loop {
        parents.insert(current.th32ProcessID, current.th32ParentProcessID);
        if unsafe { Process32NextW(snapshot.as_raw_handle(), &mut current) } == 0 {
            break;
        }
    }
    Ok(parents)
}

fn require_process_image(pid: u32, expected: &Path) -> io::Result<()> {
    let process = unsafe {
        OpenProcess(
            PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
            0,
            pid,
        )
    };
    if process.is_null() {
        return Err(io::Error::last_os_error());
    }
    let process = unsafe { OwnedHandle::from_raw_handle(process) };
    let mut buffer = vec![0u16; 32_768];
    let mut len = buffer.len() as u32;
    if unsafe {
        QueryFullProcessImageNameW(process.as_raw_handle(), 0, buffer.as_mut_ptr(), &mut len)
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    let actual = PathBuf::from(OsString::from_wide(&buffer[..len as usize]));
    if dunce::canonicalize(actual)? != dunce::canonicalize(expected)?
        || unsafe { WaitForSingleObject(process.as_raw_handle(), 0) } != WAIT_TIMEOUT
    {
        return Err(invalid());
    }
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum StandardSetup {
    Interactive,
    Silent,
    TauriUpdate,
}

impl StandardSetup {
    fn from_option(option: &std::ffi::OsStr) -> Option<Self> {
        match option.to_str()? {
            "--standard-setup" => Some(Self::Interactive),
            "--silent-standard-setup" => Some(Self::Silent),
            "--tauri-update" => Some(Self::TauriUpdate),
            _ => None,
        }
    }

    fn installer_args(self) -> &'static [&'static str] {
        match self {
            Self::Interactive => &["/CurrentUser"],
            Self::Silent => &["/CurrentUser", "/S"],
            Self::TauriUpdate => &["/CurrentUser", "/P", "/UPDATE", "/R"],
        }
    }

    fn accepts_exit_code(self, code: Option<i32>) -> bool {
        code == Some(0) || (self == Self::Interactive && code == Some(1))
    }
}

fn prepare_from_installer(
    args: &[OsString],
    version: &str,
    updater_public_key: Option<&str>,
) -> Result<(), &'static str> {
    let (mode, digest, advertised_version, standard_setup) = match args {
        [mode, digest, version] => (mode, digest, version, None),
        [mode, digest, version, option] => (
            mode,
            digest,
            version,
            Some(
                StandardSetup::from_option(option)
                    .ok_or("Setup requires its original replacement package.")?,
            ),
        ),
        _ => return Err("Setup requires its original replacement package."),
    };
    if advertised_version != version {
        return Err("Setup received a different replacement version.");
    }
    let digest = digest
        .to_str()
        .ok_or("Setup received an invalid manifest digest.")?;
    if mode != SETUP_INSTALLATION_FLAG
        || digest.len() != 64
        || !digest
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err("Setup received an invalid manifest digest.");
    }
    if let Some(StandardSetup::TauriUpdate) = standard_setup {
        return run_standard_setup(digest, StandardSetup::TauriUpdate)
            .map_err(|_| "Setup could not finish the verified current-user Tauri update.");
    }
    publication::recover_missing_executable(version, || {
        let current = std::env::current_exe()?;
        let workspace = current.parent().ok_or_else(invalid)?;
        validate_payload_path(workspace)?;
        let root = open_local_dir(workspace)?;
        let bridge = attest_bridge(&root, digest, &current)?;
        if !bridge.includes_installer {
            return Err(invalid());
        }
        installer_manifest::require_per_user_installer(&workspace.join(INSTALLER))
    })
    .map_err(|_| "Setup could not recover the original Tavern Born executable.")?;
    let Some(source) = registered_source() else {
        if let Some(source) = unlaunched_user_setup() {
            return prepare_unlaunched_user(source, version, digest);
        }
        if let Some(mode) = standard_setup
            .filter(|_| crate::electron_setup::standard_setup_requires_transfer_receipt().is_ok())
        {
            return run_standard_setup(digest, mode)
                .map_err(|_| "Tavern Born could not finish the standard Windows installation.");
        }
        return prepare_shared_without_reader(version, digest, updater_public_key).map_err(
            |error| {
                eprintln!("Setup could not continue the shared Windows installation: {error}");
                "Setup could not confirm a supported Electron installation and source."
            },
        );
    };
    prepare(
        Request {
            scope: source.scope,
            install_directory: source.install_directory,
            bridge_manifest_sha256: digest.to_owned(),
        },
        Some(version),
        updater_public_key,
    )
}

fn prepare_unlaunched_user(
    source: RegisteredSetup,
    version: &str,
    digest: &str,
) -> Result<(), &'static str> {
    let result = (|| -> io::Result<InstalledApp> {
        let current = std::env::current_exe()?;
        let workspace = current.parent().ok_or_else(invalid)?;
        validate_payload_path(workspace)?;
        let directory = open_local_dir(workspace)?;
        let pinned = attest_bridge(&directory, digest, &current)?;
        if !pinned.includes_installer {
            return Err(invalid());
        }
        installer_manifest::require_per_user_installer(&workspace.join(INSTALLER))?;
        let legacy_version = electron_install_version(source.scope, &source.install_directory)?;
        let publication =
            publication::Publication::prepare(source.scope, &source.install_directory, version)?;
        own_child_processes(true)?;
        let guard = pinned
            .native_receiver
            .as_ref()
            .map(|_| SetupSourceGuard::acquire(&source.source_profile))
            .transpose()?;
        let mut sender = if let Some(guard) = &guard {
            if guard.snapshot()?.is_some() {
                return Err(invalid());
            }
            None
        } else {
            let sender = start_held_source(
                &workspace.join(BRIDGE_DIR).join(EXECUTABLE),
                &["--hold-empty-setup-source"],
            )?;
            let profile: PathBuf = serde_json::from_slice(&read_child_output(
                &sender.report,
                Instant::now() + Duration::from_secs(30),
            )?)?;
            sender.connect()?;
            if dunce::canonicalize(profile)? != dunce::canonicalize(&source.source_profile)? {
                return Err(invalid());
            }
            Some(sender)
        };
        let mut require_source = || {
            if let Some(guard) = &guard {
                guard.recheck()?;
            }
            if let Some(sender) = &mut sender {
                sender.require_running().map_err(|_| invalid())?;
            }
            if unlaunched_user_setup().as_ref() != Some(&source)
                || electron_install_version(source.scope, &source.install_directory)?
                    != legacy_version
            {
                return Err(invalid());
            }
            Ok(())
        };
        require_source()?;
        let ownership = replacement_ownership(&source, version, digest)?;
        let installed =
            stage_replacement(workspace, &source, version, &ownership, &mut require_source)
                .map_err(io::Error::other)?;
        let installed = publication.publish(version, &ownership, installed, require_source)?;
        if let Some(sender) = sender {
            if let Err(error) = sender.release() {
                eprintln!(
                    "The empty-source installation finished. Electron release failed: {error}"
                );
            }
        }
        Ok(installed)
    })();
    result
        .map_err(|error| {
            eprintln!("Setup could not replace the unlaunched Windows installation: {error}");
            "Setup could not safely replace the unlaunched Tavern Born installation."
        })?
        .open()
}

fn run_standard_setup(digest: &str, mode: StandardSetup) -> io::Result<()> {
    let current = std::env::current_exe()?;
    let workspace = current.parent().ok_or_else(invalid)?;
    validate_payload_path(workspace)?;
    let directory = open_local_dir(workspace)?;
    let pinned = attest_bridge(&directory, digest, &current)?;
    if !pinned.includes_installer {
        return Err(invalid());
    }
    let installer = workspace.join(INSTALLER);
    installer_manifest::require_per_user_installer(&installer)?;
    if matches!(mode, StandardSetup::TauriUpdate) {
        crate::electron_setup::verified_current_user_update_executable()?;
    } else if crate::electron_setup::standard_setup_requires_transfer_receipt()? {
        crate::windows_portable_migration::require_transferred_setup_profile(&current)?;
        if !crate::electron_setup::standard_setup_requires_transfer_receipt()? {
            return Err(invalid());
        }
    }
    let mut setup = Command::new(installer);
    prepare_child_command(&mut setup);
    setup.current_dir(workspace).args(mode.installer_args());
    let status = setup.status()?;
    // NSIS uses exit code 1 when the interactive user cancels.
    if mode.accepts_exit_code(status.code()) {
        Ok(())
    } else {
        Err(invalid())
    }
}

fn prepare_shared_without_reader(
    version: &str,
    digest: &str,
    updater_public_key: Option<&str>,
) -> io::Result<()> {
    use crate::electron_setup::{
        machine_recovery_directory, require_desktop_library_absent, require_interactive_desktop,
        shared_source_without_library, shared_successor_directory,
    };

    require_interactive_desktop()?;
    let current = std::env::current_exe()?;
    let workspace = current.parent().ok_or_else(invalid)?;
    validate_payload_path(workspace)?;
    let directory = open_local_dir(workspace)?;
    let pinned = attest_bridge(&directory, digest, &current)?;
    machine::verify_publisher(
        &directory,
        pinned.publisher_signature.as_deref().ok_or_else(invalid)?,
        updater_public_key,
        version,
    )?;
    let installed = if let Some(original) = shared_successor_directory()? {
        machine::elevate(workspace, &original, version, require_interactive_desktop)?
    } else if let Some(original) = shared_source_without_library() {
        let guard = if pinned.native_receiver.is_some() {
            let token = crate::windows_paths::current_token()?;
            let profile = crate::windows_paths::default_roaming_app_data(&token)?
                .join(crate::electron_profile::ELECTRON_PROFILE);
            Some(SetupSourceGuard::acquire(&profile)?)
        } else {
            None
        };
        let require_source = || {
            if let Some(guard) = &guard {
                guard.recheck()?;
            }
            require_desktop_library_absent()
        };
        require_source()?;
        machine::elevate(workspace, &original, version, require_source)?
    } else {
        let original = machine_recovery_directory()?.ok_or_else(invalid)?;
        if !machine::pending_machine(&original, &directory)? {
            return Err(invalid());
        }
        machine::elevate(workspace, &original, version, require_interactive_desktop)?
    };
    installed.open().map_err(io::Error::other)
}

fn match_installed_source(request: &Request) -> Result<RegisteredSetup, &'static str> {
    let source = registered_source()
        .ok_or("Setup could not confirm a supported Electron installation and source.")?;
    if request.scope != source.scope
        || request.install_directory.as_os_str() != source.install_directory.as_os_str()
    {
        return Err("The registered Electron installation changed during preparation.");
    }
    Ok(source)
}

fn prepare(
    request: Request,
    packaged_version: Option<&str>,
    updater_public_key: Option<&str>,
) -> Result<(), &'static str> {
    let source = match_installed_source(&request)?;
    let shared = packaged_version.is_some() && source.scope == Scope::AllUsers;
    let current = std::env::current_exe().map_err(|_| "Setup could not locate its receiver.")?;
    let parent = current
        .parent()
        .ok_or("Setup could not locate its receiver.")?;
    validate_payload_path(parent)
        .map_err(|_| "Setup requires a private local payload directory.")?;
    let directory =
        open_local_dir(parent).map_err(|_| "Setup could not confirm its payload directory.")?;
    let pinned = attest_bridge(&directory, &request.bridge_manifest_sha256, &current)
        .map_err(|_| "Setup could not verify the migration bridge payload.")?;
    if packaged_version.is_some() && !pinned.includes_installer {
        return Err("Setup could not find the verified replacement installer.");
    }
    if let Some(version) = packaged_version.filter(|_| shared) {
        let signature = pinned
            .publisher_signature
            .as_deref()
            .ok_or("Setup could not find the signed shared replacement publisher.")?;
        machine::verify_publisher(&directory, signature, updater_public_key, version)
            .map_err(|_| "Setup could not verify the signed shared replacement publisher.")?;
    }
    let publication = if let Some(version) = packaged_version.filter(|_| !shared) {
        installer_manifest::require_per_user_installer(&parent.join(INSTALLER))
            .map_err(|_| "Setup requires the verified per-user replacement package.")?;
        Some(
            publication::Publication::prepare(source.scope, &source.install_directory, version)
                .map_err(|error| {
                    eprintln!(
                        "Setup could not secure the original Windows install directory: {error}"
                    );
                    "Setup could not secure the original Tavern Born installation."
                })?,
        )
    } else {
        None
    };
    own_child_processes(packaged_version.is_some())
        .map_err(|_| "Setup could not reserve its migration processes.")?;
    let guard = pinned
        .native_receiver
        .as_ref()
        .map(|_| SetupSourceGuard::acquire(&source.source_profile))
        .transpose()
        .map_err(|_| "Setup could not lock the registered Electron profile.")?;
    let mut snapshot = guard
        .as_ref()
        .map(SetupSourceGuard::snapshot)
        .transpose()
        .map_err(|_| "Setup could not inspect the registered Electron profile.")?
        .flatten();
    let mut sender = None;
    let report = if let Some(receiver) = pinned.native_receiver.as_deref() {
        let snapshot = snapshot
            .as_mut()
            .ok_or("Setup could not find the registered Electron library.")?;
        let report = crate::windows_portable_migration::stage_setup(&current, receiver, snapshot)
            .map_err(|error| {
            eprintln!("Setup could not stage the Windows profile: {error}");
            "Setup could not prepare the registered Electron library."
        })?;
        serde_json::value::to_raw_value(&report)
            .map_err(|_| "Setup could not bind the migration preparation result.")?
    } else {
        let bridge = parent.join(BRIDGE_DIR).join(EXECUTABLE);
        let mut source_args = vec!["--stage-tauri-migration", "--use-pinned-tauri-receiver"];
        if packaged_version.is_some() {
            source_args.push("--setup-publish-replacement");
        }
        let mut source = start_held_source(&bridge, &source_args)
            .map_err(|_| "Setup could not prepare the Electron library.")?;
        let report_deadline = Instant::now() + Duration::from_secs(360);
        let stdout = read_child_output(&source.report, report_deadline)
            .map_err(|_| "Setup could not read the Electron preparation result.")?;
        source
            .connect()
            .map_err(|_| "Setup could not confirm the Electron source control pipe.")?;
        source.require_running()?;
        sender = Some(source);
        serde_json::from_slice::<Box<RawValue>>(&stdout)
            .map_err(|_| "Setup received an invalid migration preparation result.")?
    };
    let mut require_source = || match &mut sender {
        Some(sender) => sender.require_running(),
        None => snapshot
            .as_ref()
            .ok_or("Setup lost the Electron source.")?
            .recheck()
            .map_err(|_| "The Electron source changed while Setup was verifying it."),
    };
    let verification = serde_json::to_vec(&serde_json::json!({
        "scope": source.scope,
        "installDirectory": source.install_directory,
        "report": report,
    }))
    .map_err(|_| "Setup could not bind the migration preparation result.")?;
    let (_backup, expected) = expected_verification_receipt(&verification, &source)?;
    let confirmed = run_child(
        spawn_child(&current, &[SETUP_VERIFICATION_FLAG], true)
            .map_err(|_| "Setup could not open the verification process.")?,
        &verification,
        Duration::from_secs(120),
        MAX_REQUEST,
        || require_source().map_err(|_| invalid()),
        None,
    )
    .map_err(|_| "Setup could not reopen and verify the staged library.")?;
    let browser_pid = receipt_pid(&confirmed, &expected)
        .ok_or("Setup did not receive the exact staged library receipt.")?;
    wait_for_browser_exit(browser_pid).map_err(|_| "The Tauri verifier is still running.")?;
    if match_installed_source(&request)?.source_profile != source.source_profile {
        return Err("Setup could not verify the staged library against the installation.");
    }
    require_source()?;
    let installed = if let Some(version) = packaged_version.filter(|_| shared) {
        commit_setup_library(
            &current,
            SETUP_SHARED_PROMOTION_FLAG,
            &verification,
            &expected,
            &mut require_source,
        )?;
        require_source()?;
        Some(machine::elevate(parent, &source.install_directory, version, || require_source().map_err(|_| invalid())).map_err(|error| {
            eprintln!("Setup could not update the shared Windows installation: {error}");
            "Setup could not finish the shared installation update. The original profile and backup are available."
        })?)
    } else if let (Some(version), Some(publication)) = (packaged_version, publication) {
        let ownership = replacement_ownership(&source, version, &request.bridge_manifest_sha256)
            .map_err(|_| "Setup could not identify its private replacement directory.")?;
        let installed = stage_replacement(parent, &source, version, &ownership, || {
            require_source().map_err(|_| invalid())
        })?;
        commit_setup_library(
            &installed.executable,
            SETUP_PROMOTION_FLAG,
            &verification,
            &expected,
            &mut require_source,
        )?;
        require_source()?;
        Some(
            publication
                .publish(version, &ownership, installed, || {
                    require_source().map_err(|_| invalid())
                })
                .map_err(|error| {
                    eprintln!("Setup could not publish the verified Windows replacement: {error}");
                    "Setup could not place the verified update in the original installation."
                })?,
        )
    } else {
        None
    };
    if let Some(installed) = installed {
        // The installed receiver has already confirmed the durable commit.
        if let Some(sender) = sender {
            if let Err(error) = sender.release() {
                eprintln!(
                    "The verified library was installed. Electron source release failed: {error}"
                );
            }
        }
        drop(snapshot);
        drop(guard);
        return installed.open();
    }
    require_source()?;
    if let Some(sender) = sender {
        sender
            .release()
            .map_err(|_| "Setup could not confirm the Electron source release.")?;
    }
    let mut output = io::stdout().lock();
    output
        .write_all(&verification)
        .and_then(|_| writeln!(output))
        .and_then(|_| output.flush())
        .map_err(|_| "Setup could not send the verified preparation result.")
}

impl InstalledApp {
    fn open(self) -> Result<(), &'static str> {
        let directory = self
            .executable
            .parent()
            .ok_or("Setup could not locate the installed app.")?;
        let mut command = Command::new(&self.executable);
        prepare_child_command(&mut command);
        command
            .current_dir(directory)
            .creation_flags(CREATE_BREAKAWAY_FROM_JOB | CREATE_NO_WINDOW)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "Setup could not start the verified Tavern Born application.")?;
        Ok(())
    }
}

fn replacement_ownership(
    source: &RegisteredSetup,
    version: &str,
    digest: &str,
) -> io::Result<Vec<u8>> {
    serde_json::to_vec(&serde_json::json!({
        "version": 1,
        "productVersion": version,
        "legacyInstall": source.install_directory,
        "manifestSha256": digest,
    }))
    .map_err(io::Error::other)
}

fn stage_replacement(
    payload: &Path,
    source: &RegisteredSetup,
    version: &str,
    ownership: &[u8],
    require_source: impl FnMut() -> io::Result<()>,
) -> Result<InstalledApp, &'static str> {
    let refused = "Setup could not secure a separate location for the replacement.";
    let (target, installed) = plan_replacement(source, version).map_err(|_| refused)?;
    let _parent = open_local_dir(target.parent().ok_or(refused)?).map_err(|_| refused)?;
    let reserved = if installed {
        reservation::reopen(source.scope, &target, ownership)
    } else {
        reservation::reserve(source.scope, &target, ownership)
    }
    .map_err(|_| refused)?;
    if !installed {
        // NSIS consumes the final /D= argument verbatim, including spaces.
        let mut directory_argument = OsString::from("/D=");
        directory_argument.push(&target);
        let mut setup = Command::new(payload.join(INSTALLER))
            .current_dir(payload)
            .args(["/S", "/NS", "/CurrentUser"])
            .raw_arg(directory_argument)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "Setup could not start the replacement installer.")?;
        if wait_for_success_while(
            &mut setup,
            Instant::now() + Duration::from_secs(600),
            require_source,
        )
        .is_err()
        {
            let _ = setup.kill();
            let _ = setup.wait();
            return Err("The replacement installer did not finish successfully.");
        }
        if plan_replacement(source, version).map_err(|_| refused)? != (target.clone(), true) {
            return Err("Setup could not confirm the replacement registration.");
        }
    }
    let installed = target.join(EXECUTABLE);
    let executable = open_shared_file(&reserved, EXECUTABLE).map_err(|_| refused)?;
    let workspace = open_local_dir(payload).map_err(|_| refused)?;
    let pinned = open_shared_file(&workspace, EXECUTABLE).map_err(|_| refused)?;
    if sha256_file(&executable).map_err(|_| refused)?
        != sha256_file(&pinned).map_err(|_| refused)?
    {
        return Err("The installed native application does not match this Setup.");
    }
    Ok(InstalledApp {
        executable: installed,
        _directory: reserved,
        _binary: executable,
    })
}

fn commit_setup_library(
    receiver: &Path,
    promotion_flag: &str,
    verification: &[u8],
    expected: &str,
    mut require_source: impl FnMut() -> Result<(), &'static str>,
) -> Result<(), &'static str> {
    require_source()?;
    let suffix = expected
        .strip_prefix("TAVERN_BORN_HANDOFF_V2 ")
        .ok_or("Setup could not bind the verified library receipt.")?;
    let committed = run_child(
        spawn_child(receiver, &[promotion_flag], true)
            .map_err(|_| "Setup could not open the installed migration process.")?,
        verification,
        Duration::from_secs(120),
        MAX_REQUEST,
        || require_source().map_err(|_| invalid()),
        Some(suffix),
    )
    .map_err(|_| "The installed application could not open the verified library.")?;
    let prefix = format!("TAVERN_BORN_HANDOFF_COMMIT_V1 {suffix}");
    let pid = receipt_pid(&committed, &prefix)
        .ok_or("Setup did not receive the matching installed-library receipt.")?;
    wait_for_browser_exit(pid).map_err(|_| "The installed library verifier is still running.")
}

fn validate_payload_path(directory: &Path) -> io::Result<()> {
    let local = local_app_data()?;
    let workspace = local.join(SETUP_WORKSPACES);
    let leaf = directory
        .file_name()
        .and_then(OsStr::to_str)
        .ok_or_else(invalid)?;
    if directory.parent() == Some(local.as_path()) {
        let id = leaf
            .strip_prefix("Tavern Born Setup ")
            .ok_or_else(invalid)?;
        if !uuid::Uuid::parse_str(id).is_ok_and(|uuid| uuid.to_string() == id) {
            return Err(invalid());
        }
    } else {
        if directory.parent() != Some(workspace.as_path())
            || !uuid::Uuid::parse_str(leaf).is_ok_and(|id| id.to_string() == leaf)
        {
            return Err(invalid());
        }
        payload_acl::require_private(&open_local_dir(&workspace)?)?;
    }
    payload_acl::require_private(&open_local_dir(&local)?)
}

fn own_child_processes(allow_activation: bool) -> io::Result<()> {
    let job = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
    if job.is_null() {
        return Err(io::Error::last_os_error());
    }
    let handle = unsafe { OwnedHandle::from_raw_handle(job) };
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if allow_activation {
        limits.BasicLimitInformation.LimitFlags |= JOB_OBJECT_LIMIT_BREAKAWAY_OK;
    }
    if unsafe {
        SetInformationJobObject(
            handle.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            std::ptr::from_ref(&limits).cast(),
            std::mem::size_of_val(&limits) as u32,
        )
    } == 0
        || unsafe { AssignProcessToJobObject(handle.as_raw_handle(), GetCurrentProcess()) } == 0
    {
        return Err(io::Error::last_os_error());
    }
    // The preflight command exits after sending its proof. Keep the non-inherited
    // handle until process exit so Windows closes the job even on forced termination.
    let _ = handle.into_raw_handle();
    Ok(())
}

fn open_shared_file(directory: &Dir, filename: impl AsRef<Path>) -> io::Result<File> {
    let file = directory.open_with(
        filename,
        OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .follow(FollowSymlinks::No),
    )?;
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(invalid());
    }
    Ok(file)
}

fn attest_bridge(directory: &Dir, digest: &str, receiver: &Path) -> io::Result<PinnedBridge> {
    payload_acl::require_private(directory)?;
    if receiver.file_name() != Some(OsStr::new(EXECUTABLE)) {
        return Err(invalid());
    }
    let mut manifest_file = open_shared_file(directory, MANIFEST_FILE)?;
    let receiver_file = open_shared_file(directory, EXECUTABLE)?;
    let mut bytes = Vec::new();
    (&mut manifest_file)
        .take(MAX_MANIFEST + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_MANIFEST || hex_digest(&Sha256::digest(&bytes)) != digest {
        return Err(invalid());
    }
    let Manifest {
        version,
        mut files,
        receiver,
        installer,
        machine_publisher,
        publisher_signature,
    } = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
    if let (4 | 5, Some(receiver)) = (version, &receiver) {
        if !files.is_empty()
            || (version == 5) != machine_publisher.is_some()
            || (version == 5) != publisher_signature.is_some()
        {
            return Err(invalid());
        }
        for entry in directory.entries()? {
            let name = entry?.file_name();
            if ![EXECUTABLE, MANIFEST_FILE, INSTALLER]
                .iter()
                .any(|allowed| name == OsStr::new(allowed))
                && !(version == 5 && name == OsStr::new(machine::PUBLISHER))
            {
                return Err(invalid());
            }
        }
        let pin = |name, artifact: &Artifact| {
            if !(1..=MAX_INSTALLER_BYTES).contains(&artifact.bytes) {
                return Err(invalid());
            }
            attest_artifact(directory, name, artifact)
        };
        let mut pinned = vec![
            manifest_file,
            pin(EXECUTABLE, receiver)?,
            pin(INSTALLER, &installer.ok_or_else(invalid)?)?,
        ];
        if let Some(publisher) = machine_publisher {
            pinned.push(pin(machine::PUBLISHER, &publisher)?);
        }
        return Ok(PinnedBridge {
            _files: pinned,
            includes_installer: true,
            native_receiver: Some(receiver.sha256.clone()),
            publisher_signature,
        });
    }
    if receiver.is_some() {
        return Err(invalid());
    }
    if !matches!(
        (
            version,
            &installer,
            &machine_publisher,
            &publisher_signature
        ),
        (1, None, None, None) | (2, Some(_), None, None) | (3, Some(_), Some(_), Some(_))
    ) || files.len() > MAX_FILES
        || !files.contains_key(EXECUTABLE)
        || !files.contains_key(BRIDGE_RENDERER)
    {
        return Err(invalid());
    }
    for entry in directory.entries()? {
        let name = entry?.file_name();
        let expected = [EXECUTABLE, MANIFEST_FILE, BRIDGE_DIR]
            .iter()
            .any(|allowed| name == OsStr::new(allowed));
        if !(expected
            || installer.is_some() && name == OsStr::new(INSTALLER)
            || machine_publisher.is_some() && name == OsStr::new(machine::PUBLISHER))
        {
            return Err(invalid());
        }
    }
    let receiver_hash = sha256_file(&receiver_file)?;
    if !files
        .get(BRIDGE_RECEIVER)
        .is_some_and(|receiver| receiver.sha256 == receiver_hash)
    {
        return Err(invalid());
    }
    let tree = child_dir(directory, BRIDGE_DIR)?.ok_or_else(invalid)?;
    let mut pinned = vec![manifest_file, receiver_file];
    if let Some(installer) = installer {
        if installer.bytes == 0 || installer.bytes > MAX_INSTALLER_BYTES {
            return Err(invalid());
        }
        pinned.push(attest_artifact(directory, INSTALLER, &installer)?);
    }
    if let Some(machine_publisher) = machine_publisher {
        if machine_publisher.bytes == 0 || machine_publisher.bytes > MAX_INSTALLER_BYTES {
            return Err(invalid());
        }
        pinned.push(attest_artifact(
            directory,
            machine::PUBLISHER,
            &machine_publisher,
        )?);
    }
    let mut budget = InspectionBudget {
        entries: MAX_FILES,
        bytes: MAX_TREE_BYTES,
    };
    attest_tree(&tree, "", 0, &mut files, &mut pinned, &mut budget)?;
    if !files.is_empty() {
        return Err(invalid());
    }
    Ok(PinnedBridge {
        _files: pinned,
        includes_installer: version >= 2,
        native_receiver: None,
        publisher_signature,
    })
}

fn attest_tree(
    directory: &Dir,
    prefix: &str,
    depth: usize,
    files: &mut BTreeMap<String, Artifact>,
    pinned: &mut Vec<File>,
    budget: &mut InspectionBudget,
) -> io::Result<()> {
    if depth > MAX_DEPTH {
        return Err(invalid());
    }
    payload_acl::require_private(directory)?;
    for entry in directory.entries()? {
        budget.entries = budget.entries.checked_sub(1).ok_or_else(invalid)?;
        let name = entry?.file_name().into_string().map_err(|_| invalid())?;
        let relative = format!("{prefix}{name}");
        let info = metadata(directory, &name)?.ok_or_else(invalid)?;
        if info.is_dir() {
            let subdir = child_dir(directory, &name)?.ok_or_else(invalid)?;
            attest_tree(
                &subdir,
                &format!("{relative}/"),
                depth + 1,
                files,
                pinned,
                budget,
            )?;
            continue;
        }
        let artifact = files.remove(&relative).ok_or_else(invalid)?;
        budget.bytes = budget
            .bytes
            .checked_sub(artifact.bytes)
            .ok_or_else(invalid)?;
        pinned.push(attest_artifact(directory, &name, &artifact)?);
    }
    Ok(())
}

fn attest_artifact(directory: &Dir, name: &str, artifact: &Artifact) -> io::Result<File> {
    let file = open_shared_file(directory, name)?;
    if file.metadata()?.len() != artifact.bytes || sha256_file(&file)? != artifact.sha256 {
        return Err(invalid());
    }
    Ok(file)
}

fn spawn_child(executable: &Path, args: &[&str], piped_stdin: bool) -> io::Result<Child> {
    let mut command = Command::new(executable);
    command
        .args(args)
        .current_dir(executable.parent().ok_or_else(invalid)?)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(if piped_stdin {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    prepare_child_command(&mut command);
    command.spawn()
}

pub(crate) fn prepare_child_command(command: &mut Command) {
    for (key, _) in std::env::vars_os() {
        let uppercase = key.to_string_lossy().to_ascii_uppercase();
        if matches!(uppercase.as_str(), "PATH" | "VITE_DEV_SERVER_URL")
            || ["ELECTRON_", "NODE_", "WEBVIEW2_"]
                .iter()
                .any(|prefix| uppercase.starts_with(prefix))
        {
            command.env_remove(key);
        }
    }
}

type ChildOutput = Receiver<io::Result<Vec<u8>>>;

fn read_child_output(output: &ChildOutput, deadline: Instant) -> io::Result<Vec<u8>> {
    let bytes = output
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .map_err(|_| io::Error::from(io::ErrorKind::TimedOut))??;
    if bytes.len() > MAX_REQUEST as usize {
        return Err(invalid());
    }
    Ok(bytes)
}

fn read_preparation_line(stdout: &mut impl BufRead) -> io::Result<Vec<u8>> {
    let mut report = Vec::new();
    let mut limited = stdout.take(u64::from(MAX_REQUEST) + 1);
    limited.read_until(b'\n', &mut report)?;
    if report == b"\r\n" {
        report.clear();
        limited.read_until(b'\n', &mut report)?;
    }
    if report.last() != Some(&b'\n') || limited.limit() == 0 {
        return Err(invalid());
    }
    Ok(report)
}

fn start_held_source(executable: &Path, source_args: &[&str]) -> io::Result<HeldSource> {
    let name = format!(r"\\.\pipe\TavernBornSetup-{}", uuid::Uuid::new_v4());
    let pipe = tauri::async_runtime::block_on(async {
        ServerOptions::new()
            .first_pipe_instance(true)
            .reject_remote_clients(true)
            .max_instances(1)
            .create(&name)
    })?;
    let control_arg = format!("--setup-control-pipe={name}");
    let mut args = source_args.to_vec();
    args.push(&control_arg);
    let mut child = spawn_child(executable, &args, false)?;
    let mut stdout = BufReader::new(child.stdout.take().ok_or_else(invalid)?);
    let (send_report, report) = sync_channel(1);
    let (send_trailing, trailing) = sync_channel(1);
    thread::spawn(move || {
        let first = read_preparation_line(&mut stdout);
        let valid = first.is_ok();
        if send_report.send(first).is_ok() && valid {
            let mut extra = Vec::new();
            let result = stdout.take(1).read_to_end(&mut extra);
            let _ = send_trailing.send(result.map(|_| extra));
        }
    });
    Ok(HeldSource {
        child,
        pipe,
        report,
        trailing,
    })
}

impl HeldSource {
    fn connect(&self) -> io::Result<()> {
        tauri::async_runtime::block_on(async {
            timeout(Duration::from_secs(15), self.pipe.connect()).await
        })
        .map_err(|_| io::Error::from(io::ErrorKind::TimedOut))??;
        let mut pid = 0;
        if unsafe { GetNamedPipeClientProcessId(self.pipe.as_raw_handle(), &mut pid) } == 0
            || pid != self.child.id()
        {
            return Err(invalid());
        }
        Ok(())
    }

    fn require_running(&mut self) -> Result<(), &'static str> {
        match self.child.try_wait() {
            Ok(None) => Ok(()),
            _ => Err("The Electron source closed before Setup could finish verifying it."),
        }
    }

    fn release(mut self) -> io::Result<()> {
        tauri::async_runtime::block_on(async {
            timeout(Duration::from_secs(5), self.pipe.write_all(SOURCE_RELEASE)).await
        })
        .map_err(|_| io::Error::from(io::ErrorKind::TimedOut))??;
        let deadline = Instant::now() + Duration::from_secs(10);
        wait_for_success(&mut self.child, deadline)?;
        if !read_child_output(&self.trailing, deadline)?.is_empty() {
            return Err(invalid());
        }
        Ok(())
    }
}

pub(crate) fn wait_for_success(child: &mut Child, deadline: Instant) -> io::Result<()> {
    wait_for_success_while(child, deadline, || Ok(()))
}

fn wait_for_success_while(
    child: &mut Child,
    deadline: Instant,
    mut require_source: impl FnMut() -> io::Result<()>,
) -> io::Result<()> {
    while Instant::now() < deadline {
        require_source()?;
        if let Some(status) = child.try_wait()? {
            return if status.success() {
                Ok(())
            } else {
                Err(invalid())
            };
        }
        thread::sleep(Duration::from_millis(50));
    }
    Err(io::ErrorKind::TimedOut.into())
}

pub(crate) fn run_child(
    mut child: Child,
    input: &[u8],
    timeout: Duration,
    max_input: u32,
    mut require_source: impl FnMut() -> io::Result<()>,
    promotion: Option<&str>,
) -> io::Result<Vec<u8>> {
    let Some(stdout) = child.stdout.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return Err(invalid());
    };
    let (send, recv) = sync_channel(1);
    let (ready_send, ready_receive) = sync_channel(1);
    let needs_grant = promotion.is_some();
    thread::spawn(move || {
        let mut output = BufReader::new(stdout);
        if needs_grant {
            let mut line = Vec::new();
            let result = (&mut output).take(513).read_until(b'\n', &mut line);
            if ready_send.send(result.map(|_| line)).is_err() {
                return;
            }
        }
        let mut bytes = Vec::new();
        let result = output
            .take(u64::from(MAX_REQUEST) + 1)
            .read_to_end(&mut bytes);
        let _ = send.send(result.map(|_| bytes));
    });
    let result = (|| {
        let mut stdin = child.stdin.take().ok_or_else(invalid)?;
        let length = u32::try_from(input.len()).map_err(|_| invalid())?;
        if length > max_input {
            return Err(invalid());
        }
        let data = input.to_vec();
        let (send, input_finished) = sync_channel(1);
        thread::spawn(move || {
            let result = stdin
                .write_all(&length.to_be_bytes())
                .and_then(|_| stdin.write_all(&data))
                // Other modes read a single frame and require EOF.
                .map(|_| needs_grant.then_some(stdin));
            let _ = send.send(result);
        });
        let deadline = Instant::now() + timeout;
        if let Some(suffix) = promotion {
            let mut stdin = input_finished
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .map_err(|_| io::Error::from(io::ErrorKind::TimedOut))??
                .ok_or_else(invalid)?;
            let ready = read_child_output(&ready_receive, deadline)?;
            let (challenge, pid) = promotion_challenge(&ready, suffix).ok_or_else(invalid)?;
            require_source()?;
            let grant = format!("{PROMOTION_GRANT} {challenge}");
            stdin.write_all(&(grant.len() as u32).to_be_bytes())?;
            stdin.write_all(grant.as_bytes())?;
            drop(stdin);
            // Once approved, wait for the exact result even if the source exits.
            wait_for_success(&mut child, deadline)?;
            let committed = read_child_output(&recv, deadline)?;
            let prefix = format!("TAVERN_BORN_HANDOFF_COMMIT_V1 {suffix}");
            return if receipt_pid(&committed, &prefix) == Some(pid) {
                Ok(committed)
            } else {
                Err(invalid())
            };
        }
        wait_for_success_while(&mut child, deadline, require_source)?;
        input_finished
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .map_err(|_| io::Error::from(io::ErrorKind::TimedOut))??;
        read_child_output(&recv, deadline)
    })();
    if result.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    result
}

fn promotion_challenge(stdout: &[u8], suffix: &str) -> Option<(uuid::Uuid, u32)> {
    let prefix = format!("{PROMOTION_READY} {suffix}");
    let line = std::str::from_utf8(stdout).ok()?.strip_suffix('\n')?;
    let (challenge, pid) = line.strip_prefix(&prefix)?.split_once(' ')?;
    let uuid = uuid::Uuid::parse_str(challenge).ok()?;
    (uuid.to_string() == challenge).then_some((uuid, canonical_pid(pid)?))
}

pub(crate) fn receipt_pid(stdout: &[u8], expected: &str) -> Option<u32> {
    let receipt = std::str::from_utf8(stdout).ok()?;
    let line = receipt.strip_suffix('\n')?;
    let token = line.strip_prefix(expected)?;
    canonical_pid(token)
}

pub(crate) fn canonical_pid(token: &str) -> Option<u32> {
    let pid = token.parse::<u32>().ok()?;
    (pid != 0 && pid.to_string() == token).then_some(pid)
}

pub(crate) fn wait_for_browser_exit(pid: u32) -> io::Result<()> {
    let process = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
    if process.is_null() {
        let error = io::Error::last_os_error();
        return if error.raw_os_error() == Some(ERROR_INVALID_PARAMETER as i32) {
            Ok(())
        } else {
            Err(error)
        };
    }
    let handle = unsafe { OwnedHandle::from_raw_handle(process) };
    if unsafe { WaitForSingleObject(handle.as_raw_handle(), 15_000) } == WAIT_OBJECT_0 {
        Ok(())
    } else {
        Err(io::ErrorKind::TimedOut.into())
    }
}

#[cfg(test)]
mod tests;
