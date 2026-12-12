use tauri::{ipc::Response, WebviewWindow};

include!(concat!(env!("OUT_DIR"), "/included_srd.rs"));

fn require_main_window(window: &WebviewWindow) -> Result<(), &'static str> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Included SRD reads are restricted to the main window.")
    }
}

#[tauri::command]
pub fn included_srd_manifest(window: WebviewWindow) -> Result<Response, &'static str> {
    require_main_window(&window)?;
    Ok(Response::new(MANIFEST.to_vec()))
}

#[tauri::command]
pub fn read_included_srd(window: WebviewWindow, path: &str) -> Result<Response, &'static str> {
    require_main_window(&window)?;
    let stem = path
        .strip_suffix(".json")
        .ok_or("Invalid Included SRD resource key.")?;
    if stem.split('/').any(|segment| {
        segment.is_empty()
            || !segment
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
    }) {
        return Err("Invalid Included SRD resource key.");
    }
    let bytes = resource(path).ok_or("ENOENT: Resource is outside the Included SRD inventory.")?;
    Ok(Response::new(bytes.to_vec()))
}
