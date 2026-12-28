import { actions, api, awaitJob, html, pendingJob, startJob, today, toast } from "../lib.js";
import { recipeRow, showRecipe } from "../recipe.js";

export default async function (root, refresh) {
  const [saved, settings] = await Promise.all([api("/recipes"), api("/settings")]);
  let ideas = [];
  root.innerHTML = html`
    <form class="card"><h2>Was soll es geben?</h2>
      <textarea name="wish" rows="2" maxlength="500" placeholder="z. B. etwas Warmes mit Nudeln, oder einfach leer lassen" aria-label="Wunsch"></textarea>
      <div class="fields">
        <label>Portionen<input name="servings" type="number" min="1" max="12" value="${settings.persons}" required></label>
        <label>Max. kcal/Portion<input name="maxKcal" type="number" min="50" max="5000" placeholder="egal"></label>
        <label>Max. Minuten<input name="maxMinutes" type="number" min="5" max="600" placeholder="egal"></label>
      </div>
      <label class="check"><input type="checkbox" name="onlyStock"> Nur mit dem, was da ist</label>
      <button class="primary">Rezepte vorschlagen</button></form>
    <section data-ideas></section>
    <section><h2>Gemerkte Rezepte</h2>${saved.length ? html`<ul class="list" data-list="saved">${saved.map((r, i) => recipeRow(r, i))}</ul>` : html`<p class="hint">Noch keine. Öffne einen Vorschlag und tippe auf „Merken“.</p>`}</section>`;
  const box = root.querySelector("[data-ideas]");
  const submit = root.querySelector("form button");

  async function wait() {
    submit.disabled = true;
    box.innerHTML = html`<p class="busy">Claude sieht deinen Vorrat durch und schreibt Rezepte …</p>`;
    try {
      const result = await awaitJob("recipes", () => box.isConnected);
      if (!result) return;
      ideas = result;
      box.innerHTML = html`<h2>Vorschläge</h2><ul class="list" data-list="ideas">${ideas.map((r, i) => recipeRow(r, i))}</ul>`;
    } catch (e) {
      box.innerHTML = html`<p class="error">${e.message}</p>`;
    } finally {
      submit.disabled = false;
    }
  }
  actions(root, {
    open: ({ i }, b) => showRecipe((b.closest("ul").dataset.list === "saved" ? saved : ideas)[i], { changed: refresh }),
  });
  root.querySelector("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    submit.disabled = true;
    try {
      await startJob("recipes", {
        wish: f.get("wish"), servings: Number(f.get("servings")), maxKcal: Number(f.get("maxKcal")) || null,
        maxMinutes: Number(f.get("maxMinutes")) || null, onlyStock: f.has("onlyStock"), today: today(),
      });
      wait();
    } catch (err) { toast(err.message); submit.disabled = false; }
  });
  // Erst starten, wenn die Ansicht im Dokument hängt (siehe isConnected oben).
  if (pendingJob("recipes")) setTimeout(wait);
}
