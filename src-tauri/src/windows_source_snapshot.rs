use crate::{
    electron_profile::{BLOB_ORIGIN, ELECTRON_PROFILE, FILE_ORIGIN},
    windows_acl::{create_user_workspace, require_private, require_user_workspace},
    windows_paths::{
        child_dir, current_token, default_roaming_app_data, local_app_data, open_local_dir,
    },
};
use cap_fs_ext::{FollowSymlinks, MetadataExt as FileIdentity, OpenOptionsFollowExt};
use cap_std::fs::{Dir, File, MetadataExt, OpenOptions, OpenOptionsExt};
use serde::Serialize;
use std::{
    ffi::{OsStr, OsString},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;
use windows_sys::Win32::{
    Foundation::{GENERIC_READ, GENERIC_WRITE},
    Storage::FileSystem::{
        DELETE, FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_DELETE_ON_CLOSE, FILE_SHARE_READ,
    },
};

const FLAG: &str = "--snapshot-windows-electron-profile";
const RELEASE: &[u8] = b"TAVERN_BORN_RELEASE_SOURCE_V1\n";
const INDEXED_DB: &[&str] = &["IndexedDB", FILE_ORIGIN];
const BLOBS: &[&str] = &["IndexedDB", BLOB_ORIGIN];
pub(crate) const LOCAL_STORAGE: &[&str] = &["Local Storage", "leveldb"];
pub(crate) const WEBVIEW2_PROFILE: &[&str] = &["EBWebView", "Default"];
pub(crate) const WORKSPACE_PREFIX: &str = "tavern-born-electron-snapshot-";
const MAX_BYTES: u64 = 512 * 1024 * 1024;
const MAX_ENTRIES: usize = 4096;
const MAX_DEPTH: usize = 8;

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

#[derive(Serialize)]
#[serde(
    tag = "status",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
enum SnapshotReport<'a> {
    Absent,
    Ready {
        profile: &'a Path,
        session_data: &'a Path,
        indexed_db: bool,
    },
}

pub fn from_launch() -> Option<i32> {
    let flag = OsStr::new(FLAG);
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(flag) {
        return args.any(|arg| arg == flag).then_some(2);
    }
    if args.next().is_some() {
        return Some(2);
    }
    Some(match snapshot_for_reader() {
        Ok(()) => 0,
        Err(error) => {
            eprintln!("Tavern Born could not capture the Windows Electron profile: {error}");
            1
        }
    })
}

fn snapshot_for_reader() -> io::Result<()> {
    let Some(mut source) = SourceLease::open_default()? else {
        return report(&SnapshotReport::Absent);
    };
    let workspace = source.copy()?;
    report(&SnapshotReport::Ready {
        profile: &source.path,
        session_data: &workspace.path,
        indexed_db: source.indexed_db(),
    })?;
    // Keep the database handles and the scratch directory alive while the reader runs.
    let mut input = [0; RELEASE.len()];
    io::stdin().lock().read_exact(&mut input)?;
    if input != RELEASE {
        return Err(invalid());
    }
    source.recheck()?;
    workspace.remove()
}

// Both supported releases use Electron 45.3.2, whose Windows ProcessSingleton
// keeps the Chromium 156 profile lockfile open through the browser lifetime.
pub(crate) struct SetupSourceGuard {
    path: PathBuf,
    directory: Dir,
    _singleton: File,
}

impl SetupSourceGuard {
    pub(crate) fn acquire(path: &Path) -> io::Result<Self> {
        let parent = open_local_dir(path.parent().ok_or_else(invalid)?)?;
        require_private(&parent)?;
        if path.file_name() != Some(OsStr::new(ELECTRON_PROFILE)) {
            return Err(invalid());
        }
        if child_dir(&parent, ELECTRON_PROFILE)?.is_none() {
            match create_user_workspace(path) {
                Ok(()) => (),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => (),
                Err(error) => return Err(error),
            }
        }
        let directory = child_dir(&parent, ELECTRON_PROFILE)?.ok_or_else(invalid)?;
        require_private(&directory)?;
        let singleton = match directory.open_with(
            "lockfile",
            OpenOptions::new()
                .write(true)
                .create_new(true)
                .access_mode(GENERIC_READ | GENERIC_WRITE | DELETE)
                .share_mode(0)
                .custom_flags(FILE_FLAG_DELETE_ON_CLOSE)
                .follow(FollowSymlinks::No),
        ) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                // Pin a stale lock without altering it. An active browser forbids this open.
                open_input(&directory, "lockfile", 0)?
            }
            Err(error) => return Err(error),
        };
        if singleton.metadata()?.len() != 0 {
            return Err(invalid());
        }
        let guard = Self {
            path: path.to_owned(),
            directory,
            _singleton: singleton,
        };
        guard.recheck()?;
        Ok(guard)
    }

    pub(crate) fn recheck(&self) -> io::Result<()> {
        require_same_directory(&self.directory, &open_local_dir(&self.path)?)
    }

    pub(crate) fn snapshot(&self) -> io::Result<Option<SetupSourceLease<'_>>> {
        self.recheck()?;
        Ok(
            Snapshot::open(&self.directory)?.map(|snapshot| SetupSourceLease {
                guard: self,
                storage: SourceLease {
                    path: self.path.clone(),
                    snapshot,
                },
            }),
        )
    }
}

pub(crate) struct SetupSourceLease<'a> {
    guard: &'a SetupSourceGuard,
    storage: SourceLease,
}

impl SetupSourceLease<'_> {
    pub(crate) fn storage(&mut self) -> &mut SourceLease {
        &mut self.storage
    }

    pub(crate) fn path(&self) -> &Path {
        &self.guard.path
    }

    pub(crate) fn recheck(&self) -> io::Result<()> {
        self.guard.recheck()?;
        self.storage.recheck()
    }
}

pub(crate) struct SourceLease {
    path: PathBuf,
    snapshot: Snapshot,
}

impl SourceLease {
    pub(crate) fn open_default() -> io::Result<Option<Self>> {
        Self::open(&default_roaming_app_data(&current_token()?)?)
    }

    pub(crate) fn open(roaming: &Path) -> io::Result<Option<Self>> {
        let root = open_local_dir(&roaming)?;
        let Some(profile) = child_dir(&root, ELECTRON_PROFILE)? else {
            return Ok(None);
        };
        Ok(Snapshot::open(&profile)?.map(|snapshot| Self {
            path: roaming.join(ELECTRON_PROFILE),
            snapshot,
        }))
    }

    pub(crate) fn copy(&mut self) -> io::Result<Workspace> {
        self.copy_to_profile(&[])
    }

    pub(crate) fn copy_to_profile(&mut self, profile: &[&str]) -> io::Result<Workspace> {
        let workspace = Workspace::create(&local_app_data()?)?;
        if !profile.is_empty() {
            let relative: PathBuf = profile.iter().collect();
            workspace.directory().create_dir_all(relative)?;
        }
        let target = find_dir(workspace.directory(), profile)?.ok_or_else(invalid)?;
        self.snapshot.copy_to(&target)?;
        self.recheck()?;
        workspace.recheck()?;
        Ok(workspace)
    }

    pub(crate) fn indexed_db(&self) -> bool {
        self.snapshot.indexed_db
    }

    pub(crate) fn recheck(&self) -> io::Result<()> {
        self.snapshot.recheck(&open_local_dir(&self.path)?)
    }
}

fn report(report: &SnapshotReport<'_>) -> io::Result<()> {
    let mut out = io::stdout().lock();
    serde_json::to_writer(&mut out, report)?;
    writeln!(out)?;
    out.flush()
}

pub(crate) struct Workspace {
    pub(crate) path: PathBuf,
    directory: Option<Dir>,
}

impl Workspace {
    fn create(local: &Path) -> io::Result<Self> {
        let root = open_local_dir(local)?;
        require_private(&root)?;
        let name = format!("{WORKSPACE_PREFIX}{}", Uuid::new_v4());
        let path = local.join(&name);
        create_user_workspace(&path)?;
        let directory = child_dir(&root, &name)?.ok_or_else(invalid)?;
        let workspace = Self {
            path,
            directory: Some(directory),
        };
        require_user_workspace(workspace.directory())?;
        Ok(workspace)
    }

    pub(crate) fn directory(&self) -> &Dir {
        self.directory.as_ref().expect("snapshot workspace is open")
    }

    pub(crate) fn recheck(&self) -> io::Result<()> {
        let current = open_local_dir(&self.path)?;
        require_user_workspace(&current)?;
        require_same_directory(self.directory(), &current)
    }

    pub(crate) fn remove(mut self) -> io::Result<()> {
        self.directory
            .take()
            .ok_or_else(invalid)?
            .remove_open_dir_all()
    }
}

impl Drop for Workspace {
    fn drop(&mut self) {
        if let Some(directory) = self.directory.take() {
            let _ = directory.remove_open_dir_all();
        }
    }
}

struct Snapshot {
    profile: Dir,
    indexed_db: bool,
    storage: Vec<(&'static [&'static str], Tree)>,
    empty_local_storage: Option<(Dir, Vec<OsString>)>,
    _database_locks: Vec<File>,
}

impl Snapshot {
    fn open(profile: &Dir) -> io::Result<Option<Self>> {
        require_private(profile)?;
        let indexed = find_dir(profile, INDEXED_DB)?;
        let blobs = find_dir(profile, BLOBS)?;
        let local = find_dir(profile, LOCAL_STORAGE)?;
        if indexed.is_none() && blobs.is_some() {
            return Err(invalid());
        }
        let indexed_db = indexed.is_some();
        let mut budget = Budget::default();
        let mut storage = Vec::new();
        let mut locks = Vec::new();
        let mut empty_local_storage = None;
        // Hold each database lock while pinning its files and copying the complete snapshot.
        for (path, database) in [(INDEXED_DB, indexed), (LOCAL_STORAGE, local)] {
            if let Some(database) = database {
                require_private(&database)?;
                if path == LOCAL_STORAGE && indexed_db {
                    let names = list(&database)?;
                    if !names.iter().any(|name| database_file(name)) {
                        budget.count_entries(names.len())?;
                        let mut observed = names
                            .iter()
                            .filter(|name| name.eq_ignore_ascii_case("LOCK"));
                        if let Some(name) = observed.next() {
                            if observed.next().is_some() {
                                return Err(invalid());
                            }
                            locks.push(open_input(&database, name, 0)?);
                        }
                        empty_local_storage = Some((database, names));
                        continue;
                    }
                }
                locks.push(open_input(&database, "LOCK", 0)?);
                storage.push((path, Tree::open(database, true, 0, &mut budget)?));
            }
        }
        if let Some(blobs) = blobs {
            storage.push((BLOBS, Tree::open(blobs, false, 0, &mut budget)?));
        }
        if storage.is_empty() {
            return Ok(None);
        }
        Ok(Some(Self {
            profile: profile.try_clone()?,
            indexed_db,
            storage,
            empty_local_storage,
            _database_locks: locks,
        }))
    }

    fn copy_to(&mut self, target: &Dir) -> io::Result<()> {
        for (parts, tree) in &mut self.storage {
            let relative: PathBuf = parts.iter().collect();
            target.create_dir_all(&relative)?;
            tree.copy_to(&find_dir(target, parts)?.ok_or_else(invalid)?)?;
        }
        Ok(())
    }

    fn recheck(&self, profile: &Dir) -> io::Result<()> {
        require_same_directory(&self.profile, profile)?;
        for parts in [INDEXED_DB, BLOBS, LOCAL_STORAGE] {
            let present = find_dir(profile, parts)?;
            if let Some((_, tree)) = self.storage.iter().find(|(path, _)| *path == parts) {
                tree.recheck(&present.ok_or_else(invalid)?)?;
            } else if let Some((empty, names)) = self
                .empty_local_storage
                .as_ref()
                .filter(|_| parts == LOCAL_STORAGE)
            {
                let current = present.ok_or_else(invalid)?;
                require_same_directory(empty, &current)?;
                if list(&current)? != *names {
                    return Err(invalid());
                }
            } else if present.is_some() {
                return Err(invalid());
            }
        }
        Ok(())
    }
}

pub(crate) fn find_dir(root: &Dir, parts: &[&str]) -> io::Result<Option<Dir>> {
    let mut current = root.try_clone()?;
    for part in parts {
        let Some(child) = child_dir(&current, part)? else {
            return Ok(None);
        };
        current = child;
    }
    Ok(Some(current))
}

pub(crate) fn require_same_directory(before: &Dir, after: &Dir) -> io::Result<()> {
    let before = before.dir_metadata()?;
    let after = after.dir_metadata()?;
    if (before.dev(), before.ino()) != (after.dev(), after.ino()) {
        return Err(invalid());
    }
    Ok(())
}

fn list(dir: &Dir) -> io::Result<Vec<OsString>> {
    let mut names = dir
        .entries()?
        .take(MAX_ENTRIES + 1)
        .map(|entry| entry.map(|entry| entry.file_name()))
        .collect::<io::Result<Vec<_>>>()?;
    if names.len() > MAX_ENTRIES {
        return Err(invalid());
    }
    names.sort_unstable();
    Ok(names)
}

fn numbered(name: &str) -> bool {
    !name.is_empty() && name.bytes().all(|byte| byte.is_ascii_digit())
}

fn manifest_name(name: &str) -> bool {
    name.strip_prefix("MANIFEST-").is_some_and(numbered)
}

fn database_file(name: &OsStr) -> bool {
    let Some(name) = name.to_str() else {
        return false;
    };
    name == "CURRENT"
        || manifest_name(name)
        || name.split_once('.').is_some_and(|(stem, extension)| {
            numbered(stem) && matches!(extension, "ldb" | "sst" | "log")
        })
}

pub(crate) fn open_input(dir: &Dir, name: impl AsRef<Path>, share_mode: u32) -> io::Result<File> {
    let file = dir.open_with(
        name,
        OpenOptions::new()
            .read(true)
            .share_mode(share_mode)
            .follow(FollowSymlinks::No),
    )?;
    let metadata = file.metadata()?;
    if !metadata.is_file()
        || metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
        || metadata.nlink() != 1
    {
        return Err(invalid());
    }
    Ok(file)
}

#[derive(Default)]
struct Budget {
    bytes: u64,
    entries: usize,
}

impl Budget {
    fn count_entries(&mut self, count: usize) -> io::Result<()> {
        self.entries += count;
        if self.entries > MAX_ENTRIES {
            return Err(invalid());
        }
        Ok(())
    }
}

struct Tree {
    directory: Dir,
    names: Vec<OsString>,
    copies: Vec<(OsString, Entry)>,
}

enum Entry {
    Directory(Tree),
    File(File, u64),
}

impl Tree {
    fn open(directory: Dir, database: bool, depth: usize, budget: &mut Budget) -> io::Result<Self> {
        if depth > MAX_DEPTH {
            return Err(invalid());
        }
        require_private(&directory)?;
        let names = list(&directory)?;
        budget.count_entries(names.len())?;
        let mut copies = Vec::new();
        for name in &names {
            if database && !database_file(name) {
                continue;
            }
            let detail = directory.symlink_metadata(name)?;
            let item = if !database && detail.is_dir() {
                let child = child_dir(&directory, name)?.ok_or_else(invalid)?;
                Entry::Directory(Self::open(child, false, depth + 1, budget)?)
            } else {
                let mut file = open_input(&directory, name, FILE_SHARE_READ)?;
                let length = file.metadata()?.len();
                if length > MAX_BYTES - budget.bytes {
                    return Err(invalid());
                }
                budget.bytes += length;
                if database && name == "CURRENT" {
                    let mut bytes = Vec::new();
                    (&mut file).take(65).read_to_end(&mut bytes)?;
                    let manifest = std::str::from_utf8(&bytes)
                        .ok()
                        .and_then(|text| text.strip_suffix('\n'))
                        .filter(|name| manifest_name(name))
                        .ok_or_else(invalid)?;
                    if bytes.len() > 64 || !names.iter().any(|name| name == manifest) {
                        return Err(invalid());
                    }
                    file.seek(SeekFrom::Start(0))?;
                }
                Entry::File(file, length)
            };
            copies.push((name.clone(), item));
        }
        if database && !copies.iter().any(|(name, _)| name == "CURRENT") {
            return Err(invalid());
        }
        Ok(Self {
            directory,
            names,
            copies,
        })
    }

    fn copy_to(&mut self, target: &Dir) -> io::Result<()> {
        for (name, entry) in &mut self.copies {
            let name = name.as_os_str();
            match entry {
                Entry::Directory(tree) => {
                    target.create_dir(name)?;
                    tree.copy_to(&child_dir(target, name)?.ok_or_else(invalid)?)?;
                }
                Entry::File(input, length) => {
                    let mut file =
                        target.open_with(name, OpenOptions::new().write(true).create_new(true))?;
                    if io::copy(&mut input.take(*length + 1), &mut file)? != *length {
                        return Err(invalid());
                    }
                }
            }
        }
        Ok(())
    }

    fn recheck(&self, current: &Dir) -> io::Result<()> {
        require_same_directory(&self.directory, current)?;
        if list(current)? != self.names {
            return Err(invalid());
        }
        for (name, entry) in &self.copies {
            if let Entry::Directory(tree) = entry {
                tree.recheck(&child_dir(current, name)?.ok_or_else(invalid)?)?;
            } else if let Entry::File(held, length) = entry {
                let opened = open_input(current, name, FILE_SHARE_READ)?;
                let held = held.metadata()?;
                let current = opened.metadata()?;
                if (held.dev(), held.ino(), *length)
                    != (current.dev(), current.ino(), current.len())
                {
                    return Err(invalid());
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
