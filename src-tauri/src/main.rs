#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

use std::{
    fs::{self, File},
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{
    webview::{NewWindowFeatures, NewWindowResponse, PageLoadEvent},
    AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

const DEFAULT_PORT: u16 = 5280;
const OFFICIAL_CLOUD_URL: &str = "https://wiki.mecore.cc/";
const CLOUD_WINDOW: &str = "official-cloud";
static WINDOW_NUMBER: AtomicUsize = AtomicUsize::new(1);

struct DesktopOptions {
    port: u16,
    data_dir: PathBuf,
}

impl DesktopOptions {
    fn from_args(data_dir: PathBuf) -> Result<Self, String> {
        let mut args = std::env::args_os().skip(1);
        let Some(option) = args.next() else {
            return Ok(Self {
                port: DEFAULT_PORT,
                data_dir,
            });
        };
        // Pair test overrides so an alternate listener never uses the normal desktop profile.
        let invalid = || "启动参数无效。隔离运行需同时提供 --port 和 --data-dir。".to_owned();
        if option != "--port" {
            return Err(invalid());
        }
        let port = args
            .next()
            .and_then(|value| value.to_str()?.parse::<u16>().ok())
            .filter(|port| *port != 0 && *port != DEFAULT_PORT)
            .ok_or_else(invalid)?;
        if args.next().is_none_or(|option| option != "--data-dir") {
            return Err(invalid());
        }
        let data_dir = PathBuf::from(args.next().ok_or_else(invalid)?);
        if !data_dir.is_absolute() || args.next().is_some() {
            return Err(invalid());
        }
        Ok(Self { port, data_dir })
    }
}

struct DesktopService(Child);

impl DesktopService {
    fn start(resource_dir: &Path, options: &DesktopOptions) -> Result<Self, String> {
        let runtime = resource_dir.join("runtime");
        let settings = options.data_dir.join(".mewiki");
        fs::create_dir_all(&settings)
            .map_err(|error| format!("无法创建觅维设置目录。\n{error}"))?;
        let log_path = settings.join("desktop-service.log");
        let log =
            File::create(&log_path).map_err(|error| format!("无法写入启动日志。\n{error}"))?;
        let mut command = Command::new(runtime.join("node/node.exe"));
        command
            .arg(runtime.join("service.mjs"))
            .arg(&runtime)
            .arg(options.port.to_string())
            .current_dir(&runtime)
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH")
            .env_remove("MEWIKI_PLUGIN_DIRECTORY")
            .env(
                "MEWIKI_RESEARCH_SETTINGS",
                settings.join("research-library-settings.json"),
            )
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(log);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        let mut service = Self(
            command
                .spawn()
                .map_err(|error| format!("无法启动觅维本地服务。\n{error}"))?,
        );
        let output = service.0.stdout.take().ok_or("无法读取觅维启动状态。")?;
        let (send, receive) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                if send.send(line).is_err() {
                    break;
                }
            }
        });
        let ready = format!("MEWIKI_READY 127.0.0.1:{}", options.port);
        match receive.recv_timeout(Duration::from_secs(20)).as_deref() {
            Ok(line) if line == ready => Ok(service),
            Ok("MEWIKI_ERROR PORT_IN_USE") => Err(format!("本机端口 {} 已被占用。请关闭正在运行的 MeWiki 源码版或其他占用该端口的程序，再打开觅维。", options.port)),
            _ => Err(format!("觅维本地服务未能启动。启动日志位于：\n{}", log_path.display())),
        }
    }
}

impl Drop for DesktopService {
    fn drop(&mut self) {
        // Closing the pipe also stops the service when Windows terminates the launcher.
        drop(self.0.stdin.take());
        let deadline = Instant::now() + Duration::from_secs(2);
        while Instant::now() < deadline {
            match self.0.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) => thread::sleep(Duration::from_millis(25)),
                Err(_) => break,
            }
        }
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn native_navigation(url: &Url, port: u16) -> bool {
    url.as_str() == "about:blank"
        || (url.scheme() == "http"
            && url.host_str() == Some("127.0.0.1")
            && url.port() == Some(port)
            && url.username().is_empty()
            && url.password().is_none())
}

fn open_external(url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let _ = open::that_detached(url.as_str());
    }
}

fn official_cloud_navigation(url: &Url) -> bool {
    url.scheme() == "https"
        && matches!(
            url.host_str(),
            Some("wiki.mecore.cc" | "accounts.mecore.cc")
        )
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
}

fn open_official_cloud(app: &AppHandle, data_dir: &Path, url: Url) {
    if let Some(window) = app.get_webview_window(CLOUD_WINDOW) {
        let _ = window.unminimize();
        let _ = window.set_focus();
        return;
    }

    // Only the local workspace handles loopback navigation. The hosted window
    // has its own browser data directory and receives no Tauri capabilities.
    let result = WebviewWindowBuilder::new(app, CLOUD_WINDOW, WebviewUrl::External(url.clone()))
        .title("觅维 · MeWiki Cloud")
        .inner_size(1360.0, 900.0)
        .min_inner_size(420.0, 360.0)
        .data_directory(data_dir.join("CloudWebView2"))
        .browser_extensions_enabled(false)
        .on_navigation(official_cloud_navigation)
        .on_new_window(|url, _| {
            if url.scheme() == "https" {
                open_external(&url);
            }
            NewWindowResponse::Deny
        })
        .build();
    if result.is_err() {
        open_external(&url);
    }
}

#[cfg(windows)]
fn close_native_popup_with_webview(window: &WebviewWindow) -> tauri::Result<()> {
    use webview2_com::WindowCloseRequestedEventHandler;

    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    window.with_webview(move |webview| {
        // Wry handles window.close() on the WebView container, which is a child of the Tauri window.
        let handler = WindowCloseRequestedEventHandler::create(Box::new(move |_, _| {
            let app = app.clone();
            let label = label.clone();
            tauri::async_runtime::spawn(async move {
                if let Some(window) = app.get_webview_window(&label) {
                    let _ = window.destroy();
                }
            });
            Ok(())
        }));
        unsafe {
            if let Ok(core) = webview.controller().CoreWebView2() {
                let _ = core.add_WindowCloseRequested(&handler, &mut Default::default());
            }
        }
    })
}

#[cfg(windows)]
fn observe_backup_downloads(window: &WebviewWindow, port: u16) -> tauri::Result<()> {
    use std::cell::Cell;
    use webview2_com::{
        take_pwstr, BytesReceivedChangedEventHandler, DownloadStartingEventHandler,
        Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_4, COREWEBVIEW2_DOWNLOAD_STATE, COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED,
            COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED,
        },
        StateChangedEventHandler,
    };
    use windows_core::{Interface, PWSTR};

    let window = window.clone();
    let reporting_window = window.clone();
    window.with_webview(move |webview| unsafe {
        let attach = || -> windows_core::Result<()> {
            let core: ICoreWebView2_4 = webview.controller().CoreWebView2()?.cast()?;
            core.add_DownloadStarting(&DownloadStartingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()); };
                let operation = args.DownloadOperation()?;
                let mut uri = PWSTR::null();
                operation.Uri(&mut uri)?;
                let uri = take_pwstr(uri);
                let prefix = format!("blob:http://127.0.0.1:{port}/");
                let id = if let Some(id) = uri.strip_prefix(&prefix) {
                    id.to_owned()
                } else if let Ok(url) = Url::parse(&uri) {
                    let export_prefix = "/api/research-library/media/exports/";
                    let Some(id) = url.path().strip_prefix(export_prefix) else { return Ok(()); };
                    if !native_navigation(&url, port) || !url.query_pairs().any(|(key, value)| key == "desktopBackup" && value == "1") {
                        return Ok(());
                    }
                    id.to_owned()
                } else { return Ok(()); };
                if id.len() != 36 || !id.bytes().all(|byte| byte.is_ascii_hexdigit() || byte == b'-') {
                    return Ok(());
                }
                let window = reporting_window.clone();
                let report = move |state: &str, loaded: i64, total: i64| {
                    let _ = window.eval(format!(
                        r#"window.dispatchEvent(new CustomEvent("mewiki-backup-download", {{detail: {{id: "{id}", state: "{state}", loaded: {loaded}, total: {total}}}}}));"#
                    ));
                };
                let progress = report.clone();
                let last_update = Cell::new(Instant::now());
                operation.add_BytesReceivedChanged(&BytesReceivedChangedEventHandler::create(Box::new(move |operation, _| {
                    if let Some(operation) = operation {
                        if last_update.get().elapsed() >= Duration::from_millis(150) {
                            last_update.set(Instant::now());
                            let (mut loaded, mut total) = (0, 0);
                            operation.BytesReceived(&mut loaded)?;
                            operation.TotalBytesToReceive(&mut total)?;
                            progress("writing", loaded, total);
                        }
                    }
                    Ok(())
                })), &mut Default::default())?;
                let complete = report.clone();
                operation.add_StateChanged(&StateChangedEventHandler::create(Box::new(move |operation, _| {
                    if let Some(operation) = operation {
                        let mut state = COREWEBVIEW2_DOWNLOAD_STATE::default();
                        operation.State(&mut state)?;
                        if state == COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED {
                            complete("complete", 0, 0);
                        } else if state == COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED {
                            complete("failed", 0, 0);
                        }
                    }
                    Ok(())
                })), &mut Default::default())?;
                let mut total = 0;
                let _ = operation.TotalBytesToReceive(&mut total);
                report("writing", 0, total);
                Ok(())
            })), &mut Default::default())
        };
        let _ = attach();
    })
}

fn desktop_window(
    app: &AppHandle,
    label: &str,
    url: Url,
    options: &DesktopOptions,
    features: Option<NewWindowFeatures>,
) -> tauri::Result<WebviewWindow> {
    let port = options.port;
    let popup_app = app.clone();
    let popup_options = DesktopOptions {
        port,
        data_dir: options.data_dir.clone(),
    };
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        .title("觅维 · MeWiki")
        .inner_size(1360.0, 900.0)
        .min_inner_size(420.0, 360.0)
        .data_directory(options.data_dir.join("WebView2"))
        .browser_extensions_enabled(false)
        .on_page_load(move |window, page| {
            if page.event() == PageLoadEvent::Finished
                && page.url().scheme() == "http"
                && native_navigation(page.url(), port)
            {
                let _ = window
                    .eval(r#"document.documentElement.setAttribute("data-mewiki-desktop", ""); document.documentElement.setAttribute("data-mewiki-backup-progress", "");"#);
            }
        })
        .on_navigation(move |url| {
            if native_navigation(url, port) {
                return true;
            }
            open_external(url);
            false
        })
        .on_new_window(move |url, features| {
            if url.as_str() == OFFICIAL_CLOUD_URL {
                let app = popup_app.clone();
                let data_dir = popup_options.data_dir.clone();
                let _ =
                    popup_app.run_on_main_thread(move || open_official_cloud(&app, &data_dir, url));
                return NewWindowResponse::Deny;
            }
            if !native_navigation(&url, port) {
                open_external(&url);
                return NewWindowResponse::Deny;
            }
            // Let the caller retain its WindowProxy and per-window session storage.
            let label = format!(
                "workspace-{}",
                WINDOW_NUMBER.fetch_add(1, Ordering::Relaxed)
            );
            let blank = Url::parse("about:blank").expect("constant URL");
            match desktop_window(&popup_app, &label, blank, &popup_options, Some(features)) {
                Ok(window) => NewWindowResponse::Create { window },
                Err(_) => NewWindowResponse::Deny,
            }
        })
        .on_document_title_changed(|window, title| {
            if !title.is_empty() {
                let _ = window.set_title(&title);
            }
        });
    let window = if let Some(features) = features {
        let window = builder.window_features(features).build()?;
        #[cfg(windows)]
        close_native_popup_with_webview(&window)?;
        window
    } else {
        builder.build()?
    };
    #[cfg(windows)]
    observe_backup_downloads(&window, port)?;
    Ok(window)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cloud_window_accepts_only_official_https_origins() {
        for url in [
            OFFICIAL_CLOUD_URL,
            "https://accounts.mecore.cc/realms/me/protocol/openid-connect/auth",
        ] {
            assert!(
                official_cloud_navigation(&Url::parse(url).unwrap()),
                "{url}"
            );
        }
        for url in [
            "http://wiki.mecore.cc/",
            "https://wiki.mecore.cc:8443/",
            "https://wiki.mecore.cc.example.org/",
            "https://user@wiki.mecore.cc/",
            "http://127.0.0.1:5280/",
        ] {
            assert!(
                !official_cloud_navigation(&Url::parse(url).unwrap()),
                "{url}"
            );
        }
    }
}

fn open_desktop(app: &AppHandle<Wry>) -> Result<DesktopService, String> {
    let options = DesktopOptions::from_args(
        app.path()
            .app_local_data_dir()
            .map_err(|error| error.to_string())?,
    )?;
    let resource_dir = app
        .path()
        .resource_dir()
        .map_err(|error| error.to_string())?;
    let service = DesktopService::start(&resource_dir, &options)?;
    let url = Url::parse(&format!("http://127.0.0.1:{}", options.port))
        .map_err(|error| error.to_string())?;
    desktop_window(app, "main", url, &options, None)
        .map_err(|error| format!("无法打开觅维窗口。请检查 Microsoft Edge WebView2。\n{error}"))?;
    Ok(service)
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app
                .get_webview_window("main")
                .or_else(|| app.webview_windows().into_values().next())
            {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            match open_desktop(app.handle()) {
                Ok(service) => {
                    app.manage(std::sync::Mutex::new(Some(service)));
                }
                Err(error) => {
                    let handle = app.handle().clone();
                    app.dialog()
                        .message(error)
                        .title("觅维启动失败")
                        .kind(MessageDialogKind::Error)
                        .show(move |_| handle.exit(1));
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to initialize MeWiki desktop");
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            if let Some(service) = app.try_state::<std::sync::Mutex<Option<DesktopService>>>() {
                if let Ok(mut service) = service.lock() {
                    service.take();
                }
            }
        }
    });
}
