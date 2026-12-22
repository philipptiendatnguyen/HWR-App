//! Thin native layer for the shared TypeScript core (src/core).
//!
//! All app logic (login, scraping, sync, overrides) runs in the webview. Rust only provides
//! what the browser cannot: HTTP without CORS with a persistent cookie jar, the OS credential
//! store, IMAP, saving/opening files and the local webcal feed.

use std::{
    collections::HashMap,
    fs::File,
    io::{BufReader, BufWriter, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex, OnceLock, RwLock,
    },
    time::Duration,
};

use chrono::{DateTime, Utc};
use reqwest::{header, Client};
use reqwest_cookie_store::{CookieStore, CookieStoreMutex};
use serde::{Deserialize, Serialize};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, Manager, State,
};
use tauri_plugin_opener::OpenerExt;

use crate::{
    credentials,
    error::{AppError, AppResult},
    models::MailItem,
    scrapers::imap_mail,
};

const USER_AGENT: &str = concat!(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ",
    "Chrome/131.0 Safari/537.36 HWR-App/",
    env!("CARGO_PKG_VERSION")
);

/// Response bodies requested as bytes are parked here until the page fetches them
/// as a raw ArrayBuffer (avoids JSON-encoding large files).
const MAX_PARKED_BODIES: usize = 32;

pub struct NativeState {
    client: Client,
    jar: Arc<CookieStoreMutex>,
    cookie_path: PathBuf,
    bodies: Mutex<HashMap<u64, Vec<u8>>>,
    next_body: AtomicU64,
    pub feed_ics: RwLock<Option<String>>,
    pub feed_port: OnceLock<u16>,
    data_dir: PathBuf,
}

fn load_cookie_store(path: &Path) -> CookieStore {
    match File::open(path) {
        Ok(file) => cookie_store::serde::json::load_all(BufReader::new(file)).unwrap_or_default(),
        Err(_) => CookieStore::default(),
    }
}

impl NativeState {
    pub fn new(data_dir: PathBuf) -> AppResult<Self> {
        let cookie_path = data_dir.join("cookies.json");
        let jar = Arc::new(CookieStoreMutex::new(load_cookie_store(&cookie_path)));
        let client = Client::builder()
            .cookie_provider(jar.clone())
            .user_agent(USER_AGENT)
            .redirect(reqwest::redirect::Policy::custom(|attempt| {
                if attempt.previous().len() >= 12 {
                    attempt.error("Zu viele Weiterleitungen")
                } else if !is_allowed_host(attempt.url().as_str()) {
                    let host = attempt.url().host_str().unwrap_or("?").to_string();
                    attempt.error(format!("Weiterleitung zu fremdem Server blockiert: {host}"))
                } else {
                    attempt.follow()
                }
            }))
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(120))
            .build()?;
        Ok(Self {
            client,
            jar,
            cookie_path,
            bodies: Mutex::new(HashMap::new()),
            next_body: AtomicU64::new(1),
            feed_ics: RwLock::new(None),
            feed_port: OnceLock::new(),
            data_dir,
        })
    }

    fn persist_cookies(&self) -> AppResult<()> {
        let store = self.jar.lock().map_err(|_| AppError::Other("Cookie-Speicher ist gesperrt".into()))?;
        let tmp = self.cookie_path.with_extension("json.tmp");
        {
            let mut writer = BufWriter::new(File::create(&tmp)?);
            // Session cookies are kept too, so a restart does not force a new Moodle login.
            cookie_store::serde::json::save_incl_expired_and_nonpersistent(&store, &mut writer)
                .map_err(|e| AppError::Other(format!("Cookies konnten nicht gespeichert werden: {e}")))?;
            writer.flush()?;
        }
        std::fs::rename(&tmp, &self.cookie_path)?;
        Ok(())
    }
}

/// Only https://*.hwr-berlin.de and the canteen menu (www.stw.berlin) – same rule as the web relay and src/core/transport/types.ts.
pub fn is_allowed_host(url: &str) -> bool {
    match url::Url::parse(url) {
        Ok(u) => {
            let host = u.host_str().unwrap_or_default().to_ascii_lowercase();
            u.scheme() == "https" && (host == "hwr-berlin.de" || host.ends_with(".hwr-berlin.de") || host == "www.stw.berlin")
        }
        Err(_) => false,
    }
}

// ------------------------------------------------------------------ HTTP

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequestIn {
    method: String,
    url: String,
    form: Option<Vec<(String, String)>>,
    json: Option<serde_json::Value>,
    body_base64: Option<String>,
    headers: Option<HashMap<String, String>>,
    response_type: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponseOut {
    status: u16,
    url: String,
    headers: HashMap<String, String>,
    body: Option<String>,
    body_id: Option<u64>,
}

#[tauri::command]
pub async fn http_request(state: State<'_, NativeState>, req: HttpRequestIn) -> AppResult<HttpResponseOut> {
    if !is_allowed_host(&req.url) {
        return Err(AppError::Other("Nur HWR-Server sind erlaubt".into()));
    }
    let mut builder = if req.method.eq_ignore_ascii_case("POST") {
        state.client.post(&req.url)
    } else {
        state.client.get(&req.url)
    };
    builder = builder.header(header::ACCEPT_LANGUAGE, "de-DE,de;q=0.9,en;q=0.5");
    for (k, v) in req.headers.unwrap_or_default() {
        let lk = k.to_ascii_lowercase();
        if !matches!(lk.as_str(), "cookie" | "host" | "content-length") {
            builder = builder.header(k, v);
        }
    }
    if req.method.eq_ignore_ascii_case("POST") {
        if let Some(form) = req.form {
            builder = builder.form(&form);
        } else if let Some(json) = req.json {
            builder = builder.json(&json);
        } else if let Some(b64) = req.body_base64 {
            use base64::Engine;
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(b64)
                .map_err(|e| AppError::Other(format!("Ungültiger Upload: {e}")))?;
            builder = builder.body(bytes);
        }
    }

    // Retry with backoff when the server was not reached (connect error) or – for GET – timed out / reset.
    let is_get = !req.method.eq_ignore_ascii_case("POST");
    let mut attempt = 0u32;
    let res = loop {
        let Some(b) = builder.try_clone() else { break builder.send().await? };
        match b.send().await {
            Ok(r) => break r,
            Err(e) if attempt < 2 && (e.is_connect() || (is_get && (e.is_timeout() || e.is_request()))) => {
                attempt += 1;
                tokio::time::sleep(Duration::from_millis(400 * 3u64.pow(attempt))).await;
            }
            Err(e) => return Err(e.into()),
        }
    };
    let status = res.status().as_u16();
    let url = res.url().to_string();
    let mut headers = HashMap::new();
    for (k, v) in res.headers() {
        if k == header::SET_COOKIE {
            continue;
        }
        if let Ok(v) = v.to_str() {
            headers
                .entry(k.as_str().to_ascii_lowercase())
                .and_modify(|e: &mut String| {
                    e.push_str(", ");
                    e.push_str(v);
                })
                .or_insert_with(|| v.to_string());
        }
    }

    let out = if req.response_type.as_deref() == Some("bytes") {
        let bytes = res.bytes().await?.to_vec();
        let id = state.next_body.fetch_add(1, Ordering::SeqCst);
        let mut bodies = state.bodies.lock().map_err(|_| AppError::Other("Puffer gesperrt".into()))?;
        if bodies.len() >= MAX_PARKED_BODIES {
            // Drop the oldest parked bodies the page never picked up.
            let mut ids: Vec<u64> = bodies.keys().copied().collect();
            ids.sort_unstable();
            for old in ids.into_iter().take(bodies.len() + 1 - MAX_PARKED_BODIES) {
                bodies.remove(&old);
            }
        }
        bodies.insert(id, bytes);
        HttpResponseOut { status, url, headers, body: None, body_id: Some(id) }
    } else {
        HttpResponseOut { status, url, headers, body: Some(res.text().await?), body_id: None }
    };

    if let Err(e) = state.persist_cookies() {
        log::warn!("Cookies nicht gespeichert: {e}");
    }
    Ok(out)
}

#[tauri::command]
pub fn http_take_body(state: State<'_, NativeState>, id: u64) -> AppResult<Response> {
    let bytes = state
        .bodies
        .lock()
        .map_err(|_| AppError::Other("Puffer gesperrt".into()))?
        .remove(&id)
        .ok_or_else(|| AppError::Other("Antwortdaten nicht mehr vorhanden".into()))?;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub fn http_clear_cookies(state: State<'_, NativeState>) -> AppResult<()> {
    state.jar.lock().map_err(|_| AppError::Other("Cookie-Speicher ist gesperrt".into()))?.clear();
    state.persist_cookies()
}

// ------------------------------------------------------------------ credentials (OS store)

#[tauri::command]
pub fn secret_get() -> AppResult<Option<String>> {
    credentials::load_raw()
}

#[tauri::command]
pub fn secret_set(value: String) -> AppResult<()> {
    // Validate the shape so a broken value can never lock the user out.
    serde_json::from_str::<credentials::Credentials>(&value)?;
    credentials::store_raw(&value)
}

#[tauri::command]
pub fn secret_clear() -> AppResult<()> {
    credentials::clear()
}

// ------------------------------------------------------------------ IMAP

#[tauri::command]
pub async fn imap_recent(since_ts: i64, max: usize) -> AppResult<Vec<MailItem>> {
    let creds = credentials::load()?.ok_or(AppError::NotLoggedIn)?;
    let since = DateTime::<Utc>::from_timestamp(since_ts, 0)
        .unwrap_or_else(Utc::now)
        .date_naive();
    imap_mail::fetch_recent(creds, since, max.clamp(1, 200)).await
}

// ------------------------------------------------------------------ calendar feed

#[tauri::command]
pub fn set_calendar_feed(state: State<'_, NativeState>, ics: String) -> AppResult<()> {
    match state.feed_ics.write() {
        Ok(mut g) => *g = Some(ics),
        Err(p) => *p.into_inner() = Some(ics),
    }
    Ok(())
}

#[tauri::command]
pub fn calendar_feed_url(state: State<'_, NativeState>) -> Option<String> {
    state
        .feed_port
        .get()
        .map(|port| format!("webcal://127.0.0.1:{port}{}", crate::ics_feed::FEED_PATH))
}

// ------------------------------------------------------------------ files

fn header_value(request: &Request<'_>, name: &str) -> Option<String> {
    let raw = request.headers().get(name)?.to_str().ok()?;
    let decoded = url::form_urlencoded::parse(format!("v={}", raw.replace('+', "%2B")).as_bytes())
        .next()
        .map(|(_, v)| v.into_owned())?;
    (!decoded.is_empty()).then_some(decoded)
}

fn raw_body(request: &Request<'_>) -> AppResult<Vec<u8>> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(_) => Err(AppError::Other("Erwartet Binärdaten".into())),
    }
}

fn safe_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() { '_' } else { c })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches('.').to_string();
    if trimmed.is_empty() { "Datei".into() } else { trimmed.chars().take(180).collect() }
}

fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
        _ => (name.to_string(), String::new()),
    };
    (2..10_000)
        .map(|i| dir.join(format!("{stem} ({i}){ext}")))
        .find(|p| !p.exists())
        .unwrap_or(candidate)
}

/// Writes bytes to the path chosen in the save dialog (desktop) or into Documents (iOS).
#[tauri::command]
pub fn save_bytes(app: AppHandle, request: Request<'_>) -> AppResult<String> {
    let data = raw_body(&request)?;
    let filename = safe_filename(&header_value(&request, "x-filename").unwrap_or_else(|| "Datei".into()));
    let target = match header_value(&request, "x-path") {
        Some(p) => PathBuf::from(p),
        None => {
            let dir = app.path().document_dir()?;
            std::fs::create_dir_all(&dir)?;
            unique_path(&dir, &filename)
        }
    };
    std::fs::write(&target, data)?;
    Ok(target.to_string_lossy().into_owned())
}

/// Writes the file to the app's cache folder and opens it with the default application.
#[tauri::command]
pub fn open_bytes(app: AppHandle, state: State<'_, NativeState>, request: Request<'_>) -> AppResult<()> {
    let data = raw_body(&request)?;
    let filename = safe_filename(&header_value(&request, "x-filename").unwrap_or_else(|| "Datei".into()));
    let dir = state.data_dir.join("open");
    std::fs::create_dir_all(&dir)?;
    let target = dir.join(&filename);
    std::fs::write(&target, data)?;
    app.opener()
        .open_path(target.to_string_lossy(), None::<&str>)
        .map_err(|e| AppError::Other(format!("Datei konnte nicht geöffnet werden: {e}")))
}

// ------------------------------------------------------------------ public calendars

const MAX_ICS_BYTES: usize = 10 * 1024 * 1024;

/// Anonymous GET of a public .ics feed on any http(s) host (no HWR cookies are sent).
#[tauri::command]
pub async fn fetch_public_ics(url: String) -> AppResult<String> {
    let parsed = url::Url::parse(&url).map_err(|_| AppError::Other("Ungültige Adresse".into()))?;
    if !matches!(parsed.scheme(), "https" | "http") {
        return Err(AppError::Other("Nur http(s)-Adressen".into()));
    }
    let client = Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(60))
        .build()?;
    let res = client.get(parsed).send().await?.error_for_status()?;
    let bytes = res.bytes().await?;
    if bytes.len() > MAX_ICS_BYTES {
        return Err(AppError::Other("Kalenderdatei ist zu groß (> 10 MB)".into()));
    }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    if !text.contains("BEGIN:VCALENDAR") {
        return Err(AppError::Other("Die Adresse liefert keinen Kalender (.ics)".into()));
    }
    Ok(text)
}

// ------------------------------------------------------------------ learning videos (keyless)

/// HTML of a YouTube or Studyflix search page (fixed URL templates only); parsed in the webview
/// by shared/videoSearch.js – no API key involved.
#[tauri::command]
pub async fn video_search_page(site: String, query: String) -> AppResult<String> {
    let q: String = url::form_urlencoded::byte_serialize(query.trim().chars().take(100).collect::<String>().as_bytes()).collect();
    let target = match site.as_str() {
        "youtube" => format!("https://www.youtube.com/results?search_query={q}&hl=de&gl=DE"),
        "studyflix" => format!("https://studyflix.de/suche?query={q}"),
        _ => return Err(AppError::Other("Unbekannte Plattform".into())),
    };
    let client = Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .build()?;
    let res = client
        .get(target)
        .header(header::ACCEPT_LANGUAGE, "de-DE,de;q=0.9")
        .header(header::COOKIE, "SOCS=CAI; CONSENT=PENDING+987")
        .send()
        .await?
        .error_for_status()?;
    Ok(res.text().await?)
}

// ------------------------------------------------------------------ app updates

/// Release downloads of this app only; GitHub redirects them to its asset CDN.
const RELEASE_PREFIX: &str = "https://github.com/philipptiendatnguyen/HWR-App/releases/download/";
const MAX_UPDATE_BYTES: usize = 300 * 1024 * 1024;

/// How this copy runs: "installer" (NSIS leaves uninstall.exe next to the binary), "portable" or "macos".
#[tauri::command]
pub fn install_kind() -> String {
    if cfg!(target_os = "macos") {
        return "macos".into();
    }
    let installed = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("uninstall.exe").exists()))
        .unwrap_or(false);
    if installed { "installer" } else { "portable" }.into()
}

/// Downloads the installer (.exe) or disk image (.dmg) of a newer release and starts it. On Windows
/// the app quits so the installer can replace it; on macOS the image is opened in Finder.
#[tauri::command]
pub async fn install_update(app: AppHandle, state: State<'_, NativeState>, url: String) -> AppResult<()> {
    if !url.starts_with(RELEASE_PREFIX) || url.contains("..") || url.contains('?') {
        return Err(AppError::Other("Nur Release-Dateien der HWR App sind erlaubt".into()));
    }
    let filename = safe_filename(url.rsplit('/').next().unwrap_or("HWR-App-Update"));
    let client = Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(900))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            let ok = attempt.url().scheme() == "https"
                && attempt
                    .url()
                    .host_str()
                    .is_some_and(|h| h == "github.com" || h.ends_with(".githubusercontent.com"));
            if ok && attempt.previous().len() < 6 {
                attempt.follow()
            } else {
                attempt.error("Weiterleitung blockiert")
            }
        }))
        .build()?;
    let bytes = client.get(&url).send().await?.error_for_status()?.bytes().await?;
    if bytes.len() > MAX_UPDATE_BYTES {
        return Err(AppError::Other("Update-Datei ist unerwartet groß".into()));
    }
    let dir = state.data_dir.join("updates");
    std::fs::create_dir_all(&dir)?;
    let target = dir.join(&filename);
    std::fs::write(&target, &bytes)?;
    if cfg!(windows) {
        // Tauri NSIS installer: /P = passive (progress bar only, no clicks), /R = start the app
        // again afterwards, /UPDATE = update an existing installation.
        let mut cmd = std::process::Command::new(&target);
        if filename.to_lowercase().ends_with("-setup.exe") {
            cmd.args(["/P", "/R", "/UPDATE"]);
        }
        cmd.spawn()?;
        app.exit(0);
        return Ok(());
    }
    app.opener()
        .open_path(target.to_string_lossy(), None::<&str>)
        .map_err(|e| AppError::Other(format!("Update konnte nicht geöffnet werden: {e}")))
}

// ------------------------------------------------------------------ autostart

#[cfg(target_os = "windows")]
fn autostart_is_enabled() -> bool {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    std::process::Command::new("reg")
        .args(["query", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", "HWR App"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(target_os = "macos")]
fn macos_plist_path() -> Option<PathBuf> {
    std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library/LaunchAgents/app.unimanager.hwr.plist"))
}

#[cfg(target_os = "macos")]
fn autostart_is_enabled() -> bool {
    macos_plist_path().map(|p| p.exists()).unwrap_or(false)
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn autostart_is_enabled() -> bool {
    false
}

#[cfg(target_os = "windows")]
fn autostart_apply(enabled: bool) -> AppResult<()> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    if enabled {
        let exe = std::env::current_exe()?;
        let quoted = format!("\"{}\"", exe.to_string_lossy());
        let out = std::process::Command::new("reg")
            .args(["add", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", "HWR App", "/t", "REG_SZ", "/d", &quoted, "/f"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()?;
        if !out.status.success() {
            return Err(AppError::Other("Autostart konnte nicht aktiviert werden".into()));
        }
    } else {
        let _ = std::process::Command::new("reg")
            .args(["delete", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", "HWR App", "/f"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn autostart_apply(enabled: bool) -> AppResult<()> {
    let Some(plist) = macos_plist_path() else {
        return Ok(());
    };
    if enabled {
        let exe = std::env::current_exe()?;
        let escaped = exe
            .to_string_lossy()
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        if let Some(dir) = plist.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let body = format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
<plist version=\"1.0\">\n<dict>\n\
\t<key>Label</key>\n\t<string>app.unimanager.hwr</string>\n\
\t<key>ProgramArguments</key>\n\t<array>\n\t\t<string>{escaped}</string>\n\t</array>\n\
\t<key>RunAtLoad</key>\n\t<true/>\n\
</dict>\n</plist>\n"
        );
        std::fs::write(plist, body)?;
    } else if plist.exists() {
        let _ = std::fs::remove_file(plist);
    }
    Ok(())
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn autostart_apply(_enabled: bool) -> AppResult<()> {
    Ok(())
}

#[cfg(desktop)]
pub fn ensure_autostart_on_first_run(data_dir: &Path) {
    let marker = data_dir.join("autostart.init");
    if marker.exists() {
        return;
    }
    let _ = autostart_apply(true);
    let _ = std::fs::write(marker, "1");
}

#[tauri::command]
pub fn autostart_get() -> bool {
    autostart_is_enabled()
}

#[tauri::command]
pub fn autostart_set(enabled: bool) -> AppResult<()> {
    autostart_apply(enabled)
}
