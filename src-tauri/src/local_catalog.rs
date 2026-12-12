use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex, MutexGuard,
    },
};

use cap_fs_ext::MetadataExt;
use cap_std::{
    ambient_authority,
    fs::{Dir, Metadata, OpenOptions},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{async_runtime::spawn_blocking, ipc::Response, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

const UNAVAILABLE: &str = "The selected data folder is unavailable.";
const SELECT_AGAIN: &str = "Select the data directory again.";
const CLOSED_JOB: &str = "This catalog preview expired. Check the source again.";
const MAX_JSON: u64 = 50 * 1024 * 1024;
const MAX_JOBS: usize = 8;
const MAX_READS: usize = 12;
const HASH_LENGTH: usize = 64;
static ACTIVE_READS: AtomicUsize = AtomicUsize::new(0);

type Reply<T> = Result<T, &'static str>;

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
struct Root {
    path: PathBuf,
    identity: (u64, u128),
}

#[derive(Deserialize, Serialize)]
struct GrantRecord {
    version: u8,
    root: Root,
}

#[derive(Clone)]
struct Lease {
    root: Root,
    root_id: String,
    selection: Option<Uuid>,
    cancelled: Arc<AtomicBool>,
}

#[derive(Default)]
struct Session {
    epoch: u64,
    picker: Option<Uuid>,
    pending: Option<(Uuid, Root)>,
    jobs: HashMap<Uuid, Lease>,
}

#[derive(Clone)]
pub struct LocalCatalog {
    grants: PathBuf,
    session: Arc<Mutex<Session>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    path: String,
    grant: String,
    root_id: String,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(windows)]
fn directory_identity(directory: &Dir) -> io::Result<(u64, u128)> {
    use std::{
        mem::{size_of, MaybeUninit},
        os::windows::io::AsRawHandle,
    };
    use windows_sys::Win32::Storage::FileSystem::{
        FileIdInfo, GetFileInformationByHandleEx, FILE_ID_INFO,
    };
    let mut info = MaybeUninit::<FILE_ID_INFO>::uninit();
    // Query the already opened directory so authorization stays bound to its object identity.
    let ok = unsafe {
        GetFileInformationByHandleEx(
            directory.as_raw_handle(),
            FileIdInfo,
            info.as_mut_ptr().cast(),
            size_of::<FILE_ID_INFO>() as u32,
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    let info = unsafe { info.assume_init() };
    Ok((
        info.VolumeSerialNumber,
        u128::from_le_bytes(info.FileId.Identifier),
    ))
}

#[cfg(not(windows))]
fn directory_identity(directory: &Dir) -> io::Result<(u64, u128)> {
    let metadata = directory.dir_metadata()?;
    Ok((metadata.dev(), metadata.ino().into()))
}

impl Root {
    fn id(&self) -> Reply<String> {
        let bytes = serde_json::to_vec(self).map_err(|_| UNAVAILABLE)?;
        Ok(hex(&Sha256::digest(bytes)))
    }

    fn selected(path: PathBuf) -> Reply<Self> {
        let path = dunce::canonicalize(path).map_err(|_| UNAVAILABLE)?;
        let directory =
            Dir::open_ambient_dir(&path, ambient_authority()).map_err(|_| UNAVAILABLE)?;
        let identity = directory_identity(&directory).map_err(|_| UNAVAILABLE)?;
        if identity.1 == 0 {
            return Err(UNAVAILABLE);
        }
        Ok(Self { path, identity })
    }

    fn open(&self) -> Reply<Dir> {
        if dunce::canonicalize(&self.path).ok().as_ref() != Some(&self.path) {
            return Err(UNAVAILABLE);
        }
        let directory =
            Dir::open_ambient_dir(&self.path, ambient_authority()).map_err(|_| UNAVAILABLE)?;
        if directory_identity(&directory).ok() != Some(self.identity) {
            return Err(UNAVAILABLE);
        }
        Ok(directory)
    }
}

impl Lease {
    fn check(&self) -> Reply<()> {
        if self.cancelled.load(Ordering::Relaxed) {
            Err(CLOSED_JOB)
        } else {
            Ok(())
        }
    }
}

impl Session {
    fn discard(&mut self, selection: Uuid) {
        if self
            .pending
            .as_ref()
            .is_some_and(|(current, _)| *current == selection)
        {
            self.pending = None;
            self.jobs.retain(|_, lease| {
                if lease.selection != Some(selection) {
                    return true;
                }
                lease.cancelled.store(true, Ordering::Relaxed);
                false
            });
        }
    }
}

impl LocalCatalog {
    pub fn new(grants: PathBuf) -> Self {
        Self {
            grants,
            session: Arc::new(Mutex::new(Session::default())),
        }
    }

    fn lock(&self) -> Reply<MutexGuard<'_, Session>> {
        self.session
            .lock()
            .map_err(|_| "Local catalog access is unavailable.")
    }

    pub fn reset(&self) {
        if let Ok(mut session) = self.lock() {
            for lease in session.jobs.values() {
                lease.cancelled.store(true, Ordering::Relaxed);
            }
            *session = Session {
                epoch: session.epoch.wrapping_add(1),
                ..Session::default()
            };
        }
    }

    fn record(&self, root_id: &str) -> Reply<PathBuf> {
        if root_id.len() != 64 || !root_id.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err(SELECT_AGAIN);
        }
        Ok(self.grants.join(format!("{root_id}.json")))
    }

    fn approved(&self, path: &str, root_id: &str) -> Reply<Root> {
        let file = File::open(self.record(root_id)?).map_err(|_| SELECT_AGAIN)?;
        let mut bytes = Vec::new();
        file.take(32769)
            .read_to_end(&mut bytes)
            .map_err(|_| SELECT_AGAIN)?;
        if bytes.len() > 32768 {
            return Err(SELECT_AGAIN);
        }
        let record: GrantRecord = serde_json::from_slice(&bytes).map_err(|_| SELECT_AGAIN)?;
        if record.version != 1
            || record.root.path != Path::new(path)
            || !record.root.path.is_absolute()
            || record.root.id()? != root_id
        {
            return Err(SELECT_AGAIN);
        }
        Ok(record.root)
    }

    fn resolve(&self, path: &str, root_id: &str, selection: Option<Uuid>) -> Reply<Root> {
        let root = match selection {
            Some(selection) => self
                .lock()?
                .pending
                .as_ref()
                .filter(|(id, root)| *id == selection && root.path == Path::new(path))
                .map(|(_, root)| root.clone())
                .ok_or(SELECT_AGAIN),
            None => self.approved(path, root_id),
        }?;
        if root.id()? != root_id {
            return Err(SELECT_AGAIN);
        }
        Ok(root)
    }

    fn approve(&self, path: &str, root_id: &str, selection: Option<Uuid>) -> Reply<()> {
        let root = self.resolve(path, root_id, selection)?;
        root.open()?;
        if selection.is_none() {
            return Ok(());
        }

        let bytes = serde_json::to_vec(&GrantRecord {
            version: 1,
            root: root.clone(),
        })
        .map_err(|_| "Could not save local catalog access.")?;
        if bytes.len() > 32768 {
            return Err("The selected directory path is too long.");
        }
        fs::create_dir_all(&self.grants).map_err(|_| "Could not save local catalog access.")?;
        let temporary = self.grants.join(format!("{}.pending", Uuid::new_v4()));
        let publish = || -> Reply<()> {
            let mut file =
                File::create_new(&temporary).map_err(|_| "Could not save local catalog access.")?;
            file.write_all(&bytes)
                .and_then(|_| file.sync_all())
                .map_err(|_| "Could not save local catalog access.")?;
            drop(file);
            root.open()?;
            let session = self.lock()?;
            if !session
                .pending
                .as_ref()
                .is_some_and(|(id, current)| Some(*id) == selection && *current == root)
            {
                return Err(SELECT_AGAIN);
            }
            fs::rename(&temporary, self.record(root_id)?)
                .map_err(|_| "Could not save local catalog access.")
        };
        let result = publish();
        if result.is_err() {
            let _ = fs::remove_file(temporary);
        }
        result
    }

    fn begin(
        &self,
        id: Uuid,
        path: &str,
        root_id: &str,
        selection: Option<Uuid>,
        epoch: u64,
    ) -> Reply<()> {
        let root = self.resolve(path, root_id, selection)?;
        root.open()?;
        let mut session = self.lock()?;
        if session.epoch != epoch {
            return Err(CLOSED_JOB);
        }
        if session.jobs.len() >= MAX_JOBS || session.jobs.contains_key(&id) {
            return Err("Too many active catalog requests.");
        }
        if selection.is_some()
            && !session
                .pending
                .as_ref()
                .is_some_and(|(token, selected)| Some(*token) == selection && *selected == root)
        {
            return Err(SELECT_AGAIN);
        }
        session.jobs.insert(
            id,
            Lease {
                root,
                root_id: root_id.to_owned(),
                selection,
                cancelled: Arc::new(AtomicBool::new(false)),
            },
        );
        Ok(())
    }

    fn ready(&self, lease: &Lease) -> Reply<Dir> {
        lease.check()?;
        if lease.selection.is_none()
            && self.approved(lease.root.path.to_str().ok_or(UNAVAILABLE)?, &lease.root_id)?
                != lease.root
        {
            return Err(UNAVAILABLE);
        }
        let directory = lease.root.open()?;
        lease.check()?;
        Ok(directory)
    }

    fn lease(&self, id: Uuid) -> Reply<Lease> {
        self.lock()?.jobs.get(&id).cloned().ok_or(CLOSED_JOB)
    }

    fn read(&self, lease: &Lease, key: &str, probe: bool) -> Reply<Vec<u8>> {
        if !valid_key(key) {
            return Err("Invalid local catalog resource key.");
        }
        let directory = self.ready(lease)?;
        let listed = match directory.metadata(key) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                self.ready(lease)?;
                return match directory.symlink_metadata(key) {
                    Err(error) if error.kind() == io::ErrorKind::NotFound => {
                        Err("ENOENT: The catalog resource is missing.")
                    }
                    _ => Err("The catalog resource link is unavailable."),
                };
            }
            Err(_) => {
                return Err("The catalog resource could not be opened within the selected folder.")
            }
        };
        if !listed.is_file() {
            return Err("The catalog resource is not a regular file.");
        }
        let mut options = OpenOptions::new();
        options.read(true);
        #[cfg(unix)]
        {
            use cap_std::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NONBLOCK);
        }
        #[cfg(windows)]
        {
            use cap_std::fs::OpenOptionsExt;
            use windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ;
            options.share_mode(FILE_SHARE_READ);
        }
        let mut file = directory.open_with(key, &options).map_err(|_| {
            "The catalog resource changed during the check. Try checking the source again."
        })?;
        let opened = file
            .metadata()
            .map_err(|_| "Could not verify the catalog resource.")?;
        if !opened.is_file() || !same_file(&listed, &opened) {
            return Err(
                "The catalog resource changed during the check. Try checking the source again.",
            );
        }
        if opened.len() > MAX_JSON {
            return Err("JSON file exceeds the 50 MB safety limit.");
        }
        let mut bytes = vec![0; HASH_LENGTH];
        let mut hash = Sha256::new();
        let mut chunk = [0; 64 * 1024];
        let mut length = 0;
        let mut bounded = (&mut file).take(MAX_JSON + 1);
        loop {
            lease.check()?;
            let size = bounded
                .read(&mut chunk)
                .map_err(|_| "Could not read the catalog resource.")?;
            if size == 0 {
                break;
            }
            length += size as u64;
            if length > MAX_JSON {
                return Err("JSON file exceeds the 50 MB safety limit.");
            }
            hash.update(&chunk[..size]);
            if !probe {
                bytes.extend_from_slice(&chunk[..size]);
            }
        }
        let current = file
            .metadata()
            .map_err(|_| "Could not verify the catalog resource.")?;
        let listed_now = directory
            .metadata(key)
            .map_err(|_| "The catalog resource moved during the check.")?;
        if length != opened.len()
            || !same_file(&opened, &current)
            || !same_file(&current, &listed_now)
        {
            return Err(
                "The catalog resource changed during the check. Try checking the source again.",
            );
        }
        self.ready(lease)?;
        bytes[..HASH_LENGTH].copy_from_slice(hex(&hash.finalize()).as_bytes());
        Ok(bytes)
    }
}

fn same_file(a: &Metadata, b: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use cap_std::fs::MetadataExt as UnixMetadata;
        if a.ctime() != b.ctime() || a.ctime_nsec() != b.ctime_nsec() {
            return false;
        }
    }
    a.dev() == b.dev()
        && a.ino() == b.ino()
        && a.len() == b.len()
        && a.modified()
            .ok()
            .zip(b.modified().ok())
            .is_some_and(|(a, b)| a == b)
}

fn valid_key(path: &str) -> bool {
    path.len() <= 4096
        && Path::new(path)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
        && path.split('/').all(|segment| {
            let name = segment
                .split('.')
                .next()
                .unwrap_or_default()
                .trim_end()
                .to_ascii_uppercase();
            !segment.is_empty()
                && !segment.ends_with(['.', ' '])
                && !segment
                    .chars()
                    .any(|c| c.is_control() || "\\:<>\"|?*".contains(c))
                && !matches!(
                    name.as_str(),
                    "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
                )
                && !name
                    .strip_prefix("COM")
                    .or_else(|| name.strip_prefix("LPT"))
                    .is_some_and(|suffix| {
                        matches!(
                            suffix,
                            "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                        )
                    })
        })
}

fn main_window(window: &WebviewWindow) -> Reply<()> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Local catalogs are restricted to the main window.")
    }
}

fn uuid(value: &str) -> Reply<Uuid> {
    Uuid::parse_str(value).map_err(|_| SELECT_AGAIN)
}

async fn io_task<T: Send + 'static>(task: impl FnOnce() -> Reply<T> + Send + 'static) -> Reply<T> {
    spawn_blocking(task)
        .await
        .map_err(|_| "Local catalog work could not finish.")?
}

#[tauri::command]
pub async fn pick_local_catalog(
    window: WebviewWindow,
    state: State<'_, LocalCatalog>,
) -> Reply<Option<Selection>> {
    main_window(&window)?;
    let token = Uuid::new_v4();
    {
        let mut session = state.lock()?;
        if session.picker.is_some() {
            return Ok(None);
        }
        session.picker = Some(token);
    }
    let result = io_task(move || {
        let choice = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("Choose a game data folder")
            .blocking_pick_folder();
        choice
            .map(|choice| Root::selected(choice.into_path().map_err(|_| UNAVAILABLE)?))
            .transpose()
    })
    .await;
    let mut session = state.lock()?;
    if session.picker != Some(token) {
        return Ok(None);
    }
    session.picker = None;
    let Some(root) = result? else {
        return Ok(None);
    };
    let path = root.path.to_str().ok_or(UNAVAILABLE)?.to_owned();
    if let Some((old, _)) = session.pending.as_ref() {
        let old = *old;
        session.discard(old);
    }
    let root_id = root.id()?;
    session.pending = Some((token, root));
    Ok(Some(Selection {
        path,
        grant: token.to_string(),
        root_id,
    }))
}

#[tauri::command]
pub fn discard_local_catalog(
    window: WebviewWindow,
    state: State<'_, LocalCatalog>,
    grant: &str,
) -> Reply<()> {
    main_window(&window)?;
    state.lock()?.discard(uuid(grant)?);
    Ok(())
}

#[tauri::command]
pub async fn approve_local_catalog(
    window: WebviewWindow,
    state: State<'_, LocalCatalog>,
    root: String,
    root_id: Option<String>,
    grant: Option<String>,
) -> Reply<()> {
    main_window(&window)?;
    let catalog = state.inner().clone();
    let grant = grant.as_deref().map(uuid).transpose()?;
    let root_id = root_id.ok_or(SELECT_AGAIN)?;
    io_task(move || catalog.approve(&root, &root_id, grant)).await
}

#[tauri::command]
pub async fn begin_local_catalog(
    window: WebviewWindow,
    state: State<'_, LocalCatalog>,
    job: String,
    root: String,
    root_id: Option<String>,
    grant: Option<String>,
) -> Reply<()> {
    main_window(&window)?;
    let catalog = state.inner().clone();
    let grant = grant.as_deref().map(uuid).transpose()?;
    let id = uuid(&job)?;
    let epoch = catalog.lock()?.epoch;
    let root_id = root_id.ok_or(SELECT_AGAIN)?;
    io_task(move || catalog.begin(id, &root, &root_id, grant, epoch)).await
}

#[tauri::command]
pub async fn verify_local_catalog(
    window: WebviewWindow,
    state: State<'_, LocalCatalog>,
    job: String,
) -> Reply<()> {
    main_window(&window)?;
    let catalog = state.inner().clone();
    let lease = catalog.lease(uuid(&job)?)?;
    io_task(move || catalog.ready(&lease).map(drop)).await
}

#[tauri::command]
pub fn end_local_catalog(
    window: WebviewWindow,
    state: State<'_, LocalCatalog>,
    job: &str,
) -> Reply<()> {
    main_window(&window)?;
    if let Some(lease) = state.lock()?.jobs.remove(&uuid(job)?) {
        lease.cancelled.store(true, Ordering::Relaxed);
    }
    Ok(())
}

struct ReadPermit;

impl Drop for ReadPermit {
    fn drop(&mut self) {
        ACTIVE_READS.fetch_sub(1, Ordering::Relaxed);
    }
}

#[tauri::command]
pub async fn read_local_catalog(
    window: WebviewWindow,
    state: State<'_, LocalCatalog>,
    job: String,
    path: String,
    probe: bool,
) -> Reply<Response> {
    main_window(&window)?;
    let catalog = state.inner().clone();
    let lease = catalog.lease(uuid(&job)?)?;
    ACTIVE_READS
        .try_update(Ordering::Relaxed, Ordering::Relaxed, |active| {
            (active < MAX_READS).then_some(active + 1)
        })
        .map_err(|_| "Too many active local catalog reads.")?;
    let permit = ReadPermit;
    io_task(move || {
        let _permit = permit;
        catalog.read(&lease, &path, probe).map(Response::new)
    })
    .await
}

#[cfg(test)]
mod tests;
