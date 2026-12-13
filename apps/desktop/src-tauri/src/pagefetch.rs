//! Reading a page for an importer that reads by fetching (the web app's
//! `fetching.ts` in the importer contract): one request, made by the app
//! itself, never in a window.
//!
//! The request names the app (`Atlas/<version>`, as map image downloads
//! do), sends no cookies, no referrer and nothing a browser would add, and
//! follows at most five redirects, and only on the same site: one to the
//! same site's `http://` address is followed at its `https://` form (the
//! same host, path and query), so no request is ever made over plain http
//! but to this computer in tests. The answer is handed back whatever its
//! status, a redirect that is not followed too: the web app decides what a
//! refusal is and stops there. Pacing, robots.txt and the limit of pages
//! in one session are the web app's, which asks for one address at a time.
//!
//! Every request goes through one client, made once (`shared_client`), so
//! the connections to a site are kept and used again between its pages.
//! It keeps no cookies, and asks for compressed answers (gzip), as any
//! program does; what is handed back is the text as the site meant it.
//!
//! "Check for changes" on an import asks a page again with what the site
//! said of it last time (`If-None-Match` with its `ETag`,
//! `If-Modified-Since` with its `Last-Modified`, see [`Conditions`]): a
//! site that answers 304 has not changed the page, and nothing is read.
//! Those two headers are the only ones a request may add, and each answer
//! hands back the site's `ETag` and `Last-Modified` for next time.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use reqwest::{header, redirect, Client, Url};
use serde::Serialize;

use crate::tiles::download::USER_AGENT;

/// Text longer than this is cut off (the importer contract's limit).
pub const MAX_FETCHED_BYTES: usize = 8 << 20;
/// How long one request may take, all of it.
const TIMEOUT: Duration = Duration::from_secs(30);
const MAX_REDIRECTS: usize = 5;

/// One answer, as the web app hands it to the importer.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FetchedPage {
    pub url: String,
    pub final_url: String,
    pub status: u16,
    /// Lowercase, without parameters; empty when absent.
    pub content_type: String,
    pub text: String,
    /// The `Retry-After` header, when the site sent one.
    pub retry_after: Option<String>,
    /// The answer was longer than [`MAX_FETCHED_BYTES`] and `text` holds
    /// only its start: a list read from it may be short, and data may not
    /// be whole. Left out of the answer when false.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub cut: bool,
    /// The `ETag` the site gave the answer, for asking again only if it
    /// changed. Left out of the answer when there is none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub etag: Option<String>,
    /// The `Last-Modified` the site gave the answer. Left out when there is none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_modified: Option<String>,
}

/// What the app says it has of a page already, to be answered 304 when
/// the page has not changed: the site's own `ETag` and `Last-Modified`
/// from the last answer, sent back as they came.
#[derive(Clone, Debug, Default, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Conditions {
    pub if_none_match: Option<String>,
    pub if_modified_since: Option<String>,
}

/// The longest value of a condition sent back: what a site gives is short.
const MAX_CONDITION_CHARS: usize = 512;

impl Conditions {
    /// The headers to add: each value as the site gave it, when it is one a
    /// header can carry (visible ASCII and spaces, not too long). A value
    /// that is not is left out, so the page is asked for in full.
    fn headers(&self) -> Vec<(header::HeaderName, header::HeaderValue)> {
        let usable = |value: &Option<String>| {
            value
                .as_deref()
                .map(str::trim)
                .filter(|value| {
                    !value.is_empty()
                        && value.len() <= MAX_CONDITION_CHARS
                        && value.bytes().all(|b| b == b' ' || b.is_ascii_graphic())
                })
                .and_then(|value| header::HeaderValue::from_str(value).ok())
        };
        [
            (header::IF_NONE_MATCH, usable(&self.if_none_match)),
            (header::IF_MODIFIED_SINCE, usable(&self.if_modified_since)),
        ]
        .into_iter()
        .filter_map(|(name, value)| value.map(|value| (name, value)))
        .collect()
    }
}

/// The site of a host: without a leading `www.`, lowercase.
fn site_of(host: &str) -> String {
    let host = host.to_ascii_lowercase();
    host.strip_prefix("www.").map(str::to_owned).unwrap_or(host)
}

/// Whether `next` is on the site of `start`: the same scheme, and the same
/// host or one of its sub-domains, ignoring a leading `www.` (the import
/// window's rule).
pub fn same_site(start: &Url, next: &Url) -> bool {
    if start.scheme() != next.scheme()
        || (start.scheme() == "http"
            && start.port_or_known_default() != next.port_or_known_default())
    {
        return false;
    }
    let (Some(a), Some(b)) = (start.host_str(), next.host_str()) else {
        return false;
    };
    let site = site_of(a);
    let host = b.to_ascii_lowercase();
    !site.is_empty() && (host == site || host.ends_with(&format!(".{site}")))
}

/// Whether the app reads `url`: `https`, or `http` on this computer (tests),
/// with no user name or password.
pub fn is_allowed(url: &Url) -> bool {
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    match url.scheme() {
        "https" => url.host_str().is_some_and(|host| !host.is_empty()),
        "http" => matches!(url.host_str(), Some("127.0.0.1" | "localhost")),
        _ => false,
    }
}

/// Where a redirect from `at` to `location` is followed, for a fetch that
/// started at `start`: the address itself when it is on the same site and
/// the app reads it; its `https://` form when it is the same site's
/// `http://` address (sites forward to plain http by mistake, and this app
/// never reads plain http); otherwise nowhere, and the redirect is handed
/// back as the answer.
pub fn redirect_target(start: &Url, at: &Url, location: &str) -> Option<Url> {
    let next = at.join(location.trim()).ok()?;
    if same_site(start, &next) && is_allowed(&next) {
        return Some(next);
    }
    if start.scheme() != "https" || next.scheme() != "http" {
        return None;
    }
    // The same host, path and query, at https; a port is kept only when it is not http's own.
    let mut secure = next.clone();
    let port = next.port().filter(|port| *port != 80);
    secure.set_scheme("https").ok()?;
    secure.set_port(port).ok()?;
    (same_site(start, &secure) && is_allowed(&secure)).then_some(secure)
}

/// The one client every request of this module goes through, made at the
/// first request (once the TLS provider is installed) and kept: its
/// connections are used again. A time limit is set on each request, not
/// here. No cookie store, no referrer, no redirects followed by itself.
fn shared_client() -> reqwest::Result<Client> {
    static CLIENT: Mutex<Option<Client>> = Mutex::new(None);
    let mut kept = CLIENT
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(client) = kept.as_ref() {
        // A clone shares the connections.
        return Ok(client.clone());
    }
    let client = Client::builder()
        .user_agent(USER_AGENT)
        // A redirect would otherwise send the address it came from.
        .referer(false)
        // Redirects are followed here, one request at a time (see `redirect_target`).
        .redirect(redirect::Policy::none())
        .connect_timeout(Duration::from_secs(20))
        // Compressed answers, unpacked before they are read (the owner agreed, 0.42).
        .gzip(true)
        .build()?;
    *kept = Some(client.clone());
    Ok(client)
}

/// Fetches `address`: its answer, whatever the status, or why there is none.
/// The app asks through [`fetch_page_if`]; the tests ask this way.
#[cfg(test)]
pub async fn fetch_page(address: &str) -> Result<FetchedPage, String> {
    fetch_page_if(address, &Conditions::default()).await
}

/// Fetches `address`: its answer, whatever the status, or why there is none,
/// saying what the app has of it already (`conditions`): a site whose page
/// has not changed answers 304, with no text.
pub async fn fetch_page_if(address: &str, conditions: &Conditions) -> Result<FetchedPage, String> {
    let (url, mut response) = request_with(
        address,
        "text/html, application/json;q=0.9, application/xml;q=0.8, text/*;q=0.5",
        TIMEOUT,
        &conditions.headers(),
    )
    .await?;
    let head = Head::of(&response);
    let mut body = Vec::new();
    let mut cut = false;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "The answer was cut off.".to_owned())?
    {
        let room = MAX_FETCHED_BYTES - body.len();
        if chunk.len() > room {
            cut = true;
        }
        body.extend_from_slice(&chunk[..chunk.len().min(room)]);
        if body.len() >= MAX_FETCHED_BYTES {
            // Anything more is not read: the answer is longer than this app keeps.
            cut = cut
                || response
                    .chunk()
                    .await
                    .ok()
                    .flatten()
                    .is_some_and(|more| !more.is_empty());
            break;
        }
    }
    // A packed file (a sitemap.xml.gz) is unpacked here (see `packedbody`).
    let (body, content_type) =
        crate::packedbody::unpacked(url.path(), &head.content_type, body, MAX_FETCHED_BYTES);
    Ok(FetchedPage {
        url: url.to_string(),
        final_url: head.final_url,
        status: head.status,
        content_type,
        text: String::from_utf8_lossy(&body).into_owned(),
        retry_after: head.retry_after,
        cut,
        etag: head.etag,
        last_modified: head.last_modified,
    })
}

/// What an answer says of itself, besides its body.
pub(crate) struct Head {
    pub final_url: String,
    pub status: u16,
    /// Lowercase, without parameters; empty when absent.
    pub content_type: String,
    pub retry_after: Option<String>,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
}

impl Head {
    pub(crate) fn of(response: &reqwest::Response) -> Self {
        let text_header = |name: header::HeaderName| {
            response
                .headers()
                .get(name)
                .and_then(|value| value.to_str().ok())
                .map(str::to_owned)
        };
        Self {
            final_url: response.url().to_string(),
            status: response.status().as_u16(),
            content_type: text_header(header::CONTENT_TYPE)
                .map(|value| {
                    value
                        .split(';')
                        .next()
                        .unwrap_or_default()
                        .trim()
                        .to_ascii_lowercase()
                })
                .unwrap_or_default(),
            retry_after: text_header(header::RETRY_AFTER),
            etag: text_header(header::ETAG)
                .filter(|value| !value.is_empty() && value.len() <= MAX_CONDITION_CHARS),
            last_modified: text_header(header::LAST_MODIFIED)
                .filter(|value| !value.is_empty() && value.len() <= MAX_CONDITION_CHARS),
        }
    }
}

/// Asks for `address` as the app, following redirects on the same site
/// (see [`redirect_target`]), within `timeout` for the whole answer: the
/// address asked, and the answer whose body is still to be read.
pub(crate) async fn request(
    address: &str,
    accept: &str,
    timeout: Duration,
) -> Result<(Url, reqwest::Response), String> {
    request_with(address, accept, timeout, &[]).await
}

/// [`request`], with headers of its own added to each request (the
/// conditions of [`fetch_page_if`]; nothing else is ever added).
pub(crate) async fn request_with(
    address: &str,
    accept: &str,
    timeout: Duration,
    extra: &[(header::HeaderName, header::HeaderValue)],
) -> Result<(Url, reqwest::Response), String> {
    let url = Url::parse(address.trim()).map_err(|_| "That is not a web address.".to_owned())?;
    if !is_allowed(&url) {
        return Err("This app does not read that address.".to_owned());
    }
    let client = shared_client().map_err(|error| error.to_string())?;
    let started = Instant::now();
    let mut at = url.clone();
    let mut redirects = 0;
    let response = loop {
        let left = timeout.saturating_sub(started.elapsed());
        if left.is_zero() {
            return Err("The site did not answer in time.".to_owned());
        }
        let mut asked = client.get(at.clone()).header(header::ACCEPT, accept);
        for (name, value) in extra {
            asked = asked.header(name.clone(), value.clone());
        }
        let response = asked.timeout(left).send().await.map_err(|error| {
            if error.is_timeout() {
                "The site did not answer in time.".to_owned()
            } else {
                "The site could not be reached.".to_owned()
            }
        })?;
        let location = response
            .status()
            .is_redirection()
            .then(|| response.headers().get(header::LOCATION))
            .flatten()
            .and_then(|value| value.to_str().ok());
        let Some(next) = location.and_then(|location| redirect_target(&url, &at, location)) else {
            break response;
        };
        if redirects >= MAX_REDIRECTS {
            return Err(
                "The site forwarded the address too many times, so the page was not read."
                    .to_owned(),
            );
        }
        redirects += 1;
        at = next;
    };
    Ok((url, response))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::tiles::download::tests::{MockServer, Reply};

    fn ensure_crypto() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }

    #[tokio::test]
    async fn reads_a_page_as_the_app_without_cookies_or_browser_headers() {
        ensure_crypto();
        let server = MockServer::start(Arc::new(|path, _| match path {
            "/wiki/Start" => Reply {
                body: "<p>Hello</p>".into(),
                ..Reply::status(200)
            }
            .header("Content-Type", "text/html; charset=UTF-8")
            .header("Set-Cookie", "session=1"),
            "/moved" => Reply::status(301).header("Location", "/wiki/Start"),
            "/away" => Reply::status(302).header("Location", "https://elsewhere.invalid/x"),
            "/slow-down" => Reply::status(429).header("Retry-After", "120"),
            _ => Reply::status(404),
        }))
        .await;

        let page = fetch_page(&server.url("/wiki/Start")).await.unwrap();
        assert_eq!(page.status, 200);
        assert_eq!(page.content_type, "text/html");
        assert_eq!(page.text, "<p>Hello</p>");
        // A second request carries no cookie from the first.
        let moved = fetch_page(&server.url("/moved")).await.unwrap();
        assert_eq!(moved.status, 200);
        assert!(moved.final_url.ends_with("/wiki/Start"));
        for seen in server.seen() {
            assert_eq!(seen.headers["user-agent"], USER_AGENT);
            for absent in ["cookie", "referer", "origin", "sec-fetch-mode"] {
                assert!(!seen.headers.contains_key(absent), "{absent} was sent");
            }
        }

        // A redirect off the site is not followed; the answer is handed back.
        let away = fetch_page(&server.url("/away")).await.unwrap();
        assert_eq!(away.status, 302);
        let slow = fetch_page(&server.url("/slow-down")).await.unwrap();
        assert_eq!(
            (slow.status, slow.retry_after.as_deref()),
            (429, Some("120"))
        );
        assert_eq!(fetch_page(&server.url("/gone")).await.unwrap().status, 404);
    }

    #[tokio::test]
    async fn asks_for_compressed_answers_and_marks_an_answer_cut_at_the_limit() {
        use std::io::Write;
        ensure_crypto();
        let mut packed = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        packed.write_all(b"<p>Packed</p>").unwrap();
        let packed = packed.finish().unwrap();
        let server = MockServer::start(Arc::new(move |path, _| match path {
            "/packed" => Reply {
                body: packed.clone(),
                ..Reply::status(200)
            }
            .header("Content-Type", "text/html")
            .header("Content-Encoding", "gzip"),
            "/long" => Reply {
                body: vec![b'a'; MAX_FETCHED_BYTES + 10],
                ..Reply::status(200)
            }
            .header("Content-Type", "text/plain"),
            "/exact" => Reply {
                body: vec![b'b'; MAX_FETCHED_BYTES],
                ..Reply::status(200)
            }
            .header("Content-Type", "text/plain"),
            _ => Reply::status(404),
        }))
        .await;
        let page = fetch_page(&server.url("/packed")).await.unwrap();
        assert_eq!(page.text, "<p>Packed</p>");
        assert!(!page.cut);
        assert!(server.seen()[0].headers["accept-encoding"].contains("gzip"));
        let long = fetch_page(&server.url("/long")).await.unwrap();
        assert!(long.cut);
        assert_eq!(long.text.len(), MAX_FETCHED_BYTES);
        let exact = fetch_page(&server.url("/exact")).await.unwrap();
        assert!(!exact.cut);
        // Not cut: the field is left out of the answer.
        assert!(!serde_json::to_string(&page).unwrap().contains("cut"));
    }

    #[tokio::test]
    async fn sends_back_what_the_site_said_and_hands_over_a_304() {
        ensure_crypto();
        let server = MockServer::start(Arc::new(|path, count| match (path, count) {
            ("/wiki/Bells", 0) => Reply {
                body: "<p>Ring</p>".into(),
                ..Reply::status(200)
            }
            .header("Content-Type", "text/html")
            .header("ETag", "\"v1\"")
            .header("Last-Modified", "Tue, 01 Dec 2026 10:00:00 GMT"),
            ("/wiki/Bells", _) => Reply::status(304).header("ETag", "\"v1\""),
            _ => Reply::status(404),
        }))
        .await;
        let first = fetch_page(&server.url("/wiki/Bells")).await.unwrap();
        assert_eq!(first.etag.as_deref(), Some("\"v1\""));
        assert_eq!(
            first.last_modified.as_deref(),
            Some("Tue, 01 Dec 2026 10:00:00 GMT")
        );
        let conditions = Conditions {
            if_none_match: first.etag.clone(),
            if_modified_since: first.last_modified.clone(),
        };
        let again = fetch_page_if(&server.url("/wiki/Bells"), &conditions)
            .await
            .unwrap();
        assert_eq!(again.status, 304);
        assert_eq!(again.text, "");
        let seen = server.seen();
        // The first request says nothing it does not have; the second sends back what the site said.
        assert!(!seen[0].headers.contains_key("if-none-match"));
        assert!(!seen[0].headers.contains_key("if-modified-since"));
        assert_eq!(seen[1].headers["if-none-match"], "\"v1\"");
        assert_eq!(
            seen[1].headers["if-modified-since"],
            "Tue, 01 Dec 2026 10:00:00 GMT"
        );
        for one in &seen {
            assert_eq!(one.headers["user-agent"], USER_AGENT);
            assert!(!one.headers.contains_key("cookie"));
        }
        // A value no header can carry is not sent: the page is asked for in full.
        let odd = Conditions {
            if_none_match: Some("a\nb".to_owned()),
            if_modified_since: Some(String::new()),
        };
        assert!(odd.headers().is_empty());
        // Nothing to say: left out of the answer.
        let json = serde_json::to_string(&again).unwrap();
        assert!(!json.contains("lastModified"), "{json}");
    }

    #[tokio::test]
    async fn refuses_addresses_it_does_not_read() {
        for address in [
            "ftp://example.org/x",
            "http://example.org/x",
            "https://user:secret@example.org/x",
            "not an address",
        ] {
            assert!(fetch_page(address).await.is_err(), "{address}");
        }
    }

    #[tokio::test]
    async fn follows_a_chain_of_redirects_on_the_site_and_no_more_than_five() {
        ensure_crypto();
        let server = MockServer::start(Arc::new(|path, _| match path {
            "/a" => Reply::status(301).header("Location", "/b"),
            "/b" => Reply::status(302).header("Location", "c?from=b"),
            path if path.starts_with("/c?") => Reply {
                body: "<p>C</p>".into(),
                ..Reply::status(200)
            }
            .header("Content-Type", "text/html"),
            path if path.starts_with("/loop") => {
                let n: u32 = path[5..].parse().unwrap_or(0);
                Reply::status(302).header("Location", &format!("/loop{}", n + 1))
            }
            _ => Reply::status(404),
        }))
        .await;
        let page = fetch_page(&server.url("/a")).await.unwrap();
        assert_eq!(page.status, 200);
        assert_eq!(page.text, "<p>C</p>");
        assert!(page.final_url.ends_with("/c?from=b"), "{}", page.final_url);
        assert!(page.url.ends_with("/a"));
        // Five forwards are followed; the sixth is refused, and nothing more is asked.
        let error = fetch_page(&server.url("/loop0")).await.unwrap_err();
        assert!(error.contains("too many times"), "{error}");
        let asked = server
            .seen()
            .iter()
            .filter(|seen| seen.path.starts_with("/loop"))
            .count();
        assert_eq!(asked, 6);
        for seen in server.seen() {
            assert_eq!(seen.headers["user-agent"], USER_AGENT);
            for absent in ["cookie", "referer"] {
                assert!(!seen.headers.contains_key(absent), "{absent} was sent");
            }
        }
    }

    #[test]
    fn follows_a_forward_to_plain_http_on_the_same_site_at_https() {
        let url = |text: &str| Url::parse(text).unwrap();
        let start = url("https://wiki.example.org/Old_name");
        let target = |location: &str| redirect_target(&start, &start, location);
        // The same site's http address: followed at https, the same host, path and query.
        assert_eq!(
            target("http://wiki.example.org/New_name?x=1"),
            Some(url("https://wiki.example.org/New_name?x=1"))
        );
        assert_eq!(
            target("http://wiki.example.org:80/New_name"),
            Some(url("https://wiki.example.org/New_name"))
        );
        assert_eq!(
            target("http://www.wiki.example.org/New_name"),
            Some(url("https://www.wiki.example.org/New_name"))
        );
        // On the site at https, followed as it is; relative too.
        assert_eq!(
            target("/New_name"),
            Some(url("https://wiki.example.org/New_name"))
        );
        // Off the site, at http or https, or with a user name: not followed.
        assert_eq!(target("http://elsewhere.example/New_name"), None);
        assert_eq!(target("https://elsewhere.example/New_name"), None);
        assert_eq!(target("http://user:pw@wiki.example.org/New_name"), None);
        assert_eq!(target("ftp://wiki.example.org/New_name"), None);
        // A fetch that started at http (only on this computer, in tests) is never moved to https.
        let local = url("http://127.0.0.1:8080/a");
        assert_eq!(
            redirect_target(&local, &local, "/b"),
            Some(url("http://127.0.0.1:8080/b"))
        );
        assert_eq!(
            redirect_target(&local, &local, "http://example.org/b"),
            None
        );
    }

    #[test]
    fn tells_the_same_site() {
        let url = |text: &str| Url::parse(text).unwrap();
        let start = url("https://www.example.org/wiki/A");
        assert!(same_site(&start, &url("https://example.org/b")));
        assert!(same_site(&start, &url("https://en.example.org/b")));
        assert!(!same_site(&start, &url("https://example.com/b")));
        assert!(!same_site(&start, &url("http://example.org/b")));
        assert!(!same_site(&start, &url("https://badexample.org/b")));
    }
}
