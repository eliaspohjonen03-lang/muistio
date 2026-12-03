//! File and folder naming rules.

/// Characters Windows forbids in file names (also forbidden on Android's FAT).
const FORBIDDEN: &[char] = &['<', '>', ':', '"', '/', '\\', '|', '?', '*'];
const RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];
pub const MAX_NAME: usize = 120;

/// Turns a page title into a safe file stem (without extension).
pub fn sanitize(title: &str) -> String {
    let mut s: String = title
        .chars()
        .map(|c| {
            if FORBIDDEN.contains(&c) || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    s = s.trim().trim_end_matches(['.', ' ']).to_string();
    if s.starts_with('.') {
        s = format!("_{}", &s[1..]);
    }
    if s.is_empty() {
        s = "_".into();
    }
    if RESERVED.iter().any(|r| r.eq_ignore_ascii_case(&s)) {
        s.push('_');
    }
    if s.chars().count() > MAX_NAME {
        s = s
            .chars()
            .take(MAX_NAME)
            .collect::<String>()
            .trim_end()
            .to_string();
    }
    s
}

/// Adds ` (2)`, ` (3)` … until `taken` reports the name free.
/// The comparison is case-insensitive because Windows file systems are.
pub fn unique(stem: &str, taken: impl Fn(&str) -> bool) -> String {
    if !taken(stem) {
        return stem.to_string();
    }
    let mut i = 2;
    loop {
        let suffix = format!(" ({i})");
        let base: String = stem
            .chars()
            .take(MAX_NAME - suffix.chars().count())
            .collect();
        let cand = format!("{}{}", base.trim_end(), suffix);
        if !taken(&cand) {
            return cand;
        }
        i += 1;
    }
}

/// Attachment names keep only a conservative set of characters.
pub fn sanitize_attachment(name: &str) -> String {
    let s = sanitize(name);
    s.replace(' ', "-")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sanitizes() {
        assert_eq!(sanitize("a/b:c?"), "a_b_c_");
        assert_eq!(sanitize("  Nimi. "), "Nimi");
        assert_eq!(sanitize("CON"), "CON_");
        assert_eq!(sanitize(".hidden"), "_hidden");
        assert_eq!(sanitize(&"x".repeat(300)).chars().count(), 120);
        assert_eq!(sanitize("Sähkösuunnitelma"), "Sähkösuunnitelma");
    }
    #[test]
    fn unique_names() {
        let taken = ["a", "a (2)"];
        assert_eq!(
            unique("a", |n| taken.iter().any(|t| t.eq_ignore_ascii_case(n))),
            "a (3)"
        );
        assert_eq!(unique("b", |_| false), "b");
    }
}
