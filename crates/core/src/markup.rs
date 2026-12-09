//! Our own markup on top of CommonMark: `[[id|Name]]` references,
//! `![[id|Name]]` embeds (subpages) and `![[_liitteet/file]]` attachments,
//! and `#tags`. Code spans and code blocks are skipped.

use std::sync::LazyLock;
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use regex::Regex;
use std::ops::Range;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ref {
    /// Page id, title (if unresolved) or attachment path.
    pub target: String,
    pub label: Option<String>,
    /// Embed alone on its own line = block embed.
    pub block: bool,
    pub embed: bool,
    pub range: Range<usize>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Markup {
    /// Page embeds (subpages) in order of appearance.
    pub embeds: Vec<Ref>,
    pub links: Vec<Ref>,
    /// Attachment paths relative to the page's folder.
    pub attachments: Vec<String>,
    pub tags: Vec<String>,
}

static REF_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(!?)\[\[([^\[\]\|\n]+)(?:\|([^\[\]\n]*))?\]\]").unwrap());
static TAG_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:^|[\s(\[])#([\p{L}\p{N}_-]+)").unwrap());
static MDIMG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"!\[[^\]\n]*\]\(([^)\s]+)(?:\s+[^)]*)?\)").unwrap());

pub fn is_attachment_target(t: &str) -> bool {
    t.contains('/') || {
        let lower = t.to_ascii_lowercase();
        [
            ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".m4a", ".opus", ".ogg", ".mp3",
            ".wav", ".webm", ".mp4", ".pdf",
        ]
        .iter()
        .any(|e| lower.ends_with(e))
    }
}

pub fn attachment_kind(path: &str) -> Option<&'static str> {
    let l = path.to_ascii_lowercase();
    if l.ends_with(".excalidraw.svg") {
        Some("drawing")
    } else if [".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]
        .iter()
        .any(|e| l.ends_with(e))
    {
        Some("image")
    } else if [".m4a", ".opus", ".ogg", ".weba", ".mp3", ".wav"]
        .iter()
        .any(|e| l.ends_with(e))
    {
        Some("audio")
    } else if [".mp4", ".webm"].iter().any(|e| l.ends_with(e)) {
        Some("video")
    } else {
        None
    }
}

/// Byte ranges of code (fenced/indented blocks, inline code) and raw HTML,
/// where our markup is not recognised.
pub fn code_ranges(body: &str) -> Vec<Range<usize>> {
    let mut out: Vec<Range<usize>> = Vec::new();
    let opts = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    for (ev, r) in Parser::new_ext(body, opts).into_offset_iter() {
        match ev {
            Event::Start(Tag::CodeBlock(_)) => out.push(r),
            Event::Code(_) => out.push(r),
            Event::Html(_) => out.push(r),
            Event::End(TagEnd::CodeBlock) => {}
            _ => {}
        }
    }
    out.sort_by_key(|r| r.start);
    out
}

fn in_ranges(rs: &[Range<usize>], i: usize) -> bool {
    rs.iter().any(|r| r.start <= i && i < r.end)
}

fn line_bounds(body: &str, start: usize, end: usize) -> (usize, usize) {
    let ls = body[..start].rfind('\n').map(|i| i + 1).unwrap_or(0);
    let le = body[end..]
        .find('\n')
        .map(|i| end + i)
        .unwrap_or(body.len());
    (ls, le)
}

pub fn find_refs(body: &str) -> Vec<Ref> {
    let code = code_ranges(body);
    let mut out = Vec::new();
    for c in REF_RE.captures_iter(body) {
        let m = c.get(0).unwrap();
        if in_ranges(&code, m.start()) {
            continue;
        }
        let embed = !c[1].is_empty();
        let target = c[2].trim().to_string();
        let label = c.get(3).map(|l| l.as_str().to_string());
        let (ls, le) = line_bounds(body, m.start(), m.end());
        let block = embed && body[ls..le].trim() == m.as_str();
        out.push(Ref {
            target,
            label,
            block,
            embed,
            range: m.range(),
        });
    }
    out
}

pub fn parse(body: &str) -> Markup {
    let code = code_ranges(body);
    let mut mk = Markup::default();
    for r in find_refs(body) {
        if r.embed && is_attachment_target(&r.target) {
            if !mk.attachments.contains(&r.target) {
                mk.attachments.push(r.target);
            }
        } else if r.embed {
            mk.embeds.push(r);
        } else {
            mk.links.push(r);
        }
    }
    for c in MDIMG_RE.captures_iter(body) {
        let m = c.get(0).unwrap();
        if in_ranges(&code, m.start()) {
            continue;
        }
        let p = c[1].to_string();
        if !p.contains("://") && !p.starts_with("data:") && !mk.attachments.contains(&p) {
            mk.attachments.push(p);
        }
    }
    // tags: skip code and the inside of [[...]]
    let refs: Vec<Range<usize>> = REF_RE.find_iter(body).map(|m| m.range()).collect();
    for c in TAG_RE.captures_iter(body) {
        let g = c.get(1).unwrap();
        let hash = g.start() - 1;
        if in_ranges(&code, hash) || in_ranges(&refs, hash) {
            continue;
        }
        let t = g.as_str().trim_end_matches(['-', '_']);
        if t.is_empty() || !t.chars().any(|ch| ch.is_alphabetic()) {
            continue;
        }
        let t = t.to_lowercase();
        if !mk.tags.contains(&t) {
            mk.tags.push(t);
        }
    }
    mk
}

/// Rewrites references. `f(target, label, embed)` returns the new
/// `(target, label)` or `None` to keep the reference unchanged.
pub fn rewrite_refs(
    body: &str,
    mut f: impl FnMut(&str, Option<&str>, bool) -> Option<(String, Option<String>)>,
) -> String {
    let refs = find_refs(body);
    let mut out = String::with_capacity(body.len());
    let mut last = 0;
    for r in refs {
        if let Some((t, l)) = f(&r.target, r.label.as_deref(), r.embed) {
            let new = format!(
                "{}[[{}{}]]",
                if r.embed { "!" } else { "" },
                t,
                l.map(|l| format!("|{}", l.replace(['[', ']', '|', '\n'], "")))
                    .unwrap_or_default()
            );
            out.push_str(&body[last..r.range.start]);
            out.push_str(&new);
            last = r.range.end;
        }
    }
    out.push_str(&body[last..]);
    out
}

/// Removes every embed of `id`. A block embed takes its line (and one
/// surrounding blank line) with it; an inline embed leaves the text around it.
pub fn remove_embed(body: &str, id: &str) -> String {
    let mut s = body.to_string();
    loop {
        let r = match find_refs(&s)
            .into_iter()
            .find(|r| r.embed && r.target == id)
        {
            Some(r) => r,
            None => return s,
        };
        if r.block {
            let (ls, le) = line_bounds(&s, r.range.start, r.range.end);
            let mut end = if le < s.len() { le + 1 } else { le };
            let mut start = ls;
            // swallow one blank line so paragraphs don't pile up blank lines
            if s[end..].starts_with('\n') {
                end += 1;
            } else if s[end..].starts_with("\r\n") {
                end += 2;
            } else if start >= 1 && s[..start].ends_with("\n\n") {
                start -= 1;
            }
            s.replace_range(start..end, "");
        } else {
            let mut start = r.range.start;
            let end = r.range.end;
            if start > 0
                && s[..start].ends_with(' ')
                && (end >= s.len() || s[end..].starts_with([' ', '.', ',', '\n']))
            {
                start -= 1;
            }
            s.replace_range(start..end, "");
        }
    }
}

pub fn embed_text(id: &str, label: &str) -> String {
    format!("![[{}|{}]]", id, label.replace(['[', ']', '|', '\n'], ""))
}

/// Inserts a block embed as its own paragraph before the paragraph that holds
/// the block embed of `before`, or at the end.
pub fn insert_embed(body: &str, id: &str, label: &str, before: Option<&str>) -> String {
    let line = embed_text(id, label);
    if let Some(b) = before {
        if let Some(r) = find_refs(body)
            .into_iter()
            .find(|r| r.embed && r.target == b)
        {
            // start of the paragraph containing the reference
            let mut ps = body[..r.range.start]
                .rfind("\n\n")
                .map(|i| i + 2)
                .unwrap_or(0);
            if r.block {
                let (ls, _) = line_bounds(body, r.range.start, r.range.end);
                ps = ls;
            }
            let mut s = String::with_capacity(body.len() + line.len() + 2);
            s.push_str(&body[..ps]);
            s.push_str(&line);
            s.push_str("\n\n");
            s.push_str(&body[ps..]);
            return s;
        }
    }
    let trimmed = body.trim_end_matches(['\n', '\r', ' ']);
    if trimmed.is_empty() {
        return format!("{line}\n");
    }
    format!("{trimmed}\n\n{line}\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    const B: &str = "Kesän remontti #mökki ja [[budj000001|Budjetti 2027]].\n\n![[sahk000001|Sähkösuunnitelma]]\n\nTeksti ![[sana000001|Sanasto]] keskellä.\n\n```\n[[ei000000x|koodissa]] #eitagi\n```\n\n![[_liitteet/sahk000001-kuva.jpg]]\n\n# Otsikko ei ole tagi\n#sähkö `#koodi`\n";

    #[test]
    fn parses_markup() {
        let m = parse(B);
        assert_eq!(m.links.len(), 1);
        assert_eq!(m.links[0].target, "budj000001");
        assert_eq!(m.links[0].label.as_deref(), Some("Budjetti 2027"));
        assert_eq!(m.embeds.len(), 2);
        assert!(m.embeds[0].block);
        assert!(!m.embeds[1].block);
        assert_eq!(m.attachments, vec!["_liitteet/sahk000001-kuva.jpg"]);
        assert_eq!(m.tags, vec!["mökki", "sähkö"]);
    }

    #[test]
    fn rewrites_labels() {
        let out = rewrite_refs(B, |t, _, _| {
            (t == "budj000001").then(|| (t.to_string(), Some("Budjetti 2028".into())))
        });
        assert!(out.contains("[[budj000001|Budjetti 2028]]"));
        assert_eq!(out.len(), B.len());
    }

    #[test]
    fn removes_embeds() {
        let out = remove_embed(B, "sahk000001");
        assert!(!out.contains("sahk000001|"));
        assert!(out.contains("2027]].\n\nTeksti"));
        let out = remove_embed(B, "sana000001");
        assert!(out.contains("Teksti keskellä."));
    }

    #[test]
    fn inserts_embeds() {
        let out = insert_embed(B, "uusi000001", "Uusi", Some("sahk000001"));
        assert!(out.contains("![[uusi000001|Uusi]]\n\n![[sahk000001|Sähkösuunnitelma]]"));
        let out = insert_embed("Teksti\n", "uusi000001", "Uusi", None);
        assert_eq!(out, "Teksti\n\n![[uusi000001|Uusi]]\n");
        assert_eq!(insert_embed("", "a", "A", None), "![[a|A]]\n");
    }
}
