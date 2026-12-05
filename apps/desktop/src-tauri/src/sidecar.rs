use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

pub struct ProxyProcess {
    child: Mutex<Option<Child>>,
}

impl ProxyProcess {
    pub fn new() -> Self {
        Self {
            child: Mutex::new(None),
        }
    }

    /// Resolves the bundled proxy.mjs resource in production, or falls back to the
    /// workspace build during local development.
    fn resolve_proxy_script(app: &AppHandle) -> Option<PathBuf> {
        if let Ok(res_dir) = app.path().resource_dir() {
            let bundled = res_dir.join("resources").join("proxy.mjs");
            if bundled.exists() {
                return Some(bundled);
            }
            let flat = res_dir.join("proxy.mjs");
            if flat.exists() {
                return Some(flat);
            }
        }

        // Local dev fallback relative to src-tauri
        let dev_candidates = [
            PathBuf::from("resources/proxy.mjs"),
            PathBuf::from("../../../packages/proxy/dist/cli.js"),
        ];
        dev_candidates.into_iter().find(|p| p.exists())
    }

    /// Prefers the Node.js runtime bundled next to the app executable (Tauri `externalBin`),
    /// so users don't need Node installed. Falls back to `node` on PATH for local dev builds.
    fn resolve_node_binary() -> PathBuf {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                let name = if cfg!(windows) { "node.exe" } else { "node" };
                let bundled = dir.join(name);
                if bundled.exists() {
                    return bundled;
                }
            }
        }
        PathBuf::from("node")
    }

    pub fn start(&self, app: &AppHandle, port: u16, admin_token: &str) -> Result<(), String> {
        self.stop();

        let script = Self::resolve_proxy_script(app)
            .ok_or_else(|| "Unable to locate bundled proxy.mjs resource".to_string())?;

        let mut cmd = Command::new(Self::resolve_node_binary());
        cmd.arg(&script)
            .env("TOKENGATE_PORT", port.to_string())
            .env("TOKENGATE_ADMIN_TOKEN", admin_token)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn local TokenGate proxy runtime: {e}"))?;

        if let Ok(mut guard) = self.child.lock() {
            *guard = Some(child);
        }
        Ok(())
    }

    pub fn stop(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}
