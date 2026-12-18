//! The packaged machine publisher runs only after a desktop worker has verified
//! its own library. It never reads or initializes a Windows user's save profile.

use super::{
    invalid, open_shared_file, prepare_child_command, publication::Publication,
    require_process_image, reservation, sha256_file, wait_for_success_while, InstalledApp,
    EXECUTABLE,
};
use crate::{
    electron_setup::{
        machine_recovery_directory, plan_machine_replacement, shared_successor_directory,
        verified_legacy_machine_directory, Scope,
    },
    windows_acl::MachineProtection,
    windows_paths::{local_components, open_checked_local_dir, open_local_dir, wide},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use cap_std::fs::{Dir, File};
use minisign_verify::{PublicKey, Signature};
use serde::Serialize;
use std::{
    ffi::{OsStr, OsString},
    io::{self, Read, Seek, SeekFrom},
    os::windows::{
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
        process::CommandExt,
    },
    path::Path,
    process::{Command, Stdio},
    ptr::null_mut,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{
        GetLastError, LocalFree, ERROR_ALREADY_EXISTS, INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
        WAIT_TIMEOUT,
    },
    Security::{
        Authorization::ConvertStringSecurityDescriptorToSecurityDescriptorW, SECURITY_ATTRIBUTES,
    },
    Storage::FileSystem::{
        CreateFileW, GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
        FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS,
        FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE,
        OPEN_EXISTING,
    },
    System::{
        LibraryLoader::{SetDefaultDllDirectories, LOAD_LIBRARY_SEARCH_SYSTEM32},
        SystemInformation::GetSystemDirectoryW,
        Threading::{
            CreateEventW, GetExitCodeProcess, OpenEventW, SetEvent, WaitForSingleObject,
            EVENT_MODIFY_STATE, SYNCHRONIZATION_SYNCHRONIZE,
        },
    },
    UI::{
        Shell::{
            ShellExecuteExW, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS,
            SHELLEXECUTEINFOW,
        },
        WindowsAndMessaging::SW_SHOWNORMAL,
    },
};

pub(super) const PUBLISHER: &str = "Tavern-Born-Machine-Update.exe";
pub(super) const PUBLISH_FLAG: &str = "--publish-shared-electron-update";
const SETUP: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/machine-publisher-setup.exe"));
const RECEIVER_SHA256: &str =
    include_str!(concat!(env!("OUT_DIR"), "/machine-publisher-receiver.txt"));
const UNINSTALLER: &[u8] = include_bytes!(concat!(
    env!("OUT_DIR"),
    "/machine-publisher-uninstaller.exe"
));

pub(super) fn elevate(
    workspace: &Path,
    original: &Path,
    version: &str,
    mut check_source: impl FnMut() -> io::Result<()>,
) -> io::Result<InstalledApp> {
    crate::electron_setup::require_interactive_desktop()?;
    crate::electron_setup::require_shared_webview2()?;
    let _parents = pin_workspace_ancestors(workspace)?;
    crate::windows_acl::allow_publisher_to_check_supervisor()?;
    let id = uuid::Uuid::new_v4();
    let events = PublicationEvents::create(id)?;
    let path = wide(workspace.join(PUBLISHER));
    let verb = wide("runas");
    let args = wide(format!("{PUBLISH_FLAG} {} {id}", std::process::id()));
    let mut working = [0u16; 32_768];
    let length =
        unsafe { GetSystemDirectoryW(working.as_mut_ptr(), working.len() as u32) } as usize;
    if length == 0 || length >= working.len() {
        return Err(invalid());
    }
    let mut launch = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
        lpVerb: verb.as_ptr(),
        lpFile: path.as_ptr(),
        lpParameters: args.as_ptr(),
        lpDirectory: working.as_ptr(),
        nShow: SW_SHOWNORMAL,
        ..Default::default()
    };
    if unsafe { ShellExecuteExW(&mut launch) } == 0 || launch.hProcess.is_null() {
        return Err(io::Error::last_os_error());
    }
    let process = unsafe { OwnedHandle::from_raw_handle(launch.hProcess) };
    let deadline = Instant::now() + Duration::from_secs(900);
    loop {
        match unsafe { WaitForSingleObject(process.as_raw_handle(), 100) } {
            WAIT_OBJECT_0 => break,
            WAIT_TIMEOUT if Instant::now() < deadline => {
                check_source()?;
                if unsafe { WaitForSingleObject(events.ready.as_raw_handle(), 0) } == WAIT_OBJECT_0
                {
                    check_source()?;
                    events.grant()?;
                }
            }
            WAIT_TIMEOUT => return Err(io::ErrorKind::TimedOut.into()),
            _ => return Err(io::Error::last_os_error()),
        }
    }
    let mut status = 0;
    if unsafe { GetExitCodeProcess(process.as_raw_handle(), &mut status) } == 0 || status != 0 {
        return Err(invalid());
    }
    crate::electron_setup::require_interactive_desktop()?;
    user_launch(original, version, workspace)
}

struct PublicationEvents {
    ready: OwnedHandle,
    granted: OwnedHandle,
}

impl PublicationEvents {
    fn names(id: uuid::Uuid) -> (Vec<u16>, Vec<u16>) {
        (
            wide(format!(r"Local\Tavern-Born-Shared-Update-{id}-Ready")),
            wide(format!(r"Local\Tavern-Born-Shared-Update-{id}-Granted")),
        )
    }

    fn create(id: uuid::Uuid) -> io::Result<Self> {
        let (ready, granted) = Self::names(id);
        let sddl = wide("D:P(A;;GA;;;OW)(A;;GA;;;SY)(A;;0x00100002;;;BA)");
        let mut descriptor = null_mut();
        if unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                1,
                &mut descriptor,
                null_mut(),
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        let attrs = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor,
            bInheritHandle: 0,
        };
        let result = (|| {
            Ok(Self {
                ready: Self::create_event(&attrs, &ready)?,
                granted: Self::create_event(&attrs, &granted)?,
            })
        })();
        unsafe { LocalFree(descriptor) };
        result
    }

    fn create_event(attributes: &SECURITY_ATTRIBUTES, name: &[u16]) -> io::Result<OwnedHandle> {
        let handle = unsafe { CreateEventW(attributes, 0, 0, name.as_ptr()) };
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        let existed = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
        let handle = unsafe { OwnedHandle::from_raw_handle(handle) };
        if existed {
            return Err(invalid());
        }
        Ok(handle)
    }

    fn open(id: uuid::Uuid) -> io::Result<Self> {
        let (ready, granted) = Self::names(id);
        fn open_event(access: u32, name: &[u16]) -> io::Result<OwnedHandle> {
            let handle = unsafe { OpenEventW(access, 0, name.as_ptr()) };
            if handle.is_null() {
                return Err(io::Error::last_os_error());
            }
            Ok(unsafe { OwnedHandle::from_raw_handle(handle) })
        }
        Ok(Self {
            ready: open_event(EVENT_MODIFY_STATE, &ready)?,
            granted: open_event(SYNCHRONIZATION_SYNCHRONIZE, &granted)?,
        })
    }

    fn grant(&self) -> io::Result<()> {
        if unsafe { SetEvent(self.granted.as_raw_handle()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    fn request_grant(&self, check_supervisor: impl Fn() -> io::Result<()>) -> io::Result<()> {
        check_supervisor()?;
        if unsafe { SetEvent(self.ready.as_raw_handle()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            match unsafe { WaitForSingleObject(self.granted.as_raw_handle(), 100) } {
                WAIT_OBJECT_0 => return check_supervisor(),
                WAIT_TIMEOUT if Instant::now() < deadline => check_supervisor()?,
                WAIT_TIMEOUT => return Err(io::ErrorKind::TimedOut.into()),
                _ => return Err(io::Error::last_os_error()),
            }
        }
    }
}

pub(super) fn verify_publisher(
    directory: &Dir,
    signature: &str,
    public_key: Option<&str>,
    version: &str,
) -> io::Result<()> {
    let public_key = public_key
        .filter(|key| key.len() <= 1024)
        .ok_or_else(invalid)?;
    if signature.len() > 4096 {
        return Err(invalid());
    }
    let public_key = String::from_utf8(STANDARD.decode(public_key).map_err(|_| invalid())?)
        .map_err(|_| invalid())?;
    let signature = String::from_utf8(STANDARD.decode(signature).map_err(|_| invalid())?)
        .map_err(|_| invalid())?;
    let key = PublicKey::decode(&public_key).map_err(|_| invalid())?;
    let signature = Signature::decode(&signature).map_err(|_| invalid())?;
    let file = open_shared_file(directory, PUBLISHER)?;
    verify_publisher_image(&file, &key, &signature)?;
    let mut binding = signature.trusted_comment().split('\t');
    if !binding
        .next()
        .is_some_and(|field| field.starts_with("timestamp:"))
        || binding.next() != Some(format!("file:{PUBLISHER}").as_str())
        || binding.next() != Some(format!("version:{version}").as_str())
        || binding.next().is_some()
    {
        return Err(invalid());
    }
    Ok(())
}

fn verify_publisher_image(
    mut file: &File,
    key: &PublicKey,
    signature: &Signature,
) -> io::Result<()> {
    file.seek(SeekFrom::Start(0))?;
    let mut verifier = key.verify_stream(signature).map_err(|_| invalid())?;
    let mut bytes = [0u8; 32 * 1024];
    loop {
        let count = file.read(&mut bytes)?;
        if count == 0 {
            break;
        }
        verifier.update(&bytes[..count]);
    }
    verifier.finalize().map_err(|_| invalid())
}

pub(super) fn pending_machine(original: &Path, workspace: &Dir) -> io::Result<bool> {
    let directory = open_local_dir(original)?;
    let expected = open_shared_file(workspace, EXECUTABLE)?;
    match open_shared_file(&directory, EXECUTABLE) {
        Ok(file) => Ok(sha256_file(&file)? == sha256_file(&expected)?),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(true),
        Err(error) => Err(error),
    }
}

fn pin_workspace_ancestors(workspace: &Path) -> io::Result<Vec<OwnedHandle>> {
    let (mut path, parts) = local_components(workspace)?;
    let mut locked = Vec::with_capacity(parts.len());
    for part in parts {
        path.push(part);
        let handle = unsafe {
            CreateFileW(
                wide(&path).as_ptr(),
                FILE_READ_ATTRIBUTES,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                null_mut(),
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
                null_mut(),
            )
        };
        if handle == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        let handle = unsafe { OwnedHandle::from_raw_handle(handle) };
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        if unsafe { GetFileInformationByHandle(handle.as_raw_handle(), &mut info) } == 0
            || info.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)
                != FILE_ATTRIBUTE_DIRECTORY
        {
            return Err(invalid());
        }
        locked.push(handle);
    }
    open_local_dir(workspace)?;
    Ok(locked)
}

fn user_launch(original: &Path, version: &str, workspace: &Path) -> io::Result<InstalledApp> {
    let directory = open_local_dir(original)?;
    let executable = original.join(EXECUTABLE);
    let _receipt = crate::electron_setup::verified_machine_install_at(&executable, version)?;
    let workspace = open_local_dir(workspace)?;
    let expected = open_shared_file(&workspace, EXECUTABLE)?;
    let image = open_shared_file(&directory, EXECUTABLE)?;
    if sha256_file(&image)? != sha256_file(&expected)? {
        return Err(invalid());
    }
    Ok(InstalledApp {
        executable,
        _directory: directory,
        _binary: image,
    })
}

pub(crate) fn publisher_from_launch(identifier: &str, version: &str) -> Option<io::Result<()>> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if SETUP.is_empty() && !args.iter().any(|arg| arg == PUBLISH_FLAG) {
        return None;
    }
    Some((|| {
        let [flag, supervisor, session] = args.as_slice() else {
            return Err(invalid());
        };
        if flag != PUBLISH_FLAG
            || SETUP.is_empty()
            || tauri::is_dev()
            || identifier != super::IDENTIFIER
        {
            return Err(invalid());
        }
        let supervisor = supervisor
            .to_str()
            .and_then(|value| value.parse::<u32>().ok())
            .filter(|id| *id > 0)
            .ok_or_else(invalid)?;
        let session = session.to_str().ok_or_else(invalid)?;
        let id = uuid::Uuid::parse_str(session).map_err(|_| invalid())?;
        if id.to_string() != session {
            return Err(invalid());
        }
        if unsafe { SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32) } == 0 {
            return Err(io::Error::last_os_error());
        }
        publish(version, supervisor, id)
    })())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Reservation<'a> {
    scope: Scope,
    original: &'a Path,
    version: &'a str,
    receiver_sha256: &'a str,
}

fn publish(version: &str, supervisor: u32, id: uuid::Uuid) -> io::Result<()> {
    let scope = Scope::AllUsers;
    scope.require_writer()?;
    crate::electron_setup::require_shared_webview2()?;
    let running = std::env::current_exe()?;
    if running.file_name() != Some(OsStr::new(PUBLISHER)) {
        return Err(invalid());
    }
    let workspace = running.parent().ok_or_else(invalid)?;
    let working = open_local_dir(workspace)?;
    let supervisor_image = open_shared_file(&working, EXECUTABLE)?;
    if sha256_file(&supervisor_image)? != RECEIVER_SHA256 {
        return Err(invalid());
    }
    let supervisor_path = workspace.join(EXECUTABLE);
    let require_supervisor = || require_process_image(supervisor, &supervisor_path);
    require_supervisor()?;
    let events = PublicationEvents::open(id)?;

    if let Some(original) = shared_successor_directory()? {
        if Publication::publish_successor(
            &original,
            version,
            &supervisor_image,
            UNINSTALLER,
            || events.request_grant(require_supervisor),
        )? {
            return Ok(());
        }
    }

    // The publishing path comes from protected HKLM registration and the
    // released Electron inventory, independently of this account or its pipes.
    if let Some(original) = machine_recovery_directory()? {
        if Publication::resume_machine(&original, version, RECEIVER_SHA256)? {
            return Ok(());
        }
    }
    let original = verified_legacy_machine_directory()?;
    let publication = Publication::prepare(scope, &original, version)?;
    let ownership = serde_json::to_vec(&Reservation {
        scope,
        original: &original,
        version,
        receiver_sha256: RECEIVER_SHA256,
    })
    .map_err(io::Error::other)?;
    let (target, installed) = plan_machine_replacement(&original, version)?;
    if !installed {
        let _reserved = reservation::reserve(scope, &target, &ownership)?;
        let (setup, _image, _payload) =
            publication.stage_machine_installer(SETUP, &supervisor_image, RECEIVER_SHA256)?;
        let mut destination = OsString::from("/D=");
        destination.push(&target);
        let mut command = Command::new(&setup);
        prepare_child_command(&mut command);
        let protected_work = setup.parent().ok_or_else(invalid)?;
        let mut child = command
            .current_dir(protected_work)
            .env("TEMP", protected_work)
            .env("TMP", protected_work)
            .args(["/S", "/NS", "/AllUsers"])
            .raw_arg(destination)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        if let Err(error) = wait_for_success_while(
            &mut child,
            Instant::now() + Duration::from_secs(600),
            require_supervisor,
        ) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
        if plan_machine_replacement(&original, version)? != (target.clone(), true) {
            return Err(invalid());
        }
    }
    let _reservation = reservation::reopen(scope, &target, &ownership)?;
    let protection = MachineProtection::new()?;
    let directory = open_checked_local_dir(&target, |dir, volume_root| {
        protection.require_file(dir.as_raw_handle(), volume_root)
    })?;
    let image = open_shared_file(&directory, EXECUTABLE)?;
    protection.require_file(image.as_raw_handle(), false)?;
    if sha256_file(&image)? != RECEIVER_SHA256 {
        return Err(invalid());
    }
    require_supervisor()?;
    publication.publish(
        version,
        &ownership,
        InstalledApp {
            executable: target.join(EXECUTABLE),
            _directory: directory,
            _binary: image,
        },
        || events.request_grant(require_supervisor),
    )?;
    Ok(())
}
