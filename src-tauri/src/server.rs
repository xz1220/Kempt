//! Axum HTTP server mirroring the Express API (port of server/app.ts).
//! Loopback-only; session-token + Host checks; never leaks paths/stack traces.
use crate::engine::Engine;
use crate::telemetry::InEvent;
use axum::{
    body::Body,
    extract::{Path as AxPath, Query, State},
    http::{header, HeaderMap, Request, StatusCode, Uri},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use include_dir::{include_dir, Dir};
use serde_json::{json, Value};
use std::collections::HashMap;

/// The built React frontend, embedded into the binary at compile time.
static DIST: Dir<'static> = include_dir!("$CARGO_MANIFEST_DIR/../dist");

fn content_type(path: &str) -> &'static str {
    if path.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if path.ends_with(".js") {
        "text/javascript; charset=utf-8"
    } else if path.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if path.ends_with(".svg") {
        "image/svg+xml"
    } else if path.ends_with(".json") {
        "application/json"
    } else if path.ends_with(".png") {
        "image/png"
    } else if path.ends_with(".woff2") {
        "font/woff2"
    } else {
        "application/octet-stream"
    }
}

#[derive(Clone)]
pub struct AppState {
    pub engine: Engine,
    pub token: String,
    pub index_html: String,
    /// Exact expected loopback origin of this server, e.g. "http://127.0.0.1:54321".
    /// An Origin header (when present) must equal this exactly (scheme + host + port).
    pub origin: String,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn err(status: StatusCode, msg: &str) -> Response {
    (status, Json(json!({ "error": "request error", "detail": msg }))).into_response()
}

fn security_headers(mut res: Response) -> Response {
    let h = res.headers_mut();
    h.insert("X-Content-Type-Options", "nosniff".parse().unwrap());
    h.insert("X-Frame-Options", "DENY".parse().unwrap());
    h.insert("Referrer-Policy", "no-referrer".parse().unwrap());
    res
}

fn host_is_loopback(headers: &HeaderMap) -> bool {
    match headers.get(header::HOST).and_then(|v| v.to_str().ok()) {
        None => true,
        Some(h) => {
            let host = h.split(':').next().unwrap_or(h);
            host == "127.0.0.1" || host == "localhost" || host == "[::1]" || host == "::1"
        }
    }
}

/// Parse an origin string into a normalized "scheme://host:port" form, or None if
/// it is malformed or not a bare origin (it must have no path/query/fragment, and an
/// explicit host). This is a real parse — not a `starts_with` prefix check — so values
/// like `http://127.0.0.1.evil` or `http://127.0.0.1:9999` cannot masquerade as ours.
fn normalize_origin(raw: &str) -> Option<String> {
    let uri: Uri = raw.parse().ok()?;
    let scheme = uri.scheme_str()?;
    let authority = uri.authority()?;
    // A genuine Origin carries only scheme + authority; reject anything with a path.
    if !matches!(uri.path(), "" | "/") || uri.query().is_some() {
        return None;
    }
    if authority.host().is_empty() {
        return None;
    }
    Some(format!("{}://{}", scheme.to_ascii_lowercase(), authority.as_str().to_ascii_lowercase()))
}

/// An Origin header, when present, must equal this server's exact loopback origin
/// (scheme + host + port). Absent Origin = same-origin / non-CORS request, allowed.
fn origin_ok(headers: &HeaderMap, expected: &str) -> bool {
    match headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
        None => true,
        Some(o) => match (normalize_origin(o), normalize_origin(expected)) {
            (Some(got), Some(want)) => got == want,
            _ => false,
        },
    }
}

fn cookie_token(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get(header::COOKIE)?.to_str().ok()?;
    raw.split(';')
        .filter_map(|kv| kv.trim().split_once('='))
        .find(|(k, _)| *k == "kempt_session")
        .map(|(_, v)| v.to_string())
}

/// Guard every /api call: loopback Host, same Origin, and a valid session token
/// (via cookie or X-Kempt-Session header). Skipped entirely when token is empty (dev).
async fn api_guard(State(s): State<AppState>, req: Request<Body>, next: Next) -> Response {
    if s.token.is_empty() {
        return security_headers(next.run(req).await);
    }
    if !host_is_loopback(req.headers()) {
        return security_headers(err(StatusCode::FORBIDDEN, "bad host"));
    }
    if !origin_ok(req.headers(), &s.origin) {
        return security_headers(err(StatusCode::FORBIDDEN, "bad origin"));
    }
    let hdr = req
        .headers()
        .get("x-kempt-session")
        .and_then(|v| v.to_str().ok())
        .map(|t| t == s.token)
        .unwrap_or(false);
    let cok = cookie_token(req.headers()).map(|t| t == s.token).unwrap_or(false);
    if !hdr && !cok {
        return security_headers(err(StatusCode::UNAUTHORIZED, "unauthorized"));
    }
    security_headers(next.run(req).await)
}

async fn bootstrap(State(s): State<AppState>) -> Response {
    let e = s.engine.clone();
    match tokio::task::spawn_blocking(move || e.bootstrap()).await {
        Ok(b) => Json(b).into_response(),
        Err(_) => err(StatusCode::INTERNAL_SERVER_ERROR, "internal error"),
    }
}

async fn start_scan(State(s): State<AppState>) -> Response {
    let id = s.engine.start_scan();
    Json(json!({ "scanId": id })).into_response()
}

async fn scan_progress(State(s): State<AppState>, AxPath(id): AxPath<String>) -> Response {
    if !valid_id(&id) {
        return err(StatusCode::BAD_REQUEST, "invalid id");
    }
    match s.engine.get_progress(&id) {
        Some(p) => Json(p).into_response(),
        None => err(StatusCode::NOT_FOUND, "scan not found"),
    }
}

async fn report_latest(State(s): State<AppState>) -> Response {
    let e = s.engine.clone();
    let r = tokio::task::spawn_blocking(move || e.get_latest_report()).await.ok().flatten();
    Json(r).into_response()
}

async fn report_by_id(State(s): State<AppState>, AxPath(id): AxPath<String>) -> Response {
    if !valid_id(&id) {
        return err(StatusCode::BAD_REQUEST, "invalid id");
    }
    match s.engine.get_report(&id) {
        Some(r) => Json(r).into_response(),
        None => err(StatusCode::NOT_FOUND, "report not found"),
    }
}

async fn clean_plan(State(s): State<AppState>, AxPath(rid): AxPath<String>) -> Response {
    if !valid_id(&rid) {
        return err(StatusCode::BAD_REQUEST, "invalid id");
    }
    match s.engine.get_clean_plan(&rid) {
        Some(p) => Json(p).into_response(),
        None => err(StatusCode::NOT_FOUND, "plan not found"),
    }
}

async fn clean_apply(State(s): State<AppState>, Json(body): Json<Value>) -> Response {
    let report_id = match body.get("reportId").and_then(|v| v.as_str()) {
        Some(id) if valid_id(id) => id.to_string(),
        _ => return err(StatusCode::BAD_REQUEST, "invalid id"),
    };
    let item_ids: Vec<String> = match body.get("itemIds").and_then(|v| v.as_array()) {
        Some(arr) if arr.len() <= 64 => {
            let mut ids = Vec::new();
            for v in arr {
                match v.as_str() {
                    Some(id) if valid_id(id) => ids.push(id.to_string()),
                    _ => return err(StatusCode::BAD_REQUEST, "invalid itemIds"),
                }
            }
            ids
        }
        _ => return err(StatusCode::BAD_REQUEST, "invalid itemIds"),
    };
    let e = s.engine.clone();
    match tokio::task::spawn_blocking(move || e.apply_clean(&report_id, &item_ids)).await {
        Ok(Ok(r)) => Json(r).into_response(),
        Ok(Err(m)) => err(StatusCode::BAD_REQUEST, &m),
        Err(_) => err(StatusCode::INTERNAL_SERVER_ERROR, "internal error"),
    }
}

async fn recycle_list(State(s): State<AppState>) -> Response {
    Json(s.engine.list_recycle()).into_response()
}

async fn recycle_restore(State(s): State<AppState>, AxPath(id): AxPath<String>) -> Response {
    if !valid_id(&id) {
        return err(StatusCode::BAD_REQUEST, "invalid id");
    }
    let ok = s.engine.restore(&id);
    Json(json!({ "ok": ok })).into_response()
}

async fn recycle_empty(State(s): State<AppState>) -> Response {
    Json(json!({ "removed": s.engine.empty_recycle() })).into_response()
}

async fn settings_get(State(s): State<AppState>) -> Response {
    Json(s.engine.get_settings()).into_response()
}

async fn settings_put(State(s): State<AppState>, Json(body): Json<Value>) -> Response {
    let obj = match body.as_object() {
        Some(o) => o,
        None => return err(StatusCode::BAD_REQUEST, "invalid body"),
    };
    // validate the known mutable keys
    if let Some(v) = obj.get("schedule") {
        if !matches!(v.as_str(), Some("manual" | "daily" | "weekly")) {
            return err(StatusCode::BAD_REQUEST, "bad schedule");
        }
    }
    if let Some(v) = obj.get("scope") {
        if !matches!(v.as_str(), Some("all" | "selected")) {
            return err(StatusCode::BAD_REQUEST, "bad scope");
        }
    }
    if let Some(v) = obj.get("recycleRetentionDays") {
        if !matches!(v.as_u64(), Some(7) | Some(30) | Some(90)) {
            return err(StatusCode::BAD_REQUEST, "bad retention");
        }
    }
    if let Some(v) = obj.get("telemetryEnabled") {
        if !v.is_boolean() {
            return err(StatusCode::BAD_REQUEST, "bad telemetry flag");
        }
    }
    // never allow toggling the locked safety guarantees via the API
    let mut patch = body.clone();
    if let Some(o) = patch.as_object_mut() {
        o.remove("readOnlyDefault");
        o.remove("localOnly");
    }
    Json(s.engine.save_settings(patch)).into_response()
}

async fn telemetry_graph(State(s): State<AppState>) -> Response {
    let e = s.engine.clone();
    match tokio::task::spawn_blocking(move || e.skill_graph()).await {
        Ok(g) => Json(g).into_response(),
        Err(_) => err(StatusCode::INTERNAL_SERVER_ERROR, "internal error"),
    }
}

async fn telemetry_track(State(s): State<AppState>, Json(body): Json<Value>) -> Response {
    let arr = match body.get("events").and_then(|v| v.as_array()) {
        Some(a) if a.len() <= 200 => a,
        _ => return err(StatusCode::BAD_REQUEST, "invalid events"),
    };
    let mut events = Vec::new();
    for e in arr {
        let kind = match e.get("type").and_then(|v| v.as_str()) {
            Some(k @ ("kept" | "cleaned" | "invocation")) => k.to_string(),
            _ => return err(StatusCode::BAD_REQUEST, "bad event type"),
        };
        let skill = match e.get("skill").and_then(|v| v.as_str()) {
            Some(s) if s.len() <= 200 => s.to_string(),
            _ => return err(StatusCode::BAD_REQUEST, "bad skill"),
        };
        let count = e.get("count").and_then(|v| v.as_i64()).filter(|c| *c > 0 && *c < 1_000_000).unwrap_or(1);
        events.push(InEvent { kind, skill, count });
    }
    let recorded = s.engine.track(events);
    Json(json!({ "ok": true, "recorded": recorded })).into_response()
}

/// GET / — serve the SPA shell and stamp the session cookie from ?t=<token>.
async fn index(State(s): State<AppState>, Query(q): Query<HashMap<String, String>>) -> Response {
    let mut res = axum::response::Html(s.index_html.clone()).into_response();
    if !s.token.is_empty() {
        if q.get("t").map(|t| t == &s.token).unwrap_or(false) {
            let cookie = format!("kempt_session={}; Path=/; HttpOnly; SameSite=Strict", s.token);
            res.headers_mut().insert(header::SET_COOKIE, cookie.parse().unwrap());
        }
    }
    security_headers(res)
}

async fn static_handler(uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    if !path.is_empty() {
        if let Some(file) = DIST.get_file(path) {
            return ([(header::CONTENT_TYPE, content_type(path))], file.contents().to_vec()).into_response();
        }
    }
    // SPA fallback
    match DIST.get_file("index.html") {
        Some(idx) => (
            [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
            idx.contents().to_vec(),
        )
            .into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

pub fn build_router(engine: Engine, token: String, origin: String) -> Router {
    let index_html = DIST
        .get_file("index.html")
        .and_then(|f| f.contents_utf8())
        .unwrap_or("")
        .to_string();
    let state = AppState { engine, token, index_html, origin };

    let api = Router::new()
        .route("/bootstrap", get(bootstrap))
        .route("/scan", post(start_scan))
        .route("/scan/:id", get(scan_progress))
        .route("/report/latest", get(report_latest))
        .route("/report/:id", get(report_by_id))
        .route("/clean/plan/:rid", get(clean_plan))
        .route("/clean/apply", post(clean_apply))
        .route("/recycle", get(recycle_list).delete(recycle_empty))
        .route("/recycle/:id/restore", post(recycle_restore))
        .route("/settings", get(settings_get).put(settings_put))
        .route("/telemetry/graph", get(telemetry_graph))
        .route("/telemetry/track", post(telemetry_track))
        .layer(middleware::from_fn_with_state(state.clone(), api_guard))
        .with_state(state.clone());

    Router::new()
        .route("/", get(index))
        .nest("/api", api)
        .fallback(static_handler)
        .with_state(state)
}
