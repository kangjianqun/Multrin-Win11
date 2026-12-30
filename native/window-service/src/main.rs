use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};

const VERSION: u8 = 1;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Identity { handle: String, pid: u32, stamp: String }
#[derive(Deserialize)]
struct Request {
    version: u8,
    session: String,
    seq: u64,
    #[serde(flatten)]
    command: Command,
}
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case", deny_unknown_fields)]
enum Command { Hello, Inspect { identity: Identity } }

fn output(value: &Value) {
    // stdout is the protocol only. One lock covers both event and reply frames.
    let mut stdout = io::stdout().lock();
    let _ = writeln!(stdout, "{value}");
    let _ = stdout.flush();
}

fn main() {
    #[cfg(windows)]
    {
        win::initialize_dpi();
        win::events();
    }
    let stdin = io::stdin();
    let mut reader = stdin.lock();
    let mut session = String::new();
    let mut sequence = 0;
    loop {
        let mut bytes = Vec::new();
        // Bound input allocation even when a caller forgets the newline.
        let read = std::io::Read::take(&mut reader, 65537).read_until(b'\n', &mut bytes);
        match read { Ok(0) | Err(_) => break, _ => {} }
        if bytes.len() > 65536 { break; }
        let request: Request = match serde_json::from_slice(&bytes) {
            Ok(value) => value,
            Err(_) => { output(&json!({"version":VERSION,"error":"invalid-request"})); continue; }
        };
        if request.version != VERSION || request.session.is_empty() || request.session.len() > 128 ||
            request.seq <= sequence || (!session.is_empty() && session != request.session) {
            output(&json!({"version":VERSION,"seq":request.seq,"session":request.session,"error":"invalid-session-or-sequence"}));
            continue;
        }
        if session.is_empty() && !matches!(request.command, Command::Hello) { break; }
        session.clone_from(&request.session);
        sequence = request.seq;
        let result = match request.command {
            Command::Hello => Ok(json!({"capabilities":["inspect","events"],"coordinates":"physical","mutations":false})),
            Command::Inspect { identity } => inspect(&identity),
        };
        match result {
            Ok(value) => output(&json!({"version":VERSION,"session":session,"seq":sequence,"result":value})),
            Err(error) => output(&json!({"version":VERSION,"session":session,"seq":sequence,"error":error})),
        }
    }
}

fn inspect(identity: &Identity) -> Result<Value, &'static str> {
    // Decimal strings preserve the full pointer width across JSON runtimes.
    let handle = identity.handle.parse::<usize>().map_err(|_| "invalid-handle")?;
    if handle == 0 || identity.pid == 0 || identity.stamp.is_empty() { return Err("invalid-identity"); }
    #[cfg(windows)]
    { win::inspect(handle, identity) }
    #[cfg(not(windows))]
    { Err("windows-only") }
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::sync::{mpsc::{sync_channel, SyncSender}, OnceLock};
    use windows_sys::Win32::{
        Foundation::{CloseHandle, FILETIME, HWND, RECT},
        System::Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
        UI::{Accessibility::{SetWinEventHook, HWINEVENTHOOK}, HiDpi::{GetDpiForWindow,
            SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2},
            WindowsAndMessaging::*},
    };
    static EVENTS: OnceLock<SyncSender<(u32, usize, u32, u32)>> = OnceLock::new();

    pub fn initialize_dpi() {
        unsafe {
            if SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) == 0 {
                eprintln!("Cannot establish physical-coordinate DPI context");
                std::process::exit(1);
            }
        }
    }

    unsafe extern "system" fn callback(_: HWINEVENTHOOK, event: u32, window: HWND,
        object: i32, child: i32, _: u32, time: u32) {
        if window.is_null() || object != 0 || child != 0 { return; }
        let mut pid = 0;
        GetWindowThreadProcessId(window, &mut pid);
        if let Some(sender) = EVENTS.get() { let _ = sender.try_send((event, window as usize, pid, time)); }
    }

    pub fn events() {
        let (sender, receiver) = sync_channel(256);
        let _ = EVENTS.set(sender);
        std::thread::spawn(move || for (event, handle, pid, time) in receiver {
            output(&json!({"version":VERSION,"event":event,"handle":handle.to_string(),"pid":pid,"time":time}));
        });
        std::thread::spawn(|| unsafe {
            let mut hooks = Vec::new();
            for event in [EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MOVESIZESTART, EVENT_SYSTEM_MOVESIZEEND,
                EVENT_OBJECT_DESTROY, EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_NAMECHANGE] {
                let hook = SetWinEventHook(event, event, std::ptr::null_mut(), Some(callback), 0, 0,
                    WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
                if !hook.is_null() { hooks.push(hook); }
            }
            output(&json!({"version":VERSION,"status":"hooks-ready","count":hooks.len()}));
            let mut message = std::mem::zeroed();
            while GetMessageW(&mut message, std::ptr::null_mut(), 0, 0) > 0 {
                TranslateMessage(&message); DispatchMessageW(&message);
            }
        });
    }

    pub fn inspect(handle: usize, identity: &Identity) -> Result<Value, &'static str> {
        unsafe {
            let window = handle as HWND;
            let mut pid = 0;
            if IsWindow(window) == 0 { return Err("window-gone"); }
            GetWindowThreadProcessId(window, &mut pid);
            if pid != identity.pid { return Err("identity-mismatch"); }
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() { return Err("process-access-denied"); }
            let mut created: FILETIME = std::mem::zeroed();
            let mut exited = created; let mut kernel = created; let mut user = created;
            let ok = GetProcessTimes(process, &mut created, &mut exited, &mut kernel, &mut user);
            CloseHandle(process);
            if ok == 0 { return Err("process-time-unavailable"); }
            let stamp = ((created.dwHighDateTime as u64) << 32 | created.dwLowDateTime as u64).to_string();
            if stamp != identity.stamp { return Err("identity-mismatch"); }
            let mut rect: RECT = std::mem::zeroed();
            if GetWindowRect(window, &mut rect) == 0 { return Err("bounds-unavailable"); }
            let mut title = [0u16; 2048];
            let length = GetWindowTextW(window, title.as_mut_ptr(), title.len() as i32).max(0) as usize;
            Ok(json!({"identity":{"handle":identity.handle,"pid":pid,"stamp":stamp},
                "bounds":{"x":rect.left,"y":rect.top,"width":rect.right-rect.left,"height":rect.bottom-rect.top},
                "title":String::from_utf16_lossy(&title[..length]),"visible":IsWindowVisible(window)!=0,
                "dpi":GetDpiForWindow(window),"owner":(GetWindow(window,GW_OWNER) as usize).to_string()}))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn valid_requests_are_accepted() {
        assert!(serde_json::from_value::<Request>(json!({"version":1,"session":"test","seq":1,"type":"hello"})).is_ok());
        assert!(serde_json::from_value::<Request>(json!({"version":1,"session":"test","seq":2,"type":"inspect",
            "identity":{"handle":"123","pid":456,"stamp":"789"}})).is_ok());
    }
    #[test] fn pointer_is_a_string() {
        assert!(inspect(&Identity {handle:"18446744073709551616".into(),pid:1,stamp:"1".into()}).is_err());
        assert!(inspect(&Identity {handle:"0".into(),pid:1,stamp:"1".into()}).is_err());
    }
    #[test] fn mutation_commands_are_not_accepted() {
        assert!(serde_json::from_value::<Request>(json!({"version":1,"session":"test","seq":1,"type":"hide","identity":{}})).is_err());
    }
}
