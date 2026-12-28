import { MEALS, actions, addDays, api, awaitJob, clearJob, dayName, html, num, pendingJob, startJob, today, toast } from "../lib.js";
import { recipeRow, showRecipe } from "../recipe.js";

let start = today();

function days(entries, goal, removable) {
  const byDay = Map.groupBy(entries.map((e, i) => ({ ...e, i })), (e) => e.date);
  return [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, list]) => html`<section>
    <h2>${dayName(date)} <small>${num(list.reduce((s, e) => s + e.recipe.kcalPerServing, 0))} von ${num(goal)} kcal pro Person</small></h2>
    <ul class="list" data-list="${removable ? "plan" : "draft"}">${list.map((e) => html`${recipeRow(e.recipe, e.i, e.cooked ? `${e.meal}, gekocht` : e.meal)}`)}</ul></section>`);
}

export default async function (root, refresh) {
  const end = addDays(start, 6);
  const [plan, settings] = await Promise.all([api(`/plan?from=${start}&to=${end}`), api("/settings")]);
  let draft = [];
  root.innerHTML = html`
    <details class="card" ${plan.length || pendingJob("plan") ? "" : "open"}><summary>Plan von Claude erstellen lassen</summary><form>
      <div class="fields"><label>Ab<input type="date" name="start" value="${start < today() ? today() : start}" required></label>
        <label>Tage<input type="number" name="days" min="1" max="7" value="7" required></label></div>
      <div class="row wrap">${MEALS.map((m) => html`<label class="check"><input type="checkbox" name="meals" value="${m}" ${m === "Snack" ? "" : "checked"}> ${m}</label>`)}</div>
      <textarea name="wish" rows="2" maxlength="500" placeholder="Wünsche, z. B. Freitag Fisch, mittags etwas zum Mitnehmen" aria-label="Wünsche"></textarea>
      <p class="hint">Für ${settings.persons} ${settings.persons === 1 ? "Person" : "Personen"} mit ${num(settings.kcalGoal)} kcal am Tag. Ein Wochenplan dauert ein paar Minuten.</p>
      <button class="primary">Plan erstellen</button></form></details>
    <section data-draft></section>
    <div class="row between"><button class="quiet" data-do="back">Frühere</button><button class="quiet" data-do="now">Heute</button><button class="quiet" data-do="next">Spätere</button></div>
    ${plan.length ? days(plan, settings.kcalGoal, true) : html`<p class="empty">Für diese sieben Tage ist noch nichts geplant.</p>`}
    ${plan.some((p) => !p.cooked) && html`<button data-do="shop">Fehlendes auf die Einkaufsliste</button>`}`;
  const box = root.querySelector("[data-draft]");
  const submit = root.querySelector("form .primary");

  async function wait() {
    submit.disabled = true;
    box.innerHTML = html`<p class="busy">Claude stellt deinen Plan zusammen. Du kannst die App solange verlassen.</p>`;
    try {
      const result = await awaitJob("plan", () => box.isConnected);
      if (!result) return;
      draft = result;
      box.innerHTML = html`<div class="card draft"><h2>Vorschlag</h2>${days(draft, settings.kcalGoal, false)}
        <p class="hint">Beim Übernehmen werden schon geplante, noch nicht gekochte Mahlzeiten an denselben Stellen ersetzt.</p>
        <div class="bar"><button data-do="discard">Verwerfen</button><button class="primary" data-do="accept">Übernehmen</button></div></div>`;
    } catch (e) {
      box.innerHTML = html`<p class="error">${e.message}</p>`;
    } finally {
      submit.disabled = false;
    }
  }

  const go = (d) => { start = d; refresh(); };
  actions(root, {
    back: () => go(addDays(start, -7)),
    now: () => go(today()),
    next: () => go(addDays(start, 7)),
    open({ i }, b) {
      if (b.closest("ul").dataset.list === "draft") return showRecipe(draft[i].recipe);
      const p = plan[i];
      showRecipe(p.recipe, { planId: p.id, date: p.date, cooked: !!p.cooked, changed: refresh });
      const del = document.createElement("button");
      del.textContent = "Aus dem Plan";
      del.onclick = async () => {
        const d = del.closest("dialog");
        try { await api(`/plan/${p.id}`, "DELETE"); d.close(); refresh(); } catch (e) { toast(e.message); }
      };
      [...document.querySelectorAll("dialog")].at(-1).querySelector(".bar").prepend(del);
    },
    discard() { clearJob("plan"); box.replaceChildren(); },
    async accept() {
      await api("/plan", "POST", { meals: draft });
      clearJob("plan");
      toast("Plan übernommen");
      go(draft[0].date);
    },
    async shop() {
      // Vergangene Tage nicht mehr einkaufen.
      await api("/shopping/from-plan", "POST", { from: start < today() ? today() : start, to: end });
      location.hash = "einkauf";
    },
  });
  root.querySelector("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (!f.has("meals")) return toast("Wähle mindestens eine Mahlzeit.");
    submit.disabled = true;
    try {
      await startJob("plan", { start: f.get("start"), days: Number(f.get("days")), meals: f.getAll("meals"), wish: f.get("wish"), today: today() });
      root.querySelector("details").open = false;
      wait();
    } catch (err) { toast(err.message); submit.disabled = false; }
  });
  // Erst starten, wenn die Ansicht im Dokument hängt (siehe isConnected oben).
  if (pendingJob("plan")) setTimeout(wait);
}
