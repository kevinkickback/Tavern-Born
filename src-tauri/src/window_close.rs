use std::sync::Mutex;

use tauri::{ipc::Channel, State, WebviewWindow, WindowEvent};
use uuid::Uuid;

const CLOSE_UNAVAILABLE: &str = "The window could not close. Try closing it again.";

#[derive(Default)]
pub struct WindowClose(Mutex<CloseRequest>);

#[derive(Default)]
struct CloseRequest {
    listener: Option<Channel<String>>,
    pending: Option<Uuid>,
    closing: bool,
    installing_update: bool,
}

pub(crate) struct UpdateInstallGuard<'a> {
    window: &'a WindowClose,
}

impl Drop for UpdateInstallGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut request) = self.window.0.lock() {
            request.installing_update = false;
        }
    }
}

impl CloseRequest {
    fn blocks_close(&self) -> bool {
        self.closing || self.installing_update
    }
}

impl WindowClose {
    pub fn reset(&self) {
        if let Ok(mut request) = self.0.lock() {
            if !request.blocks_close() {
                *request = CloseRequest::default();
            }
        }
    }

    pub fn handle(&self, event: &WindowEvent) {
        let WindowEvent::CloseRequested { api, .. } = event else {
            return;
        };
        let Ok(mut request) = self.0.lock() else {
            api.prevent_close();
            return;
        };
        if request.blocks_close() {
            api.prevent_close();
            return;
        }
        if request.listener.is_none() {
            return;
        }
        api.prevent_close();
        let id = *request.pending.get_or_insert_with(Uuid::new_v4);
        if let Some(listener) = &request.listener {
            let _ = listener.send(id.to_string());
        }
    }

    pub(crate) fn hold_for_update(&self) -> Result<UpdateInstallGuard<'_>, &'static str> {
        let mut request = self.0.lock().map_err(|_| CLOSE_UNAVAILABLE)?;
        if request.blocks_close() || request.pending.is_some() {
            return Err("Finish closing or cancel the close request before installing the update.");
        }
        request.installing_update = true;
        Ok(UpdateInstallGuard { window: self })
    }
}

#[tauri::command]
pub fn watch_window_close(
    state: State<'_, WindowClose>,
    listener: Channel<String>,
) -> Result<(), &'static str> {
    let mut request = state.0.lock().map_err(|_| CLOSE_UNAVAILABLE)?;
    if request.blocks_close() || request.listener.is_some() {
        return Err("The window close handler is already active.");
    }
    request.listener = Some(listener);
    Ok(())
}

#[tauri::command]
pub fn resolve_window_close(
    window: WebviewWindow,
    state: State<'_, WindowClose>,
    id: String,
    approved: bool,
) -> Result<(), &'static str> {
    let mut request = state.0.lock().map_err(|_| CLOSE_UNAVAILABLE)?;
    let id = Uuid::parse_str(&id).map_err(|_| CLOSE_UNAVAILABLE)?;
    if request.pending != Some(id) || request.blocks_close() {
        return Err("This close request expired. Close the window again.");
    }
    if approved {
        // A matching approval commits the close. A replacement page cannot arm its editor.
        request.closing = true;
        if window.destroy().is_err() {
            request.closing = false;
            return Err(CLOSE_UNAVAILABLE);
        }
    }
    request.pending = None;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_native_close_and_reset_during_install_and_releases_afterward() {
        let close = WindowClose::default();
        let installation = close.hold_for_update().unwrap();
        assert!(close.0.lock().unwrap().blocks_close());
        close.reset();
        assert!(close.0.lock().unwrap().blocks_close());
        assert!(close.hold_for_update().is_err());
        drop(installation);
        assert!(!close.0.lock().unwrap().blocks_close());
        close.0.lock().unwrap().pending = Some(Uuid::new_v4());
        assert!(close.hold_for_update().is_err());
    }
}
