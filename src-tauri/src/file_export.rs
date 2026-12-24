use std::{
    ffi::OsString,
    io::{self, Write},
    path::Path,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
};

use base64::{engine::general_purpose::STANDARD, Engine};
use cap_std::{
    ambient_authority,
    fs::{Dir, File, OpenOptions},
};
use tauri::{async_runtime::spawn_blocking, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

const MAX_EXPORT_BYTES: usize = 250 * 1024 * 1024;
const MAX_HOMEBREW_EXPORT_BYTES: usize = 5 * 1024 * 1024;
const MAX_CHUNK_BYTES: usize = 1024 * 1024;
const INVALID_EXPORT: &str = "The export file is invalid.";
const SAVE_FAILED: &str = "Could not save the export. Try again or choose a different location.";
const EXPIRED: &str = "The export expired. Start the export again.";

#[derive(Default, Clone)]
pub struct FileExports(Arc<Exports>);

#[derive(Default)]
struct Exports {
    epoch: AtomicU64,
    active: Mutex<Option<Export>>,
}

struct Export {
    id: String,
    epoch: u64,
    remaining: usize,
    first_chunk: bool,
    pdf: bool,
    file: Option<StagedFile>,
}

impl FileExports {
    pub fn reset(&self) {
        self.0.epoch.fetch_add(1, Ordering::AcqRel);
        let state = self.clone();
        spawn_blocking(move || {
            if let Ok(mut active) = state.0.active.lock() {
                if active.as_ref().is_some_and(|export| {
                    export.file.is_some() && export.epoch != state.0.epoch.load(Ordering::Acquire)
                }) {
                    active.take();
                }
            }
        });
    }

    fn abort(&self, id: &str) {
        if let Ok(mut active) = self.0.active.lock() {
            if active.as_ref().is_some_and(|export| export.id == id) {
                active.take();
            }
        }
    }
}

fn export_filter(filename: &str) -> Option<(&'static str, &'static str)> {
    if filename.is_empty()
        || filename.encode_utf16().count() > 255
        || filename
            .chars()
            .any(|character| character < '\x20' || "<>:\"/\\|?*".contains(character))
    {
        return None;
    }
    match Path::new(filename).extension()?.to_str()? {
        "tbc" => Some(("Tavern Born Character", "tbc")),
        "tbclib" => Some(("Tavern Born Library Backup", "tbclib")),
        "pdf" => Some(("PDF", "pdf")),
        "json" => Some(("Homebrew JSON", "json")),
        _ => None,
    }
}

struct StagedFile {
    parent: Dir,
    destination: OsString,
    name: String,
    file: Option<File>,
}

impl StagedFile {
    fn new(path: &Path) -> io::Result<Self> {
        let parent_path = path
            .parent()
            .filter(|_| path.is_absolute())
            .ok_or(io::ErrorKind::InvalidInput)?;
        let destination = path.file_name().ok_or(io::ErrorKind::InvalidInput)?;
        let parent = Dir::open_ambient_dir(parent_path, ambient_authority())?;
        let name = format!(".tavern-born-{}.tmp", Uuid::new_v4());
        let file = parent.open_with(&name, OpenOptions::new().write(true).create_new(true))?;
        Ok(Self {
            parent,
            destination: destination.to_os_string(),
            name,
            file: Some(file),
        })
    }

    fn write(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.file
            .as_mut()
            .ok_or(io::ErrorKind::BrokenPipe)?
            .write_all(bytes)
    }

    fn publish(mut self, still_current: impl FnOnce() -> bool) -> io::Result<()> {
        let file = self.file.take().ok_or(io::ErrorKind::BrokenPipe)?;
        file.sync_all()?;
        drop(file);
        if !still_current() {
            return Err(io::ErrorKind::Interrupted.into());
        }
        self.parent
            .rename(&self.name, &self.parent, &self.destination)?;
        self.name.clear();
        Ok(())
    }
}

impl Drop for StagedFile {
    fn drop(&mut self) {
        drop(self.file.take());
        if !self.name.is_empty() {
            let _ = self.parent.remove_file(&self.name);
        }
    }
}

#[tauri::command]
pub async fn begin_export(
    window: WebviewWindow,
    state: State<'_, FileExports>,
    filename: String,
    size: usize,
) -> Result<Option<String>, &'static str> {
    let (filter, extension) = export_filter(&filename).ok_or(INVALID_EXPORT)?;
    let max_size = if extension == "json" {
        MAX_HOMEBREW_EXPORT_BYTES
    } else {
        MAX_EXPORT_BYTES
    };
    if !(1..=max_size).contains(&size) {
        return Err(INVALID_EXPORT);
    }
    let epoch = state.0.epoch.load(Ordering::Acquire);
    let state = state.inner().clone();
    spawn_blocking(move || {
        let id = Uuid::new_v4().to_string();
        {
            let mut active = state.0.active.lock().map_err(|_| SAVE_FAILED)?;
            if epoch != state.0.epoch.load(Ordering::Acquire) {
                return Err(EXPIRED);
            }
            if active
                .as_ref()
                .is_some_and(|export| export.epoch == epoch || export.file.is_none())
            {
                return Err("Another export is already open.");
            }
            *active = Some(Export {
                id: id.clone(),
                epoch,
                remaining: size,
                first_chunk: true,
                pdf: extension == "pdf",
                file: None,
            });
        }
        let mut dialog = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("Save export")
            .add_filter(filter, &[extension])
            .set_file_name(filename);
        if let Ok(downloads) = window.path().download_dir() {
            dialog = dialog.set_directory(downloads);
        }
        let selected = dialog.blocking_save_file();
        let start = || {
            let Some(selected) = selected else {
                return Ok(None);
            };
            let path = selected.into_path().map_err(|_| SAVE_FAILED)?;
            let mut active = state.0.active.lock().map_err(|_| SAVE_FAILED)?;
            let export = active
                .as_mut()
                .filter(|export| export.id == id && epoch == state.0.epoch.load(Ordering::Acquire))
                .ok_or(EXPIRED)?;
            export.file = Some(StagedFile::new(&path).map_err(|_| SAVE_FAILED)?);
            Ok(Some(id.clone()))
        };
        match start() {
            Ok(Some(id)) => Ok(Some(id)),
            result => {
                state.abort(&id);
                result
            }
        }
    })
    .await
    .map_err(|_| SAVE_FAILED)?
}

#[tauri::command]
pub async fn write_export_chunk(
    state: State<'_, FileExports>,
    id: String,
    chunk: String,
    remaining: usize,
) -> Result<(), &'static str> {
    let epoch = state.0.epoch.load(Ordering::Acquire);
    let state = state.inner().clone();
    spawn_blocking(move || {
        let mut active = state.0.active.lock().map_err(|_| SAVE_FAILED)?;
        let export = active
            .as_mut()
            .filter(|export| {
                export.id == id
                    && export.epoch == epoch
                    && epoch == state.0.epoch.load(Ordering::Acquire)
            })
            .ok_or(EXPIRED)?;
        if export.file.is_none() {
            return Err(EXPIRED);
        }
        let bytes = match decode_chunk(&chunk, remaining, export) {
            Ok(bytes) => bytes,
            Err(error) => {
                active.take();
                return Err(error);
            }
        };
        let file = export.file.as_mut().ok_or(EXPIRED)?;
        if file.write(&bytes).is_err() {
            active.take();
            return Err(SAVE_FAILED);
        }
        export.first_chunk = false;
        export.remaining -= bytes.len();
        if export.remaining == 0 {
            let file = export.file.take().ok_or(EXPIRED)?;
            let saved = file
                .publish(|| epoch == state.0.epoch.load(Ordering::Acquire))
                .map_err(|_| SAVE_FAILED);
            active.take();
            saved?;
        }
        Ok(())
    })
    .await
    .map_err(|_| SAVE_FAILED)?
}

fn decode_chunk(chunk: &str, remaining: usize, export: &Export) -> Result<Vec<u8>, &'static str> {
    if remaining != export.remaining || chunk.len() > MAX_CHUNK_BYTES.div_ceil(3) * 4 {
        return Err(INVALID_EXPORT);
    }
    let bytes = STANDARD.decode(chunk).map_err(|_| INVALID_EXPORT)?;
    if !(1..=MAX_CHUNK_BYTES.min(remaining)).contains(&bytes.len())
        || (export.pdf && export.first_chunk && !bytes.starts_with(b"%PDF-"))
    {
        return Err(INVALID_EXPORT);
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn cancel_export(state: State<'_, FileExports>, id: String) -> Result<(), &'static str> {
    let state = state.inner().clone();
    spawn_blocking(move || state.abort(&id))
        .await
        .map_err(|_| SAVE_FAILED)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::{env, fs, os::windows::fs::OpenOptionsExt};

    #[test]
    fn a_locked_destination_survives_failure_and_can_be_replaced_on_retry() {
        let fixture = env::temp_dir().join(format!("tavern-born-export-test-{}", Uuid::new_v4()));
        fs::create_dir(&fixture).unwrap();
        let destination = fixture.join("existing.tbc");
        let original = "previous export".as_bytes();
        let replacement = "exported Éowyn".as_bytes();
        fs::write(&destination, original).unwrap();
        let lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ)
            .open(&destination)
            .unwrap();

        let mut staged = StagedFile::new(&destination).unwrap();
        staged.write(replacement).unwrap();
        assert!(staged.publish(|| true).is_err());
        assert_eq!(fs::read(&destination).unwrap(), original);
        assert_eq!(fixture.read_dir().unwrap().count(), 1);
        drop(lock);

        let mut staged = StagedFile::new(&destination).unwrap();
        staged.write(replacement).unwrap();
        assert_eq!(
            staged.publish(|| false).unwrap_err().kind(),
            io::ErrorKind::Interrupted
        );
        assert_eq!(fs::read(&destination).unwrap(), original);
        assert_eq!(fixture.read_dir().unwrap().count(), 1);

        let mut staged = StagedFile::new(&destination).unwrap();
        staged.write(replacement).unwrap();
        staged.publish(|| true).unwrap();
        assert_eq!(fs::read(&destination).unwrap(), replacement);
        assert_eq!(fixture.read_dir().unwrap().count(), 1);
        fs::remove_file(destination).unwrap();
        fs::remove_dir(fixture).unwrap();
    }
}
