use crate::Engine;
use serde_json::{json, Value};
use std::time::Duration;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::Mutex;

#[derive(Default)]
pub struct Pending {
    update: Option<Update>,
    bytes: Option<Vec<u8>>,
}

const PUBLIC_KEY: &str = match option_env!("MODELCFG_UPDATE_PUBLIC_KEY") {
    Some(key) => key,
    None => "",
};

#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    state: State<'_, Mutex<Pending>>,
) -> Result<Value, String> {
    let mut pending = state
        .try_lock()
        .map_err(|_| "An update is already running.")?;
    if PUBLIC_KEY.trim().is_empty() {
        return Ok(json!({"preview":true}));
    }
    let updater = app
        .updater_builder()
        .pubkey(PUBLIC_KEY.trim())
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|_| "Updater configuration unavailable.")?;
    let found = tokio::time::timeout(Duration::from_secs(20), updater.check())
        .await
        .map_err(|_| "Update check timed out.")?
        .map_err(|_| "Could not read the update feed. Try again later.")?;
    if let Some(ref update) = found {
        let expected = format!(
            "https://github.com/gavinz0228/modelcfg/releases/download/v{}/modelcfg-{}.app.tar.gz",
            update.version,
            std::env::consts::ARCH
        );
        if update.download_url.as_str() != expected || update.signature.is_empty() {
            return Err("Unexpected release asset.".into());
        }
    }
    let version = found.as_ref().map(|u| u.version.clone());
    *pending = Pending {
        update: found,
        bytes: None,
    };
    Ok(json!({"version":version}))
}

#[tauri::command]
pub async fn download_update(
    state: State<'_, Mutex<Pending>>,
    version: String,
) -> Result<(), String> {
    let mut pending = state
        .try_lock()
        .map_err(|_| "An update is already running.")?;
    let update = pending
        .update
        .as_ref()
        .filter(|u| u.version == version)
        .ok_or("Check for updates again.")?;
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|_| "Download or signature check failed. Nothing was installed.")?;
    pending.bytes = Some(bytes);
    Ok(())
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, Mutex<Pending>>,
    engine: State<'_, Mutex<Option<Engine>>>,
    version: String,
    automatic: bool,
) -> Result<bool, String> {
    let mut pending = state
        .try_lock()
        .map_err(|_| "An update is already running.")?;
    let Ok(mut guard) = engine.try_lock() else {
        return Ok(false);
    };
    if automatic
        && app
            .webview_windows()
            .values()
            .any(|w| w.is_visible().unwrap_or(true))
    {
        return Ok(false);
    }
    let update = pending
        .update
        .as_ref()
        .filter(|u| u.version == version)
        .ok_or("Check for updates again.")?;
    let bytes = pending.bytes.as_ref().ok_or("Download the update first.")?;
    let exe = std::env::current_exe().map_err(|_| "Cannot locate modelcfg.")?;
    if !exe.starts_with("/Applications/modelcfg.app/Contents/MacOS") {
        return Err("Move modelcfg.app to Applications and reopen it before updating.".into());
    }
    update
        .install(bytes)
        .map_err(|_| "Install failed. Check Applications permissions and retry.")?;
    *pending = Pending::default();
    *guard = None;
    app.restart()
}
