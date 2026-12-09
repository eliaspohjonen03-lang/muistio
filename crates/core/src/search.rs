//! Search language: words (stemmed, prefix), "phrases", #tags / tag:,
//! under:, link:, near:"X"~N, has:, modified:/created: and -negation.
//! All conditions are combined with AND.

use crate::index::stems_of;
use crate::markup::attachment_kind;
use crate::workspace::Workspace;
use std::sync::LazyLock;
use regex::Regex;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Reason {
    pub kind: String,
    pub value: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub n: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Hit {
    pub id: String,
    pub title: String,
    pub path: Vec<String>,
    pub reasons: Vec<Reason>,
    pub snippet: Option<String>,
    pub modified: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Results {
    pub total: usize,
    pub hits: Vec<Hit>,
    pub ms: u128,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Term {
    Word(String),
    Phrase(String),
    Tag(String),
    Under(String),
    Link(String),
    Near(String, usize),
    Has(String),
    Time {
        field: String,
        op: String,
        value: String,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub struct Cond {
    pub neg: bool,
    pub term: Term,
}

static TOK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(-?)([A-Za-z]+):"([^"]*)"(?:~(\d+))?|(-?)([A-Za-z]+):(\S+)|(-?)"([^"]*)"|(\S+)"#)
        .unwrap()
});

pub fn parse(q: &str) -> Vec<Cond> {
    let mut out = vec![];
    for c in TOK.captures_iter(q) {
        let (neg, key, val, near) = if let Some(k) = c.get(2) {
            (
                !c[1].is_empty(),
                Some(k.as_str().to_lowercase()),
                c[3].to_string(),
                c.get(4).map(|n| n.as_str().parse().unwrap_or(2)),
            )
        } else if let Some(k) = c.get(6) {
            (
                !c[5].is_empty(),
                Some(k.as_str().to_lowercase()),
                c[7].to_string(),
                None,
            )
        } else if let Some(p) = c.get(9) {
            out.push(Cond {
                neg: !c[8].is_empty(),
                term: Term::Phrase(p.as_str().to_string()),
            });
            continue;
        } else {
            let w = c[10].to_string();
            let (neg, w) = match w.strip_prefix('-') {
                Some(r) if !r.is_empty() => (true, r.to_string()),
                _ => (false, w),
            };
            if let Some(t) = w.strip_prefix('#') {
                if !t.is_empty() {
                    out.push(Cond {
                        neg,
                        term: Term::Tag(t.to_lowercase()),
                    });
                }
            } else {
                out.push(Cond {
                    neg,
                    term: Term::Word(w),
                });
            }
            continue;
        };
        let key = key.unwrap();
        let term = match key.as_str() {
            "tag" => Term::Tag(val.trim_start_matches('#').to_lowercase()),
            "under" => Term::Under(val),
            "link" => Term::Link(val),
            "near" => {
                let (v, n) = match (near, val.rfind('~')) {
                    (Some(n), _) => (val, n),
                    (None, Some(i)) if val[i + 1..].parse::<usize>().is_ok() => {
                        (val[..i].to_string(), val[i + 1..].parse().unwrap())
                    }
                    _ => (val, 2),
                };
                Term::Near(v, n.min(6))
            }
            "has" => Term::Has(val.to_lowercase()),
            "modified" | "created" => {
                let (op, v) = if let Some(r) = val.strip_prefix(">=") {
                    (">=", r)
                } else if let Some(r) = val.strip_prefix("<=") {
                    ("<=", r)
                } else if let Some(r) = val.strip_prefix('>') {
                    (">", r)
                } else if let Some(r) = val.strip_prefix('<') {
                    ("<", r)
                } else {
                    ("=", val.as_str())
                };
                Term::Time {
                    field: key.clone(),
                    op: op.into(),
                    value: v.to_string(),
                }
            }
            _ => Term::Word(format!("{key}:{val}")),
        };
        out.push(Cond { neg, term });
    }
    out
}

fn fts_quote(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\"\""))
}

fn word_query(w: &str) -> Option<String> {
    let ws: Vec<String> = crate::index::words(w).collect();
    if ws.is_empty() {
        return None;
    }
    let parts: Vec<String> = ws
        .iter()
        .map(|w| {
            let (fi, en) = stems_of(w);
            let mut alts = vec![
                format!("title:{}*", fts_quote(w)),
                format!("body:{}*", fts_quote(w)),
            ];
            for s in [fi, en] {
                if s.chars().count() >= 2 {
                    alts.push(format!("stems:{}*", fts_quote(&s)));
                }
            }
            format!("({})", alts.join(" OR "))
        })
        .collect();
    Some(parts.join(" AND "))
}

/// A short excerpt of `body` around the first matching word, matches wrapped
/// in \u{1} … \u{2}. A word matches when it starts with a query word or has
/// the same Finnish or English stem. Computed here rather than with FTS5
/// `snippet()`, which re-runs the whole prefix query for every row.
pub fn make_snippet(body: &str, terms: &[(String, String, String)]) -> String {
    const BEFORE: usize = 5;
    const WORDS: usize = 16;
    // word spans in byte offsets
    let mut spans: Vec<(usize, usize)> = vec![];
    let mut start: Option<usize> = None;
    for (i, ch) in body.char_indices() {
        let w = ch.is_alphanumeric() || ch == '_';
        match (w, start) {
            (true, None) => start = Some(i),
            (false, Some(s)) => {
                spans.push((s, i));
                start = None;
            }
            _ => {}
        }
    }
    if let Some(s) = start {
        spans.push((s, body.len()));
    }
    let is_match = |w: &str| {
        let l = w.to_lowercase();
        terms.iter().any(|(q, fi, en)| {
            if l.starts_with(q.as_str()) {
                return true;
            }
            let (a, b) = stems_of(&l);
            (fi.chars().count() >= 2 && a == *fi) || (en.chars().count() >= 2 && b == *en)
        })
    };
    let matched: Vec<bool> = if terms.is_empty() {
        vec![false; spans.len()]
    } else {
        spans.iter().map(|&(a, b)| is_match(&body[a..b])).collect()
    };
    let first = matched.iter().position(|m| *m);
    let from = first.map(|f| f.saturating_sub(BEFORE)).unwrap_or(0);
    let to = (from + WORDS).min(spans.len());
    if spans.is_empty() {
        return body
            .chars()
            .take(160)
            .collect::<String>()
            .replace('\n', " ");
    }
    let a = if from == 0 { 0 } else { spans[from].0 };
    let z = if to >= spans.len() {
        body.len()
    } else {
        spans[to - 1].1
    };
    let mut out = String::new();
    if from > 0 {
        out.push('…');
    }
    let mut pos = a;
    for k in from..to {
        let (s, e) = spans[k];
        out.push_str(&body[pos..s]);
        if matched[k] {
            out.push('\u{1}');
            out.push_str(&body[s..e]);
            out.push('\u{2}');
        } else {
            out.push_str(&body[s..e]);
        }
        pos = e;
    }
    out.push_str(&body[pos..z]);
    if to < spans.len() {
        out.push('…');
    }
    out.replace('\n', " ")
}

fn phrase_query(p: &str) -> Option<String> {
    let ws: Vec<String> = crate::index::words(p).collect();
    if ws.is_empty() {
        return None;
    }
    Some(format!("{{title body}} : {}", fts_quote(&ws.join(" "))))
}

pub fn fuzzy_score(title: &str, q: &str) -> Option<i64> {
    let t: Vec<char> = title.to_lowercase().chars().collect();
    let q: Vec<char> = q
        .to_lowercase()
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    if q.is_empty() {
        return Some(0);
    }
    let tl: String = t.iter().collect();
    let ql: String = q.iter().collect();
    if tl.starts_with(&ql) {
        return Some(1000 - t.len() as i64);
    }
    if tl.contains(&ql) {
        return Some(800 - t.len() as i64);
    }
    let mut score = 0i64;
    let mut ti = 0;
    let mut last: Option<usize> = None;
    for qc in &q {
        let mut found = false;
        while ti < t.len() {
            if t[ti] == *qc {
                score += match last {
                    Some(l) if l + 1 == ti => 8,
                    _ => 1,
                };
                if ti == 0 || !t[ti - 1].is_alphanumeric() {
                    score += 5;
                }
                last = Some(ti);
                ti += 1;
                found = true;
                break;
            }
            ti += 1;
        }
        if !found {
            return None;
        }
    }
    Some(score * 10 - t.len() as i64)
}

fn time_ok(v: &str, op: &str, q: &str) -> bool {
    match op {
        "=" => v.starts_with(q),
        ">" => v > q && !v.starts_with(q),
        ">=" => v >= q,
        "<" => v < q,
        "<=" => v < q || v.starts_with(q),
        _ => false,
    }
}

pub fn search(ws: &mut Workspace, q: &str, limit: usize) -> Results {
    let t0 = std::time::Instant::now();
    let conds = parse(q);
    let mut cand: Option<HashSet<String>> = None;
    let mut reasons: HashMap<String, Vec<Reason>> = HashMap::new();
    let mut score: HashMap<String, f64> = HashMap::new();
    // words to highlight in snippets
    let mut marks: Vec<String> = vec![];
    // every page, only needed for negated conditions
    let all: HashSet<String> = if conds.iter().any(|c| c.neg) {
        ws.pages.keys().cloned().collect()
    } else {
        HashSet::new()
    };

    let add_reason = |id: &str,
                      r: Reason,
                      sc: f64,
                      reasons: &mut HashMap<String, Vec<Reason>>,
                      score: &mut HashMap<String, f64>| {
        reasons.entry(id.to_string()).or_default().push(r);
        *score.entry(id.to_string()).or_default() += sc;
    };

    // Several plain words: one full-text query with AND gives the intersection
    // directly, instead of one large result per word. Falls back to the
    // per-word path (with fuzzy title matching) when nothing matches.
    let pos_words: Vec<String> = conds
        .iter()
        .filter(|c| !c.neg)
        .filter_map(|c| {
            if let Term::Word(w) = &c.term {
                Some(w.clone())
            } else {
                None
            }
        })
        .collect();
    let group: Option<Vec<(String, f64)>> = if pos_words.len() >= 2 {
        let qs: Vec<String> = pos_words.iter().filter_map(|w| word_query(w)).collect();
        if qs.len() == pos_words.len() {
            Some(ws.index.fts(&qs.join(" AND ")).unwrap_or_default()).filter(|r| !r.is_empty())
        } else {
            None
        }
    } else {
        None
    };
    let mut group_done = false;

    for c in &conds {
        let mut matched: HashSet<String> = HashSet::new();
        match &c.term {
            Term::Word(_) if !c.neg && group.is_some() => {
                if group_done {
                    continue;
                }
                group_done = true;
                let lws: Vec<String> = pos_words.iter().map(|w| w.to_lowercase()).collect();
                for w in &pos_words {
                    marks.extend(crate::index::words(w));
                }
                for (id, rank) in group.as_ref().unwrap() {
                    let tl = ws
                        .pages
                        .get(id)
                        .map(|p| p.title.to_lowercase())
                        .unwrap_or_default();
                    for (w, wl) in pos_words.iter().zip(&lws) {
                        if tl.contains(wl.as_str()) {
                            add_reason(
                                id,
                                Reason {
                                    kind: "title".into(),
                                    value: w.clone(),
                                    n: None,
                                },
                                100.0,
                                &mut reasons,
                                &mut score,
                            );
                        } else {
                            add_reason(
                                id,
                                Reason {
                                    kind: "text".into(),
                                    value: w.clone(),
                                    n: None,
                                },
                                -rank,
                                &mut reasons,
                                &mut score,
                            );
                        }
                    }
                    matched.insert(id.clone());
                }
            }
            Term::Word(w) => {
                let wl = w.to_lowercase();
                if let Some(fq) = word_query(w) {
                    if !c.neg {
                        marks.extend(crate::index::words(w));
                    }
                    let rows = ws.index.fts(&fq).unwrap_or_default();
                    for (id, rank) in rows {
                        if !c.neg {
                            let title_hit = ws
                                .pages
                                .get(&id)
                                .map(|p| p.title.to_lowercase().contains(&wl))
                                .unwrap_or(false);
                            if title_hit {
                                add_reason(
                                    &id,
                                    Reason {
                                        kind: "title".into(),
                                        value: w.clone(),
                                        n: None,
                                    },
                                    100.0,
                                    &mut reasons,
                                    &mut score,
                                );
                            } else {
                                add_reason(
                                    &id,
                                    Reason {
                                        kind: "text".into(),
                                        value: w.clone(),
                                        n: None,
                                    },
                                    -rank,
                                    &mut reasons,
                                    &mut score,
                                );
                            }
                        }
                        matched.insert(id);
                    }
                }
                if !c.neg && matched.is_empty() && wl.chars().count() >= 3 {
                    for p in ws.pages.values() {
                        if fuzzy_score(&p.title, &wl).is_some() {
                            matched.insert(p.id.clone());
                        }
                    }
                    for id in &matched {
                        add_reason(
                            id,
                            Reason {
                                kind: "fuzzy".into(),
                                value: w.clone(),
                                n: None,
                            },
                            1.0,
                            &mut reasons,
                            &mut score,
                        );
                    }
                }
            }
            Term::Phrase(p) => {
                if let Some(fq) = phrase_query(p) {
                    if !c.neg {
                        marks.extend(crate::index::words(p));
                    }
                    for (id, rank) in ws.index.fts(&fq).unwrap_or_default() {
                        if !c.neg {
                            add_reason(
                                &id,
                                Reason {
                                    kind: "phrase".into(),
                                    value: p.clone(),
                                    n: None,
                                },
                                2.0 - rank,
                                &mut reasons,
                                &mut score,
                            );
                        }
                        matched.insert(id);
                    }
                }
            }
            Term::Tag(t) => {
                for p in ws.pages.values() {
                    if let Some(tag) = p.tags.iter().find(|x| x.starts_with(t.as_str())) {
                        matched.insert(p.id.clone());
                        if !c.neg {
                            reasons.entry(p.id.clone()).or_default().push(Reason {
                                kind: "tag".into(),
                                value: tag.clone(),
                                n: None,
                            });
                            *score.entry(p.id.clone()).or_default() += 3.0;
                        }
                    }
                }
            }
            Term::Under(name) => {
                if let Some(root) = ws.find_by_title(name) {
                    let title = ws.title(&root);
                    for d in ws.descendants(&root) {
                        if !c.neg {
                            reasons.entry(d.clone()).or_default().push(Reason {
                                kind: "under".into(),
                                value: title.clone(),
                                n: None,
                            });
                            *score.entry(d.clone()).or_default() += 1.0;
                        }
                        matched.insert(d);
                    }
                }
            }
            Term::Link(name) => {
                if let Some(t) = ws.find_by_title(name) {
                    let title = ws.title(&t);
                    let outs: HashSet<String> = ws.links_out(&t).into_iter().collect();
                    for p in ws.pages.keys().cloned().collect::<Vec<_>>() {
                        let to = ws.links_out(&p).contains(&t);
                        let from = outs.contains(&p);
                        if to || from {
                            if !c.neg {
                                let kind = if to { "linksTo" } else { "linkedFrom" };
                                reasons.entry(p.clone()).or_default().push(Reason {
                                    kind: kind.into(),
                                    value: title.clone(),
                                    n: None,
                                });
                                *score.entry(p.clone()).or_default() += 3.0;
                            }
                            matched.insert(p);
                        }
                    }
                }
            }
            Term::Near(name, n) => {
                if let Some(t) = ws.find_by_title(name) {
                    let title = ws.title(&t);
                    for (id, d) in ws.distances(&t, *n) {
                        if d == 0 {
                            continue;
                        }
                        if !c.neg {
                            reasons.entry(id.clone()).or_default().push(Reason {
                                kind: "near".into(),
                                value: title.clone(),
                                n: Some(d),
                            });
                            *score.entry(id.clone()).or_default() += (n + 1 - d) as f64;
                        }
                        matched.insert(id);
                    }
                }
            }
            Term::Has(kind) => {
                let k = match kind.as_str() {
                    "kuva" | "images" => "image",
                    "ääni" | "aani" => "audio",
                    "piirros" | "drawings" => "drawing",
                    other => other,
                };
                for p in ws.pages.values() {
                    if p.attachments.iter().any(|a| attachment_kind(a) == Some(k)) {
                        matched.insert(p.id.clone());
                        if !c.neg {
                            reasons.entry(p.id.clone()).or_default().push(Reason {
                                kind: "has".into(),
                                value: k.into(),
                                n: None,
                            });
                            *score.entry(p.id.clone()).or_default() += 1.0;
                        }
                    }
                }
            }
            Term::Time { field, op, value } => {
                for p in ws.pages.values() {
                    let v = if field == "created" {
                        &p.created
                    } else {
                        &p.modified
                    };
                    if time_ok(v, op, value) {
                        matched.insert(p.id.clone());
                        if !c.neg {
                            reasons.entry(p.id.clone()).or_default().push(Reason {
                                kind: field.clone(),
                                value: format!("{}{}", if op == "=" { "" } else { op }, value),
                                n: None,
                            });
                        }
                    }
                }
            }
        }
        let set = if c.neg {
            all.difference(&matched).cloned().collect()
        } else {
            matched
        };
        cand = Some(match cand {
            None => set,
            Some(prev) => prev.intersection(&set).cloned().collect(),
        });
    }
    // rank ids first; full hits are built only for the ones returned
    let mut keyed: Vec<(f64, &str, &str, String)> = cand
        .unwrap_or_default()
        .into_iter()
        .filter_map(|id| {
            let p = ws.pages.get(&id)?;
            let sc = *score.get(&id).unwrap_or(&0.0);
            Some((sc, p.modified.as_str(), p.title.as_str(), id))
        })
        .collect();
    keyed.sort_by(|a, b| {
        b.0.partial_cmp(&a.0)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| b.1.cmp(a.1))
            .then_with(|| a.2.cmp(b.2))
    });
    let mut ids: Vec<String> = keyed.into_iter().map(|k| k.3).collect();
    let total = ids.len();
    ids.truncate(limit);
    let mut hits: Vec<Hit> = ids
        .into_iter()
        .map(|id| {
            let p = &ws.pages[&id];
            Hit {
                title: p.title.clone(),
                modified: p.modified.clone(),
                path: vec![],
                reasons: reasons.remove(&id).unwrap_or_default(),
                snippet: None,
                id,
            }
        })
        .collect();
    let terms: Vec<(String, String, String)> = marks
        .into_iter()
        .map(|w| {
            let (fi, en) = stems_of(&w);
            (w, fi, en)
        })
        .collect();
    for h in hits.iter_mut() {
        h.path = ws.primary_path(&h.id).iter().map(|p| ws.title(p)).collect();
        h.snippet = ws.index.body(&h.id).map(|b| make_snippet(&b, &terms));
    }
    Results {
        total,
        hits,
        ms: t0.elapsed().as_millis(),
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct QuickHit {
    pub id: String,
    pub title: String,
    pub path: Vec<String>,
}

/// Fuzzy title search for the quick switcher; `recent` come first.
pub fn quick(ws: &mut Workspace, q: &str, recent: &[String], limit: usize) -> Vec<QuickHit> {
    let mut v: Vec<(i64, String)> = if q.trim().is_empty() {
        let mut out: Vec<(i64, String)> = recent
            .iter()
            .filter(|r| ws.pages.contains_key(*r))
            .enumerate()
            .map(|(i, r)| (10_000 - i as i64, r.clone()))
            .collect();
        let mut rest: Vec<&crate::workspace::PageMeta> = ws
            .pages
            .values()
            .filter(|p| !recent.contains(&p.id))
            .collect();
        rest.sort_by(|a, b| b.modified.cmp(&a.modified));
        out.extend(rest.into_iter().take(limit).map(|p| (0, p.id.clone())));
        out
    } else {
        ws.pages
            .values()
            .filter_map(|p| {
                fuzzy_score(&p.title, q).map(|s| {
                    let bonus = recent
                        .iter()
                        .position(|r| *r == p.id)
                        .map(|i| 300 - i as i64 * 10)
                        .unwrap_or(0);
                    (s + bonus, p.id.clone())
                })
            })
            .collect()
    };
    v.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    v.truncate(limit);
    v.into_iter()
        .map(|(_, id)| QuickHit {
            title: ws.title(&id),
            path: ws.primary_path(&id).iter().map(|p| ws.title(p)).collect(),
            id,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn snippet_marks_prefix_and_stem() {
        let terms: Vec<(String, String, String)> = ["talo"]
            .iter()
            .map(|w| {
                let (a, b) = stems_of(w);
                (w.to_string(), a, b)
            })
            .collect();
        let s = make_snippet(
            "Yksi kaksi kolme neljä viisi kuusi seitsemän Taloja ja talossa.",
            &terms,
        );
        assert!(s.starts_with('…'), "{s}");
        assert!(s.contains("\u{1}Taloja\u{2}"), "{s}");
        assert!(s.contains("\u{1}talossa\u{2}"), "{s}");
        let plain = make_snippet("ei osumaa", &terms);
        assert_eq!(plain, "ei osumaa");
    }

    #[test]
    fn parses_query_language() {
        let c = parse(
            r#"sana "tarkka lause" #sähkö tag:raha under:Projektit link:Budjetti near:"Budjetti 2027"~2 has:image modified:2026-12 created:>2026-01-01 -pois"#,
        );
        assert_eq!(c[0].term, Term::Word("sana".into()));
        assert_eq!(c[1].term, Term::Phrase("tarkka lause".into()));
        assert_eq!(c[2].term, Term::Tag("sähkö".into()));
        assert_eq!(c[3].term, Term::Tag("raha".into()));
        assert_eq!(c[4].term, Term::Under("Projektit".into()));
        assert_eq!(c[5].term, Term::Link("Budjetti".into()));
        assert_eq!(c[6].term, Term::Near("Budjetti 2027".into(), 2));
        assert_eq!(c[7].term, Term::Has("image".into()));
        assert_eq!(
            c[8].term,
            Term::Time {
                field: "modified".into(),
                op: "=".into(),
                value: "2026-12".into()
            }
        );
        assert_eq!(
            c[9].term,
            Term::Time {
                field: "created".into(),
                op: ">".into(),
                value: "2026-01-01".into()
            }
        );
        assert!(c[10].neg);
        assert_eq!(c[10].term, Term::Word("pois".into()));
        assert_eq!(
            parse("near:Budjetti~3")[0].term,
            Term::Near("Budjetti".into(), 3)
        );
    }
    #[test]
    fn fuzzy() {
        assert!(fuzzy_score("Mökkiremontti", "mökre").is_some());
        assert!(fuzzy_score("Mökkiremontti", "xyz").is_none());
        assert!(
            fuzzy_score("Budjetti", "bud").unwrap()
                > fuzzy_score("Aikataulu budjetille", "bud").unwrap()
        );
    }
}
