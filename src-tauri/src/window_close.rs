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
}

impl WindowClose {
    pub fn reset(&self) {
        if let Ok(mut request) = self.0.lock() {
            if !request.closing {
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
        if request.closing {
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
}

#[tauri::command]
pub fn watch_window_close(
    state: State<'_, WindowClose>,
    listener: Channel<String>,
) -> Result<(), &'static str> {
    let mut request = state.0.lock().map_err(|_| CLOSE_UNAVAILABLE)?;
    if request.closing || request.listener.is_some() {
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
    if request.pending != Some(id) || request.closing {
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
