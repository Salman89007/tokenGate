#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod keychain;

use std::sync::Mutex;
use rand::RngCore;
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Manager, State,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

struct AppState {
    admin_token: String,
    proxy_port: Mutex<u16>,
}

fn generate_session_token() -> String {
    let mut bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

#[tauri::command]
fn get_proxy_connection(state: State<'_, AppState>) -> serde_json::Value {
    let port = *state.proxy_port.lock().unwrap();
    serde_json::json!({
        "baseUrl": format!("http://127.0.0.1:{}", port),
        "port": port,
        "adminToken": state.admin_token,
    })
}

#[tauri::command]
fn set_autostart_enabled(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    let manager = app.autolaunch();
    if enabled {
        manager.enable().map_err(|e| e.to_string())?;
    } else {
        manager.disable().map_err(|e| e.to_string())?;
    }
    manager.is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
fn get_autostart_enabled(app: tauri::AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

fn main() {
    let admin_token = generate_session_token();

    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .manage(AppState {
            admin_token,
            proxy_port: Mutex::new(4040),
        })
        .setup(|app| {
            let show = MenuItem::with_id(app, "show", "Open TokenGate", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit TokenGate", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &quit])?;

            let _tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("TokenGate — Local AI Gateway (127.0.0.1:4040)")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            keychain::save_provider_key,
            keychain::get_provider_key,
            keychain::delete_provider_key,
            get_proxy_connection,
            set_autostart_enabled,
            get_autostart_enabled,
        ])
        .run(tauri::generate_context!())
        .expect("error while running TokenGate desktop application");
}
