import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { UserError, suggestPlan, suggestRecipes } from "./ai.ts";
import type { Db } from "./db.ts";
import { lookup } from "./products.ts";
import {
  Day, ItemInput, LogInput, MEALS, PlanRequest, RecipeRequest, Settings, ShoppingInput, StoredRecipe,
} from "./schemas.ts";
import type { Item, ShoppingItem } from "./schemas.ts";
import { allocate, withKcal } from "./stock.ts";

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const Id = z.coerce.number().int().positive();

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
const notFound = () => new HttpError(404, "Nicht gefunden");

type RecipeRow = { id: number; json: string; saved: number };
type PlanRow = { id: number; date: string; meal: string; cooked: number; recipe_id: number; json: string };
type Job = { status: "running" } | { status: "done"; result: unknown } | { status: "error"; error: string };

export function createApp(db: Db, password?: string) {
  const app = express();
  app.disable("x-powered-by");

  app.use((req, res, next) => {
    res.set({
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    if (password) {
      const hash = (s: string) => createHash("sha256").update(s).digest();
      const given = Buffer.from((req.headers.authorization ?? "").replace(/^Basic /, ""), "base64").toString();
      if (!timingSafeEqual(hash(given.slice(given.indexOf(":") + 1)), hash(password))) {
        res.set("WWW-Authenticate", 'Basic realm="Voratio", charset="UTF-8"').status(401).send("Passwort erforderlich");
        return;
      }
    } else if (!["localhost", "127.0.0.1", "[::1]"].includes(req.hostname)) {
      // Ohne Passwort nur lokal: schützt vor fremden Webseiten, die per DNS-Rebinding zugreifen.
      res.status(403).send("Ohne APP_PASSWORD ist Voratio nur über localhost erreichbar.");
      return;
    }
    next();
  });

  app.use(express.json({ limit: "500kb" }));
  app.use(express.static(path("../public")));
  app.use("/vendor/zxing.js", express.static(path("../node_modules/zxing-wasm/dist/iife/reader/index.js")));
  app.use("/vendor/zxing_reader.wasm", express.static(path("../node_modules/zxing-wasm/dist/reader/zxing_reader.wasm")));

  // pack: Inhalt einer einzelnen Packung, sofern über den Barcode bekannt.
  const items = () => db.all<Item & { pack: number | null }>(`
    SELECT i.*, p.amount AS pack FROM items i LEFT JOIN products p ON p.barcode = i.barcode AND p.unit = i.unit
    ORDER BY i.expires IS NULL, i.expires, i.name COLLATE NOCASE`);
  const settings = () => Settings.parse(JSON.parse(db.get<{ json: string }>("SELECT json FROM settings")?.json ?? "{}"));
  const recipeOf = (row: { json: string }) => JSON.parse(row.json) as StoredRecipe;
  const addRecipe = (r: StoredRecipe, saved = 0) =>
    Number(db.run("INSERT INTO recipes (json, saved) VALUES (?, ?)", JSON.stringify(r), saved).lastInsertRowid);
  const dropUnusedRecipes = () =>
    db.run("DELETE FROM recipes WHERE saved = 0 AND id NOT IN (SELECT recipe_id FROM plan)");

  // --- Vorrat ---
  app.get("/api/items", (_req, res) => void res.json(items()));

  const saveItem = (i: ItemInput, id?: number) => {
    const values = [i.name, i.amount, i.unit, i.location, i.expires, i.kcal100, i.barcode] as const;
    if (id) {
      const { changes } = db.run("UPDATE items SET name=?, amount=?, unit=?, location=?, expires=?, kcal100=?, barcode=? WHERE id=?", ...values, id);
      if (!changes) throw notFound();
    } else {
      db.run("INSERT INTO items (name, amount, unit, location, expires, kcal100, barcode) VALUES (?,?,?,?,?,?,?)", ...values);
    }
  };

  // Mehrere Artikel auf einmal. packAmount (Menge einer Packung) und shelfDays (Haltbarkeit ab heute)
  // werden je Barcode gemerkt.
  // shoppingIds: Einträge der Einkaufsliste, die damit erledigt sind.
  const Batch = z.object({
    items: z.array(ItemInput.extend({ packAmount: z.number().positive().optional(), shelfDays: z.number().int().min(0).max(5000).nullable().default(null) })).min(1).max(200),
    shoppingIds: z.array(z.number().int()).default([]),
  });
  app.post("/api/items", (req, res) => {
    const batch = Batch.parse(req.body);
    db.tx(() => {
      for (const { packAmount, shelfDays, ...i } of batch.items) {
        saveItem(i);
        if (i.barcode)
          db.run(`INSERT INTO products (barcode, name, amount, unit, location, kcal100, days) VALUES (?,?,?,?,?,?,?)
            ON CONFLICT (barcode) DO UPDATE SET name = excluded.name, amount = excluded.amount, unit = excluded.unit,
              location = excluded.location, kcal100 = excluded.kcal100, days = COALESCE(excluded.days, days)`,
            i.barcode, i.name, packAmount ?? i.amount, i.unit, i.location, i.kcal100, shelfDays);
      }
      for (const id of batch.shoppingIds) db.run("DELETE FROM shopping WHERE id = ?", id);
    });
    res.status(201).json(items());
  });
  app.put("/api/items/:id", (req, res) => {
    saveItem(ItemInput.parse(req.body), Id.parse(req.params.id));
    res.json(items());
  });
  app.delete("/api/items/:id", (req, res) => {
    db.run("DELETE FROM items WHERE id = ?", Id.parse(req.params.id));
    res.json(items());
  });

  /** Ohne Rezept entnehmen, optional mit Eintrag ins Kalorientagebuch. */
  const Take = z.object({ amount: z.number().positive(), log: LogInput.omit({ name: true }).nullable().default(null) });
  app.post("/api/items/:id/take", (req, res) => {
    const id = Id.parse(req.params.id);
    const { amount, log } = Take.parse(req.body);
    db.tx(() => {
      const item = db.get<Item>("SELECT * FROM items WHERE id = ?", id);
      if (!item) throw notFound();
      const left = Math.round((item.amount - amount) * 1000) / 1000;
      if (left < 0) throw new HttpError(409, "So viel ist nicht mehr da.");
      if (left > 0) db.run("UPDATE items SET amount = ? WHERE id = ?", left, id);
      else db.run("DELETE FROM items WHERE id = ?", id);
      if (log) db.run("INSERT INTO log (date, name, kcal) VALUES (?,?,?)", log.date, item.name, log.kcal);
    });
    res.json(items());
  });

  app.get("/api/products/:barcode", async (req, res) => {
    const barcode = z.string().regex(/^\d{8,14}$/).parse(req.params.barcode);
    let product;
    try {
      product = await lookup(db, barcode);
    } catch (e) {
      console.error("Produktsuche fehlgeschlagen:", e);
      throw new HttpError(502, "Produktdatenbank nicht erreichbar");
    }
    res.json({ product });
  });

  // --- Einstellungen ---
  app.get("/api/settings", (_req, res) => void res.json(settings()));
  app.put("/api/settings", (req, res) => {
    const s = Settings.parse(req.body);
    db.run("INSERT OR REPLACE INTO settings (id, json) VALUES (1, ?)", JSON.stringify(s));
    res.json(s);
  });

  // --- Claude: läuft als Job weiter, auch wenn das Handy zwischendurch gesperrt wird ---
  const jobs = new Map<string, Job>();
  const startJob = (work: () => Promise<unknown>) => {
    if ([...jobs.values()].filter((j) => j.status === "running").length >= 2)
      throw new HttpError(429, "Es läuft bereits eine Anfrage. Bitte kurz warten.");
    const id = randomUUID();
    jobs.set(id, { status: "running" });
    work().then(
      (result) => jobs.set(id, { status: "done", result }),
      (e) => {
        if (!(e instanceof UserError)) console.error(e);
        jobs.set(id, { status: "error", error: e instanceof UserError ? e.message : "Unerwarteter Fehler, siehe Server-Log." });
      },
    ).finally(() => setTimeout(() => jobs.delete(id), 60 * 60 * 1000).unref());
    return { job: id };
  };
  app.post("/api/ai/recipes", (req, res) => {
    const body = RecipeRequest.parse(req.body);
    const stock = items();
    res.status(202).json(startJob(async () => (await suggestRecipes(body, stock, settings())).map((r) => withKcal(r, stock))));
  });
  app.post("/api/ai/plan", (req, res) => {
    const body = PlanRequest.parse(req.body);
    const stock = items();
    res.status(202).json(startJob(async () =>
      (await suggestPlan(body, stock, settings())).map((m) => ({ ...m, recipe: withKcal(m.recipe, stock) }))));
  });
  app.get("/api/jobs/:id", (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) throw notFound();
    res.json(job);
  });

  // --- Rezepte ---
  app.get("/api/recipes", (_req, res) =>
    void res.json(db.all<RecipeRow>("SELECT * FROM recipes WHERE saved = 1 ORDER BY id DESC").map((r) => ({ ...recipeOf(r), id: r.id }))));
  app.post("/api/recipes", (req, res) => void res.status(201).json({ id: addRecipe(StoredRecipe.parse(req.body), 1) }));
  app.delete("/api/recipes/:id", (req, res) => {
    db.run("UPDATE recipes SET saved = 0 WHERE id = ?", Id.parse(req.params.id));
    dropUnusedRecipes();
    res.json({ ok: true });
  });

  /** Zeigt, was fürs Kochen aus dem Vorrat entnommen würde. */
  const Portions = z.number().positive().max(50);
  app.post("/api/usage", (req, res) => {
    const { recipe, servings } = z.object({ recipe: StoredRecipe, servings: Portions }).parse(req.body);
    res.json(allocate(recipe.ingredients, items(), servings / recipe.servings));
  });

  /** Gekocht: Vorrat verringern, optional die eigenen Portionen ins Kalorientagebuch eintragen. */
  const Cook = z.object({
    recipe: StoredRecipe, servings: Portions, eaten: z.number().min(0).max(20),
    date: Day, planId: z.number().int().nullable().default(null),
  });
  app.post("/api/cook", (req, res) => {
    const c = Cook.parse(req.body);
    db.tx(() => {
      if (c.planId && !db.run("UPDATE plan SET cooked = 1 WHERE id = ? AND cooked = 0", c.planId).changes)
        throw new HttpError(409, "Diese Mahlzeit ist schon als gekocht markiert.");
      for (const u of allocate(c.recipe.ingredients, items(), c.servings / c.recipe.servings).uses) {
        if (u.left > 0) db.run("UPDATE items SET amount = ? WHERE id = ?", u.left, u.id);
        else db.run("DELETE FROM items WHERE id = ?", u.id);
      }
      if (c.eaten > 0)
        db.run("INSERT INTO log (date, name, kcal) VALUES (?,?,?)", c.date, c.recipe.title, Math.round(c.recipe.kcalPerServing * c.eaten));
    });
    res.json({ ok: true });
  });

  // --- Essensplan ---
  const plan = (from: string, to: string) =>
    db.all<PlanRow>("SELECT p.*, r.json FROM plan p JOIN recipes r ON r.id = p.recipe_id WHERE date BETWEEN ? AND ?", from, to)
      .map(({ json, recipe_id, ...p }) => ({ ...p, recipe: recipeOf({ json }) }))
      .sort((a, b) => a.date.localeCompare(b.date) || MEALS.indexOf(a.meal as any) - MEALS.indexOf(b.meal as any) || a.id - b.id);
  const Range = z.object({ from: Day, to: Day });

  app.get("/api/plan", (req, res) => {
    const { from, to } = Range.parse(req.query);
    res.json(plan(from, to));
  });
  // Ersetzt vorhandene Einträge derselben Mahlzeit, solange sie nicht gekocht sind.
  const PlanInput = z.object({
    meals: z.array(z.object({ date: Day, meal: z.enum(MEALS), recipe: StoredRecipe })).min(1).max(40),
  });
  app.post("/api/plan", (req, res) => {
    const { meals } = PlanInput.parse(req.body);
    db.tx(() => {
      for (const m of meals) {
        db.run("DELETE FROM plan WHERE date = ? AND meal = ? AND cooked = 0", m.date, m.meal);
        db.run("INSERT INTO plan (date, meal, recipe_id) VALUES (?,?,?)", m.date, m.meal, addRecipe(m.recipe));
      }
      dropUnusedRecipes();
    });
    res.status(201).json({ ok: true });
  });
  app.delete("/api/plan/:id", (req, res) => {
    db.run("DELETE FROM plan WHERE id = ?", Id.parse(req.params.id));
    dropUnusedRecipes();
    res.json({ ok: true });
  });

  // --- Kalorientagebuch ---
  const log = (date: string) => db.all("SELECT * FROM log WHERE date = ? ORDER BY id", date);
  app.get("/api/log", (req, res) => void res.json(log(Day.parse(req.query.date))));
  app.post("/api/log", (req, res) => {
    const l = LogInput.parse(req.body);
    db.run("INSERT INTO log (date, name, kcal) VALUES (?,?,?)", l.date, l.name, l.kcal);
    res.status(201).json(log(l.date));
  });
  app.delete("/api/log/:id", (req, res) => {
    db.run("DELETE FROM log WHERE id = ?", Id.parse(req.params.id));
    res.json({ ok: true });
  });

  // --- Einkaufsliste ---
  const shopping = () => db.all<ShoppingItem>("SELECT * FROM shopping ORDER BY done, name COLLATE NOCASE");
  const addShopping = (s: z.infer<typeof ShoppingInput>, source: string) =>
    db.run("INSERT INTO shopping (name, amount, unit, source) VALUES (?,?,?,?)", s.name, s.amount, s.unit, source);

  app.get("/api/shopping", (_req, res) => void res.json(shopping()));
  app.post("/api/shopping", (req, res) => {
    addShopping(ShoppingInput.parse(req.body), "manual");
    res.status(201).json(shopping());
  });
  app.put("/api/shopping/:id", (req, res) => {
    const { done } = z.object({ done: z.boolean() }).parse(req.body);
    db.run("UPDATE shopping SET done = ? WHERE id = ?", done ? 1 : 0, Id.parse(req.params.id));
    res.json(shopping());
  });
  app.delete("/api/shopping/:id", (req, res) => {
    db.run("DELETE FROM shopping WHERE id = ?", Id.parse(req.params.id));
    res.json(shopping());
  });
  /** Berechnet, was für den Plan fehlt. Offene, früher berechnete Einträge werden dabei ersetzt. */
  app.post("/api/shopping/from-plan", (req, res) => {
    const { from, to } = Range.parse(req.body);
    db.tx(() => {
      db.run("DELETE FROM shopping WHERE source = 'plan' AND done = 0");
      // Was schon auf der Liste steht, zählt als vorhanden. Negative ids kollidieren nicht mit Vorrats-ids.
      const stock = [...items(), ...shopping().map((s) => ({ ...s, id: -s.id }))];
      const open = plan(from, to).filter((p) => !p.cooked);
      const missing = new Map<string, z.infer<typeof ShoppingInput>>();
      for (const p of open) {
        for (const m of allocate(p.recipe.ingredients, stock).missing) {
          const key = `${m.name.toLocaleLowerCase("de")}|${m.unit}`;
          const known = missing.get(key);
          if (known) known.amount += m.amount;
          else missing.set(key, m as z.infer<typeof ShoppingInput>);
        }
      }
      for (const m of missing.values()) addShopping({ ...m, amount: Math.ceil(m.amount) }, "plan");
    });
    res.json(shopping());
  });

  app.use("/api", () => {
    throw notFound();
  });
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof z.ZodError) {
      const i = err.issues[0];
      res.status(400).json({ error: `Ungültige Eingabe${i?.path.length ? ` (${i.path.join(".")})` : ""}: ${i?.message}` });
      return;
    }
    const status = err.status ?? 500;
    if (status >= 500 && !(err instanceof HttpError)) console.error(err);
    res.status(status).json({ error: err instanceof HttpError ? err.message : status < 500 ? "Ungültige Anfrage" : "Interner Fehler" });
  });
  return app;
}
