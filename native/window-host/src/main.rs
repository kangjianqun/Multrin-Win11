use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
use std::sync::{mpsc::{sync_channel, Receiver, SyncSender}, OnceLock};
mod layout;
mod cursor;
use layout::Sizing;

const VERSION: u8 = 1;
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Identity { id: String, process_id: u32, stamp: String }
#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Bounds { x: i32, y: i32, width: i32, height: i32 }
#[derive(Clone,Copy,Deserialize)]
#[serde(deny_unknown_fields)]
struct DragRegion{right:i32,top:i32,width:i32,height:i32}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Recovery { executable: String, script: String, module: String, manifest: String }
#[derive(Deserialize)]
struct Request { version: u8, session: String, seq: u64, #[serde(flatten)] command: Command }
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case", deny_unknown_fields)]
enum Command {
    Hello { parent: Identity, recovery: Recovery, bounds: Bounds, token: u32, title: String, icon: String },
    View { identity: Identity },
    CreateSurface { token: u32, root: Identity, toolbar: u32, sizing: Sizing },
    DestroySurface { surface: String, token: u32 },
    SelectSurface { surface: Option<String>, token: u32 },
    CursorRefreshed { surface:String, token:u32, request:u32, accepted:bool },
    DragRegion { region: DragRegion },
    Bounds { bounds: Bounds },
    Title { title: String }, Icon { path: String },
    Control { operation: Control }, State, Close,
}
#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Control { Show, Hide, Focus, Minimize, Maximize, Restore, Unmaximize }

static OUTPUT: OnceLock<SyncSender<Value>> = OnceLock::new();
fn output(value: Value) { if let Some(sender) = OUTPUT.get() { let _ = sender.try_send(value); } }
fn writer() {
    let (tx, rx) = sync_channel(512); let _ = OUTPUT.set(tx);
    std::thread::spawn(move || for value in rx {
        let mut stdout = io::stdout().lock();
        // A broken pipe must not terminate the process that still owns apps.
        let _ = writeln!(stdout, "{value}"); let _ = stdout.flush();
    });
}
fn read_requests(sender: SyncSender<Option<Request>>, wake: impl Fn() + Send + 'static) {
    std::thread::spawn(move || {
        let mut reader = io::stdin().lock();
        loop {
            let mut bytes = Vec::new();
            let read = std::io::Read::take(&mut reader, 65537).read_until(b'\n', &mut bytes);
            if matches!(read, Ok(0) | Err(_)) || bytes.len() > 65536 { break; }
            match serde_json::from_slice::<Request>(&bytes) {
                Ok(value) => { if sender.send(Some(value)).is_err() { return; } wake(); }
                Err(_) => output(json!({"version":VERSION,"error":"invalid-request"})),
            }
        }
        let _ = sender.send(None); wake();
    });
}
fn main() {
    writer();
    #[cfg(windows)] win::run();
    #[cfg(not(windows))] { eprintln!("Windows only"); std::process::exit(1); }
}

#[cfg(windows)]
mod win;

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn identities_preserve_pointer_width() {
        let id: Identity = serde_json::from_value(json!({"id":"18446744073709551615","process_id":1,"stamp":"2"})).unwrap();
        assert_eq!(id.id.parse::<u64>().unwrap(), u64::MAX);
        assert!(serde_json::from_value::<Identity>(json!({"id":5,"process_id":1,"stamp":"2"})).is_err());
    }
    #[test] fn destructive_commands_are_not_supported() {
        for kind in ["kill", "force-close", "destroy-window", "set-parent"] {
            assert!(serde_json::from_value::<Request>(json!({"version":1,"session":"s","seq":1,"type":kind})).is_err());
        }
    }
    #[test] fn close_and_surface_commands_are_scoped() {
        assert!(serde_json::from_value::<Request>(json!({"version":1,"session":"s","seq":1,"type":"close"})).is_ok());
        assert!(serde_json::from_value::<Request>(json!({"version":1,"session":"s","seq":2,"type":"destroy-surface","surface":"100","token":42})).is_ok());
        assert!(serde_json::from_value::<Request>(json!({"version":1,"session":"s","seq":3,"type":"destroy-surface","surface":"100"})).is_err());
        assert!(serde_json::from_value::<Request>(json!({"version":1,"session":"s","seq":4,"type":"select-surface","surface":null,"token":0})).is_ok());
        assert!(serde_json::from_value::<Request>(json!({"version":1,"session":"s","seq":5,"type":"select-surface","surface":"100"})).is_err());
    }
    #[test] fn cursor_completion_requires_the_original_surface_and_request_identity() {
        let frame=json!({"version":1,"session":"s","seq":1,"type":"cursor-refreshed","surface":"100","token":42,"request":7,"accepted":false});
        assert!(serde_json::from_value::<Request>(frame.clone()).is_ok());
        for field in ["surface","token","request","accepted"] {
            let mut missing=frame.clone();missing.as_object_mut().unwrap().remove(field);
            assert!(serde_json::from_value::<Request>(missing).is_err());
        }
    }
}
