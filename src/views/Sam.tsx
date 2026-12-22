import GradeCalculator from "../components/GradeCalculator";
import { ArrowDownUp, ChevronDown, ExternalLink, Filter, Globe, Landmark, Loader2, LogOut, Mail, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import RichText from "../components/RichText";
import { Badge, Button, Card, EmptyState, Modal, Segmented, cx, inputClass } from "../components/ui";
import { db } from "../core/db";
import { SAM_BASE, samFetch, samLogout, type SamPage, type SamTable } from "../core/scrapers/sam";
import { errorMessage } from "../lib/api";
import { openUrl } from "../lib/open";
import { useData } from "../lib/store";

const ACCENT = "#d50c2f";

interface SamSection {
  id: string;
  label: string;
  path: string;
  group: "Start" | "Mein Studium" | "Mein Profil" | "Weitere";
}

const SECTIONS: SamSection[] = [
  { id: "start", label: "Startseite", path: "/", group: "Start" },
  { id: "news", label: "Neuigkeiten", path: "/de/news.php", group: "Start" },
  { id: "timetable", label: "Stundenplan", path: "/de/mein-studium/timetable.php", group: "Mein Studium" },
  { id: "kursbelegung", label: "Kursbelegung", path: "/de/mein-studium/kursbelegung.php", group: "Mein Studium" },
  { id: "noten", label: "Noteneinsicht", path: "/de/mein-studium/noteneinsicht.php", group: "Mein Studium" },
  { id: "pruefungen", label: "Prüfungen", path: "/de/mein-studium/pruefungen.php", group: "Mein Studium" },
  { id: "abgaben", label: "Abgaben", path: "/de/mein-studium/abgaben.php", group: "Mein Studium" },
  { id: "profil", label: "Persönliche Daten", path: "/de/profil/profildaten.php", group: "Mein Profil" },
  { id: "finanz", label: "Finanzstatus", path: "/de/profil/finanzstatus.php", group: "Mein Profil" },
  { id: "schwerpunkt", label: "Schwerpunktwahl", path: "/de/profil/schwerpunktwahl.php", group: "Mein Profil" },
  { id: "antraege", label: "Anträge & Dokumente", path: "/de/antraege-dokumente.php", group: "Weitere" },
  { id: "vvz", label: "Vorlesungsverzeichnis", path: "/de/vorlesungsverzeichnis.php", group: "Weitere" },
  { id: "hilfe", label: "Hilfe & Info", path: "", group: "Weitere" },
];

const HELP_LINKS = [
  { label: "S.A.M. Knowledge Base (FAQ, Anleitungen)", href: "https://sam-knowledge.hwr-berlin.de/" },
  { label: "Technischer Support: sam-support@hwr-berlin.de", href: "mailto:sam-support@hwr-berlin.de" },
  { label: "Personenverzeichnis A–Z", href: "https://www.hwr-berlin.de/hwr-berlin/ueber-uns/personen-von-a-bis-z/" },
];
const INFO_PAGES = [
  { label: "Kontakt", path: "/de/support.php?p_id=11" },
  { label: "Impressum", path: "/de/imprint.php?p_id=12" },
  { label: "Datenschutz", path: "/de/privacy.php?p_id=15" },
];

/** German path → English counterpart (S.A.M. mirrors its structure under /en/). */
function localise(path: string, lang: "de" | "en"): string {
  if (lang === "de") return path;
  if (path === "/" || path === "/de/index") return "/en/index";
  return path.replace(/^\/de\//, "/en/");
}

const collator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

/** Table with search, sort by column, expandable rows and detail links. */
function SamTableView({ table, onOpen }: { table: SamTable; onOpen: (url: string) => void }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const rows = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = table.rows.map((r, i) => ({ r, i })).filter(({ r }) => terms.every((t) => r.cells.some((c) => c.text.toLowerCase().includes(t))));
    if (sort) list.sort((a, b) => sort.dir * collator.compare(a.r.cells[sort.col]?.text ?? "", b.r.cells[sort.col]?.text ?? ""));
    return list;
  }, [table, q, sort]);
  const primary = Math.max(0, table.columns.findIndex((c) => /label|bezeichnung|titel|name|kurs|modul/i.test(`${c.key} ${c.label}`)));
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-900/5 p-3 dark:border-white/10">
        <div className="relative min-w-[10rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input className={cx(inputClass, "pl-9")} placeholder={`${table.rows.length} Einträge filtern`} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select
          className={cx(inputClass, "w-auto")}
          value={sort ? `${sort.col}:${sort.dir}` : ""}
          onChange={(e) => {
            const [c, d] = e.target.value.split(":").map(Number);
            setSort(e.target.value ? { col: c, dir: d as 1 | -1 } : null);
          }}
          aria-label="Sortierung"
        >
          <option value="">Originalreihenfolge</option>
          {table.columns.flatMap((c, i) =>
            c.label
              ? [
                  <option key={`${i}a`} value={`${i}:1`}>
                    {c.label} ↑
                  </option>,
                  <option key={`${i}d`} value={`${i}:-1`}>
                    {c.label} ↓
                  </option>,
                ]
              : [],
          )}
        </select>
      </div>
      {rows.length === 0 && <div className="p-4 text-sm text-slate-500">Keine Einträge.</div>}
      <ul className="divide-y divide-slate-900/5 dark:divide-white/5">
        {rows.map(({ r, i }) => {
          const expanded = open === i;
          return (
            <li key={i}>
              <button className="flex w-full items-start gap-2 px-4 py-2.5 text-left" onClick={() => setOpen(expanded ? null : i)}>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{r.cells[primary]?.text || r.cells.find((c) => c.text)?.text}</div>
                  <div className="truncate text-xs text-slate-500 dark:text-neutral-400">
                    {r.cells
                      .filter((c, ci) => ci !== primary && c.text)
                      .slice(0, 2)
                      .map((c) => c.text)
                      .join(" · ")}
                  </div>
                </div>
                <ChevronDown className={cx("mt-1 h-4 w-4 shrink-0 text-slate-400 transition", expanded && "rotate-180")} />
              </button>
              {expanded && (
                <div className="space-y-1 bg-slate-900/[0.03] px-4 pb-3 pt-1 text-sm dark:bg-white/5">
                  {table.columns.map((c, ci) =>
                    r.cells[ci]?.text ? (
                      <div key={ci} className="grid grid-cols-[minmax(6rem,35%)_1fr] gap-2">
                        <span className="text-slate-500 dark:text-neutral-400">{c.label || "–"}</span>
                        <span>{r.cells[ci].text}</span>
                      </div>
                    ) : null,
                  )}
                  {r.href && (
                    <Button variant="ghost" className="-ml-2 px-2 py-1 text-xs" onClick={() => onOpen(r.href!)}>
                      Details öffnen ›
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** Any S.A.M. page: tabs with counters, news/list items, tables, pagination, filters, text sections. */
function SamPageView({ page, onOpen, onLoad }: { page: SamPage; onOpen: (url: string) => void; onLoad: (url: string) => void }) {
  const [tab, setTab] = useState(page.tabs[0]?.id ?? "");
  const [form, setForm] = useState<Record<string, string>>({});
  useEffect(() => {
    setTab(page.tabs[0]?.id ?? "");
    setForm(Object.fromEntries((page.filters?.fields ?? []).map((f) => [f.name, f.value])));
  }, [page]);
  const items = page.tabs.length ? page.items.filter((i) => i.group === tab) : page.items;
  const empties = page.empty.filter((e) => !page.tabs.length || e.group === tab);

  function applyFilters() {
    if (!page.filters) return;
    const u = new URL(page.filters.action || page.url);
    for (const [k, v] of Object.entries(form)) {
      u.searchParams.delete(k);
      if (v) u.searchParams.set(k, v);
    }
    onLoad(u.toString());
  }

  return (
    <div className="space-y-3">
      {page.tabs.length > 0 && (
        <Segmented
          value={tab}
          onChange={setTab}
          options={page.tabs.map((t) => ({ value: t.id, label: t.label, count: t.count ?? undefined }))}
        />
      )}
      {page.filters && (
        <Card className="space-y-2 p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <Filter className="h-3.5 w-3.5" /> Filter
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {page.filters.fields.map((f) =>
              f.kind === "select" ? (
                <select key={f.name} className={inputClass} value={form[f.name] ?? ""} onChange={(e) => setForm({ ...form, [f.name]: e.target.value })} aria-label={f.label}>
                  <option value="">{f.label}: alle</option>
                  {f.options
                    .filter((o) => o.value !== "")
                    .map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                </select>
              ) : f.kind === "text" ? (
                <input key={f.name} className={inputClass} placeholder={f.label} value={form[f.name] ?? ""} onChange={(e) => setForm({ ...form, [f.name]: e.target.value })} onKeyDown={(e) => e.key === "Enter" && applyFilters()} />
              ) : (
                <label key={f.name} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-[#d50c2f]" checked={!!form[f.name]} onChange={(e) => setForm({ ...form, [f.name]: e.target.checked ? "1" : "" })} />
                  {f.label}
                </label>
              ),
            )}
          </div>
          <div className="flex justify-end">
            <Button variant="primary" onClick={applyFilters}>
              <ArrowDownUp className="h-4 w-4" /> Anwenden
            </Button>
          </div>
        </Card>
      )}
      {empties.map((e, i) => (
        <Card key={i} className="p-4 text-center text-sm text-slate-500 dark:text-neutral-400">
          {e.text}
        </Card>
      ))}
      {items.map((it, i) => (
        <Card key={i} className="p-4">
          {it.meta && <div className="text-xs text-slate-500 dark:text-neutral-400">{it.meta}</div>}
          <div className="mt-0.5 font-semibold">{it.title}</div>
          {it.html && <RichText html={it.html} base={SAM_BASE} className="mt-1" />}
          {it.href && (
            <div className="mt-2 flex justify-end">
              <Button onClick={() => onOpen(it.href!)}>{it.linkLabel ?? "Öffnen"} ›</Button>
            </div>
          )}
        </Card>
      ))}
      <GradeCalculator tables={page.tables} />
      {page.tables.map((t, i) => (
        <SamTableView key={i} table={t} onOpen={onOpen} />
      ))}
      {page.pagination && page.pagination.pages.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {page.pagination.count != null && <span className="mr-2 text-xs text-slate-500">{page.pagination.count} Ergebnisse</span>}
          {page.pagination.pages.map((p, i) => (
            <button
              key={i}
              disabled={!p.href || p.active}
              onClick={() => p.href && onLoad(p.href)}
              className={cx("h-8 min-w-8 rounded-lg px-2 text-sm", p.active ? "bg-[#d50c2f] text-white" : "bg-slate-900/5 dark:bg-white/10")}
            >
              {p.label}
            </button>
          ))}
          {page.pagination.sizes.length > 0 && (
            <select className={cx(inputClass, "ml-auto w-auto")} value="" onChange={(e) => e.target.value && onLoad(e.target.value)} aria-label="Ergebnisse pro Seite">
              <option value="">pro Seite …</option>
              {page.pagination.sizes.map((z) =>
                z.href ? (
                  <option key={z.href} value={z.href}>
                    {z.label} pro Seite
                  </option>
                ) : null,
              )}
            </select>
          )}
        </div>
      )}
      {page.sections.map((s, i) => (
        <Card key={i} className="p-4">
          {s.title && <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{s.title}</div>}
          <RichText html={s.html} base={SAM_BASE} />
        </Card>
      ))}
      {page.tabs.length === 0 && items.length === 0 && page.tables.length === 0 && page.sections.length === 0 && empties.length === 0 && (
        <Card className="p-4 text-sm text-slate-500">Diese Seite enthält keine darstellbaren Inhalte.</Card>
      )}
    </div>
  );
}

export default function SamView() {
  const { settings, updateSetting, showToast } = useData();
  const lang: "de" | "en" = settings.sam_lang === "en" ? "en" : "de";
  const [section, setSection] = useState("start");
  const [page, setPage] = useState<SamPage | null>(null);
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<SamPage | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const current = SECTIONS.find((s) => s.id === section)!;

  const load = useCallback(
    async (url: string) => {
      setLoading(true);
      setError(null);
      try {
        const p = await samFetch(url);
        setPage(p);
        setCachedAt(null);
        await db.aiCache.put({ key: `sam:${url}`, value: p, at: Date.now() });
      } catch (e) {
        setError(errorMessage(e));
        const hit = await db.aiCache.get(`sam:${url}`);
        if (hit) {
          setPage(hit.value as SamPage);
          setCachedAt(hit.at);
        }
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (current.path) void load(localise(current.path, lang));
    else setPage(null);
  }, [current.path, lang, load]);

  async function openDetail(url: string) {
    if (!url.startsWith(SAM_BASE)) return void openUrl(url);
    setDetailLoading(true);
    try {
      setDetail(await samFetch(url));
    } catch (e) {
      showToast(errorMessage(e));
    } finally {
      setDetailLoading(false);
    }
  }

  async function logout() {
    await samLogout();
    setPage(null);
    showToast("Von S.A.M. abgemeldet");
  }

  const groups = [...new Set(SECTIONS.map((s) => s.group))];

  return (
    <div className="animate-fade-up space-y-3">
      <Card className="overflow-hidden">
        <div className="h-1" style={{ background: ACCENT }} />
        <div className="flex flex-wrap items-center gap-2 p-3">
          <Landmark className="h-5 w-5" style={{ color: ACCENT }} />
          <div className="min-w-0 flex-1">
            <div className="font-semibold">S.A.M.</div>
            <div className="truncate text-xs text-[#5a5d60] dark:text-neutral-400">{page?.title ?? "HWR Berlin · Studierendenportal"}</div>
          </div>
          <Button variant="ghost" className="px-2" onClick={() => updateSetting("sam_lang", lang === "de" ? "en" : "")} title="Sprache wechseln">
            <Globe className="h-4 w-4" /> {lang.toUpperCase()}
          </Button>
          <Button variant="ghost" className="px-2" onClick={() => page && load(page.url)} disabled={loading} title="Neu laden">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          </Button>
          <Button variant="ghost" className="px-2" onClick={() => openUrl(page?.url ?? SAM_BASE)} title="Im Browser öffnen">
            <ExternalLink className="h-4 w-4" />
          </Button>
          <Button variant="ghost" className="px-2" onClick={logout} title="Abmelden">
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
        <div className="space-y-2 border-t border-slate-900/5 p-3 dark:border-white/10">
          {groups.map((g) => (
            <div key={g} className="flex flex-wrap items-center gap-1.5">
              <span className="w-full text-[11px] font-semibold uppercase tracking-wide text-slate-500 sm:w-28">{g}</span>
              {SECTIONS.filter((s) => s.group === g).map((s) => (
                <button
                  key={s.id}
                  onClick={() => setSection(s.id)}
                  className={cx("rounded-full px-3 py-1.5 text-sm font-medium transition", s.id === section ? "text-white" : "bg-slate-900/5 dark:bg-white/10")}
                  style={s.id === section ? { background: ACCENT } : undefined}
                >
                  {s.label}
                  {s.id === "start" && page?.tabs.length && section === "start"
                    ? ` · ${page.tabs.reduce((n, t) => n + (t.count ?? 0), 0)}`
                    : ""}
                </button>
              ))}
            </div>
          ))}
          <label className="flex items-center gap-2 pt-1 text-xs text-slate-600 dark:text-neutral-300">
            <input type="checkbox" className="h-4 w-4 accent-[#d50c2f]" checked={settings.sam_enabled === "1"} onChange={(e) => updateSetting("sam_enabled", e.target.checked ? "1" : "")} />
            Neue Termine und Neuigkeiten bei jeder Synchronisierung prüfen und melden
          </label>
        </div>
      </Card>

      {error && (
        <Card className="p-3 text-sm text-red-700 dark:text-red-300">
          {error}
          {cachedAt && <div className="mt-1 text-xs text-slate-500">Angezeigt: gespeicherter Stand vom {new Date(cachedAt).toLocaleString("de-DE")}</div>}
        </Card>
      )}

      {section === "hilfe" ? (
        <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
          {HELP_LINKS.map((l) => (
            <button key={l.href} onClick={() => openUrl(l.href)} className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm">
              {l.href.startsWith("mailto:") ? <Mail className="h-4 w-4 text-slate-400" /> : <ExternalLink className="h-4 w-4 text-slate-400" />}
              {l.label}
            </button>
          ))}
          {INFO_PAGES.map((p) => (
            <button key={p.path} onClick={() => openDetail(`${SAM_BASE}${localise(p.path, lang)}`)} className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm">
              <Landmark className="h-4 w-4 text-slate-400" />
              {p.label}
            </button>
          ))}
        </Card>
      ) : page ? (
        <div className="private">
          <SamPageView page={page} onOpen={openDetail} onLoad={load} />
        </div>
      ) : loading ? (
        <Card className="flex items-center justify-center gap-2 p-6 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> S.A.M. wird geladen …
        </Card>
      ) : (
        <Card>
          <EmptyState
            icon={<Landmark className="h-8 w-8" />}
            title="S.A.M. nicht geladen"
            text="Die Anmeldung erfolgt mit deinem HWR-Login. Weicht dein S.A.M.-Benutzername ab, trage ihn unter Einstellungen › Konto ein."
            action={<Button onClick={() => load(localise(current.path || "/", lang))}>Erneut versuchen</Button>}
          />
        </Card>
      )}

      <Modal open={!!detail || detailLoading} onClose={() => setDetail(null)} title={detail?.title ?? "S.A.M."} wide>
        {detailLoading && !detail ? (
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Wird geladen …
          </div>
        ) : detail ? (
          <>
            <SamPageView page={detail} onOpen={openDetail} onLoad={(u) => openDetail(u)} />
            <div className="mt-3 flex justify-end">
              <Badge tone="slate">sam.hwr-berlin.de</Badge>
            </div>
          </>
        ) : null}
      </Modal>
    </div>
  );
}
