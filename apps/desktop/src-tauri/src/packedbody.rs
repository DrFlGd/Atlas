//! A fetched answer that is a packed file (gzip), such as a sitemap a site
//! serves as `sitemap.xml.gz`: unpacked here, on this computer, before the
//! web app sees it as text. An answer packed only on the way (its
//! `Content-Encoding`, which the app's requests ask for) comes unpacked
//! from the client already; this is for a file that is packed itself. A
//! body packed in some other way, or not packed, is left
//! as it came. What is unpacked is cut at the same limit as any answer, so
//! a small file that unpacks to a very large one costs no more than that.

use std::io::Read;

/// Whether an answer is a packed (gzip) file: its body begins with gzip's
/// mark, and its address ends with `.gz` or its type says gzip.
pub fn is_packed(path: &str, content_type: &str, body: &[u8]) -> bool {
    body.starts_with(&[0x1f, 0x8b])
        && (path.to_ascii_lowercase().ends_with(".gz")
            || matches!(
                content_type,
                "application/gzip" | "application/x-gzip" | "application/gzip-compressed"
            ))
}

/// The body of an answer, unpacked when it is a packed file (see
/// [`is_packed`]), at most `limit` bytes; with the type the unpacked file
/// has (`application/xml` for a `.xml.gz`, else the type as it came). An
/// answer that cannot be unpacked is kept as it came.
pub fn unpacked(path: &str, content_type: &str, body: Vec<u8>, limit: usize) -> (Vec<u8>, String) {
    if !is_packed(path, content_type, &body) {
        return (body, content_type.to_owned());
    }
    let mut out = Vec::new();
    let read = flate2::read::MultiGzDecoder::new(body.as_slice())
        .take(limit as u64)
        .read_to_end(&mut out);
    if read.is_err() {
        return (body, content_type.to_owned());
    }
    let lower = path.to_ascii_lowercase();
    let unpacked_type = if lower.ends_with(".xml.gz") {
        "application/xml".to_owned()
    } else if lower.ends_with(".txt.gz") {
        "text/plain".to_owned()
    } else {
        content_type.to_owned()
    };
    (out, unpacked_type)
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use super::*;

    fn packed(text: &str) -> Vec<u8> {
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(text.as_bytes()).unwrap();
        encoder.finish().unwrap()
    }

    #[test]
    fn unpacks_a_packed_sitemap() {
        let xml = "<urlset><url><loc>https://wiki.example.org/a</loc></url></urlset>";
        let (body, kind) = unpacked(
            "/sitemap.xml.gz",
            "application/x-gzip",
            packed(xml),
            1 << 20,
        );
        assert_eq!(String::from_utf8(body).unwrap(), xml);
        assert_eq!(kind, "application/xml");
        // By its type alone, too.
        let (body, kind) = unpacked("/sitemap", "application/gzip", packed(xml), 1 << 20);
        assert_eq!(String::from_utf8(body).unwrap(), xml);
        assert_eq!(kind, "application/gzip");
    }

    #[test]
    fn leaves_other_answers_as_they_came() {
        let (body, kind) = unpacked("/page.html", "text/html", b"<p>Hi</p>".to_vec(), 1 << 20);
        assert_eq!(body, b"<p>Hi</p>");
        assert_eq!(kind, "text/html");
        // A .gz address whose body is not packed, and a packed body that is broken.
        let (body, _) = unpacked("/a.xml.gz", "text/xml", b"<urlset/>".to_vec(), 1 << 20);
        assert_eq!(body, b"<urlset/>");
        let broken = vec![0x1f, 0x8b, 1, 2, 3];
        let (body, _) = unpacked("/a.xml.gz", "application/x-gzip", broken.clone(), 1 << 20);
        assert_eq!(body, broken);
    }

    #[test]
    fn cuts_what_unpacks_at_the_limit() {
        let long = "x".repeat(100_000);
        let (body, _) = unpacked("/big.xml.gz", "application/gzip", packed(&long), 1000);
        assert_eq!(body.len(), 1000);
    }
}
