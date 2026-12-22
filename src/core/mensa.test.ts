import { describe, expect, it } from "vitest";
import { mealFits, parseMenu, parseMensaPrefs } from "./mensa";

// Shortened markup of https://www.stw.berlin/xhr/speiseplan-wochentag.html
const meal = (name: string, icon: string, labels: Array<[string, string]>, price: string) => `<div class="row splMeal" data-kennz="${labels.map((l) => l[0]).join()}">
  <div class="col-xs-3"><img src='/vendor/infomax/mensen/icons/ampel_gruen_70x65.png' class='splIcon'>${icon ? `<img src='/vendor/infomax/mensen/icons/${icon}.png' class='splIcon'>` : ""}</div>
  <div class="col-xs-6"><span
     class="bold">${name} </span><div class="kennz">(…)<table class='table-condensed'>${labels.map(([a, b]) => `<tr><td class='text-right'>${a}</td><td>${b}</td></tr>`).join("")}</table></div></div>
  <div class="col-xs-12 text-right">&euro; ${price}<div></div></div></div>`;
const html = `<label><input type="checkbox" id="stoff-2" class="itemkennz"> <span title='(2) Schweinefleisch bzw. mit Gelatine vom Schwein'>(2) Schweinefleisch bzw. mit ...</span></label>
<label><input type="checkbox" id="stoff-37" class="itemkennz"> (37) Blaumohn</label>
<div class="container-fluid splGroupWrapper"><div class="row"><div class="col-md-12 splGroup">Essen</div></div>
${meal("Rinderhacksteak an Sauce Provencal", "", [["7", "Antioxidationsmittel"], ["21a", "Weizen"]], "4,25/8,50/9,80")}
${meal("Paprikaschote mit Gemüsefüllung", "15", [["29", "Senf"]], "2,45/4,90/5,65")}</div>
<div class="container-fluid splGroupWrapper"><div class="row"><div class="col-md-12 splGroup">Desserts</div></div>${meal("Quarkspeise", "1", [["30", "Milch"]], "0,85/1,70/1,95")}</div>`;

describe("canteen menu", () => {
  const menu = parseMenu(html);
  it("reads groups, diet, labels and prices", () => {
    expect(menu.meals.map((m) => [m.group, m.name, m.diet, m.price?.[0]])).toEqual([
      ["Essen", "Rinderhacksteak an Sauce Provencal", null, 4.25],
      ["Essen", "Paprikaschote mit Gemüsefüllung", "vegan", 2.45],
      ["Desserts", "Quarkspeise", "vegetarisch", 0.85],
    ]);
    expect(menu.meals[0].labels).toEqual([["7", "Antioxidationsmittel"], ["21a", "Weizen"]]);
    expect(menu.legend).toEqual([["2", "Schweinefleisch bzw. mit Gelatine vom Schwein"], ["37", "Blaumohn"]]);
  });
  it("filters by diet and allergens", () => {
    const names = (raw: string) => menu.meals.filter((m) => mealFits(m, parseMensaPrefs(raw))).map((m) => m.name);
    expect(names('{"diet":"vegan"}')).toEqual(["Paprikaschote mit Gemüsefüllung"]);
    expect(names('{"diet":"vegetarisch"}')).toHaveLength(2);
    expect(names('{"avoid":["21"]}')).not.toContain("Rinderhacksteak an Sauce Provencal");
    expect(names("kaputt")).toHaveLength(3);
  });
  it("has no meals on closed days", () => expect(parseMenu("<div class='container-fluid'>Kein Angebot</div>").meals).toEqual([]));
});
