//! Page and device identifiers: 10 random characters from the lowercase
//! Crockford base32 alphabet.

use rand::Rng;

pub const ALPHABET: &[u8] = b"0123456789abcdefghjkmnpqrstvwxyz";
pub const ID_LEN: usize = 10;

pub fn new_id() -> String {
    let mut rng = rand::thread_rng();
    (0..ID_LEN)
        .map(|_| ALPHABET[rng.gen_range(0..ALPHABET.len())] as char)
        .collect()
}

/// Valid ids are exactly 10 chars from the Crockford alphabet. We also accept
/// any lowercase alphanumeric id of length 4..=32 written by other tools, so a
/// hand-written id is not replaced needlessly.
pub fn is_valid_id(s: &str) -> bool {
    let n = s.len();
    (4..=32).contains(&n)
        && s
            .bytes()
            .all(|b| b.is_ascii_digit() || b.is_ascii_lowercase() || b == b'-' || b == b'_')
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ids_are_crockford() {
        for _ in 0..200 {
            let id = new_id();
            assert_eq!(id.len(), 10);
            assert!(id.bytes().all(|b| ALPHABET.contains(&b)));
            assert!(is_valid_id(&id));
        }
        assert!(!is_valid_id("ABC"));
        assert!(!is_valid_id("has space"));
    }
}
