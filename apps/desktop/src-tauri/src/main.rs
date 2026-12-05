#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod keychain;
mod sidecar;
mod updater;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use rand::RngCore;
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Manager, RunEvent, State, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

struct AppState {
    admin_token: String,
    proxy_port: Mutex<u16>,
    close_to_tray: AtomicBool,
    proxy: sidecar::ProxyProcess,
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
fn restart_proxy(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    port: u16,
) -> Result<serde_json::Value, String> {
    if port < 1024 {
        return Err("Port must be >= 1024".to_string());
    }
    {
        let mut current = state.proxy_port.lock().unwrap();
        *current = port;
    }
    state.proxy.start(&app, port, &state.admin_token)?;
    Ok(serde_json::json!({
        "baseUrl": format!("http://127.0.0.1:{}", port),
        "port": port,
    }))
}

#[tauri::command]
async fn install_update(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    download_url: String,
    asset_name: String,
    checksums_url: Option<String>,
) -> Result<(), String> {
    let path = updater::download_and_verify(&download_url, &asset_name, checksums_url.as_deref()).await?;
    state.proxy.stop();
    updater::launch_installer(&path)?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn set_close_to_tray(state: State<'_, AppState>, enabled: bool) -> bool {
    state.close_to_tray.store(enabled, Ordering::Relaxed);
    enabled
}

#[tauri::command]
fn get_close_to_tray(state: State<'_, AppState>) -> bool {
    state.close_to_tray.load(Ordering::Relaxed)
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

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .manage(AppState {
            admin_token,
            proxy_port: Mutex::new(4040),
            close_to_tray: AtomicBool::new(true),
            proxy: sidecar::ProxyProcess::new(),
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<AppState>();
                if state.close_to_tray.load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            // Auto-start local proxy sidecar on 127.0.0.1:4040
            let state = app.state::<AppState>();
            let port = *state.proxy_port.lock().unwrap();
            let _ = state.proxy.start(app.handle(), port, &state.admin_token);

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
                        let state = app.state::<AppState>();
                        state.proxy.stop();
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
            restart_proxy,
            updater::check_for_update,
            install_update,
            set_close_to_tray,
            get_close_to_tray,
            set_autostart_enabled,
            get_autostart_enabled,
        ])
        .build(tauri::generate_context!())
        .expect("error while building TokenGate desktop application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let state = app_handle.state::<AppState>();
            state.proxy.stop();
        }
    });
}
