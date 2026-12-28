import { actions, api, daysLeft, expiry, html, num, onSubmit, today } from "../lib.js";
import { recipeRow, showRecipe } from "../recipe.js";

export default async function (root, refresh) {
  const date = today();
  const [settings, log, plan, items] = await Promise.all([api("/settings"), api(`/log?date=${date}`), api(`/plan?from=${date}&to=${date}`), api("/items")]);
  const eaten = log.reduce((s, l) => s + l.kcal, 0);
  const open = plan.filter((p) => !p.cooked);
  const planned = open.reduce((s, p) => s + p.recipe.kcalPerServing, 0);
  const left = settings.kcalGoal - eaten;
  const pct = (n) => Math.min(100, (n / settings.kcalGoal) * 100);
  const soon = items.filter((i) => i.expires && daysLeft(i.expires) <= 3);

  root.innerHTML = html`
    <section class="hero">
      <p class="big">${num(Math.abs(left))}<span> kcal ${left >= 0 ? "übrig" : "über dem Ziel"}</span></p>
      <svg class="meter ${left < 0 ? "over" : ""}" role="img" aria-label="${num(eaten)} von ${num(settings.kcalGoal)} kcal gegessen, ${num(planned)} geplant">
        <rect class="planned" width="${pct(eaten + planned)}%" height="100%"/><rect class="eaten" width="${pct(eaten)}%" height="100%"/></svg>
      <p class="hint">${num(eaten)} gegessen, ${num(planned)} noch geplant, Ziel ${num(settings.kcalGoal)}</p>
    </section>
    <section><h2>Bald verbrauchen</h2>
      ${soon.length ? html`<ul class="list">${soon.map((i) => { const e = expiry(i.expires); return html`<li class="line"><span>${i.name}</span><small class="${e.cls}">${e.text}</small></li>`; })}</ul>`
        : html`<p class="hint">In den nächsten drei Tagen läuft nichts ab.</p>`}</section>
    <section><h2>Heute geplant</h2>
      ${open.length ? html`<ul class="list">${open.map((p, i) => recipeRow(p.recipe, i, p.meal))}</ul>` : html`<p class="hint">Nichts offen. <a href="#plan">Zum Essensplan</a></p>`}</section>
    <section><h2>Gegessen</h2>
      ${log.length > 0 && html`<ul class="list">${log.map((l) => html`<li class="line"><span>${l.name}</span><span class="row"><b>${num(l.kcal)} kcal</b><button class="quiet" data-do="unlog" data-id="${l.id}" aria-label="${l.name} entfernen">Entfernen</button></span></li>`)}</ul>`}
      <form class="row wrap"><input class="full" name="name" placeholder="Was hast du gegessen?" aria-label="Was" maxlength="120" required>
        <input class="grow" name="kcal" type="number" inputmode="numeric" min="0" max="20000" placeholder="kcal" aria-label="Kalorien" required><button>Eintragen</button></form></section>`;

  actions(root, {
    open: ({ i }) => showRecipe(open[i].recipe, { planId: open[i].id, date, changed: refresh }),
    async unlog({ id }) { await api(`/log/${id}`, "DELETE"); refresh(); },
  });
  onSubmit(root.querySelector("form"), async (f) => {
    await api("/log", "POST", { date, name: f.get("name"), kcal: Number(f.get("kcal")) });
    refresh();
  });
}
