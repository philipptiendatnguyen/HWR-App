import { Leaf, Settings2, Star, Utensils } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { roomInfo, type CampusId } from "../core/campus";
import { fetchMenu, mealFits, MENSEN, parseMensaPrefs, type Meal, type MensaMenu, type MensaPrefs } from "../core/mensa";
import { addDaysKey, berlinDateKey, weekdayOfKey } from "../core/util";
import { goTo } from "../lib/nav";
import { openUrl } from "../lib/open";
import { useNow } from "../lib/platform";
import { useData } from "../lib/store";
import { Badge, Button, Card, SectionTitle, Skeleton, cx } from "./ui";

const TTL = 3 * 3600_000;
const cacheKey = (id: number, date: string) => `hwr-mensa:${id}:${date}`;
const price = (n: number) => `${n.toFixed(2).replace(".", ",")} €`;

/** Menu of one day; the last copy stays readable offline. */
export function useMenu(id: number | null, date: string): { menu: MensaMenu | null; error: boolean; loading: boolean } {
  const [s, set] = useState<{ key: string; menu: MensaMenu | null; error: boolean }>({ key: "", menu: null, error: false });
  const key = id == null ? "" : cacheKey(id, date);
  useEffect(() => {
    if (id == null) return;
    let alive = true;
    let cached: { at: number; menu: MensaMenu } | null = null;
    try {
      cached = JSON.parse(localStorage.getItem(key) ?? "null");
    } catch {
      /* damaged copy: load again */
    }
    if (cached) set({ key, menu: cached.menu, error: false });
    if (cached && Date.now() - cached.at < TTL) return;
    fetchMenu(id, date).then(
      (menu) => {
        try {
          for (const k of Object.keys(localStorage)) if (k.startsWith("hwr-mensa:") && k.slice(-10) < berlinDateKey(Date.now() / 1000)) localStorage.removeItem(k);
          localStorage.setItem(key, JSON.stringify({ at: Date.now(), menu }));
        } catch {
          /* storage full: just no offline copy */
        }
        if (alive) set({ key, menu, error: false });
      },
      () => alive && !cached && set({ key, menu: null, error: true }),
    );
    return () => {
      alive = false;
    };
  }, [id, date, key]);
  const own = s.key === key;
  return { menu: own ? s.menu : null, error: own && s.error, loading: id != null && !own };
}

export const isFav = (m: Meal, p: MensaPrefs) => p.favs.includes(m.name);

const DAY = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" });

/** Canteen menu of both campuses: student price, diet and allergen filter, favourites. */
export default function MensaCard() {
  const { lectures, settings, updateSetting } = useData();
  const today = berlinDateKey(useNow(600_000));
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDaysKey(today, i)).filter((k) => ![0, 6].includes(new Date(`${k}T12:00:00Z`).getUTCDay())), [today]);
  const [day, setDay] = useState<string | null>(null);
  const date = day && days.includes(day) ? day : days[0];
  const planned = useMemo<CampusId>(() => {
    const l = lectures.find((x) => berlinDateKey(x.startTs) === date && !x.effectiveCancelled && roomInfo(x.effectiveRoom || x.room).campus);
    return (l && roomInfo(l.effectiveRoom || l.room).campus) || "schoeneberg";
  }, [lectures, date]);
  const [picked, setPicked] = useState<CampusId | null>(null);
  const campus = picked ?? planned;
  const mensa = MENSEN[campus];
  const { menu, error, loading } = useMenu(mensa.lunch ? mensa.id : null, date);
  const prefs = useMemo(() => parseMensaPrefs(settings.mensa_prefs), [settings.mensa_prefs]);
  const save = (patch: Partial<MensaPrefs>) => void updateSetting("mensa_prefs", JSON.stringify({ ...prefs, ...patch }));
  const [edit, setEdit] = useState(false);
  const [all, setAll] = useState(false);

  const fits = (menu?.meals ?? []).filter((m) => mealFits(m, prefs));
  const favs = fits.filter((m) => isFav(m, prefs));
  const main = fits.filter((m) => m.group === "Essen");
  const shown = all ? fits : main.length ? main : fits.slice(0, 5);
  const hidden = (menu?.meals.length ?? 0) - fits.length;

  return (
    <>
      <SectionTitle
        right={
          mensa.lunch && (
            <button onClick={() => setEdit((v) => !v)} aria-expanded={edit} className="flex items-center gap-1 text-xs font-medium text-blue-600">
              <Settings2 className="h-3.5 w-3.5" /> Filter{prefs.diet !== "all" || prefs.avoid.length ? " aktiv" : ""}
            </button>
          )
        }
      >
        Mensa
      </SectionTitle>
      <Card className="p-3">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {(["schoeneberg", "lichtenberg"] as const).map((c) => (
            <Button key={c} variant={c === campus ? "primary" : "ghost"} className="!px-2.5 !py-1 text-xs" aria-pressed={c === campus} onClick={() => setPicked(c)}>
              {c === "schoeneberg" ? "Schöneberg" : "Lichtenberg"}
            </Button>
          ))}
        </div>
        <div className="mb-2 text-xs text-slate-500 dark:text-neutral-400">
          {mensa.name} · {mensa.hours}
        </div>
        {!mensa.lunch ? (
          <p className="text-sm">
            Am Campus Lichtenberg gibt es nur einen Backshop. Das Studierendenwerk veröffentlicht dafür keinen Speiseplan.{" "}
            <button className="font-medium text-blue-600 hover:underline" onClick={() => void openUrl(mensa.url)}>
              Alle Mensen in Berlin
            </button>
          </p>
        ) : (
          <>
            <div className="mb-2 flex gap-1 overflow-x-auto pb-1">
              {days.map((k) => (
                <button key={k} onClick={() => setDay(k)} aria-pressed={k === date} className={cx("shrink-0 rounded-lg px-2 py-1 text-xs font-medium", k === date ? "bg-blue-600/15 text-blue-700 dark:text-blue-300" : "hover:bg-slate-900/5 dark:hover:bg-white/10")}>
                  {k === today ? "Heute" : DAY.format(new Date(`${k}T12:00:00Z`))}
                </button>
              ))}
            </div>
            {edit && <Filter prefs={prefs} legend={menu?.legend ?? []} save={save} />}
            {loading && <Skeleton rows={3} />}
            {error && <div className="text-sm text-slate-500">Speiseplan gerade nicht erreichbar.</div>}
            {menu && !menu.meals.length && <div className="text-sm text-slate-500">Für diesen Tag ist kein Angebot eingetragen (Feiertag oder Schließzeit).</div>}
            {favs.length > 0 && (
              <div className="mb-2 rounded-xl bg-amber-400/10 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-300">
                <Star className="mr-1 inline h-3.5 w-3.5 fill-current" /> {date === today ? "Heute" : "An diesem Tag"} gibt es: {favs.map((m) => m.name).join(", ")}
              </div>
            )}
            <ul className="divide-y divide-slate-900/5 dark:divide-white/5">
              {shown.map((m) => (
                <li key={m.group + m.name} className="flex items-center gap-2 py-2 text-sm">
                  <button
                    onClick={() => save({ favs: isFav(m, prefs) ? prefs.favs.filter((f) => f !== m.name) : [...prefs.favs, m.name].slice(-60) })}
                    aria-pressed={isFav(m, prefs)}
                    aria-label={`${m.name} als Favorit merken`}
                    className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-slate-900/5 dark:hover:bg-white/10"
                  >
                    <Star className={cx("h-4 w-4", isFav(m, prefs) && "fill-amber-400 text-amber-500")} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div>{m.name}</div>
                    {(m.diet || m.labels.length > 0) && (
                      <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-slate-500 dark:text-neutral-400">
                        {m.diet && (
                          <Badge tone="green">
                            <Leaf className="h-3 w-3" /> {m.diet}
                          </Badge>
                        )}
                        <span>{m.labels.map((l) => l[1]).join(", ")}</span>
                      </div>
                    )}
                  </div>
                  {m.price && (
                    <span className="shrink-0 text-right tabular-nums font-medium" title={`Studierende ${price(m.price[0])} · Beschäftigte ${price(m.price[1])} · Gäste ${price(m.price[2])}`}>
                      {price(m.price[0])}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {menu && menu.meals.length > 0 && (
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-neutral-400">
                <span>
                  Studierendenpreise{hidden > 0 && ` · ${hidden} ausgefiltert`}
                </span>
                {(all || shown.length < fits.length) && (
                  <button className="font-medium text-blue-600" onClick={() => setAll((v) => !v)}>
                    {all ? "Nur Hauptgerichte" : `Alles anzeigen (${fits.length})`}
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </Card>
    </>
  );
}

function Filter({ prefs, legend, save }: { prefs: MensaPrefs; legend: Array<[string, string]>; save: (p: Partial<MensaPrefs>) => void }) {
  return (
    <div className="mb-3 space-y-2 rounded-xl bg-slate-900/[0.03] p-2.5 dark:bg-white/5">
      <div className="flex flex-wrap gap-1.5">
        {(["all", "vegetarisch", "vegan"] as const).map((d) => (
          <Button key={d} variant={prefs.diet === d ? "primary" : "ghost"} className="!px-2.5 !py-1 text-xs" aria-pressed={prefs.diet === d} onClick={() => save({ diet: d })}>
            {d === "all" ? "Alles" : d === "vegan" ? "Vegan" : "Vegetarisch"}
          </Button>
        ))}
      </div>
      <div className="text-xs font-medium">Allergene und Zusatzstoffe ausblenden</div>
      <div className="flex flex-wrap gap-1">
        {legend.map(([nr, name]) => {
          const on = prefs.avoid.includes(nr);
          return (
            <button key={nr} aria-pressed={on} onClick={() => save({ avoid: on ? prefs.avoid.filter((a) => a !== nr) : [...prefs.avoid, nr] })} className={cx("rounded-full px-2 py-1 text-xs", on ? "bg-red-600 text-white" : "bg-white/60 dark:bg-white/10")}>
              {name}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-slate-500 dark:text-neutral-400">Angaben des Studierendenwerks. Bei Allergien bitte vor Ort nachfragen.</p>
    </div>
  );
}

/** Lunch hint for a free gap ("Smart Gaps"). */
export function MensaHint({ from, to, campus, chip }: { from: number; to: number; campus: CampusId | null; chip: string }) {
  const { settings } = useData();
  const date = berlinDateKey(from);
  const mensa = campus ? MENSEN[campus] : null;
  const min = (ts: number) => {
    const d = new Date(ts * 1000).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
    return Number(d.slice(0, 2)) * 60 + Number(d.slice(3, 5));
  };
  const [open, close] = mensa?.lunch ?? [660, 870];
  const fits = !!mensa && weekdayOfKey(date) < 5 && min(from) < close - 20 && min(to) > open + 20;
  const { menu } = useMenu(fits && mensa.lunch && date >= berlinDateKey(Date.now() / 1000) ? mensa.id : null, date);
  if (!fits) return null;
  const prefs = parseMensaPrefs(settings.mensa_prefs);
  const meals = (menu?.meals ?? []).filter((m) => m.group === "Essen" && mealFits(m, prefs));
  const best = meals.find((m) => isFav(m, prefs)) ?? [...meals].sort((a, b) => (a.price?.[0] ?? 99) - (b.price?.[0] ?? 99))[0];
  if (mensa.lunch && !best) return null;
  return (
    <button className={chip} onClick={() => goTo("dashboard")}>
      <Utensils className="mr-1 inline h-3 w-3" />
      {best ? `${isFav(best, prefs) ? "Favorit: " : ""}${best.name}${best.price ? ` · ${price(best.price[0])}` : ""}` : `${mensa.name} (regulär offen)`}
    </button>
  );
}
