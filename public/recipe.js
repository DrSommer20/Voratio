import { MEALS, actions, api, dialog, html, num, options, qty, today, toast } from "./lib.js";

export const recipeRow = (r, i, extra) => html`<li>
  <button class="item" data-do="open" data-i="${i}">
    <span><b>${r.title}</b><small>${extra ?? r.description}</small></span>
    <span class="end"><b>${num(r.kcalPerServing)} kcal</b><small>${num(r.minutes)} Min.</small></span>
  </button></li>`;

/** Rezept anzeigen. `planId` ist gesetzt, wenn es aus dem Essensplan geöffnet wird. */
export function showRecipe(r, { planId = null, date = today(), cooked = false, changed = () => {} } = {}) {
  const d = dialog(r.title, html`
    <p>${r.description}</p>
    <dl class="facts">
      <div><dt>pro Portion</dt><dd>${num(r.kcalPerServing)} kcal</dd></div>
      <div><dt>Eiweiß</dt><dd>${num(r.proteinG)} g</dd></div>
      <div><dt>Kohlenhydrate</dt><dd>${num(r.carbsG)} g</dd></div>
      <div><dt>Fett</dt><dd>${num(r.fatG)} g</dd></div>
      <div><dt>Dauer</dt><dd>${num(r.minutes)} Min.</dd></div>
    </dl>
    <label class="inline">Portionen <input type="number" name="servings" min="1" max="50" value="${r.servings}"></label>
    <div data-ingredients></div>
    <h3>Zubereitung</h3>
    <ol class="steps">${r.steps.map((s) => html`<li>${s}</li>`)}</ol>
    <p class="hint">Nährwerte sind geschätzt.</p>
    <div class="bar">
      ${!planId && html`<button data-do="plan">In den Plan</button>`}
      ${r.id && !planId ? html`<button data-do="forget">Löschen</button>` : html`<button data-do="save">Merken</button>`}
      ${cooked ? html`<span class="hint">Schon gekocht</span>` : html`<button class="primary" data-do="cook">Gekocht</button>`}
    </div>`);
  const input = d.querySelector("[name=servings]");
  const servings = () => Math.min(50, Math.max(1, Number(input.value) || r.servings));
  const { id: _id, ...recipe } = r;

  let request = 0;
  async function ingredients() {
    const mine = ++request;
    const f = servings() / r.servings;
    const use = await api("/usage", "POST", { recipe, servings: servings() }).catch(() => null);
    if (mine !== request) return;
    const name = (s) => s.toLocaleLowerCase("de");
    const missing = new Map(use?.missing.map((m) => [name(m.name), m]));
    d.querySelector("[data-ingredients]").innerHTML = html`<h3>Zutaten</h3><ul class="list">${r.ingredients.map((i) => {
      const m = !cooked && missing.get(name(i.name));
      return html`<li class="line"><span>${i.name}${m && html`<small class="warn">${i.unit === "Prise" ? "fehlt" : `es fehlen ${qty(m.amount, m.unit)}`}</small>`}</span>
        <span class="end">${qty(i.amount * f, i.unit)}<small>${num(i.kcal * f)} kcal</small></span></li>`;
    })}</ul>`;
  }
  input.addEventListener("input", ingredients);
  ingredients();

  actions(d, {
    async save() { await api("/recipes", "POST", recipe); toast("Rezept gemerkt"); changed(); },
    async forget() { await api(`/recipes/${r.id}`, "DELETE"); d.close(); changed(); },
    plan() {
      const p = dialog("In den Plan", html`<form>
        <div class="fields"><label>Tag<input type="date" name="date" value="${today()}" required></label>
        <label>Mahlzeit<select name="meal">${options(MEALS, "Abendessen")}</select></label></div>
        <p class="hint">Eine schon geplante, noch nicht gekochte Mahlzeit an dieser Stelle wird ersetzt.</p>
        <div class="bar"><button class="primary">Eintragen</button></div></form>`);
      p.querySelector("form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const f = servings() / r.servings;
        const scaled = { ...recipe, servings: servings(), ingredients: r.ingredients.map((i) => ({ ...i, amount: i.amount * f, kcal: i.kcal * f })) };
        try {
          await api("/plan", "POST", { meals: [{ date: e.target.date.value, meal: e.target.meal.value, recipe: scaled }] });
          p.close();
          toast("Im Plan eingetragen");
          changed();
        } catch (err) { toast(err.message); }
      });
    },
    async cook() {
      const use = await api("/usage", "POST", { recipe, servings: servings() });
      const c = dialog("Gekocht", html`<form>
        ${use.uses.length ? html`<h3>Wird aus dem Vorrat entnommen</h3><ul class="list">${use.uses.map((u) => html`<li class="line"><span>${u.name}</span><span class="end">${qty(u.amount, u.unit)}<small>${u.left > 0 ? `${qty(u.left, u.unit)} übrig` : "aufgebraucht"}</small></span></li>`)}</ul>`
          : html`<p>Aus dem Vorrat wird nichts entnommen.</p>`}
        ${use.unclear.length > 0 && html`<p class="hint">Bitte selbst im Vorrat anpassen, weil die Einheiten nicht zusammenpassen: ${use.unclear.map((u) => `${u.name} (${qty(u.amount, u.unit)})`).join(", ")}</p>`}
        <div class="fields"><label>Davon habe ich gegessen (Portionen)<input type="number" name="eaten" min="0" max="20" step="0.25" value="1" required></label>
        <label>Am<input type="date" name="date" value="${date}" required></label></div>
        <div class="bar"><button class="primary">Bestätigen</button></div></form>`);
      c.querySelector("form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const b = e.submitter;
        b.disabled = true;
        try {
          await api("/cook", "POST", { recipe, servings: servings(), eaten: Number(e.target.eaten.value), date: e.target.date.value, planId });
          c.close();
          d.close();
          toast("Vorrat und Kalorien aktualisiert");
          changed();
        } catch (err) { toast(err.message); b.disabled = false; }
      });
    },
  });
}
