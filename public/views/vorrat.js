import { LOCATIONS, UNITS, actions, api, dialog, expiry, html, onSubmit, options, qty } from "../lib.js";
import { addItems } from "../stocking.js";

function edit(item, refresh) {
  const d = dialog("Artikel bearbeiten", html`<form>
    <label>Name<input name="name" value="${item.name}" maxlength="120" required></label>
    <div class="fields">
      <label>Menge<input name="amount" type="number" inputmode="decimal" min="0.001" step="any" value="${item.amount}" required></label>
      <label>Einheit<select name="unit">${options(UNITS, item.unit)}</select></label>
      <label>Haltbar bis<input name="expires" type="date" value="${item.expires}"></label>
      <label>Ort<select name="location">${options(LOCATIONS, item.location)}</select></label>
      <label>kcal/100 g·ml<input name="kcal100" type="number" min="0" max="1000" step="any" value="${item.kcal100}"></label>
    </div>
    <div class="bar"><button type="button" data-do="gone">Aufgebraucht</button><button class="primary">Speichern</button></div></form>`);
  actions(d, { async gone() { await api(`/items/${item.id}`, "DELETE"); d.close(); refresh(); } });
  onSubmit(d.querySelector("form"), async (f) => {
    await api(`/items/${item.id}`, "PUT", {
      ...Object.fromEntries(f), amount: Number(f.get("amount")), expires: f.get("expires") || null,
      kcal100: f.get("kcal100") === "" ? null : Number(f.get("kcal100")), barcode: item.barcode,
    });
    d.close();
    refresh();
  });
}

export default async function (root, refresh) {
  const items = await api("/items");
  root.innerHTML = html`
    <div class="row wrap"><button class="primary grow" data-do="scan">Barcode scannen</button><button class="grow" data-do="manual">Von Hand</button></div>
    ${items.length > 8 && html`<input type="search" placeholder="Vorrat durchsuchen" aria-label="Vorrat durchsuchen">`}
    ${!items.length && html`<p class="empty">Dein Vorrat ist noch leer. Scanne deinen Einkauf oder trage Artikel ohne Barcode, etwa Obst und Gemüse, von Hand ein.</p>`}
    ${LOCATIONS.map((loc) => {
      const here = items.filter((i) => i.location === loc);
      return here.length > 0 && html`<section><h2>${loc} <small>${here.length}</small></h2><ul class="list">${here.map((i) => {
        const e = i.expires && expiry(i.expires);
        return html`<li data-name="${i.name.toLocaleLowerCase("de")}"><button class="item" data-do="edit" data-id="${i.id}"><span><b>${i.name}</b>${e && html`<small class="${e.cls}">${e.text}</small>`}</span><span class="end">${qty(i.amount, i.unit)}</span></button></li>`;
      })}</ul></section>`;
    })}`;
  actions(root, {
    scan: () => addItems({ camera: true, done: refresh }),
    manual: () => addItems({ done: refresh }),
    edit: ({ id }) => edit(items.find((i) => i.id === Number(id)), refresh),
  });
  root.querySelector("[type=search]")?.addEventListener("input", (e) => {
    const q = e.target.value.trim().toLocaleLowerCase("de");
    for (const li of root.querySelectorAll("li")) li.hidden = !li.dataset.name.includes(q);
    for (const s of root.querySelectorAll("section")) s.hidden = !s.querySelector("li:not([hidden])");
  });
}
