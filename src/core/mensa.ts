// Menus of the studierendenWERK Berlin canteens at the two HWR campuses (public pages, no login, no cookies).
import { parse } from "node-html-parser";
import { transport } from "./transport";
import { collapse } from "./util";

export interface Mensa {
  /** `resources_id` of the menu page. */
  id: number;
  name: string;
  hours: string;
  /** Lunch hours, minutes of the day; null = no cooked menu. */
  lunch: [number, number] | null;
  url: string;
}

export const MENSEN: Record<"schoeneberg" | "lichtenberg", Mensa> = {
  schoeneberg: { id: 526, name: "Mensa Badensche Straße", hours: "Mo–Fr 8–16 Uhr, Mittagstisch 11–14:30 Uhr", lunch: [660, 870], url: "https://www.stw.berlin/mensen/einrichtungen/hochschule-f%C3%BCr-wirtschaft-und-recht-berlin/mensa-hwr-badensche-stra%C3%9Fe.html" },
  lichtenberg: { id: 727, name: "Backshop Alt-Friedrichsfelde", hours: "Mo–Do 8–16 Uhr, Fr 8–15 Uhr", lunch: null, url: "https://www.stw.berlin/mensen.html" },
};

export interface Meal {
  group: string;
  name: string;
  diet: "vegan" | "vegetarisch" | null;
  /** Labelled allergens and additives: number → name. */
  labels: Array<[string, string]>;
  /** Euro: students, staff, guests. */
  price: [number, number, number] | null;
}
export interface MensaMenu {
  meals: Meal[];
  /** All declarable substances of the page (for the filter). */
  legend: Array<[string, string]>;
}

const euro = (s: string) => Number(s.replace(",", "."));

export function parseMenu(html: string): MensaMenu {
  const root = parse(html);
  const legend = root.querySelectorAll("input.itemkennz").flatMap((i): Array<[string, string]> => {
    const m = collapse(i.parentNode?.querySelector("span")?.getAttribute("title") ?? i.parentNode?.text ?? "").match(/^\((\w+)\)\s*(.+)$/);
    return m ? [[m[1], m[2]]] : [];
  });
  const meals = root.querySelectorAll(".splGroupWrapper").flatMap((g) => {
    const group = collapse(g.querySelector(".splGroup")?.text ?? "");
    return g.querySelectorAll(".splMeal").flatMap((m): Meal[] => {
      const name = collapse(m.querySelector("span.bold")?.text ?? "");
      if (!name) return [];
      const icons = m.querySelectorAll("img").map((i) => i.getAttribute("src") ?? "");
      const p = collapse(m.text).match(/€\s*(\d+,\d{2})\s*\/\s*(\d+,\d{2})\s*\/\s*(\d+,\d{2})/);
      return [
        {
          group,
          name,
          diet: icons.some((s) => /\/15\.png/.test(s)) ? "vegan" : icons.some((s) => /\/1\.png/.test(s)) ? "vegetarisch" : null,
          labels: m.querySelectorAll(".kennz tr").map((tr) => {
            const [a, b] = tr.querySelectorAll("td");
            return [collapse(a?.text ?? ""), collapse(b?.text ?? "")] as [string, string];
          }),
          price: p ? [euro(p[1]), euro(p[2]), euro(p[3])] : null,
        },
      ];
    });
  });
  return { meals, legend };
}

export async function fetchMenu(id: number, date: string): Promise<MensaMenu> {
  const res = await transport().request({
    method: "POST",
    url: "https://www.stw.berlin/xhr/speiseplan-wochentag.html",
    form: [
      ["resources_id", String(id)],
      ["date", date],
    ],
  });
  if (res.status !== 200) throw new Error(`Speiseplan nicht erreichbar (HTTP ${res.status})`);
  return parseMenu(res.body);
}

export interface MensaPrefs {
  diet: "all" | "vegetarisch" | "vegan";
  /** Numbers of the substances to avoid ("21" also covers "21a"). */
  avoid: string[];
  /** Names of favourite meals. */
  favs: string[];
}

export function parseMensaPrefs(raw: string | null | undefined): MensaPrefs {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<MensaPrefs>) : {};
    return { diet: v.diet === "vegan" || v.diet === "vegetarisch" ? v.diet : "all", avoid: v.avoid ?? [], favs: v.favs ?? [] };
  } catch {
    return { diet: "all", avoid: [], favs: [] };
  }
}

export function mealFits(m: Meal, p: MensaPrefs): boolean {
  if (p.diet === "vegan" && m.diet !== "vegan") return false;
  if (p.diet === "vegetarisch" && !m.diet) return false;
  return !m.labels.some(([nr]) => p.avoid.some((a) => nr === a || (/^\d+$/.test(a) && nr.replace(/[a-z]+$/i, "") === a)));
}
