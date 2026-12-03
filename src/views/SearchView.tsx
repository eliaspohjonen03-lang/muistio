import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, type Hit, type Reason } from "../api";
import { useStore, setState } from "../state/store";
import { G } from "../state/graph";
import { useT } from "../i18n";
import { openOnly } from "../state/actions";

const HELP = [
  "helpWord",
  "helpPhrase",
  "helpTag",
  "helpUnder",
  "helpLink",
  "helpNear",
  "helpHas",
  "helpTime",
  "helpNot",
];
const EXAMPLES = [
  "#",
  "under:",
  "link:",
  'near:""~2',
  "has:image",
  "modified:>2026-01-01",
  '"',
  "-",
];

/** Snippet with \u0001…\u0002 around matches → <mark>. Markup of links is shown as titles. */
function Snip({ s }: { s: string }) {
  const clean = s
    .replace(/!?\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1")
    .replace(/!?\[\[([^\]]*)\]\]/g, (_, x: string) => x.replace(/^.*\//, ""))
    .replace(/!?\[\[[^\]]*$/, "…") // link cut off by the snippet window
    .replace(/^[^[]*\]\]/, "…")
    .replace(/```\w*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const parts = clean.split(/(\u0001[^\u0002]*\u0002)/);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("\u0001") ? (
          <mark key={i}>{p.slice(1, -1)}</mark>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

function reasonText(t: ReturnType<typeof useT>, r: Reason) {
  switch (r.kind) {
    case "title":
      return t("search.r_title");
    case "text":
      return t("search.r_text");
    case "phrase":
      return t("search.r_phrase");
    case "fuzzy":
      return t("search.r_fuzzy");
    case "tag":
      return t("search.r_tag", { v: r.value });
    case "under":
      return t("search.r_under", { v: r.value });
    case "linksTo":
      return t("search.r_linksTo", { v: r.value });
    case "linkedFrom":
      return t("search.r_linkedFrom", { v: r.value });
    case "near":
      return r.n === 1
        ? t("search.r_near1", { v: r.value })
        : t("search.r_near", { n: r.n ?? 0, v: r.value });
    case "has":
      return t("search.r_has", { v: t("media." + r.value) });
    case "modified":
      return t("search.r_modified", { v: r.value });
    case "created":
      return t("search.r_created", { v: r.value });
    default:
      return r.value;
  }
}

export function SearchView() {
  const t = useT();
  const query = useStore((s) => s.query);
  const gv = useStore((s) => s.graph);
  const theme = useStore((s) => s.theme);
  const recent = useStore((s) => s.settings?.recent ?? []);
  const g = new G(gv, theme);
  const [res, setRes] = useState<{
    total: number;
    hits: Hit[];
    ms: number;
  } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const inp = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inp.current?.focus();
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setRes(null);
      return;
    }
    let live = true;
    const h = setTimeout(() => {
      api
        .search(q, 200)
        .then((r) => {
          if (!live) return;
          setRes(r);
          setErr(null);
        })
        .catch((e) => live && setErr(String(e?.message ?? e)));
    }, 120);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [query, gv]);

  const pendingSel = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = inp.current;
    if (pendingSel.current === null || !el) return;
    el.focus();
    el.setSelectionRange(pendingSel.current, pendingSel.current);
    pendingSel.current = null;
  }, [query]);

  const insert = (ex: string) => {
    const q = (query.trim() ? query.trim() + " " : "") + ex;
    // cursor inside the quotes of examples like near:""~2
    pendingSel.current = ex.includes('""')
      ? q.length - ex.length + ex.indexOf('""') + 1
      : q.length;
    setState({ query: q });
  };

  const recentIds = recent.filter((r) => g.has(r)).slice(0, 15);

  return (
    <div className="view v-search">
      <div className="wrap">
        <input
          ref={inp}
          className="inp"
          type="search"
          value={query}
          placeholder={t("search.placeholder")}
          aria-label={t("search.placeholder")}
          onChange={(e) => setState({ query: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && res?.hits[0]) openOnly(res.hits[0].id);
          }}
        />
        <div className="chips">
          {EXAMPLES.map((ex) => (
            <button key={ex} className="chip" onClick={() => insert(ex)}>
              {ex}
            </button>
          ))}
        </div>
        {err && <div className="warn">{t("common.error", { msg: err })}</div>}
        {res && (
          <div className="note-s" role="status" style={{ marginTop: 8 }}>
            {t("search.hits", { n: res.total })} ·{" "}
            {t("search.ms", { ms: res.ms })}
          </div>
        )}
        <div className="res">
          {res
            ? res.hits.map((h) => (
                <button
                  key={h.id}
                  className="hit"
                  onClick={() => openOnly(h.id)}
                >
                  {h.path.length > 0 && (
                    <div className="note-s">{h.path.join(" › ")}</div>
                  )}
                  <b>
                    <span
                      className="dot"
                      style={{
                        background: g.has(h.id) ? g.color(h.id) : "var(--mut)",
                        marginRight: 8,
                      }}
                    />
                    {h.title}
                  </b>
                  {h.snippet && (
                    <div className="snip">
                      <Snip s={h.snippet} />
                    </div>
                  )}
                  {h.reasons.length > 0 && (
                    <div className="why">
                      {h.reasons.slice(0, 6).map((r, i) => (
                        <span key={i}>{reasonText(t, r)}</span>
                      ))}
                    </div>
                  )}
                </button>
              ))
            : !query.trim() && (
                <>
                  <div className="lbl" style={{ marginTop: 10 }}>
                    {t("search.recent")}
                  </div>
                  {recentIds.map((id) => (
                    <button
                      key={id}
                      className="hit"
                      onClick={() => openOnly(id)}
                    >
                      {g.path(id).length > 0 && (
                        <div className="note-s">
                          {g
                            .path(id)
                            .map((a) => g.title(a))
                            .join(" › ")}
                        </div>
                      )}
                      <b>
                        <span
                          className="dot"
                          style={{ background: g.color(id), marginRight: 8 }}
                        />
                        {g.title(id)}
                      </b>
                    </button>
                  ))}
                </>
              )}
        </div>
        <div className="help">
          <div className="lbl">{t("search.help")}</div>
          {HELP.map((k, i) => (
            <div key={k}>
              {t(`search.ex.${i}`)
                .split(", ")
                .map((c, j) => (
                  <span key={j}>
                    {j > 0 && ", "}
                    <code>{c}</code>
                  </span>
                ))}{" "}
              – {t("search." + k)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
