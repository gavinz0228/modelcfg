mod updates;
use serde_json::Value;
use std::{path::PathBuf, process::Stdio, time::Duration};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_positioner::{Position, WindowExt};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdout, Command},
    sync::Mutex,
};

struct Engine {
    child: Child,
    output: BufReader<ChildStdout>,
}

impl Engine {
    fn start(root: PathBuf) -> std::io::Result<Self> {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .ok_or(std::io::ErrorKind::NotFound)?;
        let mut paths: Vec<_> =
            std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
                .filter(|p| p.is_absolute())
                .collect();
        paths.extend([
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/usr/local/bin"),
            home.join(".local/bin"),
            home.join(".npm-global/bin"),
            home.join(".bun/bin"),
            home.join(".volta/bin"),
            root.join("bin"),
        ]);
        let path = std::env::join_paths(paths).map_err(|_| std::io::ErrorKind::InvalidInput)?;
        let mut child = Command::new(root.join("bin/node"))
            .arg(root.join("desktop/engine.mjs"))
            .current_dir(home)
            .env("PATH", path)
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()?;
        let output = BufReader::new(child.stdout.take().unwrap());
        Ok(Self { child, output })
    }

    async fn exchange(&mut self, line: &[u8]) -> Result<Value, ()> {
        let input = self.child.stdin.as_mut().ok_or(())?;
        input.write_all(line).await.map_err(|_| ())?;
        input.flush().await.map_err(|_| ())?;
        let mut response = String::new();
        self.output.read_line(&mut response).await.map_err(|_| ())?;
        serde_json::from_str(&response).map_err(|_| ())
    }
}

#[tauri::command]
async fn engine(
    app: AppHandle,
    state: tauri::State<'_, Mutex<Option<Engine>>>,
    request: Value,
) -> Result<Value, String> {
    let mut line = serde_json::to_vec(&request).map_err(|_| "Invalid request")?;
    if line.len() > 70000 {
        return Err("Request too large".into());
    }
    line.push(b'\n');
    let mut guard = state.lock().await;
    if guard.is_none() {
        let root = app
            .path()
            .resource_dir()
            .map_err(|_| "Missing resources")?
            .join("engine");
        *guard =
            Some(Engine::start(root).map_err(|_| "Could not launch the bundled modelcfg engine")?);
    }
    match tokio::time::timeout(
        Duration::from_secs(100),
        guard.as_mut().unwrap().exchange(&line),
    )
    .await
    {
        Ok(Ok(reply)) => Ok(reply),
        _ => {
            // Never retry a write automatically when its outcome is unknown.
            *guard = None;
            Err("Engine stopped. Refresh and check History before trying again.".into())
        }
    }
}

#[tauri::command]
fn dashboard(app: AppHandle) {
    if let Some(quick) = app.get_webview_window("quick") {
        let _ = quick.hide();
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0)
}

fn tray_image() -> tauri::image::Image<'static> {
    let mut rgba = vec![0u8; 36 * 36 * 4];
    for (x, h) in [(4, 7), (12, 14), (20, 11), (28, 6)] {
        for y in (18 - h)..(18 + h) {
            for i in x..x + 4 {
                rgba[(y * 36 + i) * 4 + 3] = 255;
            }
        }
    }
    tauri::image::Image::new_owned(rgba, 36, 36)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            dashboard(app.clone())
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Mutex::new(updates::Pending::default()))
        .plugin(tauri_plugin_positioner::init())
        .manage(Mutex::new(None::<Engine>))
        .invoke_handler(tauri::generate_handler![
            engine,
            dashboard,
            quit,
            updates::check_update,
            updates::download_update,
            updates::install_update
        ])
        .setup(|app| {
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            let window = |label| {
                WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
                    .title("modelcfg")
                    .disable_drag_drop_handler()
                    .on_navigation(|url| {
                        url.scheme() == "tauri" && url.host_str() == Some("localhost")
                    })
            };
            window("main")
                .inner_size(1120., 760.)
                .min_inner_size(740., 500.)
                .center()
                .build()?;
            window("quick")
                .inner_size(404., 598.)
                .prevent_overflow()
                .resizable(false)
                .decorations(false)
                .always_on_top(true)
                .visible_on_all_workspaces(true)
                .accept_first_mouse(true)
                .visible(false)
                .focused(false)
                .initialization_script("window.__MODELCFG_QUICK__=true;")
                .build()?;
            let open = MenuItem::with_id(app, "dashboard", "Open modelcfg", true, None::<&str>)?;
            let check =
                MenuItem::with_id(app, "updates", "Check for Updates…", true, None::<&str>)?;
            let exit = MenuItem::with_id(app, "quit", "Quit modelcfg", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &check, &exit])?;
            TrayIconBuilder::new()
                .icon_templated(tray_image())
                .tooltip("modelcfg")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "dashboard" => dashboard(app.clone()),
                    "updates" => {
                        dashboard(app.clone());
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.eval("window.dispatchEvent(new Event('check-updates'))");
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    let app = tray.app_handle();
                    tauri_plugin_positioner::on_tray_event(app, &event);
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(w) = app.get_webview_window("quick") {
                            if w.is_visible().unwrap_or(false) {
                                let _ = w.hide();
                            } else {
                                let _ = w.move_window_constrained(Position::TrayBottomCenter);
                                let _ = w.show();
                                let _ = w.set_focus();
                            }
                        }
                    }
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|w, e| match e {
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = w.hide();
                if let Some(main) = w.get_webview_window("main") {
                    let _ = main.eval("window.dispatchEvent(new Event('update-idle'))");
                }
            }
            WindowEvent::Focused(false) if w.label() == "quick" => {
                let _ = w.hide();
            }
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("modelcfg desktop failed to start");
}
