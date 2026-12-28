import { UNITS, actions, api, html, onSubmit, options, qty } from "../lib.js";
import { addItems } from "../stocking.js";

export default async function (root, refresh) {
  const list = await api("/shopping");
  const done = list.filter((s) => s.done);
  root.innerHTML = html`
    <form class="row wrap"><input class="grow" name="name" placeholder="Was fehlt?" aria-label="Artikel" maxlength="120" required>
      <input class="short" name="amount" type="number" min="0.001" step="any" value="1" aria-label="Menge" required>
      <select class="short" name="unit" aria-label="Einheit">${options(UNITS, "Packung")}</select><button>Hinzufügen</button></form>
    ${list.length ? html`<ul class="list">${list.map((s) => html`<li class="line"><label class="check ${s.done ? "done" : ""}"><input type="checkbox" data-id="${s.id}" ${s.done ? "checked" : ""}> <span>${s.name} <small>${qty(s.amount, s.unit)}</small></span></label><button class="quiet" data-do="del" data-id="${s.id}" aria-label="${s.name} entfernen">Entfernen</button></li>`)}</ul>`
      : html`<p class="empty">Die Einkaufsliste ist leer. Im <a href="#plan">Plan</a> kannst du alles übernehmen, was für die nächsten Mahlzeiten fehlt.</p>`}
    ${done.length > 0 && html`<div class="card"><p>${done.length} abgehakt. Beim Einräumen verschwinden sie von der Liste.</p>
      <div class="row wrap"><button class="primary grow" data-do="scan">Einkauf scannen</button><button class="grow" data-do="stock">Ohne Scannen einräumen</button></div></div>`}`;
  root.addEventListener("change", async (e) => {
    if (e.target.type !== "checkbox") return;
    try { await api(`/shopping/${e.target.dataset.id}`, "PUT", { done: e.target.checked }); } finally { refresh(); }
  });
  const shoppingIds = done.map((s) => s.id);
  actions(root, {
    async del({ id }) { await api(`/shopping/${id}`, "DELETE"); refresh(); },
    scan: () => addItems({ camera: true, shoppingIds, done: refresh }),
    stock: () => addItems({ rows: done.map(({ name, amount, unit }) => ({ name, amount, unit })), shoppingIds, done: refresh }),
  });
  onSubmit(root.querySelector("form"), async (f) => {
    await api("/shopping", "POST", { name: f.get("name"), amount: Number(f.get("amount")), unit: f.get("unit") });
    refresh();
  });
}
