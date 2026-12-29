import { LOCATIONS, UNITS, actions, api, dialog, expiry, html, num, onSubmit, options, qty, today, toast } from "../lib.js";
import { addItems, expiryAction, expiryChips, scanOnce } from "../stocking.js";

function edit(item, refresh) {
  const d = dialog("Artikel bearbeiten", html`<form>
    <label>Name<input name="name" value="${item.name}" maxlength="120" required></label>
    <div class="fields">
      <label>Menge<input name="amount" type="number" inputmode="decimal" min="0.001" step="any" value="${item.amount}" required></label>
      <label>Einheit<select name="unit">${options(UNITS, item.unit)}</select></label>
      <label>Haltbar bis<input name="expires" type="date" value="${item.expires}"></label>
      <label>Ort<select name="location">${options(LOCATIONS, item.location)}</select></label>
      <label>kcal/100 g·ml<input name="kcal100" type="number" min="0" max="1000" step="any" value="${item.kcal100}"></label>
      ${expiryChips()}
    </div>
    <div class="bar"><button type="button" data-do="gone">Löschen</button><button class="primary">Speichern</button></div></form>`);
  actions(d, { expiry: expiryAction, async gone() { await api(`/items/${item.id}`, "DELETE"); d.close(); refresh(); } });
  onSubmit(d.querySelector("form"), async (f) => {
    await api(`/items/${item.id}`, "PUT", {
      ...Object.fromEntries(f), amount: Number(f.get("amount")), expires: f.get("expires") || null,
      kcal100: f.get("kcal100") === "" ? null : Number(f.get("kcal100")), barcode: item.barcode,
    });
    d.close();
    refresh();
  });
}

/** Etwas ohne Rezept entnehmen. Kalorien werden vorgerechnet, sobald sie bekannt sind. */
function take(item, refresh) {
  const { amount: max, unit, pack } = item;
  const portions = [];
  const add = (label, n) => {
    const v = Math.round(n * 1000) / 1000;
    if (v > 0 && v <= max && !portions.some((p) => p.v === v)) portions.push({ label, v });
  };
  if (unit === "Stück" || unit === "Packung") {
    add(`1 ${unit}`, 1);
    add(`2 ${unit === "Packung" ? "Packungen" : unit}`, 2);
  } else {
    if (pack) add("1 Packung", pack);
    if (pack) add("½ Packung", pack / 2);
  }
  add("Alles", max);
  // Vorauswahl: eine Einheit bzw. Packung; sonst bewusst leer statt geraten.
  const preset = portions.find((p) => p.label.startsWith("1 "))?.v ?? (portions.length === 1 && max === 1 ? 1 : "");
  const grams = { g: 1, ml: 1, kg: 1000, l: 1000 }[unit];

  const d = dialog(item.name, html`<form>
    <p class="hint">${qty(max, unit)} vorhanden${item.expires && `, ${expiry(item.expires).text}`}</p>
    <div class="chips" role="group" aria-label="Menge">${portions.map((p) => html`<button type="button" data-do="portion" data-v="${p.v}">${p.label}</button>`)}</div>
    <label>Menge in ${unit}<input name="amount" type="number" inputmode="decimal" min="0.001" max="${max}" step="any" value="${preset}" required></label>
    <label class="check"><input type="checkbox" name="eaten" checked> Ich habe es gegessen</label>
    <label data-kcal>Kalorien<input name="kcal" type="number" inputmode="numeric" min="0" max="20000" step="any" required></label>
    <div class="bar"><button type="button" data-do="edit">Bearbeiten</button><button class="primary">Entnehmen</button></div></form>`);
  const f = d.querySelector("form");
  let typed = false;
  const update = () => {
    d.querySelector("[data-kcal]").hidden = !f.eaten.checked;
    f.kcal.disabled = !f.eaten.checked;
    if (!typed && grams && item.kcal100 != null)
      f.kcal.value = f.amount.value ? Math.round((Number(f.amount.value) * grams * item.kcal100) / 100) : "";
  };
  f.kcal.addEventListener("input", () => { typed = f.kcal.value !== ""; });
  f.amount.addEventListener("input", update);
  f.eaten.addEventListener("change", update);
  update();
  actions(d, {
    portion({ v }) { f.amount.value = v; update(); },
    edit() { d.close(); edit(item, refresh); },
  });
  onSubmit(f, async () => {
    const eaten = f.eaten.checked;
    await api(`/items/${item.id}/take`, "POST", {
      amount: Number(f.amount.value), log: eaten ? { date: today(), kcal: Number(f.kcal.value) } : null,
    });
    d.close();
    toast(eaten ? `Entnommen, ${num(f.kcal.value)} kcal eingetragen` : "Entnommen");
    refresh();
  });
}

export default async function (root, refresh) {
  const items = await api("/items");
  root.innerHTML = html`
    <div class="row wrap"><button class="primary grow" data-do="scan">Einkauf scannen</button><button class="grow" data-do="manual">Von Hand</button>
      ${items.length > 0 && html`<button class="full" data-do="takescan">Entnehmen per Scan</button>`}</div>
    ${items.length > 8 && html`<input type="search" placeholder="Vorrat durchsuchen" aria-label="Vorrat durchsuchen">`}
    ${!items.length && html`<p class="empty">Dein Vorrat ist noch leer. Scanne deinen Einkauf oder trage Artikel ohne Barcode, etwa Obst und Gemüse, von Hand ein.</p>`}
    ${LOCATIONS.map((loc) => {
      const here = items.filter((i) => i.location === loc);
      return here.length > 0 && html`<section><h2>${loc} <small>${here.length}</small></h2><ul class="list">${here.map((i) => {
        const e = i.expires && expiry(i.expires);
        return html`<li data-name="${i.name.toLocaleLowerCase("de")}"><button class="item" data-do="take" data-id="${i.id}"><span><b>${i.name}</b>${e && html`<small class="${e.cls}">${e.text}</small>`}</span><span class="end">${qty(i.amount, i.unit)}</span></button></li>`;
      })}</ul></section>`;
    })}`;
  actions(root, {
    scan: () => addItems({ camera: true, done: refresh }),
    manual: () => addItems({ done: refresh }),
    take: ({ id }) => take(items.find((i) => i.id === Number(id)), refresh),
    takescan: () => scanOnce("Entnehmen", (code) => {
      // items ist nach Haltbarkeit sortiert: zuerst weg, was früher abläuft.
      const item = items.find((i) => i.barcode === code);
      if (!item) return toast("Dieser Barcode ist nicht in deinem Vorrat. Tippe den Artikel in der Liste an.");
      take(item, refresh);
      return true;
    }),
  });
  root.querySelector("[type=search]")?.addEventListener("input", (e) => {
    const q = e.target.value.trim().toLocaleLowerCase("de");
    for (const li of root.querySelectorAll("li")) li.hidden = !li.dataset.name.includes(q);
    for (const s of root.querySelectorAll("section")) s.hidden = !s.querySelector("li:not([hidden])");
  });
}
