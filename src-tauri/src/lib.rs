use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::env;
use base64::Engine;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{Manager, State};
#[cfg(target_os = "macos")]
use window_vibrancy::{apply_vibrancy, NSVisualEffectMaterial};

// --- MCP and JSON-RPC Structures ---

#[derive(Serialize, Debug)]
struct JsonRpcRequest<'a> {
    jsonrpc: &'a str,
    id: u64,
    method: &'a str,
    params: Value,
}

#[derive(Deserialize, Debug)]
#[allow(dead_code)]
struct JsonRpcResponse {
    // id: u64,
    result: Option<Value>,
    error: Option<Value>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Tool {
    pub name: String,
    pub description: String,
    #[serde(rename = "inputSchema")]
    pub input_schema: Option<Value>,
    pub server_name: Option<String>, // Add server name to track which server provides this tool
}

#[derive(Deserialize, Debug)]
struct ListToolsResult {
    tools: Vec<Tool>,
}

#[derive(Deserialize, Debug)]
struct InitializeResult {
    // We don't need to inspect the result for now
}

// --- Tauri State ---

struct McpClient {
    process: Child,
    tools: Vec<Tool>,
}

struct AppState {
    mcp_clients: Arc<Mutex<HashMap<String, McpClient>>>,
}

impl AppState {
    fn new() -> Self {
        Self {
            mcp_clients: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

// --- MCP Server Configuration ---

#[derive(Deserialize, Clone)]
struct McpServerConfig {
    command: String,
    args: Vec<String>,
    env: Option<HashMap<String, String>>,
}

#[derive(Deserialize, Clone)]
struct McpServersConfig {
    #[serde(rename = "mcpServers")]
    mcp_servers: HashMap<String, McpServerConfig>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ScreenCaptureResult {
    data_url: String,
    label: String,
}

fn temp_capture_path() -> PathBuf {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    env::temp_dir().join(format!("agent-spotlight-capture-{}.png", timestamp))
}

fn png_to_data_url(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|error| format!("Failed to read capture: {}", error))?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:image/png;base64,{}", encoded))
}

fn run_capture_command(program: &str, args: &[&str], output_path: &Path) -> Result<bool, String> {
    let status = match Command::new(program).args(args).status() {
        Ok(status) => status,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(format!("Failed to launch {}: {}", program, error)),
    };

    if !status.success() {
        return Err(format!("{} exited before a screen area was captured", program));
    }

    if !output_path.exists() {
        return Err(format!("{} did not produce a capture image", program));
    }

    Ok(true)
}

#[cfg(target_os = "linux")]
fn capture_screen_area_linux(output_path: &Path) -> Result<String, String> {
    let output_str = output_path
        .to_str()
        .ok_or_else(|| "Capture path is not valid UTF-8".to_string())?;

    let attempts = [
        ("gnome-screenshot", vec!["-a", "-f", output_str], "GNOME Screenshot"),
        ("spectacle", vec!["-r", "-b", "-n", "-o", output_str], "Spectacle"),
        ("scrot", vec!["-s", output_str], "scrot"),
        ("maim", vec!["-s", output_str], "maim"),
    ];

    for (program, args, label) in attempts {
        match run_capture_command(program, &args, output_path) {
            Ok(true) => return Ok(label.to_string()),
            Ok(false) => continue,
            Err(error) => {
                if output_path.exists() {
                    let _ = fs::remove_file(output_path);
                }
                return Err(error);
            }
        }
    }

    match Command::new("slurp").output() {
        Ok(region_output) if region_output.status.success() => {
            let region = String::from_utf8_lossy(&region_output.stdout).trim().to_string();
            if region.is_empty() {
                return Err("No screen area was selected".to_string());
            }

            match Command::new("grim")
                .args(["-g", region.as_str(), output_str])
                .status()
            {
                Ok(status) if status.success() && output_path.exists() => {
                    return Ok("grim/slurp".to_string())
                }
                Ok(_) => return Err("grim did not produce a capture image".to_string()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(format!("Failed to launch grim: {}", error)),
            }
        }
        Ok(_) => {
            return Err("No screen area was selected".to_string());
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("Failed to launch slurp: {}", error)),
    }

    Err(
        "No supported Linux capture tool is installed. Install gnome-screenshot, spectacle, scrot, maim, or grim+slurp."
            .to_string(),
    )
}

#[cfg(not(target_os = "linux"))]
fn capture_screen_area_linux(_output_path: &Path) -> Result<String, String> {
    Err("Native screen-area capture is currently implemented only for Linux in this build".to_string())
}

#[cfg(target_os = "macos")]
fn capture_full_screen_macos(output_path: &Path) -> Result<String, String> {
    let output_str = output_path
        .to_str()
        .ok_or_else(|| "Capture path is not valid UTF-8".to_string())?;

    // -x: no camera sound / no UI. Captures the whole screen (all displays).
    let status = Command::new("/usr/sbin/screencapture")
        .args(["-x", output_str])
        .status()
        .map_err(|error| format!("Failed to launch screencapture: {}", error))?;

    if !status.success() {
        return Err("screencapture exited before producing an image".to_string());
    }

    if !output_path.exists() {
        return Err("screencapture did not produce a capture image".to_string());
    }

    Ok("screencapture".to_string())
}

#[cfg(target_os = "linux")]
fn capture_full_screen_linux(output_path: &Path) -> Result<String, String> {
    let output_str = output_path
        .to_str()
        .ok_or_else(|| "Capture path is not valid UTF-8".to_string())?;

    let attempts = [
        ("gnome-screenshot", vec!["-f", output_str], "GNOME Screenshot"),
        ("spectacle", vec!["-b", "-n", "-o", output_str], "Spectacle"),
        ("scrot", vec![output_str], "scrot"),
        ("maim", vec![output_str], "maim"),
    ];

    for (program, args, label) in attempts {
        match run_capture_command(program, &args, output_path) {
            Ok(true) => return Ok(label.to_string()),
            Ok(false) => continue,
            Err(error) => {
                if output_path.exists() {
                    let _ = fs::remove_file(output_path);
                }
                return Err(error);
            }
        }
    }

    Err("No supported Linux capture tool is installed. Install gnome-screenshot, spectacle, scrot, or maim.".to_string())
}

fn capture_full_screen_platform(output_path: &Path) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        return capture_full_screen_macos(output_path);
    }

    #[cfg(target_os = "linux")]
    {
        return capture_full_screen_linux(output_path);
    }

    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        return Err("Full-screen capture is not implemented for this platform yet".to_string());
    }
}

// --- Tauri Commands ---

#[tauri::command]
fn list_tools(state: State<AppState>) -> Vec<Tool> {
    let clients = state.mcp_clients.lock().unwrap();
    let mut all_tools = Vec::new();
    
    for (server_name, client) in clients.iter() {
        for mut tool in client.tools.clone() {
            tool.server_name = Some(server_name.clone());
            all_tools.push(tool);
        }
    }
    
    all_tools
}

// This is a simplified placeholder. A real implementation needs robust request/response matching.
#[tauri::command]
async fn call_tool(
    server_name: String,
    tool_name: String,
    args: Value,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let mut clients = state.mcp_clients.lock().unwrap();
    if let Some(client) = clients.get_mut(&server_name) {
        let stdin = client.process.stdin.as_mut().unwrap();
        let request = JsonRpcRequest {
            jsonrpc: "2.0",
            id: 2, // Needs proper ID management
            method: "tools/call",
            params: serde_json::json!({
                "name": tool_name,
                "arguments": args
            }),
        };
        let request_payload = serde_json::to_string(&request).unwrap() + "\n";
        stdin.write_all(request_payload.as_bytes()).unwrap();

        // Simplified response reading. A real implementation needs a dedicated reader task.
        let mut reader = BufReader::new(client.process.stdout.as_mut().unwrap());
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        let response: JsonRpcResponse = serde_json::from_str(&line).unwrap();
        
        Ok(response.result.unwrap_or_default())

    } else {
        Err(format!("Server '{}' not found", server_name))
    }
}

#[tauri::command]
fn capture_screen_area(app_handle: tauri::AppHandle) -> Result<ScreenCaptureResult, String> {
    let window = app_handle.get_webview_window("main");

    if let Some(window) = &window {
        let _ = window.hide();
    }

    thread::sleep(Duration::from_millis(180));

    let output_path = temp_capture_path();
    let capture_result = capture_screen_area_linux(&output_path);

    if let Some(window) = &window {
        let _ = window.show();
        let _ = window.set_focus();
    }

    let label = capture_result?;
    let data_url = png_to_data_url(&output_path)?;
    let _ = fs::remove_file(&output_path);

    Ok(ScreenCaptureResult { data_url, label })
}

// On macOS we don't need to hide/show the app window at all: CGWindowListCreateImage
// can composite only the on-screen windows *below* a given window, which lets us
// capture exactly what's behind Agent Spotlight without ever touching its
// visibility. This sidesteps the hide/show race entirely (no Accessibility
// permission needed either - only Screen Recording, the same permission
// `screencapture` already requires).
#[cfg(target_os = "macos")]
mod cg_window_capture {
    use super::{png_to_data_url, temp_capture_path, ScreenCaptureResult};
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use std::ffi::{c_void, CString};
    use std::fs;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGSize {
        width: f64,
        height: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGRect {
        origin: CGPoint,
        size: CGSize,
    }

    type CGWindowId = u32;
    type CGImageRef = *mut c_void;
    type CfStringRef = *mut c_void;
    type CfUrlRef = *mut c_void;
    type CfDictionaryRef = *mut c_void;
    type CgImageDestinationRef = *mut c_void;

    // See CGWindow.h: kCGWindowListOptionOnScreenBelowWindow = (1 << 2).
    const K_CG_WINDOW_LIST_OPTION_ON_SCREEN_BELOW_WINDOW: u32 = 1 << 2;
    // See CGWindow.h: kCGWindowImageBestResolution = (1 << 3).
    const K_CG_WINDOW_IMAGE_BEST_RESOLUTION: u32 = 1 << 3;
    const K_CF_STRING_ENCODING_UTF8: u32 = 0x08000100;

    #[link(name = "objc", kind = "dylib")]
    extern "C" {
        fn objc_msgSend(receiver: *mut c_void, selector: *mut c_void) -> *mut c_void;
        fn sel_registerName(name: *const i8) -> *mut c_void;
    }

    extern "C" {
        fn CGWindowListCreateImage(
            screen_bounds: CGRect,
            list_option: u32,
            window_id: CGWindowId,
            image_option: u32,
        ) -> CGImageRef;

        static CGRectInfinite: CGRect;

        fn CGImageRelease(image: CGImageRef);
        fn CFRelease(cf: *mut c_void);

        fn CFStringCreateWithCString(
            alloc: *mut c_void,
            c_str: *const i8,
            encoding: u32,
        ) -> CfStringRef;

        fn CFURLCreateFromFileSystemRepresentation(
            allocator: *mut c_void,
            buffer: *const u8,
            buf_len: isize,
            is_directory: bool,
        ) -> CfUrlRef;

        fn CGImageDestinationCreateWithURL(
            url: CfUrlRef,
            image_type: CfStringRef,
            count: usize,
            options: CfDictionaryRef,
        ) -> CgImageDestinationRef;

        fn CGImageDestinationAddImage(
            destination: CgImageDestinationRef,
            image: CGImageRef,
            properties: CfDictionaryRef,
        );

        fn CGImageDestinationFinalize(destination: CgImageDestinationRef) -> bool;
    }

    // windowNumber() is a simple property getter; reading it directly (without
    // hopping to the main thread) matches how other screenshot tooling reads it.
    unsafe fn window_number_for_ns_view(ns_view: *mut c_void) -> Result<u32, String> {
        let window_sel = sel_registerName(b"window\0".as_ptr() as *const i8);
        let ns_window = objc_msgSend(ns_view, window_sel);
        if ns_window.is_null() {
            return Err("Could not resolve the native window from the webview".to_string());
        }

        let number_sel = sel_registerName(b"windowNumber\0".as_ptr() as *const i8);
        // windowNumber returns NSInteger, not a pointer, so re-type objc_msgSend's
        // signature for this call - it's the same underlying C function.
        let typed_msg_send: extern "C" fn(*mut c_void, *mut c_void) -> isize =
            std::mem::transmute(objc_msgSend as unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void);
        let number = typed_msg_send(ns_window, number_sel);

        Ok(number as u32)
    }

    fn get_window_id(window: &tauri::WebviewWindow) -> Result<u32, String> {
        let handle = window
            .window_handle()
            .map_err(|error| format!("Failed to get the native window handle: {}", error))?;

        match handle.as_raw() {
            RawWindowHandle::AppKit(appkit_handle) => {
                let ns_view = appkit_handle.ns_view.as_ptr();
                unsafe { window_number_for_ns_view(ns_view) }
            }
            _ => Err("Unexpected window handle type on macOS".to_string()),
        }
    }

    pub fn capture_below_window(window: &tauri::WebviewWindow) -> Result<ScreenCaptureResult, String> {
        let window_id = get_window_id(window)?;

        let image = unsafe {
            CGWindowListCreateImage(
                CGRectInfinite,
                K_CG_WINDOW_LIST_OPTION_ON_SCREEN_BELOW_WINDOW,
                window_id,
                K_CG_WINDOW_IMAGE_BEST_RESOLUTION,
            )
        };

        if image.is_null() {
            return Err(
                "Failed to capture the screen. Make sure this app has Screen Recording permission in System Settings > Privacy & Security > Screen Recording."
                    .to_string(),
            );
        }

        let output_path = temp_capture_path();
        let output_str = output_path
            .to_str()
            .ok_or_else(|| "Capture path is not valid UTF-8".to_string())?;

        let finalized = unsafe {
            let path_cstring = CString::new(output_str)
                .map_err(|_| "Capture path contains an invalid null byte".to_string())?;
            let url = CFURLCreateFromFileSystemRepresentation(
                std::ptr::null_mut(),
                path_cstring.as_ptr() as *const u8,
                path_cstring.as_bytes().len() as isize,
                false,
            );
            if url.is_null() {
                CGImageRelease(image);
                return Err("Failed to create a destination URL for the capture".to_string());
            }

            let png_uti = CFStringCreateWithCString(
                std::ptr::null_mut(),
                b"public.png\0".as_ptr() as *const i8,
                K_CF_STRING_ENCODING_UTF8,
            );

            let destination = CGImageDestinationCreateWithURL(url, png_uti, 1, std::ptr::null_mut());
            CFRelease(url);
            CFRelease(png_uti);

            if destination.is_null() {
                CGImageRelease(image);
                return Err("Failed to create an image destination for the capture".to_string());
            }

            CGImageDestinationAddImage(destination, image, std::ptr::null_mut());
            let finalized = CGImageDestinationFinalize(destination);
            CFRelease(destination);
            CGImageRelease(image);
            finalized
        };

        if !finalized {
            return Err("Failed to write the captured image to disk".to_string());
        }

        let data_url = png_to_data_url(&output_path)?;
        let _ = fs::remove_file(&output_path);

        Ok(ScreenCaptureResult {
            data_url,
            label: "CGWindowListCreateImage".to_string(),
        })
    }
}

// The app's main show/hide feature already works reliably via the global
// `CmdOrCtrl+\`` shortcut registered in `run()` below (see the
// `tauri_plugin_global_shortcut` handler). Rather than hiding/showing the
// window ourselves with custom logic, we simulate that exact keypress so a
// screen capture hides/restores the app through the very same, already-proven
// toggle path used everywhere else in the app. This is only used as a
// fallback on non-macOS platforms - see `cg_window_capture` for macOS.
#[cfg(target_os = "macos")]
fn toggle_app_visibility() -> Result<(), String> {
    // Key code 50 is the physical `/~ key on ANSI keyboards, the same key
    // bound to the registered "CmdOrCtrl+`" global shortcut.
    let script = r#"tell application "System Events" to key code 50 using {command down}"#;

    let status = Command::new("osascript")
        .args(["-e", script])
        .status()
        .map_err(|error| format!("Failed to launch osascript: {}", error))?;

    if !status.success() {
        return Err(
            "Failed to simulate Cmd+` to hide/show the app. Grant this app Accessibility permission in System Settings > Privacy & Security > Accessibility, then try again."
                .to_string(),
        );
    }

    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn toggle_app_visibility() -> Result<(), String> {
    Err("Simulating the Cmd+` toggle is only implemented on macOS".to_string())
}

// On macOS, captures everything below the app window directly (no hide/show
// needed at all). On other platforms, falls back to toggling the app out of
// view via the same Cmd+` shortcut used by the main show/hide feature.
#[tauri::command]
fn capture_full_screen(app_handle: tauri::AppHandle) -> Result<ScreenCaptureResult, String> {
    #[cfg(target_os = "macos")]
    {
        let window = app_handle
            .get_webview_window("main")
            .ok_or_else(|| "Main window not found".to_string())?;
        return cg_window_capture::capture_below_window(&window);
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = &app_handle;
        toggle_app_visibility()?;

        // Give the toggle time to actually hide the window before capturing.
        thread::sleep(Duration::from_millis(400));

        let output_path = temp_capture_path();
        let capture_result = capture_full_screen_platform(&output_path);

        // Toggle again to bring the app back.
        let _ = toggle_app_visibility();

        let label = capture_result?;
        let data_url = png_to_data_url(&output_path)?;
        let _ = fs::remove_file(&output_path);

        Ok(ScreenCaptureResult { data_url, label })
    }
}

#[cfg(target_os = "linux")]
fn is_wayland_session() -> bool {
    env::var("WAYLAND_DISPLAY").is_ok()
        || env::var("XDG_SESSION_TYPE")
            .map(|value| value.eq_ignore_ascii_case("wayland"))
            .unwrap_or(false)
}

// Linux input-event-codes.h keycodes used to build ydotool "key" sequences,
// since ydotool (unlike xdotool) has no symbolic combo syntax such as "ctrl+v".
#[cfg(target_os = "linux")]
const KEY_LEFTCTRL: u32 = 29;
#[cfg(target_os = "linux")]
const KEY_LEFTSHIFT: u32 = 42;
#[cfg(target_os = "linux")]
const KEY_P: u32 = 25;
#[cfg(target_os = "linux")]
const KEY_V: u32 = 47;

#[cfg(target_os = "linux")]
fn simulate_key_combo_ydotool(keycodes: &[u32]) -> Result<(), String> {
    let mut sequence: Vec<String> = keycodes.iter().map(|code| format!("{}:1", code)).collect();
    sequence.extend(keycodes.iter().rev().map(|code| format!("{}:0", code)));

    let args: Vec<&str> = std::iter::once("key")
        .chain(sequence.iter().map(String::as_str))
        .collect();

    match Command::new("ydotool").args(&args).status() {
        Ok(status) if status.success() => Ok(()),
        Ok(status) => Err(format!(
            "ydotool exited with status {} while simulating the shortcut. Make sure the ydotoold daemon is running and this user can access it.",
            status
        )),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Err(
            "ydotool is required to simulate keyboard shortcuts on Wayland. Install it (e.g. sudo apt install ydotool), start the ydotoold daemon, and ensure this user has permission to use it."
                .to_string(),
        ),
        Err(error) => Err(format!("Failed to launch ydotool: {}", error)),
    }
}

#[cfg(target_os = "linux")]
fn simulate_key_combo_xdotool(key_combo: &str) -> Result<(), String> {
    match Command::new("xdotool")
        .args(["key", "--clearmodifiers", key_combo])
        .status()
    {
        Ok(status) if status.success() => Ok(()),
        Ok(status) => Err(format!(
            "xdotool exited with status {} while simulating {}",
            status, key_combo
        )),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Err(
            "xdotool is required to simulate keyboard shortcuts. Install it with your package manager (e.g. sudo apt install xdotool)."
                .to_string(),
        ),
        Err(error) => Err(format!("Failed to launch xdotool: {}", error)),
    }
}

#[cfg(target_os = "linux")]
fn simulate_capture_shortcut_linux() -> Result<(), String> {
    if is_wayland_session() {
        simulate_key_combo_ydotool(&[KEY_LEFTCTRL, KEY_LEFTSHIFT, KEY_P])
    } else {
        simulate_key_combo_xdotool("ctrl+shift+p")
    }
}

#[cfg(target_os = "linux")]
fn simulate_paste_shortcut_linux() -> Result<(), String> {
    if is_wayland_session() {
        simulate_key_combo_ydotool(&[KEY_LEFTCTRL, KEY_V])
    } else {
        simulate_key_combo_xdotool("ctrl+v")
    }
}

#[cfg(not(target_os = "linux"))]
fn simulate_capture_shortcut_linux() -> Result<(), String> {
    Err("Simulated keyboard shortcuts are currently implemented only for Linux in this build".to_string())
}

#[cfg(not(target_os = "linux"))]
fn simulate_paste_shortcut_linux() -> Result<(), String> {
    Err("Simulated keyboard shortcuts are currently implemented only for Linux in this build".to_string())
}

#[tauri::command]
fn simulate_capture_and_paste(app_handle: tauri::AppHandle) -> Result<(), String> {
    let window = app_handle.get_webview_window("main");

    if let Some(window) = &window {
        let _ = window.hide();
    }

    thread::sleep(Duration::from_millis(200));

    simulate_capture_shortcut_linux()?;

    thread::sleep(Duration::from_millis(2500));

    if let Some(window) = &window {
        let _ = window.show();
        let _ = window.set_focus();
    }

    thread::sleep(Duration::from_millis(200));

    simulate_paste_shortcut_linux()?;

    Ok(())
}

// --- Setup Logic ---

fn get_config_path(app_handle: &tauri::AppHandle) -> PathBuf {
    app_handle.path().app_config_dir().unwrap().join("mcp_servers.json")
}

async fn setup_mcp_servers(app_handle: &tauri::AppHandle) -> HashMap<String, McpClient> {
    let config_path = get_config_path(app_handle);
    if !config_path.exists() {
        log::info!("MCP config file not found at: {:?}", config_path);
        let resource_path = app_handle
            .path()
            .resolve("mcp_servers.json", tauri::path::BaseDirectory::Resource)
            .unwrap();
        fs::create_dir_all(config_path.parent().unwrap()).unwrap();
        fs::copy(resource_path, &config_path).unwrap();
        log::info!("Copied default MCP config to: {:?}", config_path);
    }

    let config_content = fs::read_to_string(config_path).expect("Failed to read MCP config file");
    let config: McpServersConfig =
        serde_json::from_str(&config_content).expect("Failed to parse MCP config file");

    let mut clients = HashMap::new();

    for (name, server_config) in config.mcp_servers {
        log::info!("Launching MCP server: {}", name);
        let mut command = Command::new(&server_config.command);
        command.args(&server_config.args);
        command.stdin(Stdio::piped());
        command.stdout(Stdio::piped());
        command.stderr(Stdio::piped());

        if let Some(env_vars) = &server_config.env {
            command.envs(env_vars);
        }

        if let Ok(mut child) = command.spawn() {
            log::info!("Successfully launched MCP server '{}'", name);

            let mut stdin = child.stdin.take().unwrap();
            let mut reader = BufReader::new(child.stdout.take().unwrap());

            // 1. Initialize
            let init_request = JsonRpcRequest {
                jsonrpc: "2.0",
                id: 0,
                method: "initialize",
                params: serde_json::json!({ "protocolVersion": "2025-06-18", "capabilities": {} }),
            };
            let payload = serde_json::to_string(&init_request).unwrap() + "\n";
            stdin.write_all(payload.as_bytes()).unwrap();

            let mut line = String::new();
            match reader.read_line(&mut line) {
                Ok(_) => {
                    if line.trim().is_empty() {
                        log::error!("Server '{}' returned empty response for initialize", name);
                        continue;
                    }
                    
                    match serde_json::from_str::<JsonRpcResponse>(&line) {
                        Ok(_init_response) => {
                            log::info!("Server '{}' initialized", name);
                        }
                        Err(e) => {
                            log::error!("Failed to parse initialize response from server '{}': {} (response: '{}')", name, e, line.trim());
                            continue;
                        }
                    }
                }
                Err(e) => {
                    log::error!("Failed to read initialize response from server '{}': {}", name, e);
                    continue;
                }
            }

            // 2. List Tools
            let list_tools_request = JsonRpcRequest {
                jsonrpc: "2.0",
                id: 1,
                method: "tools/list",
                params: serde_json::json!({}),
            };
            let payload = serde_json::to_string(&list_tools_request).unwrap() + "\n";
            stdin.write_all(payload.as_bytes()).unwrap();

            line.clear();
            match reader.read_line(&mut line) {
                Ok(_) => {
                    if line.trim().is_empty() {
                        log::error!("Server '{}' returned empty response for tools/list", name);
                        continue;
                    }
                    
                    match serde_json::from_str::<JsonRpcResponse>(&line) {
                        Ok(list_tools_response) => {
                            match list_tools_response.result {
                                Some(result) => {
                                    match serde_json::from_value::<ListToolsResult>(result) {
                                        Ok(list_tools_result) => {
                                            log::info!("Found {} tools for server '{}'", list_tools_result.tools.len(), name);
                                            
                                            child.stdin = Some(stdin);
                                            child.stdout = Some(reader.into_inner());

                                            clients.insert(
                                                name.clone(),
                                                McpClient {
                                                    process: child,
                                                    tools: list_tools_result.tools.into_iter().map(|mut tool| {
                                                        tool.server_name = Some(name.clone());
                                                        tool
                                                    }).collect(),
                                                },
                                            );
                                        }
                                        Err(e) => {
                                            log::error!("Failed to parse tools list result for server '{}': {}", name, e);
                                            continue;
                                        }
                                    }
                                }
                                None => {
                                    if let Some(error) = list_tools_response.error {
                                        log::error!("Server '{}' returned error for tools/list: {:?}", name, error);
                                    } else {
                                        log::error!("Server '{}' returned no result or error for tools/list", name);
                                    }
                                    continue;
                                }
                            }
                        }
                        Err(e) => {
                            log::error!("Failed to parse JSON response from server '{}': {} (response: '{}')", name, e, line.trim());
                            continue;
                        }
                    }
                }
                Err(e) => {
                    log::error!("Failed to read response from server '{}': {}", name, e);
                    continue;
                }
            }

        } else {
            log::error!("Failed to launch MCP server '{}'", name);
        }
    }
    clients
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let rt = tokio::runtime::Runtime::new().unwrap();
    let _enter = rt.enter();

    tauri::Builder::default()
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![list_tools, call_tool, capture_screen_area, capture_full_screen, simulate_capture_and_paste])
        .setup(|app| {
            let window = app.get_webview_window("main").unwrap();
            #[cfg(target_os = "macos")]
            apply_vibrancy(&window, NSVisualEffectMaterial::HudWindow, None, None)
                .expect("Unsupported platform! 'apply_vibrancy' is only supported on macOS");

            let window_ = window.clone();
            app.handle()
                .plugin(
                    tauri_plugin_global_shortcut::Builder::new()
                        .with_shortcuts(["CmdOrCtrl+`"])
                        .unwrap()
                        .with_handler(move |_app, _shortcut, event| {
                            if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                                if window_.is_visible().unwrap() {
                                    window_.hide().unwrap();
                                } else {
                                    window_.show().unwrap();
                                    window_.set_focus().unwrap();
                                }
                            }
                        })
                        .build(),
                )
                .unwrap();
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            let app_handle_clone = app.handle().clone();
            let app_state: State<AppState> = app.state();
            let clients_arc = app_state.mcp_clients.clone();

            // Run server setup in a separate thread
            std::thread::spawn(move || {
                let rt = tokio::runtime::Runtime::new().unwrap();
                rt.block_on(async {
                    let clients = setup_mcp_servers(&app_handle_clone).await;
                    *clients_arc.lock().unwrap() = clients;
                });
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
