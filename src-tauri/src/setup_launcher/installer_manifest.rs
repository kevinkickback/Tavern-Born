use super::invalid;
use crate::windows_paths::wide;
use std::{io, path::Path, ptr::null_mut};
use windows_sys::Win32::{
    Foundation::{FreeLibrary, HMODULE},
    System::LibraryLoader::{
        FindResourceW, LoadLibraryExW, LoadResource, LockResource, SizeofResource,
        LOAD_LIBRARY_AS_DATAFILE, LOAD_LIBRARY_AS_IMAGE_RESOURCE,
    },
    UI::WindowsAndMessaging::RT_MANIFEST,
};

struct ManifestImage(HMODULE);

impl Drop for ManifestImage {
    fn drop(&mut self) {
        unsafe { FreeLibrary(self.0) };
    }
}

pub(super) fn require_per_user_installer(path: &Path) -> io::Result<()> {
    // Inspect the RT_MANIFEST resource without executing the image or loading its imports.
    const PROCESS_MANIFEST: *const u16 = 1usize as *const u16;
    let filename = wide(path);
    let image = unsafe {
        LoadLibraryExW(
            filename.as_ptr(),
            null_mut(),
            LOAD_LIBRARY_AS_DATAFILE | LOAD_LIBRARY_AS_IMAGE_RESOURCE,
        )
    };
    if image.is_null() {
        return Err(io::Error::last_os_error());
    }
    let image = ManifestImage(image);
    let resource = unsafe { FindResourceW(image.0, PROCESS_MANIFEST, RT_MANIFEST) };
    if resource.is_null() {
        return Err(invalid());
    }
    let length = unsafe { SizeofResource(image.0, resource) } as usize;
    if !(1..=32_768).contains(&length) {
        return Err(invalid());
    }
    let data = unsafe { LoadResource(image.0, resource) };
    if data.is_null() {
        return Err(invalid());
    }
    let address = unsafe { LockResource(data) };
    if address.is_null() {
        return Err(invalid());
    }
    let bytes = unsafe { std::slice::from_raw_parts(address.cast::<u8>(), length) };
    let xml = std::str::from_utf8(bytes).map_err(|_| invalid())?;
    let mut levels = xml.match_indices("<requestedExecutionLevel ");
    let Some((start, _)) = levels.next() else {
        return Err(invalid());
    };
    let level = xml[start..].split_once('>').ok_or_else(invalid)?.0;
    if levels.next().is_some()
        || !level.contains(" level=\"asInvoker\"")
        || !level.contains(" uiAccess=\"false\"")
    {
        return Err(invalid());
    }
    Ok(())
}
