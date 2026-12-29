import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { createApp } from "../server/app.ts";
import { openDb } from "../server/db.ts";
import { claudeMock, listen, offMock, pancakes } from "./mocks.ts";

const requests: any[] = [];
let reply: (body: any) => { json: unknown; stop?: string };
let base: string;
const servers: { close(): void }[] = [];

before(async () => {
  const off = await offMock();
  const claude = await claudeMock(requests, (b) => reply(b));
  process.env.OFF_BASE_URL = off.url;
  process.env.ANTHROPIC_BASE_URL = claude.url;
  process.env.ANTHROPIC_API_KEY = "test";
  const app = await listen(createApp(openDb(":memory:")));
  base = app.url;
  servers.push(off, claude, app);
});
after(() => servers.forEach((s) => s.close()));

async function call(path: string, method = "GET", body?: unknown, status = method === "GET" || method === "PUT" || method === "DELETE" ? 200 : undefined) {
  const res = await fetch(`${base}/api${path}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (status) assert.equal(res.status, status, path);
  return res.json() as any;
}
async function job(path: string, body: unknown) {
  const { job } = await call(path, "POST", body, 202);
  for (;;) {
    const j = await call(`/jobs/${job}`);
    if (j.status !== "running") return j;
    await new Promise((r) => setTimeout(r, 10));
  }
}

test("Einkauf → Rezept → Plan → Einkaufsliste → Kochen", async () => {
  const { product } = await call("/products/4006381333931");
  assert.deepEqual(product, { barcode: "4006381333931", name: "Vollmilch 3,5 %", amount: 1000, unit: "ml", location: "Kühlschrank", kcal100: 64, days: null, source: "openfoodfacts" });

  const { source: _s, days: _d, ...p } = product;
  const [milk] = await call("/items", "POST", { items: [{ ...p, name: "Vollmilch", amount: 2000, packAmount: 1000, expires: "2027-01-05" }] }, 201);
  // Eigene Angaben gehen danach vor, mit der Menge einer einzelnen Packung.
  const again = (await call("/products/4006381333931")).product;
  assert.deepEqual([again.name, again.amount, again.source], ["Vollmilch", 1000, "eigene"]);

  reply = () => ({ json: { recipes: [pancakes(milk.id)] } });
  const r = await job("/ai/recipes", { servings: 2, today: "2027-01-01", wish: "süß" });
  assert.equal(r.status, "done", r.error);
  assert.equal(r.result[0].kcalPerServing, (320 + 850) / 2);
  const sent = requests.at(-1);
  assert.equal(sent.body.model, "claude-opus-5-6");
  assert.equal(sent.body.output_config.format.type, "json_schema");
  assert.match(sent.body.messages[0].content, /"Vollmilch"/);

  reply = () => ({ json: { meals: [
    { date: "2027-01-01", meal: "Frühstück", recipe: pancakes(milk.id) },
    { date: "2027-01-02", meal: "Frühstück", recipe: pancakes(milk.id) },
    { date: "2099-01-01", meal: "Frühstück", recipe: pancakes(milk.id) },
  ] } });
  const planned = await job("/ai/plan", { start: "2027-01-01", days: 2, meals: ["Frühstück"], today: "2027-01-01" });
  assert.equal(planned.result.length, 2, "nicht angefragte Tage fliegen raus");
  await call("/plan", "POST", { meals: planned.result }, 201);
  await call("/plan", "POST", { meals: planned.result }, 201);
  const plan = await call("/plan?from=2027-01-01&to=2027-01-07");
  assert.equal(plan.length, 2, "ersetzt statt verdoppelt");

  await call("/shopping", "POST", { name: "Mehl", amount: 100, unit: "g" }, 201);
  const range = { from: "2027-01-01", to: "2027-01-07" };
  await call("/shopping/from-plan", "POST", range, 200);
  const list = await call("/shopping/from-plan", "POST", range, 200);
  assert.deepEqual(list.map((s: any) => [s.name, s.amount, s.unit]), [["Mehl", 100, "g"], ["Mehl", 400, "g"], ["Salz", 1, "Packung"]]);

  const cook = { recipe: plan[0].recipe, servings: 2, eaten: 1, date: "2027-01-01", planId: plan[0].id };
  await call("/cook", "POST", cook, 200);
  await call("/cook", "POST", cook, 409);
  assert.equal((await call("/items"))[0].amount, 1500, "nur einmal abgezogen");
  assert.equal((await call("/log?date=2027-01-01"))[0].kcal, 585);
});

test("Entnehmen und gemerkte Haltbarkeit", async () => {
  const item = { name: "Joghurt", amount: 500, packAmount: 250, unit: "g", location: "Kühlschrank", kcal100: 60, barcode: "40084963" };
  await call("/items", "POST", { items: [{ ...item, shelfDays: 12 }] }, 201);
  // Ein Kauf ohne Datum löscht die gemerkte Haltbarkeit nicht.
  await call("/items", "POST", { items: [{ ...item, name: "Joghurt 2" }] }, 201);
  assert.equal((await call("/products/40084963")).product.days, 12);
  const yog = (await call("/items")).find((i: any) => i.name === "Joghurt");
  assert.equal(yog.pack, 250);
  const take = (body: unknown, status: number) => call(`/items/${yog.id}/take`, "POST", body, status);
  await take({ amount: 501 }, 409);
  await take({ amount: 250, log: { date: "2027-03-01", kcal: 150 } }, 200);
  assert.deepEqual((await call("/log?date=2027-03-01")).map((l: any) => [l.name, l.kcal]), [["Joghurt", 150]]);
  const rest = await take({ amount: 250 }, 200);
  assert.ok(!rest.some((i: any) => i.id === yog.id), "leere Artikel verschwinden");
  await take({ amount: 1 }, 404);
  assert.equal((await call("/log?date=2027-03-01")).length, 1);
});

test("Datenbank der ersten Version wird ergänzt", () => {
  const path = join(mkdtempSync(join(tmpdir(), "voratio-")), "alt.db");
  const old = new DatabaseSync(path);
  old.exec("CREATE TABLE products (barcode TEXT PRIMARY KEY, name TEXT NOT NULL, amount REAL NOT NULL, unit TEXT NOT NULL, location TEXT NOT NULL, kcal100 REAL); INSERT INTO products VALUES ('12345678','Alt',1,'g','Kühlschrank',NULL)");
  old.close();
  openDb(path).close();
  const db = openDb(path);
  assert.equal(db.get<any>("SELECT * FROM products").days, null);
  db.close();
});

test("abgebrochene und abgelehnte Antworten ergeben verständliche Fehler", async () => {
  for (const [stop, text] of [["refusal", /abgelehnt/], ["max_tokens", /zu lang/], ["schema_enforcement_failed", /brauchbares/]] as const) {
    reply = () => ({ json: { recipes: [] }, stop });
    const r = await job("/ai/recipes", { servings: 2, today: "2027-01-01" });
    assert.equal(r.status, "error");
    assert.match(r.error, text);
  }
});

test("ungültige Eingaben und unbekannte Barcodes", async () => {
  await call("/items", "POST", { items: [{ name: "", amount: -1 }] }, 400);
  await call("/products/abc", "GET", undefined, 400);
  assert.equal((await call("/products/12345678")).product, null);
});

test("Zugriffsschutz", async () => {
  const s = await listen(createApp(openDb(":memory:"), "geheim:ü"));
  servers.push(s);
  const auth = (pw: string) => ({ headers: { Authorization: `Basic ${Buffer.from(`x:${pw}`).toString("base64")}` } });
  assert.equal((await fetch(`${s.url}/api/items`)).status, 401);
  assert.equal((await fetch(`${s.url}/api/items`, auth("falsch"))).status, 401);
  assert.equal((await fetch(`${s.url}/api/items`, auth("geheim:ü"))).status, 200);
});
