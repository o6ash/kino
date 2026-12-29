// Kino WebDAV library: Rust-side PROPFIND scan, filename parsing,
// Cinemeta metadata lookup, and a self-test against a local mock server.
// Credentials come from the in-app settings dialog and are stored in the
// app config dir; nothing is hardcoded and nothing is logged.
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::time::Duration;

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct WebdavSettings {
    pub url: String,
    pub user: String,
    #[serde(default)]
    pub pass: String,
}

#[derive(Serialize, Clone)]
pub struct LibraryItem {
    pub title: String,
    pub year: Option<u32>,
    pub kind: String, // "movie" | "series"
    pub season: Option<u32>,
    pub episode: Option<u32>,
    pub file_name: String,
    pub url: String,
    pub subtitle_url: Option<String>,
    pub size: Option<u64>,
    pub modified: Option<String>,
}

#[derive(Serialize)]
pub struct ScanResult {
    pub source: String,
    pub items: Vec<LibraryItem>,
    pub dirs_scanned: usize,
}

#[derive(Serialize, Default)]
pub struct Metadata {
    pub imdb_id: Option<String>,
    pub name: Option<String>,
    pub year: Option<String>,
    pub poster: Option<String>,
    pub background: Option<String>,
    pub logo: Option<String>,
    pub description: Option<String>,
    pub rating: Option<String>,
    pub genres: Vec<String>,
    pub cast: Vec<String>,
    pub runtime: Option<String>,
}

// ---------- small helpers (no extra crates) ----------

pub fn base64_encode(data: &[u8]) -> String {
    const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        out.push(T[(b[0] >> 2) as usize] as char);
        out.push(T[(((b[0] & 3) << 4) | (b[1] >> 4)) as usize] as char);
        out.push(if chunk.len() > 1 { T[(((b[1] & 15) << 2) | (b[2] >> 6)) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { T[(b[2] & 63) as usize] as char } else { '=' });
    }
    out
}

pub fn auth_header(s: &WebdavSettings) -> String {
    format!("Basic {}", base64_encode(format!("{}:{}", s.user, s.pass).as_bytes()))
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn xml_unescape(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"")
        .replace("&apos;", "'").replace("&amp;", "&")
}

fn origin_of(url: &str) -> String {
    if let Some(pos) = url.find("://") {
        let rest = &url[pos + 3..];
        let host = rest.split('/').next().unwrap_or(rest);
        format!("{}://{}", &url[..pos], host)
    } else {
        String::new()
    }
}

fn absolutize(base: &str, href: &str) -> String {
    if href.starts_with("http://") || href.starts_with("https://") {
        href.to_string()
    } else if href.starts_with('/') {
        format!("{}{}", origin_of(base), href)
    } else {
        format!("{}{}", base, href)
    }
}

// ---------- filename parsing ----------

const VIDEO_EXTS: [&str; 8] = ["mkv", "mp4", "avi", "mov", "webm", "m4v", "ts", "wmv"];
const SUB_EXTS: [&str; 4] = ["srt", "ass", "ssa", "vtt"];
const QUALITY_TOKENS: [&str; 30] = [
    "1080p", "720p", "2160p", "480p", "4k", "uhd", "bluray", "blu-ray", "bdrip", "brrip",
    "web-dl", "webdl", "webrip", "hdtv", "dvdrip", "x264", "x265", "h264", "h265", "hevc",
    "hdr", "hdr10", "remux", "proper", "repack", "amzn", "nf", "ddp5", "dts", "aac",
];

fn ext_of(name: &str) -> String {
    name.rsplit('.').next().unwrap_or("").to_lowercase()
}

pub fn is_video(name: &str) -> bool {
    VIDEO_EXTS.contains(&ext_of(name).as_str())
}
pub fn is_subtitle(name: &str) -> bool {
    SUB_EXTS.contains(&ext_of(name).as_str())
}

fn clean_title(raw: &str) -> String {
    raw.replace(['.', '_'], " ").split_whitespace().collect::<Vec<_>>().join(" ").trim().to_string()
}

/// "Breaking.Bad.S02E01.1080p.WEB-DL.mkv" -> (Breaking Bad, None, Some(2), Some(1))
/// "Dune.Part.Two.2024.2160p.mkv" -> (Dune Part Two, Some(2024), None, None)
pub fn parse_name(file_name: &str) -> (String, Option<u32>, Option<u32>, Option<u32>) {
    let stem = file_name.rsplit_once('.').map(|(a, _)| a).unwrap_or(file_name);
    let lower = stem.to_lowercase();
    // SxxExx
    let bytes = lower.as_bytes();
    for i in 0..bytes.len().saturating_sub(5) {
        if bytes[i] == b's' && bytes[i + 1].is_ascii_digit() {
            let mut j = i + 1;
            while j < bytes.len() && bytes[j].is_ascii_digit() && j - i <= 3 { j += 1; }
            if j < bytes.len() && bytes[j] == b'e' && j + 1 < bytes.len() && bytes[j + 1].is_ascii_digit() {
                let mut k = j + 1;
                while k < bytes.len() && bytes[k].is_ascii_digit() && k - j <= 3 { k += 1; }
                let season: u32 = lower[i + 1..j].parse().unwrap_or(0);
                let episode: u32 = lower[j + 1..k].parse().unwrap_or(0);
                if season > 0 && episode > 0 {
                    return (clean_title(&stem[..i]), None, Some(season), Some(episode));
                }
            }
        }
    }
    // year + quality cut
    let tokens: Vec<&str> = stem.split(|c| c == '.' || c == '_' || c == ' ').filter(|t| !t.is_empty()).collect();
    let mut year = None;
    let mut cut = tokens.len();
    for (idx, tok) in tokens.iter().enumerate() {
        let t = tok.to_lowercase();
        if year.is_none() && t.len() == 4 {
            if let Ok(y) = t.parse::<u32>() {
                if (1900..=2099).contains(&y) && idx > 0 {
                    year = Some(y);
                    cut = idx;
                    break;
                }
            }
        }
        if QUALITY_TOKENS.contains(&t.as_str()) && idx > 0 {
            cut = idx;
            break;
        }
    }
    (clean_title(&tokens[..cut].join(" ")), year, None, None)
}

// ---------- PROPFIND ----------

pub struct DavEntry {
    pub href: String,
    pub is_dir: bool,
    pub size: Option<u64>,
    pub modified: Option<String>,
}

fn tag_text(block: &str, local: &str) -> Option<String> {
    // find <...:local>text</...:local> or <local>text</local>
    let needle = format!(":{local}>");
    let plain = format!("<{local}>");
    let start = block.find(&needle).map(|p| p + needle.len())
        .or_else(|| block.find(&plain).map(|p| p + plain.len()))?;
    let rest = &block[start..];
    let end = rest.find('<')?;
    Some(xml_unescape(rest[..end].trim()))
}

pub fn parse_propfind(xml: &str) -> Vec<DavEntry> {
    let mut entries = Vec::new();
    for chunk in xml.split("response>").skip(1) {
        let href = match tag_text(chunk, "href") {
            Some(h) if !h.is_empty() => h,
            _ => continue,
        };
        let is_dir = chunk.contains("collection") || href.ends_with('/');
        entries.push(DavEntry {
            href,
            is_dir,
            size: tag_text(chunk, "getcontentlength").and_then(|v| v.parse().ok()),
            modified: tag_text(chunk, "getlastmodified"),
        });
    }
    entries
}

fn propfind(agent: &ureq::Agent, url: &str, s: &WebdavSettings) -> Result<Vec<DavEntry>, String> {
    let resp = agent.request("PROPFIND", url)
        .set("Depth", "1")
        .set("Authorization", &auth_header(s))
        .set("Content-Type", "application/xml")
        .send_string("<?xml version=\"1.0\"?><propfind xmlns=\"DAV:\"><prop><resourcetype/><getcontentlength/><getlastmodified/></prop></propfind>")
        .map_err(|e| match e {
            ureq::Error::Status(401, _) => "Wrong username or password (HTTP 401). Check them in Settings.".to_string(),
            ureq::Error::Status(403, _) => "Access forbidden (HTTP 403). Check username, password and URL path.".to_string(),
            ureq::Error::Status(404, _) => format!("Not found (HTTP 404): {url} — check the server URL path."),
            ureq::Error::Status(code, _) => format!("WebDAV HTTP {code} for {url}"),
            ureq::Error::Transport(t) => format!("Cannot reach the server ({t}). Check the URL, port and your internet connection."),
        })?;
    let body = resp.into_string().map_err(|e| format!("WebDAV read failed: {e}"))?;
    Ok(parse_propfind(&body))
}

pub fn scan_inner(s: &WebdavSettings) -> Result<ScanResult, String> {
    if s.url.trim().is_empty() {
        return Err("WebDAV URL is empty".into());
    }
    let raw = s.url.trim();
    let with_scheme = if raw.to_lowercase().starts_with("http://") || raw.to_lowercase().starts_with("https://") {
        raw.to_string()
    } else {
        format!("https://{raw}")
    };
    let base = format!("{}/", with_scheme.trim_end_matches('/'));
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(30))
        .build();
    let mut queue: Vec<String> = vec![base.clone()];
    let mut visited: HashSet<String> = HashSet::new();
    let mut videos: Vec<(String, Option<u64>, Option<String>)> = Vec::new(); // url,size,modified
    let mut subtitles: Vec<String> = Vec::new();
    let mut dirs = 0usize;
    while let Some(dir) = queue.pop() {
        if dirs >= 300 || !visited.insert(dir.clone()) {
            continue;
        }
        dirs += 1;
        let entries = propfind(&agent, &dir, s)?;
        for e in entries {
            let abs = absolutize(&dir, &e.href);
            if abs.trim_end_matches('/') == dir.trim_end_matches('/') {
                continue;
            }
            let decoded = percent_decode(&abs);
            let name = decoded.trim_end_matches('/').rsplit('/').next().unwrap_or("").to_string();
            if e.is_dir {
                if name.starts_with('.') { continue; } // skip .incomplete etc.
                queue.push(format!("{}/", abs.trim_end_matches('/')));
            } else if is_video(&name) {
                videos.push((abs, e.size, e.modified));
            } else if is_subtitle(&name) {
                subtitles.push(abs);
            }
        }
    }
    let mut items: Vec<LibraryItem> = videos.into_iter().map(|(url, size, modified)| {
        let decoded = percent_decode(&url);
        let file_name = decoded.rsplit('/').next().unwrap_or("").to_string();
        let (title, year, season, episode) = parse_name(&file_name);
        let kind = if season.is_some() || decoded.to_lowercase().contains("/series/") {
            "series".to_string()
        } else {
            "movie".to_string()
        };
        let subtitle_url = match_subtitle(&url, &subtitles);
        LibraryItem { title, year, kind, season, episode, file_name, url, subtitle_url, size, modified }
    }).collect();
    items.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase())
        .then(a.season.cmp(&b.season)).then(a.episode.cmp(&b.episode)));
    Ok(ScanResult { source: "webdav".into(), items, dirs_scanned: dirs })
}

fn stem_of(url: &str) -> String {
    let decoded = percent_decode(url);
    let name = decoded.rsplit('/').next().unwrap_or("");
    name.rsplit_once('.').map(|(a, _)| a.to_lowercase()).unwrap_or_else(|| name.to_lowercase())
}

pub fn match_subtitle(video_url: &str, subtitles: &[String]) -> Option<String> {
    let vdir = video_url.rsplit_once('/').map(|(a, _)| a).unwrap_or("");
    let vstem = stem_of(video_url);
    let mut best: Option<(i32, String)> = None;
    for sub in subtitles {
        let sdir = sub.rsplit_once('/').map(|(a, _)| a).unwrap_or("");
        if sdir != vdir {
            continue;
        }
        let sstem = stem_of(sub);
        let base = sstem.trim_end_matches(".fa").trim_end_matches(".per")
            .trim_end_matches(".farsi").trim_end_matches(".en").trim_end_matches(".eng");
        if base != vstem && !sstem.starts_with(&vstem) {
            continue;
        }
        let score = if sstem.contains(".fa") || sstem.contains("farsi") || sstem.contains(".per") { 2 } else { 1 };
        if best.as_ref().map(|(sc, _)| score > *sc).unwrap_or(true) {
            best = Some((score, sub.clone()));
        }
    }
    best.map(|(_, u)| u)
}

// ---------- Cinemeta metadata (no key) ----------

fn norm_title(t: &str) -> String {
    t.to_lowercase().chars().filter(|c| c.is_alphanumeric() || c.is_whitespace())
        .collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

fn percent_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

pub fn metadata_inner(title: &str, year: Option<u32>, kind: &str) -> Result<Metadata, String> {
    let ctype = if kind == "series" { "series" } else { "movie" };
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(20))
        .build();
    let search_url = format!(
        "https://v3-cinemeta.strem.io/catalog/{ctype}/top/search={}.json",
        percent_encode(title)
    );
    let search: serde_json::Value = agent.get(&search_url).call()
        .map_err(|e| format!("Cinemeta search failed: {e}"))?
        .into_json().map_err(|e| format!("Cinemeta search parse failed: {e}"))?;
    let metas = search.get("metas").and_then(|m| m.as_array()).cloned().unwrap_or_default();
    let want = norm_title(title);
    let mut best: Option<(i32, serde_json::Value)> = None;
    for m in metas {
        let name = m.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let n = norm_title(name);
        let mut score = 0;
        if n == want { score += 10; } else if n.starts_with(&want) || want.starts_with(&n) { score += 4; }
        if let Some(y) = year {
            let rel = m.get("releaseInfo").and_then(|v| v.as_str()).unwrap_or("");
            if rel.starts_with(&y.to_string()) { score += 5; }
        }
        if best.as_ref().map(|(sc, _)| score > *sc).unwrap_or(true) {
            best = Some((score, m));
        }
    }
    let (_, hit) = best.filter(|(sc, _)| *sc >= 4).ok_or_else(|| format!("No Cinemeta match for {title}"))?;
    let imdb = hit.get("imdb_id").or_else(|| hit.get("id"))
        .and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut md = Metadata {
        imdb_id: Some(imdb.clone()),
        name: hit.get("name").and_then(|v| v.as_str()).map(String::from),
        year: hit.get("releaseInfo").and_then(|v| v.as_str()).map(String::from),
        poster: hit.get("poster").and_then(|v| v.as_str()).map(String::from),
        background: hit.get("background").and_then(|v| v.as_str()).map(String::from),
        ..Default::default()
    };
    if !imdb.is_empty() {
        let meta_url = format!("https://v3-cinemeta.strem.io/meta/{ctype}/{imdb}.json");
        if let Ok(resp) = agent.get(&meta_url).call() {
            if let Ok(v) = resp.into_json::<serde_json::Value>() {
                if let Some(meta) = v.get("meta") {
                    let get_s = |k: &str| meta.get(k).and_then(|x| x.as_str()).map(String::from);
                    let get_arr = |k: &str| meta.get(k).and_then(|x| x.as_array())
                        .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                        .unwrap_or_default();
                    md.description = get_s("description");
                    md.rating = get_s("imdbRating");
                    md.logo = get_s("logo");
                    md.runtime = get_s("runtime");
                    md.genres = get_arr("genre");
                    md.cast = get_arr("cast");
                    if md.poster.is_none() { md.poster = get_s("poster"); }
                    if md.background.is_none() { md.background = get_s("background"); }
                    if md.year.is_none() { md.year = get_s("year"); }
                }
            }
        }
    }
    Ok(md)
}

// ---------- self-test: mock WebDAV server ----------

fn mock_response(path: &str, auth_ok: bool) -> String {
    if !auth_ok {
        return "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into();
    }
    let body = match path {
        "/" => r#"<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">
          <D:response><D:href>/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
          <D:response><D:href>/Movies/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
          <D:response><D:href>/Series/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
        </D:multistatus>"#,
        "/Movies/" => r#"<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">
          <D:response><D:href>/Movies/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
          <D:response><D:href>/Movies/Dune.Part.Two.2024.2160p.HEVC.mkv</D:href><D:propstat><D:prop><D:resourcetype/><D:getcontentlength>123456</D:getcontentlength><D:getlastmodified>Mon, 01 Jan 2024 00:00:00 GMT</D:getlastmodified></D:prop></D:propstat></D:response>
          <D:response><D:href>/Movies/Dune.Part.Two.2024.2160p.HEVC.fa.srt</D:href><D:propstat><D:prop><D:resourcetype/></D:prop></D:propstat></D:response>
        </D:multistatus>"#,
        "/Series/" => r#"<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">
          <D:response><D:href>/Series/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
          <D:response><D:href>/Series/Breaking.Bad.S02E01.1080p.WEB-DL.mkv</D:href><D:propstat><D:prop><D:resourcetype/><D:getcontentlength>654321</D:getcontentlength></D:prop></D:propstat></D:response>
        </D:multistatus>"#,
        _ => return "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into(),
    };
    format!("HTTP/1.1 207 Multi-Status\r\nContent-Type: application/xml\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body)
}

/// Runs scan_inner against an in-process mock WebDAV server (basic auth,
/// Movies/ + Series/). Returns a human-readable PASS log or an error.
pub fn selftest() -> Result<String, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let expected_auth = format!("Authorization: {}", auth_header(&WebdavSettings {
        url: String::new(), user: "test".into(), pass: "secret".into(),
    }));
    let server = std::thread::spawn(move || {
        // Exactly 3 PROPFINDs expected: /, /Movies/, /Series/ (any order).
        let _ = listener.set_nonblocking(true);
        let deadline = std::time::Instant::now() + Duration::from_secs(25);
        let mut handled = 0;
        while handled < 3 && std::time::Instant::now() < deadline {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                    let mut buf = [0u8; 8192];
                    let n = stream.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).into_owned();
                    let path = req.split_whitespace().nth(1).unwrap_or("/").to_string();
                    let auth_ok = req.to_lowercase().contains(&expected_auth.to_lowercase());
                    let _ = stream.write_all(mock_response(&path, auth_ok).as_bytes());
                    handled += 1;
                }
                Err(_) => std::thread::sleep(Duration::from_millis(50)),
            }
        }
    });
    let settings = WebdavSettings {
        url: format!("http://127.0.0.1:{port}/"),
        user: "test".into(),
        pass: "secret".into(),
    };
    let result = scan_inner(&settings);
    let _ = server.join();
    let scan = result?;
    let mut log = format!("webdav selftest: {} items, {} dirs", scan.items.len(), scan.dirs_scanned);
    let dune = scan.items.iter().find(|i| i.title == "Dune Part Two")
        .ok_or("selftest: Dune Part Two not parsed")?;
    if dune.year != Some(2024) || dune.kind != "movie" {
        return Err(format!("selftest: Dune parse wrong year={:?} kind={}", dune.year, dune.kind));
    }
    if dune.subtitle_url.as_deref().map(|u| u.ends_with(".fa.srt")) != Some(true) {
        return Err("selftest: Persian sidecar subtitle not matched".into());
    }
    let bb = scan.items.iter().find(|i| i.title == "Breaking Bad")
        .ok_or("selftest: Breaking Bad not parsed")?;
    if bb.season != Some(2) || bb.episode != Some(1) || bb.kind != "series" {
        return Err("selftest: Breaking Bad S/E parse wrong".into());
    }
    log.push_str("; movie+year+fa-subtitle ok; series S02E01 ok; basic-auth PROPFIND ok");
    Ok(log)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parse_movie() {
        let (t, y, s, e) = parse_name("Dune.Part.Two.2024.2160p.HEVC.mkv");
        assert_eq!(t, "Dune Part Two");
        assert_eq!(y, Some(2024));
        assert_eq!((s, e), (None, None));
    }
    #[test]
    fn parse_episode() {
        let (t, _, s, e) = parse_name("Breaking.Bad.S02E01.1080p.WEB-DL.mkv");
        assert_eq!(t, "Breaking Bad");
        assert_eq!((s, e), (Some(2), Some(1)));
    }
    #[test]
    fn mock_scan() {
        assert!(selftest().is_ok());
    }
}

// ---------- OpenSubtitles (api.opensubtitles.com, user's own API key) ----------

fn os_agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(30))
        .build()
}

fn os_err(e: ureq::Error) -> String {
    match e {
        ureq::Error::Status(401, _) => "OpenSubtitles rejected the API key or login (401). Check Settings → OpenSubtitles.".into(),
        ureq::Error::Status(403, _) => "OpenSubtitles forbidden (403) — API key may be invalid or quota reached.".into(),
        ureq::Error::Status(406, _) => "OpenSubtitles download limit reached for today (406).".into(),
        ureq::Error::Status(code, _) => format!("OpenSubtitles HTTP {code}"),
        ureq::Error::Transport(t) => format!("Cannot reach OpenSubtitles: {t}"),
    }
}

pub fn os_login_inner(api_key: &str, user: &str, pass: &str) -> Result<String, String> {
    if api_key.trim().is_empty() { return Err("Missing OpenSubtitles API key (Settings → OpenSubtitles).".into()); }
    if user.trim().is_empty() { return Ok(String::new()); }
    let v: serde_json::Value = os_agent().post("https://api.opensubtitles.com/api/v1/login")
        .set("Api-Key", api_key.trim())
        .set("User-Agent", "Kino v0.1.1")
        .set("Content-Type", "application/json")
        .send_json(serde_json::json!({"username": user, "password": pass}))
        .map_err(os_err)?
        .into_json().map_err(|e| e.to_string())?;
    Ok(v.get("token").and_then(|t| t.as_str()).unwrap_or("").to_string())
}

#[derive(Serialize)]
pub struct OsSubtitle {
    pub file_id: i64,
    pub language: String,
    pub release: String,
    pub downloads: i64,
    pub rating: f64,
    pub hearing_impaired: bool,
}

pub fn os_search_inner(api_key: &str, query: &str, year: Option<u32>, season: Option<u32>, episode: Option<u32>, languages: &str) -> Result<Vec<OsSubtitle>, String> {
    if api_key.trim().is_empty() {
        return Err("OpenSubtitles API key is missing. Add your free key in Settings → OpenSubtitles (opensubtitles.com → Profile → API Consumers).".into());
    }
    let mut url = format!(
        "https://api.opensubtitles.com/api/v1/subtitles?query={}&languages={}&order_by=download_count&order_direction=desc",
        percent_encode(query), percent_encode(languages)
    );
    if let Some(y) = year { url.push_str(&format!("&year={y}")); }
    if let Some(sn) = season { url.push_str(&format!("&season_number={sn}")); }
    if let Some(ep) = episode { url.push_str(&format!("&episode_number={ep}")); }
    let v: serde_json::Value = os_agent().get(&url)
        .set("Api-Key", api_key.trim())
        .set("User-Agent", "Kino v0.1.1")
        .call().map_err(os_err)?
        .into_json().map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    if let Some(data) = v.get("data").and_then(|d| d.as_array()) {
        for item in data.iter().take(25) {
            let a = item.get("attributes").cloned().unwrap_or_default();
            let file_id = a.get("files").and_then(|f| f.as_array()).and_then(|f| f.first())
                .and_then(|f| f.get("file_id")).and_then(|x| x.as_i64()).unwrap_or(0);
            if file_id == 0 { continue; }
            out.push(OsSubtitle {
                file_id,
                language: a.get("language").and_then(|x| x.as_str()).unwrap_or("").into(),
                release: a.get("release").and_then(|x| x.as_str()).unwrap_or("").into(),
                downloads: a.get("download_count").and_then(|x| x.as_i64()).unwrap_or(0),
                rating: a.get("ratings").and_then(|x| x.as_f64()).unwrap_or(0.0),
                hearing_impaired: a.get("hearing_impaired").and_then(|x| x.as_bool()).unwrap_or(false),
            });
        }
    }
    Ok(out)
}

pub fn os_download_inner(api_key: &str, token: &str, file_id: i64) -> Result<String, String> {
    if api_key.trim().is_empty() { return Err("Missing OpenSubtitles API key (Settings → OpenSubtitles).".into()); }
    let mut req = os_agent().post("https://api.opensubtitles.com/api/v1/download")
        .set("Api-Key", api_key.trim())
        .set("User-Agent", "Kino v0.1.1")
        .set("Content-Type", "application/json");
    if !token.is_empty() { req = req.set("Authorization", &format!("Bearer {token}")); }
    let v: serde_json::Value = req
        .send_json(serde_json::json!({"file_id": file_id}))
        .map_err(os_err)?
        .into_json().map_err(|e| e.to_string())?;
    v.get("link").and_then(|l| l.as_str()).map(String::from)
        .ok_or_else(|| "OpenSubtitles returned no download link".to_string())
}
