//! Frontmatter: a flat `key: value` YAML block between `---` lines at the top
//! of a page. Unknown lines are kept verbatim so that other tools' fields
//! survive; only the lines of keys we change are rewritten.

#[derive(Debug, Clone, PartialEq)]
pub struct Doc {
    /// `None` = file has no frontmatter.
    pub fm: Option<Frontmatter>,
    pub body: String,
    /// Line ending detected in the frontmatter (`\n` or `\r\n`).
    pub nl: &'static str,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Frontmatter {
    pub lines: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct FrontmatterError(pub String);

fn is_key_line(l: &str) -> Option<(&str, &str)> {
    if l.starts_with([' ', '\t', '-', '#']) {
        return None;
    }
    let i = l.find(':')?;
    let key = &l[..i];
    if key.is_empty()
        || !key
            .chars()
            .all(|c| c.is_alphanumeric() || c == '_' || c == '-' || c == '.')
    {
        return None;
    }
    let rest = &l[i + 1..];
    if !rest.is_empty() && !rest.starts_with([' ', '\t']) {
        return None;
    }
    Some((key, rest.trim()))
}

/// Parses a full file. A file whose first line is `---` but which has no
/// closing line, or whose block contains lines that are not YAML-like, is
/// reported as broken.
pub fn parse(text: &str) -> Result<Doc, FrontmatterError> {
    let t = text.strip_prefix('\u{feff}').unwrap_or(text);
    let nl = if t.contains("\r\n") { "\r\n" } else { "\n" };
    let first_end = t.find('\n').unwrap_or(t.len());
    let first = t[..first_end].trim_end_matches('\r');
    if first != "---" {
        return Ok(Doc {
            fm: None,
            body: text.to_string(),
            nl,
        });
    }
    let mut lines = Vec::new();
    let mut pos = (first_end + 1).min(t.len());
    loop {
        if pos >= t.len() {
            return Err(FrontmatterError("closing --- missing".into()));
        }
        let end = t[pos..].find('\n').map(|i| pos + i).unwrap_or(t.len());
        let line = t[pos..end].trim_end_matches('\r');
        let next = (end + 1).min(t.len());
        if line == "---" || line == "..." {
            let body = if end >= t.len() {
                String::new()
            } else {
                t[next..].to_string()
            };
            return Ok(Doc {
                fm: Some(Frontmatter { lines }),
                body,
                nl,
            });
        }
        let ok = line.trim().is_empty()
            || line.starts_with('#')
            || line.starts_with([' ', '\t'])
            || line.starts_with("- ")
            || is_key_line(line).is_some();
        if !ok {
            return Err(FrontmatterError(format!("unexpected line: {line}")));
        }
        lines.push(line.to_string());
        pos = next;
        if end >= t.len() {
            return Err(FrontmatterError("closing --- missing".into()));
        }
    }
}

pub fn unquote(v: &str) -> String {
    let v = v.trim();
    // strip trailing comment for plain scalars
    if let Some(s) = v.strip_prefix('"') {
        let mut out = String::new();
        let mut it = s.chars();
        while let Some(c) = it.next() {
            match c {
                '"' => break,
                '\\' => match it.next() {
                    Some('n') => out.push('\n'),
                    Some('r') => out.push('\r'),
                    Some('t') => out.push('\t'),
                    Some(o) => out.push(o),
                    None => {}
                },
                c => out.push(c),
            }
        }
        return out;
    }
    if let Some(s) = v.strip_prefix('\'') {
        let inner = s.strip_suffix('\'').unwrap_or(s);
        return inner.replace("''", "'");
    }
    match v.find(" #") {
        Some(i) => v[..i].trim_end().to_string(),
        None => v.to_string(),
    }
}

pub fn quote(v: &str) -> String {
    let needs = v.is_empty()
        || v.starts_with([
            ' ', '-', '?', ':', ',', '[', ']', '{', '}', '#', '&', '*', '!', '|', '>', '\'', '"',
            '%', '@', '`',
        ])
        || v.ends_with(' ')
        || v.contains(": ")
        || v.contains(" #")
        || v.contains(['\n', '\r'])
        || matches!(
            v.to_ascii_lowercase().as_str(),
            "true" | "false" | "null" | "yes" | "no" | "~"
        )
        || v.parse::<f64>().is_ok();
    if needs {
        format!(
            "\"{}\"",
            v.replace('\\', "\\\\")
                .replace('"', "\\\"")
                .replace('\n', "\\n")
                .replace('\r', "\\r")
        )
    } else {
        v.to_string()
    }
}

impl Frontmatter {
    pub fn get(&self, key: &str) -> Option<String> {
        self.lines.iter().find_map(|l| match is_key_line(l) {
            Some((k, v)) if k == key => Some(unquote(v)),
            _ => None,
        })
    }
    /// Sets a key, rewriting only its own line. New keys go after the last
    /// known key line (or at the end).
    pub fn set(&mut self, key: &str, value: &str) {
        let line = format!("{key}: {}", quote(value));
        if let Some(i) = self
            .lines
            .iter()
            .position(|l| matches!(is_key_line(l), Some((k, _)) if k == key))
        {
            if self.lines[i] != line {
                // keep a trailing comment, e.g. `color: "#fff"   # note`
                self.lines[i] = line;
            }
        } else {
            self.lines.push(line);
        }
    }
    pub fn remove(&mut self, key: &str) {
        self.lines
            .retain(|l| !matches!(is_key_line(l), Some((k, _)) if k == key));
    }
}

impl Doc {
    pub fn new(fm: Frontmatter, body: String) -> Self {
        Doc {
            fm: Some(fm),
            body,
            nl: "\n",
        }
    }
    pub fn to_text(&self) -> String {
        match &self.fm {
            None => self.body.clone(),
            Some(fm) => {
                let mut s = String::from("---");
                s.push_str(self.nl);
                for l in &fm.lines {
                    s.push_str(l);
                    s.push_str(self.nl);
                }
                s.push_str("---");
                s.push_str(self.nl);
                s.push_str(&self.body);
                s
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn roundtrip_is_exact() {
        let src = "---\nid: k7f3q2wzab\ntitle: Sähkösuunnitelma\ncolor: \"#e0621b\"   # comment\nextra:\n  - a\n---\nBody\n";
        let d = parse(src).unwrap();
        assert_eq!(d.to_text(), src);
        let fm = d.fm.as_ref().unwrap();
        assert_eq!(fm.get("id").unwrap(), "k7f3q2wzab");
        assert_eq!(fm.get("color").unwrap(), "#e0621b");
        assert_eq!(d.body, "Body\n");
    }
    #[test]
    fn crlf_roundtrip() {
        let src = "---\r\nid: abcdefghjk\r\n---\r\nRivi\r\n";
        let d = parse(src).unwrap();
        assert_eq!(d.to_text(), src);
    }
    #[test]
    fn no_frontmatter() {
        let d = parse("# Otsikko\n").unwrap();
        assert!(d.fm.is_none());
        assert_eq!(d.to_text(), "# Otsikko\n");
    }
    #[test]
    fn broken() {
        assert!(parse("---\nid: x\nno end").is_err());
        assert!(parse("---\nthis is not yaml\n---\n").is_err());
    }
    #[test]
    fn set_keeps_other_lines() {
        let mut d = parse("---\nid: a1b2c3d4e5\nfoo: bar\ntitle: Vanha\n---\nx").unwrap();
        let fm = d.fm.as_mut().unwrap();
        fm.set("title", "Uusi: nimi");
        fm.set("modified", "2026-12-03T10:00:00+02:00");
        assert_eq!(
            d.to_text(),
            "---\nid: a1b2c3d4e5\nfoo: bar\ntitle: \"Uusi: nimi\"\nmodified: 2026-12-03T10:00:00+02:00\n---\nx"
        );
        assert_eq!(d.fm.unwrap().get("title").unwrap(), "Uusi: nimi");
    }
    #[test]
    fn quoting() {
        assert_eq!(quote("#e0621b"), "\"#e0621b\"");
        assert_eq!(quote("Tavallinen"), "Tavallinen");
        assert_eq!(unquote(&quote("a \"b\" \\c")), "a \"b\" \\c");
        assert_eq!(unquote("'it''s'"), "it's");
        // a line break of any kind stays inside the value and cannot start a new key
        let v = "a\r\nid: other\rb";
        assert_eq!(quote(v), "\"a\\r\\nid: other\\rb\"");
        assert_eq!(unquote(&quote(v)), v);
    }
}
