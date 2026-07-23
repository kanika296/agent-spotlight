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
        .invoke_handler(tauri::generate_handler![list_tools, call_tool, capture_screen_area, simulate_capture_and_paste])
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
