//! Mind Bank core: everything that touches files lives here, behind the
//! `VaultStore` trait. The UI talks to `api::Api` with page ids only.

pub mod api;
pub mod changelog;
pub mod frontmatter;
pub mod history;
pub mod id;
pub mod index;
pub mod lists;
pub mod markup;
pub mod names;
pub mod sample;
pub mod search;
pub mod settings;
pub mod trash;
pub mod vault;
pub mod watch;
pub mod workspace;

pub use api::Api;
pub use workspace::Workspace;

use jiff::{civil, tz::TimeZone, SignedDuration, Timestamp, ZonedDateTime};

const ISO: &str = "%Y-%m-%dT%H:%M:%S%:z";

/// Local time with its offset, e.g. `2026-12-09T10:15:00+02:00`.
pub fn now_iso() -> String {
    ZonedDateTime::now().strftime(ISO).to_string()
}

/// Milliseconds since the Unix epoch.
pub fn now_ms() -> i64 {
    Timestamp::now().as_millisecond()
}

/// A moment (milliseconds since the Unix epoch) as local time in the form of `now_iso`.
pub fn iso_of_ms(ms: i64) -> Option<String> {
    let t = Timestamp::from_millisecond(ms).ok()?;
    Some(t.to_zoned_datetime(TimeZone::system()).strftime(ISO).to_string())
}

/// Name stamp of history versions and trash entries: local time to the
/// millisecond, `20261209T101500123`. Sorts in time order as text.
pub fn stamp_now() -> String {
    let z = ZonedDateTime::now();
    format!("{}{:03}", z.strftime("%Y%m%dT%H%M%S"), z.millisecond())
}

/// The local time of a stamp (see `stamp_now`). Zeros added after the
/// milliseconds (to keep two stamps of the same millisecond apart) are allowed.
fn parse_stamp(stamp: &str) -> Option<ZonedDateTime> {
    let (main, extra) = (stamp.get(..18)?, &stamp[18..]);
    if !extra.bytes().all(|b| b == b'0') || !main[15..].bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let dt = civil::DateTime::strptime("%Y%m%dT%H%M%S", &main[..15]).ok()?;
    let ms: i64 = main[15..].parse().ok()?;
    let dt = dt.checked_add(SignedDuration::from_millis(ms)).ok()?;
    dt.to_zoned_datetime(TimeZone::system()).ok()
}

/// A stamp as ISO local time; the stamp itself if it is not one.
pub fn stamp_to_iso(stamp: &str) -> String {
    parse_stamp(stamp)
        .map(|z| z.strftime(ISO).to_string())
        .unwrap_or_else(|| stamp.to_string())
}

/// A stamp as milliseconds since the Unix epoch; 0 if it is not one.
pub fn stamp_ms(stamp: &str) -> i64 {
    parse_stamp(stamp)
        .map(|z| z.timestamp().as_millisecond())
        .unwrap_or(0)
}

pub fn sha256_hex(data: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    hex::encode(Sha256::digest(data))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stamps() {
        let s = stamp_now();
        assert_eq!(s.len(), 18);
        assert!(s.as_bytes()[8] == b'T');
        let ms = stamp_ms(&s);
        assert!((now_ms() - ms).abs() < 5_000, "{s} → {ms}");
        // a stamp made unique with an added zero is the same moment
        assert_eq!(stamp_ms(&format!("{s}0")), ms);
        assert_eq!(stamp_to_iso(&s), iso_of_ms(ms).unwrap());
        assert_eq!(stamp_ms("not a stamp"), 0);
        assert_eq!(stamp_ms("20261209T1015001x3"), 0);
        assert_eq!(stamp_to_iso("vanha"), "vanha");
        let iso = now_iso();
        assert_eq!(iso.len(), 25, "{iso}");
        assert_eq!(&iso[22..23], ":");
    }
    #[test]
    fn sha() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
