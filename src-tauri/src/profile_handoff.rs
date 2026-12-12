use std::{
    io::{self, IsTerminal, Read, Write},
    mem,
    sync::{mpsc, Mutex},
    thread,
    time::Duration,
};

use sha2::{Digest, Sha256};
use tauri::{ipc::Response, State, WebviewWindow};

const RECEIVE_FLAG: &str = "--receive-electron-profile";
// Keep this frame limit in step with the existing library backup/import limit.
const MAX_PAYLOAD_BYTES: u32 = 250 * 1024 * 1024;
const RECEIVE_TIMEOUT: Duration = Duration::from_secs(30);

enum Handoff {
    Idle,
    Unread(Vec<u8>),
    AwaitingReceipt([u8; 32]),
    Failed(&'static str),
}

pub struct ProfileHandoff(Mutex<Handoff>);

impl ProfileHandoff {
    pub fn from_launch() -> Self {
        let requested = std::env::args_os().skip(1).any(|arg| arg == RECEIVE_FLAG);
        let handoff = if !requested {
            Handoff::Idle
        } else if tauri::is_dev() {
            Handoff::Failed("A character transfer requires the embedded Tauri app.")
        } else {
            let (send, receive) = mpsc::sync_channel(1);
            thread::spawn(move || {
                let stdin = io::stdin();
                let result = if stdin.is_terminal() {
                    Err("The character transfer requires a redirected input stream.")
                } else {
                    read_frame(stdin.lock())
                };
                let _ = send.send(result);
            });
            match receive.recv_timeout(RECEIVE_TIMEOUT) {
                Ok(Ok(bytes)) => Handoff::Unread(bytes),
                Ok(Err(message)) => Handoff::Failed(message),
                Err(_) => Handoff::Failed("The character transfer did not arrive in time."),
            }
        };
        Self(Mutex::new(handoff))
    }
}

fn read_frame(mut input: impl Read) -> Result<Vec<u8>, &'static str> {
    // One frame: a big-endian u32 byte count followed by that many UTF-8 bytes.
    let mut header = [0; 4];
    input
        .read_exact(&mut header)
        .map_err(|_| "The character transfer header is missing or incomplete.")?;
    let size = u32::from_be_bytes(header);
    if size == 0 || size > MAX_PAYLOAD_BYTES {
        return Err("The character transfer has an invalid size.");
    }

    let mut bytes = Vec::new();
    input
        .take(u64::from(size))
        .read_to_end(&mut bytes)
        .map_err(|_| "The character transfer could not be read.")?;
    if bytes.len() != size as usize {
        return Err("The character transfer was interrupted.");
    }
    Ok(bytes)
}

#[tauri::command]
pub fn read_profile_handoff(
    window: WebviewWindow,
    state: State<'_, ProfileHandoff>,
) -> Result<Response, &'static str> {
    if window.label() != "main" {
        return Err("The character transfer is restricted to the main window.");
    }
    let mut handoff = state
        .0
        .lock()
        .map_err(|_| "The character transfer is unavailable.")?;
    match &mut *handoff {
        Handoff::Idle => Ok(Response::new(Vec::new())),
        Handoff::Unread(bytes) => {
            let delivered = mem::take(bytes);
            *handoff = Handoff::AwaitingReceipt(Sha256::digest(&delivered).into());
            Ok(Response::new(delivered))
        }
        Handoff::AwaitingReceipt(_) => Err("Restart the app from Electron to retry the transfer."),
        Handoff::Failed(message) => Err(*message),
    }
}

#[tauri::command]
pub fn finish_profile_handoff(
    window: WebviewWindow,
    state: State<'_, ProfileHandoff>,
    transfer_id: &str,
) -> Result<(), &'static str> {
    if window.label() != "main" {
        return Err("The character transfer is restricted to the main window.");
    }
    let mut handoff = state
        .0
        .lock()
        .map_err(|_| "The character transfer is unavailable.")?;
    let Handoff::AwaitingReceipt(digest) = &*handoff else {
        return Err("There is no character transfer awaiting confirmation.");
    };
    if transfer_id.len() != 36
        || !transfer_id
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
    {
        return Err("The character transfer ID is invalid.");
    }

    let digest: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    let mut stdout = io::stdout().lock();
    writeln!(stdout, "TAVERN_BORN_HANDOFF_V1 {transfer_id} {digest}")
        .and_then(|_| stdout.flush())
        .map_err(|_| "The character transfer receipt could not be sent.")?;
    *handoff = Handoff::Idle;
    Ok(())
}
