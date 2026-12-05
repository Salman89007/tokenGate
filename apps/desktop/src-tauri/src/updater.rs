use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;
use std::process::Command;

const REPO: &str = "Salman89007/tokenGate";
const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    body: Option<String>,
    html_url: String,
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_notes: String,
    pub release_url: String,
    pub asset_name: Option<String>,
    pub download_url: Option<String>,
    pub checksums_url: Option<String>,
}

fn parse_semver(v: &str) -> (u64, u64, u64) {
    let clean = v.trim().trim_start_matches('v');
    let mut parts = clean.split('.').map(|p| {
        p.split('-')
            .next()
            .unwrap_or("0")
            .parse::<u64>()
            .unwrap_or(0)
    });
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

fn pick_platform_asset(assets: &[GithubAsset]) -> Option<&GithubAsset> {
    #[cfg(target_os = "windows")]
    {
        assets
            .iter()
            .find(|a| a.name.ends_with(".msi"))
            .or_else(|| assets.iter().find(|a| a.name.ends_with(".exe")))
    }
    #[cfg(target_os = "macos")]
    {
        #[cfg(target_arch = "aarch64")]
        let preferred = assets
            .iter()
            .find(|a| a.name.ends_with(".dmg") && (a.name.contains("aarch64") || a.name.contains("arm64")));
        #[cfg(not(target_arch = "aarch64"))]
        let preferred = assets
            .iter()
            .find(|a| a.name.ends_with(".dmg") && (a.name.contains("x64") || a.name.contains("x86_64")));
        preferred.or_else(|| assets.iter().find(|a| a.name.ends_with(".dmg")))
    }
    #[cfg(target_os = "linux")]
    {
        assets
            .iter()
            .find(|a| a.name.ends_with(".AppImage"))
            .or_else(|| assets.iter().find(|a| a.name.ends_with(".deb")))
    }
}

fn build_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(format!("TokenGate/{}", CURRENT_VERSION))
        .build()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn check_for_update() -> Result<UpdateInfo, String> {
    let client = build_client()?;
    let url = format!("https://api.github.com/repos/{}/releases/latest", REPO);
    let release: GithubRelease = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Update check failed: {e}"))?
        .error_for_status()
        .map_err(|e| format!("GitHub Releases API error: {e}"))?
        .json()
        .await
        .map_err(|e| format!("Invalid release JSON: {e}"))?;

    let latest_clean = release.tag_name.trim_start_matches('v').to_string();
    let update_available = parse_semver(&latest_clean) > parse_semver(CURRENT_VERSION);
    let asset = pick_platform_asset(&release.assets);
    let checksums = release.assets.iter().find(|a| a.name == "SHA256SUMS.txt");

    Ok(UpdateInfo {
        current_version: CURRENT_VERSION.to_string(),
        latest_version: latest_clean,
        update_available,
        release_notes: release.body.unwrap_or_default(),
        release_url: release.html_url,
        asset_name: asset.map(|a| a.name.clone()),
        download_url: asset.map(|a| a.browser_download_url.clone()),
        checksums_url: checksums.map(|c| c.browser_download_url.clone()),
    })
}

pub async fn download_and_verify(
    download_url: &str,
    asset_name: &str,
    checksums_url: Option<&str>,
) -> Result<PathBuf, String> {
    let client = build_client()?;
    let bytes = client
        .get(download_url)
        .send()
        .await
        .map_err(|e| format!("Download failed: {e}"))?
        .error_for_status()
        .map_err(|e| format!("Download HTTP error: {e}"))?
        .bytes()
        .await
        .map_err(|e| format!("Failed reading installer bytes: {e}"))?;

    // Verify SHA-256 if SHA256SUMS.txt is attached to the release
    if let Some(cs_url) = checksums_url {
        if let Ok(resp) = client.get(cs_url).send().await {
            if let Ok(text) = resp.text().await {
                if let Some(expected_hash) = text
                    .lines()
                    .find(|line| line.ends_with(asset_name))
                    .and_then(|line| line.split_whitespace().next())
                {
                    let mut hasher = Sha256::new();
                    hasher.update(&bytes);
                    let actual = format!("{:x}", hasher.finalize());
                    if !actual.eq_ignore_ascii_case(expected_hash) {
                        return Err(format!(
                            "SHA-256 verification failed for {} (expected {}, got {})",
                            asset_name, expected_hash, actual
                        ));
                    }
                }
            }
        }
    }

    let safe_name = PathBuf::from(asset_name)
        .file_name()
        .ok_or_else(|| "Invalid asset filename".to_string())?
        .to_os_string();
    let dir = std::env::temp_dir().join("tokengate-update");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dest = dir.join(safe_name);
    fs::write(&dest, &bytes).map_err(|e| format!("Failed writing installer: {e}"))?;
    Ok(dest)
}

pub fn launch_installer(path: &PathBuf) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
        if ext.eq_ignore_ascii_case("msi") {
            Command::new("msiexec")
                .arg("/i")
                .arg(path)
                .arg("/passive")
                .spawn()
                .map_err(|e| format!("Failed to launch MSI installer: {e}"))?;
        } else {
            Command::new(path)
                .spawn()
                .map_err(|e| format!("Failed to launch installer: {e}"))?;
        }
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to open DMG: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to launch Linux package: {e}"))?;
        return Ok(());
    }
}
