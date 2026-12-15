use cap_fs_ext::{DirExt, FollowSymlinks, OpenOptionsFollowExt};
use cap_std::{
    ambient_authority,
    fs::{Dir, MetadataExt, OpenOptions, OpenOptionsExt},
};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use sha2::{Digest, Sha256};
use std::{
    ffi::{CStr, OsString},
    fs::File,
    io::{self, Read, Write},
    os::{
        fd::AsRawFd,
        unix::{ffi::OsStringExt, fs::MetadataExt as StdMetadataExt},
    },
    path::Path,
};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

pub(crate) const PUBLISH_FLAG: &str = "--publish-electron-macos-bundle";
pub(crate) const PLACE_FLAG: &str = "--place-macos-bundle";
const APP: &str = "Tavern-Born.app";
const STAGING_PREFIX: &str = ".tavern-born-upgrade-";
const BUNDLE_NAME: &CStr = c"Tavern-Born.app";
const INTENT: &str = "bundle-swap.json";

pub(crate) fn check_upgrade_launch() -> bool {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() == Some(std::ffi::OsStr::new("--check-macos-upgrade-launch"))
        && args.next().is_none()
    {
        println!("TAVERN_BORN_MAC_LAUNCH_OK");
        return true;
    }
    false
}

pub(crate) fn opened_staged_app() -> bool {
    std::env::current_exe().is_ok_and(|path| {
        path.ancestors()
            .nth(4)
            .and_then(Path::file_name)
            .and_then(|name| name.to_str())
            .and_then(|name| name.strip_prefix(STAGING_PREFIX))
            .is_some_and(|id| Uuid::parse_str(id).is_ok_and(|parsed| parsed.to_string() == id))
    })
}

pub(crate) fn opened_from_uninstalled_volume() -> bool {
    let Ok(executable) = std::env::current_exe() else {
        return true;
    };
    let Ok(image) = File::open(&executable) else {
        return true;
    };
    let mut volume = std::mem::MaybeUninit::<libc::statfs>::uninit();
    // The descriptor stays open while the kernel fills the filesystem record.
    if unsafe { libc::fstatfs(image.as_raw_fd(), volume.as_mut_ptr()) } != 0 {
        return true;
    }
    let volume = unsafe { volume.assume_init() };
    if volume.f_flags & libc::MNT_RDONLY as u32 == 0 {
        return false;
    }

    // Gatekeeper can also launch the installed app from a read-only mount.
    // Use that process in place only if the mount still backs the exact
    // Applications copy. Other read-only mounts show installation instructions.
    !mount_matches_installed_app(&volume, &executable, &image).unwrap_or(false)
}

fn mount_matches_installed_app(
    volume: &libc::statfs,
    executable: &Path,
    image: &File,
) -> io::Result<bool> {
    let filesystem = filesystem_name(&volume.f_fstypename);
    let source = filesystem_name(&volume.f_mntfromname);
    let mount = filesystem_name(&volume.f_mntonname);
    let installed = Path::new(&source);
    let home = std::env::home_dir()
        .filter(|home| home.is_absolute())
        .and_then(|home| home.canonicalize().ok());
    if filesystem != "nullfs"
        || !is_installed_app_path(installed, home.as_deref())
        || installed.canonicalize()? != installed
    {
        return Ok(false);
    }

    let mounted_bundle = Path::new(&mount).join("d").join(APP);
    if mounted_bundle.join("Contents/MacOS/Tavern-Born") != executable {
        return Ok(false);
    }
    let applications =
        Dir::open_ambient_dir(installed.parent().ok_or_else(invalid)?, ambient_authority())?;
    let bundle = applications.open_dir_nofollow(APP)?;
    let bundled_image = bundle
        .open_dir_nofollow("Contents")?
        .open_dir_nofollow("MacOS")?
        .open_with(
            "Tavern-Born",
            OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NONBLOCK)
                .follow(FollowSymlinks::No),
        )?;
    let mounted_image = image.metadata()?;
    let mounted_bundle = std::fs::symlink_metadata(mounted_bundle)?;
    let bundled_image = bundled_image.metadata()?;
    // The mount has its own device identifier. It retains the backing inodes.
    Ok(mounted_bundle.is_dir()
        && mounted_bundle.ino() == bundle.dir_metadata()?.ino()
        && mounted_image.is_file()
        && bundled_image.is_file()
        && mounted_image.ino() == bundled_image.ino()
        && mounted_image.len() == bundled_image.len())
}

fn is_installed_app_path(path: &Path, home: Option<&Path>) -> bool {
    path == Path::new("/Applications").join(APP)
        || home
            .is_some_and(|home| home.is_absolute() && path == home.join("Applications").join(APP))
}

fn filesystem_name(value: &[libc::c_char]) -> OsString {
    OsString::from_vec(
        value
            .iter()
            .take_while(|byte| **byte != 0)
            .map(|byte| *byte as u8)
            .collect(),
    )
}

pub(crate) fn show_install_instructions(context: tauri::Context<tauri::Wry>) -> tauri::Result<()> {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle().clone();
            app.dialog()
                .message(
                    "If you are updating Tavern Born, return to the installer to finish transferring your data. For a new installation, copy Tavern Born to Applications and open it there.",
                )
                .title("Tavern Born")
                .show(move |_| handle.exit(0));
            Ok(())
        })
        .run(context)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Request<'a> {
    electron_inode: &'a str,
    native_inode: &'a str,
    electron_renderer_sha256: &'a str,
    #[serde(borrow)]
    verification: &'a RawValue,
}

struct BundleLocation {
    applications: Dir,
    staging: Dir,
    stage_name: String,
}

pub(crate) struct BundleSwap {
    location: BundleLocation,
    electron_inode: u64,
    native_inode: u64,
    electron_renderer_sha256: String,
}

impl BundleSwap {
    pub(crate) fn prepare(bytes: &[u8]) -> Result<(Self, Vec<u8>), &'static str> {
        let invalid = "The macOS bundle replacement request is invalid.";
        let request: Request<'_> = serde_json::from_slice(bytes).map_err(|_| invalid)?;
        let executable = std::env::current_exe().map_err(|_| invalid)?;
        let swap = Self::open(&executable, &request).map_err(|error| {
            eprintln!("The macOS installer could not confirm its bundle locations: {error}");
            "The macOS installer could not confirm the original and staged app bundles."
        })?;
        let verification = request.verification.get().as_bytes();
        swap.record_intent(verification).map_err(|error| {
            eprintln!("The macOS installer could not record the bundle replacement: {error}");
            "The macOS installer could not save its bundle replacement record."
        })?;
        Ok((swap, verification.to_vec()))
    }

    fn open(executable: &Path, request: &Request<'_>) -> io::Result<Self> {
        let swap = Self {
            location: BundleLocation::open(executable)?,
            electron_inode: request.electron_inode.parse().map_err(|_| invalid())?,
            native_inode: request.native_inode.parse().map_err(|_| invalid())?,
            electron_renderer_sha256: request.electron_renderer_sha256.to_owned(),
        };
        swap.check(false)?;
        Ok(swap)
    }

    fn check(&self, published: bool) -> io::Result<()> {
        self.location.require_attached()?;
        let installed = self.location.applications.open_dir_nofollow(APP)?;
        let staged = self.location.staging.open_dir_nofollow(APP)?;
        let (electron, native) = if published {
            (staged, installed)
        } else {
            (installed, staged)
        };
        let electron_metadata = electron.dir_metadata()?;
        let native_metadata = native.dir_metadata()?;
        let device = self.location.applications.dir_metadata()?.dev();
        if electron_metadata.ino() != self.electron_inode
            || native_metadata.ino() != self.native_inode
            || electron_metadata.dev() != device
            || native_metadata.dev() != device
            || self.electron_inode == self.native_inode
        {
            return Err(invalid());
        }
        // The native and Electron bundles share an identifier and name.
        // The legacy renderer must be present only in the rollback bundle.
        let electron_resources = electron
            .open_dir_nofollow("Contents")?
            .open_dir_nofollow("Resources")?;
        let native_resources = native
            .open_dir_nofollow("Contents")?
            .open_dir_nofollow("Resources");
        if !matches!(
            native_resources.and_then(|dir| dir.symlink_metadata("app.asar")),
            Err(error) if error.kind() == io::ErrorKind::NotFound
        ) {
            return Err(invalid());
        }
        require_identifier(&electron)?;
        require_identifier(&native)?;
        let renderer = electron_resources.open_with(
            "app.asar",
            OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NONBLOCK)
                .follow(FollowSymlinks::No),
        )?;
        let metadata = renderer.metadata()?;
        if !metadata.is_file() || metadata.len() > 512 * 1024 * 1024 {
            return Err(invalid());
        }
        let mut digest = Sha256::new();
        let mut renderer = renderer.take(metadata.len() + 1);
        let mut buffer = [0; 64 * 1024];
        loop {
            let length = renderer.read(&mut buffer)?;
            if length == 0 {
                break;
            }
            digest.update(&buffer[..length]);
        }
        if renderer.limit() != 1 || hex(&digest.finalize()) != self.electron_renderer_sha256 {
            return Err(invalid());
        }
        Ok(())
    }

    fn record_intent(&self, verification: &[u8]) -> io::Result<()> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Intent<'a> {
            version: u8,
            electron_inode: String,
            native_inode: String,
            electron_renderer_sha256: &'a str,
            verification_sha256: String,
        }
        let bytes = serde_json::to_vec(&Intent {
            version: 1,
            electron_inode: self.electron_inode.to_string(),
            native_inode: self.native_inode.to_string(),
            electron_renderer_sha256: &self.electron_renderer_sha256,
            verification_sha256: hex(&Sha256::digest(verification)),
        })
        .map_err(io::Error::other)?;
        let temp = format!(".bundle-swap-{}.pending", Uuid::new_v4());
        let mut cursor = self.location.staging.open_with(
            &temp,
            OpenOptions::new().write(true).create_new(true).mode(0o600),
        )?;
        let result = (|| {
            cursor.write_all(&bytes)?;
            cursor.sync_all()?;
            match self
                .location
                .staging
                .hard_link(&temp, &self.location.staging, INTENT)
            {
                Ok(()) => (),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                    let mut existing = Vec::new();
                    let record = self.location.staging.open_with(
                        INTENT,
                        OpenOptions::new()
                            .read(true)
                            .custom_flags(libc::O_NONBLOCK)
                            .follow(FollowSymlinks::No),
                    )?;
                    if !record.metadata()?.is_file() {
                        return Err(invalid());
                    }
                    record
                        .take(bytes.len() as u64 + 1)
                        .read_to_end(&mut existing)?;
                    if existing != bytes {
                        return Err(invalid());
                    }
                }
                Err(error) => return Err(error),
            }
            self.location.staging.open(".")?.sync_all()?;
            self.location.applications.open(".")?.sync_all()
        })();
        let _ = self.location.staging.remove_file(temp);
        result
    }

    pub(crate) fn publish(
        &self,
        require_source: impl FnOnce() -> Result<(), &'static str>,
    ) -> Result<(), &'static str> {
        self.exchange(require_source).map_err(|error| {
            eprintln!("The macOS installer could not complete the bundle exchange: {error}");
            "The macOS installer could not exchange the application bundles."
        })
    }

    fn exchange(
        &self,
        require_source: impl FnOnce() -> Result<(), &'static str>,
    ) -> io::Result<()> {
        self.check(false)?;
        require_source().map_err(io::Error::other)?;
        if unsafe {
            libc::renameatx_np(
                self.location.staging.as_raw_fd(),
                BUNDLE_NAME.as_ptr(),
                self.location.applications.as_raw_fd(),
                BUNDLE_NAME.as_ptr(),
                libc::RENAME_SWAP,
            )
        } != 0
        {
            return Err(io::Error::last_os_error());
        }
        self.check(true)?;
        self.location.staging.open(".")?.sync_all()?;
        self.location.applications.open(".")?.sync_all()
    }
}

impl BundleLocation {
    fn open(executable: &Path) -> io::Result<Self> {
        if executable.canonicalize()? != executable {
            return Err(invalid());
        }
        let staged_app = executable.ancestors().nth(3).ok_or_else(invalid)?;
        if executable != staged_app.join("Contents/MacOS/Tavern-Born")
            || staged_app.file_name().and_then(|name| name.to_str()) != Some(APP)
        {
            return Err(invalid());
        }
        let stage_path = staged_app.parent().ok_or_else(invalid)?;
        let stage_name = stage_path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(invalid)?;
        let stage_id = stage_name
            .strip_prefix(STAGING_PREFIX)
            .ok_or_else(invalid)?;
        if !Uuid::parse_str(stage_id).is_ok_and(|id| id.to_string() == stage_id) {
            return Err(invalid());
        }
        let parent = stage_path.parent().ok_or_else(invalid)?;
        let applications = Dir::open_ambient_dir(parent, ambient_authority())?;
        let staging = applications.open_dir_nofollow(stage_name)?;
        let uid = unsafe { libc::geteuid() };
        let target = applications.dir_metadata()?;
        let staged = staging.dir_metadata()?;
        // /Applications can be shared with the system administrators. Custom
        // per-user locations and the unpublished staging directory are private.
        let owned_parent = target.uid() == uid && target.mode() & 0o022 == 0;
        let system_parent = parent == Path::new("/Applications")
            && target.uid() == 0
            && (target.mode() & 0o020 == 0 || target.gid() == 80)
            && target.mode() & 0o002 == 0;
        if uid == 0
            || (!owned_parent && !system_parent)
            || staged.uid() != uid
            || staged.mode() & 0o077 != 0
            || target.dev() != staged.dev()
        {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        Ok(Self {
            applications,
            staging,
            stage_name: stage_name.to_owned(),
        })
    }

    fn require_attached(&self) -> io::Result<()> {
        let attached = self
            .applications
            .open_dir_nofollow(&self.stage_name)?
            .dir_metadata()?;
        let staging = self.staging.dir_metadata()?;
        if attached.dev() != staging.dev() || attached.ino() != staging.ino() {
            return Err(invalid());
        }
        Ok(())
    }

    fn place(&self, require_source: impl FnOnce() -> io::Result<()>) -> io::Result<()> {
        self.require_attached()?;
        let staged = self.staging.open_dir_nofollow(APP)?;
        require_native_bundle(&staged)?;
        let identity = staged.dir_metadata()?;
        require_source()?;
        if unsafe {
            libc::renameatx_np(
                self.staging.as_raw_fd(),
                BUNDLE_NAME.as_ptr(),
                self.applications.as_raw_fd(),
                BUNDLE_NAME.as_ptr(),
                libc::RENAME_EXCL,
            )
        } != 0
        {
            return Err(io::Error::last_os_error());
        }
        let placed = self.applications.open_dir_nofollow(APP)?.dir_metadata()?;
        if placed.ino() != identity.ino() || placed.dev() != identity.dev() {
            return Err(invalid());
        }
        self.staging.open(".")?.sync_all()?;
        self.applications.open(".")?.sync_all()
    }
}

pub(crate) fn place_from_launch(identifier: &str) -> Option<io::Result<()>> {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(std::ffi::OsStr::new(PLACE_FLAG)) {
        return None;
    }
    Some((|| {
        if identifier != crate::APP_IDENTIFIER || tauri::is_dev() {
            return Err(invalid());
        }
        let control = match args.next() {
            None => None,
            Some(flag)
                if flag == crate::posix_source::RETAIN_SOURCE_FLAG && args.next().is_none() =>
            {
                Some(crate::posix_source::retain_source_control().map_err(io::Error::other)?)
            }
            _ => return Err(invalid()),
        };
        let location = BundleLocation::open(&std::env::current_exe()?)?;
        location.place(|| match &control {
            Some(control) => {
                crate::posix_source::require_held_source(control).map_err(io::Error::other)
            }
            None => Ok(()),
        })
    })())
}

fn require_native_bundle(bundle: &Dir) -> io::Result<()> {
    require_identifier(bundle)?;
    let resources = bundle
        .open_dir_nofollow("Contents")?
        .open_dir_nofollow("Resources");
    if !matches!(resources.and_then(|dir| dir.symlink_metadata("app.asar")),
        Err(error) if error.kind() == io::ErrorKind::NotFound)
    {
        return Err(invalid());
    }
    Ok(())
}

fn require_identifier(bundle: &Dir) -> io::Result<()> {
    let contents = bundle.open_dir_nofollow("Contents")?;
    let info = contents.open_with(
        "Info.plist",
        OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NONBLOCK)
            .follow(FollowSymlinks::No),
    )?;
    let metadata = info.metadata()?;
    if !metadata.is_file() || metadata.len() > 64 * 1024 {
        return Err(invalid());
    }
    let info = plist::Value::from_reader(info).map_err(io::Error::other)?;
    if info
        .as_dictionary()
        .and_then(|dictionary| dictionary.get("CFBundleIdentifier"))
        .and_then(plist::Value::as_string)
        != Some(crate::APP_IDENTIFIER)
    {
        return Err(invalid());
    }
    Ok(())
}

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::is_installed_app_path;
    use std::path::Path;

    #[test]
    fn read_only_mount_must_originate_at_an_installed_app() {
        let home = Some(Path::new("/Users/player"));
        for path in [
            "/Applications/Tavern-Born.app",
            "/Users/player/Applications/Tavern-Born.app",
        ] {
            assert!(is_installed_app_path(Path::new(path), home), "{path}");
        }
        for path in [
            "/Applications/.tavern-born-upgrade-ac576f16-b6d5-4a1e-97d6-794401164f33/Tavern-Born.app",
            "/Users/player/Applications/.tavern-born-upgrade-ac576f16-b6d5-4a1e-97d6-794401164f33/Tavern-Born.app",
            "/Volumes/Tavern Born Installer/Tavern-Born.app",
            "/Users/another-player/Applications/Tavern-Born.app",
        ] {
            assert!(!is_installed_app_path(Path::new(path), home), "{path}");
        }
    }
}
