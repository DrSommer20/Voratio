import { api, dialog, html, onSubmit, toast } from "./lib.js";
import einkauf from "./views/einkauf.js";
import heute from "./views/heute.js";
import plan from "./views/plan.js";
import rezepte from "./views/rezepte.js";
import vorrat from "./views/vorrat.js";

const views = { heute, vorrat, rezepte, plan, einkauf };
let current = 0;

async function show() {
  const name = location.hash.slice(1) in views ? location.hash.slice(1) : "heute";
  const mine = ++current;
  for (const a of document.querySelectorAll(".tabs a")) {
    if (a.hash === `#${name}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  // Frisches Element je Aufruf: alte Event-Listener verschwinden mit dem alten.
  const root = document.createElement("div");
  root.className = "view";
  try {
    await views[name](root, show);
  } catch (e) {
    root.innerHTML = html`<p class="error">${e.message}. <a href="">Neu laden</a></p>`;
  }
  if (mine === current) document.querySelector("#view").replaceChildren(root);
}

document.querySelector("#settings").onclick = async () => {
  try {
    const s = await api("/settings");
    const d = dialog("Einstellungen", html`<form>
      <div class="fields"><label>Mein Kalorienziel am Tag<input name="kcalGoal" type="number" min="800" max="6000" value="${s.kcalGoal}" required></label>
      <label>Personen im Haushalt<input name="persons" type="number" min="1" max="12" value="${s.persons}" required></label></div>
      <p class="hint" data-low hidden>Unter 1.200 kcal am Tag solltest du nur mit ärztlicher Begleitung essen.</p>
      <label>Ernährung, Allergien, Abneigungen<textarea name="diet" rows="3" maxlength="500" placeholder="z. B. vegetarisch, keine Nüsse, kein Koriander">${s.diet}</textarea></label>
      <div class="bar"><button class="primary">Speichern</button></div></form>`);
    const goal = d.querySelector("[name=kcalGoal]");
    const check = () => { d.querySelector("[data-low]").hidden = !(Number(goal.value) < 1200); };
    goal.addEventListener("input", check);
    check();
    onSubmit(d.querySelector("form"), async (f) => {
      await api("/settings", "PUT", { kcalGoal: Number(f.get("kcalGoal")), persons: Number(f.get("persons")), diet: f.get("diet") });
      d.close();
      show();
    });
  } catch (e) { toast(e.message); }
};

addEventListener("hashchange", show);
show();
