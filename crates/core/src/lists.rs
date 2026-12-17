//! Lists in the format Obsidian and other Markdown apps read (CommonMark).
//!
//! Earlier versions of the app wrote nested numbered lists with letters and roman numerals
//! (`a.`, `i.`), which are not lists in Markdown, and indented nested items with spaces up to
//! where the item text starts. Now the editor writes numbers only and indents each level with
//! one tab, as Obsidian does. [`migrate`] rewrites the lists of a page body in that format.
//!
//! It reads a body the way the editor does (`src/editor/markdown.ts`), so that the lists keep
//! their structure: only the markers of letter and roman lists and the indentation of the lines
//! of a list change. Code blocks and quotes are left as they are.

use regex::Regex;
use std::sync::OnceLock;

fn re_item() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| {
        Regex::new(r"^([ \t]*)([-*+]|\d{1,9}[.)]|[a-z][.)]|[ivxlcdm]{1,6}[.)])([ \t]+.*|[ \t]*)$")
            .unwrap()
    })
}

fn re_fence() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^( {0,3})(`{3,}|~{3,})(.*)$").unwrap())
}

fn re_other_block() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    // ATX heading, quote, HTML, a line that is only an embed
    R.get_or_init(|| {
        Regex::new(
            r"^(?: {0,3}#{1,6}(?:[ \t]|$)| {0,3}>| {0,3}<(?:[a-zA-Z][a-zA-Z0-9-]*|!--|/[a-zA-Z]|\?|!)|!\[\[[^\[\]|\n]+(?:\|[^\[\]\n]*)?\]\][ \t]*$)",
        )
        .unwrap()
    })
}

fn is_hr(t: &str) -> bool {
    let s = t.trim_start_matches(' ');
    if t.len() - s.len() > 3 {
        return false;
    }
    let Some(c) = s.chars().next().filter(|c| matches!(c, '-' | '*' | '_')) else {
        return false;
    };
    s.chars().all(|x| x == c || x == ' ' || x == '\t') && s.chars().filter(|x| *x == c).count() >= 3
}

/// Width of leading whitespace; a tab moves to the next multiple of 4.
fn width(ws: &str) -> usize {
    ws.chars()
        .fold(0, |c, ch| if ch == '\t' { c + 4 - c % 4 } else { c + 1 })
}

fn from_roman(s: &str) -> u32 {
    let v = |c: char| match c {
        'i' => 1,
        'v' => 5,
        'x' => 10,
        'l' => 50,
        'c' => 100,
        'd' => 500,
        'm' => 1000,
        _ => 0,
    };
    let cs: Vec<u32> = s.chars().map(v).collect();
    let mut n: i64 = 0;
    for (k, a) in cs.iter().enumerate() {
        let b = cs.get(k + 1).copied().unwrap_or(0);
        n += if *a < b { -(*a as i64) } else { *a as i64 };
    }
    n.max(1) as u32
}

/// `b` bullet, `n` number, `a` letter, `r` roman (as the editor reads the first item of a list).
fn kind(marker: &str) -> char {
    let m = &marker[..marker.len() - 1];
    if matches!(marker, "-" | "*" | "+") {
        'b'
    } else if m.starts_with(|c: char| c.is_ascii_digit()) {
        'n'
    } else if m == "i" || (m.len() > 1 && m.chars().all(|c| "ivxlcdm".contains(c))) {
        'r'
    } else {
        'a'
    }
}

/// Where the nested content of an item starts: one tab deeper, or spaces after a marker longer
/// than three characters (same rule as `childIndent` in the editor).
fn child_indent(prefix: &str, marker: &str) -> String {
    if marker.len() <= 3 {
        format!("{prefix}\t")
    } else {
        format!("{prefix}{}", " ".repeat(marker.len() + 1))
    }
}

struct Level {
    /// indentation width of the items of this level in the source
    width: usize,
    /// indentation they are written with
    prefix: String,
    kind: char,
    /// number of the next item of a letter or roman list
    next: u32,
    /// indentation of the content nested in the last item
    child: String,
}

/// The body with its lists in the current format, or `None` when nothing changes.
pub fn migrate(body: &str) -> Option<String> {
    let mut out = String::with_capacity(body.len() + 16);
    let mut fence: Option<(char, usize)> = None;
    let mut levels: Vec<Level> = vec![];
    let mut in_list = false;
    let mut in_para = false;

    for raw in body.split_inclusive('\n') {
        let (line, eol) = match raw.strip_suffix("\r\n") {
            Some(l) => (l, "\r\n"),
            None => match raw.strip_suffix('\n') {
                Some(l) => (l, "\n"),
                None => (raw, ""),
            },
        };
        let keep = |out: &mut String| {
            out.push_str(line);
            out.push_str(eol);
        };

        if let Some((ch, len)) = fence {
            let t = line.trim();
            let indent = line.len() - line.trim_start_matches(' ').len();
            if indent <= 3 && t.len() >= len && t.chars().all(|c| c == ch) {
                fence = None;
            }
            keep(&mut out);
            continue;
        }
        if line.trim().is_empty() {
            in_list = false;
            in_para = false;
            keep(&mut out);
            continue;
        }

        let item = re_item().captures(line);
        if in_list {
            if item.is_none() {
                let ws = line.len() - line.trim_start().len();
                let indented = line.starts_with("  ") && !re_fence().is_match(line.trim());
                if indented
                    || !(re_fence().is_match(line)
                        || re_other_block().is_match(line)
                        || is_hr(line))
                {
                    // a continuation line of the last item
                    match levels.last() {
                        Some(l) if ws > 0 => {
                            out.push_str(&l.child);
                            out.push_str(line.trim_start());
                            out.push_str(eol);
                        }
                        _ => keep(&mut out),
                    }
                    continue;
                }
                in_list = false;
            }
        }

        if !in_list {
            if let Some(f) = re_fence().captures(line) {
                let s = &f[2];
                fence = Some((s.chars().next().unwrap(), s.len()));
                in_para = false;
                keep(&mut out);
                continue;
            }
            if re_other_block().is_match(line) || is_hr(line) {
                in_para = false;
                keep(&mut out);
                continue;
            }
            let starts = item.as_ref().is_some_and(|c| {
                let m = &c[2];
                width(&c[1]) < 4 && (!in_para || matches!(m, "-" | "*" | "+" | "1." | "1)"))
            });
            if !starts {
                // paragraph text (or indented code)
                in_para = true;
                keep(&mut out);
                continue;
            }
            in_list = true;
            in_para = false;
            levels.clear();
        }

        let c = item.unwrap();
        let w = width(&c[1]);
        let marker = &c[2];
        let rest = &c[3];
        let k = kind(marker);
        while levels.last().is_some_and(|l| w < l.width) {
            levels.pop();
        }
        let sibling = levels.last().is_some_and(|l| l.width == w);
        if !sibling {
            let prefix = levels.last().map(|l| l.child.clone()).unwrap_or_default();
            levels.push(Level {
                width: w,
                prefix,
                kind: k,
                next: 0,
                child: String::new(),
            });
        }
        let l = levels.last_mut().unwrap();
        if !sibling || (l.kind == 'b') != (k == 'b') {
            // the first item of a list
            l.kind = k;
            l.next = match k {
                'a' => marker.as_bytes()[0] as u32 - b'a' as u32 + 1,
                'r' => from_roman(&marker[..marker.len() - 1]),
                _ => 1,
            };
        }
        let new_marker = if matches!(l.kind, 'a' | 'r') && k != 'b' {
            let m = format!("{}{}", l.next, &marker[marker.len() - 1..]);
            l.next += 1;
            m
        } else {
            marker.to_string()
        };
        l.child = child_indent(&l.prefix, &new_marker);
        out.push_str(&l.prefix);
        out.push_str(&new_marker);
        out.push_str(rest);
        out.push_str(eol);
    }

    (out != body).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::migrate;

    #[test]
    fn letters_and_roman_numerals_become_numbers_and_levels_tabs() {
        let old = "1. eka\n   a. ali\n      i. syvä\n      ii. toinen\n   b. ali2\n2. toka\n";
        assert_eq!(
            migrate(old).unwrap(),
            "1. eka\n\t1. ali\n\t\t1. syvä\n\t\t2. toinen\n\t2. ali2\n2. toka\n"
        );
    }

    #[test]
    fn bullets_and_tasks_are_indented_with_tabs() {
        let old = "- yksi\n  - kaksi\n    - kolme\n- neljä\n\n- [ ] tee\n  - [x] osa\n";
        assert_eq!(
            migrate(old).unwrap(),
            "- yksi\n\t- kaksi\n\t\t- kolme\n- neljä\n\n- [ ] tee\n\t- [x] osa\n"
        );
    }

    #[test]
    fn top_level_letters_keep_their_position() {
        assert_eq!(
            migrate("c. kolme\nd. neljä\n").unwrap(),
            "3. kolme\n4. neljä\n"
        );
        assert_eq!(
            migrate("i) yksi\nii) kaksi\n").unwrap(),
            "1) yksi\n2) kaksi\n"
        );
    }

    #[test]
    fn continuation_lines_follow_their_item() {
        let old = "- yksi\n  jatkuu\n  - kaksi\n    jatkuu\n";
        assert_eq!(
            migrate(old).unwrap(),
            "- yksi\n\tjatkuu\n\t- kaksi\n\t\tjatkuu\n"
        );
    }

    #[test]
    fn long_markers_indent_with_spaces() {
        let old = "100. sata\n     - ali\n";
        assert_eq!(migrate(old), None);
    }

    #[test]
    fn current_format_and_other_text_stay_as_they_are() {
        for s in [
            "- yksi\n\t- kaksi\n\t\t1. kolme\n",
            "Teksti, jossa\na. ei ole listaa\n",
            "```\n- koodia\n  - ei listaa\n```\n",
            "> - lainaus\n>   - sisällä\n",
            "# Otsikko\n\nKappale.\n",
            "- yksi\r\n\t- kaksi\r\n",
            "",
        ] {
            assert_eq!(migrate(s), None, "{s:?}");
        }
    }

    #[test]
    fn keeps_crlf_and_text_after_the_list() {
        let old = "- a\r\n  - b\r\n\r\nKappale\r\n";
        assert_eq!(migrate(old).unwrap(), "- a\r\n\t- b\r\n\r\nKappale\r\n");
    }

    #[test]
    fn running_twice_changes_nothing() {
        let old = "1. eka\n   a. ali\n   b. ali\n      - piste\n";
        let once = migrate(old).unwrap();
        assert_eq!(migrate(&once), None);
    }
}
