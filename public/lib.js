export const UNITS = ["g", "kg", "ml", "l", "Stück", "Packung"];
export const LOCATIONS = ["Kühlschrank", "Gefrierfach", "Vorratsschrank"];
export const MEALS = ["Frühstück", "Mittagessen", "Abendessen", "Snack"];

class Safe {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
const esc = (v) =>
  v instanceof Safe ? v.s
  : Array.isArray(v) ? v.map(esc).join("")
  : v == null || v === false ? ""
  : String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Template-Tag: maskiert alle eingesetzten Werte, außer sie stammen selbst aus html``. */
export const html = (strings, ...values) =>
  new Safe(strings.reduce((out, s, i) => out + esc(values[i - 1]) + s));

export function el(markup) {
  const t = document.createElement("template");
  t.innerHTML = String(markup).trim();
  return t.content.firstElementChild;
}

export const options = (list, selected) =>
  list.map((o) => html`<option ${o === selected ? "selected" : ""}>${o}</option>`);

export async function api(path, method = "GET", body) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body && JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error("Server nicht erreichbar"), { offline: true });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Fehler ${res.status}`), { status: res.status });
  return data;
}

let toastTimer;
export function toast(text) {
  const t = document.querySelector("#toast");
  // Offene Dialoge liegen über allem, darum wandert der Hinweis hinein.
  ([...document.querySelectorAll("dialog[open]")].at(-1) ?? document.body).append(t);
  t.textContent = text;
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("on"), 3500);
}

/** Verknüpft data-do="name" mit Funktionen. Knopf bleibt während der Ausführung gesperrt. */
export function actions(root, handlers) {
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-do]");
    const fn = b && root.contains(b) && handlers[b.dataset.do];
    if (!fn) return;
    e.preventDefault();
    b.disabled = true;
    try { await fn(b.dataset, b); } catch (err) { toast(err.message); } finally { b.disabled = false; }
  });
}

export function onSubmit(form, fn) {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const b = form.querySelector("button:not([type=button])");
    b.disabled = true;
    try { await fn(new FormData(form)); } catch (err) { toast(err.message); } finally { b.disabled = false; }
  });
}

export function dialog(title, body) {
  const d = el(html`<dialog><header><h2>${title}</h2><button class="quiet" data-close>Schließen</button></header>${body}</dialog>`);
  d.querySelector("[data-close]").onclick = () => d.close();
  d.addEventListener("close", () => {
    if (d.contains(document.querySelector("#toast"))) document.body.append(document.querySelector("#toast"));
    d.remove();
  });
  document.body.append(d);
  d.showModal();
  return d;
}

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const today = () => iso(new Date());
export function addDays(day, n) {
  const d = new Date(`${day}T12:00`);
  d.setDate(d.getDate() + n);
  return iso(d);
}
export const daysLeft = (day) => Math.round((new Date(`${day}T12:00`) - new Date(`${today()}T12:00`)) / 864e5);
export function dayName(day) {
  const n = daysLeft(day);
  if (n === 0) return "Heute";
  if (n === 1) return "Morgen";
  return new Date(`${day}T12:00`).toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" });
}
export function expiry(day) {
  const n = daysLeft(day);
  if (n < 0) return { cls: "bad", text: n === -1 ? "seit gestern abgelaufen" : `seit ${-n} Tagen abgelaufen` };
  if (n === 0) return { cls: "bad", text: "läuft heute ab" };
  if (n <= 3) return { cls: "warn", text: n === 1 ? "noch 1 Tag" : `noch ${n} Tage` };
  return { cls: "", text: `bis ${new Date(`${day}T12:00`).toLocaleDateString("de-DE")}` };
}

export const num = (n) => Number(n).toLocaleString("de-DE", { maximumFractionDigits: 1 });
export function qty(amount, unit) {
  if (unit === "g" && amount >= 1000) return `${num(amount / 1000)} kg`;
  if (unit === "ml" && amount >= 1000) return `${num(amount / 1000)} l`;
  if (unit === "Packung" && amount !== 1) return `${num(amount)} Packungen`;
  return `${num(amount)} ${unit}`;
}

/** Startet eine Claude-Anfrage und merkt sie sich, damit sie einen Reload überlebt. */
export async function startJob(kind, body) {
  const { job } = await api(`/ai/${kind}`, "POST", body);
  localStorage.setItem(`job:${kind}`, job);
}
export const pendingJob = (kind) => localStorage.getItem(`job:${kind}`);
export const clearJob = (kind) => localStorage.removeItem(`job:${kind}`);
/** Wartet auf das Ergebnis. Liefert null, sobald alive() nicht mehr gilt. */
export async function awaitJob(kind, alive) {
  const id = pendingJob(kind);
  while (alive()) {
    let job;
    try {
      job = await api(`/jobs/${id}`);
    } catch (e) {
      if (!e.offline) {
        clearJob(kind);
        throw e.status === 404 ? new Error("Der letzte Vorschlag ist nicht mehr verfügbar.") : e;
      }
    }
    if (job?.status === "done") return job.result;
    if (job?.status === "error") { clearJob(kind); throw new Error(job.error); }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
}
