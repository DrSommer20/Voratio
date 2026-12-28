import type { Ingredient, Item } from "./schemas.ts";

const BASE: Record<string, [string, number]> = { kg: ["g", 1000], l: ["ml", 1000] };

/** kg→g, l→ml; alles andere bleibt, wie es ist. */
export function toBase(amount: number, unit: string): { amount: number; unit: string } {
  const [base, factor] = BASE[unit] ?? [unit, 1];
  return { amount: amount * factor, unit: base };
}

const round = (n: number) => Math.round(n * 1000) / 1000;
const norm = (s: string) => s.trim().toLocaleLowerCase("de");

type Stock = Pick<Item, "id" | "name" | "amount" | "unit"> & { expires?: string | null };
export type Use = { id: number; name: string; amount: number; unit: string; left: number };
export type Missing = { name: string; amount: number; unit: string };

/**
 * Verteilt Zutaten auf den Vorrat (älteste Ablaufdaten zuerst) und verringert dabei die
 * Mengen in `stock`, sodass mehrere Rezepte nacheinander denselben Vorrat nutzen können.
 * `unclear`: Artikel ist da, aber die Einheiten passen nicht zusammen (z. B. g und Stück).
 */
export function allocate(ingredients: Ingredient[], stock: Stock[], scale = 1) {
  const uses: Use[] = [];
  const missing: Missing[] = [];
  const unclear: Missing[] = [];

  for (const ing of ingredients) {
    const linked = stock.find((s) => s.id === ing.stockId);
    const names = new Set([norm(ing.name), ...(linked ? [norm(linked.name)] : [])]);
    const found = stock.filter((s) => s.amount > 0 && names.has(norm(s.name)));
    const need = toBase(ing.amount * scale, ing.unit);

    if (ing.unit === "Prise") {
      if (!found.length) {
        missing.push({ name: ing.name, amount: 1, unit: "Packung" });
        // Eine gekaufte Packung reicht für alle weiteren Prisen.
        stock.push({ id: 0, name: ing.name, amount: 1, unit: "Packung" });
      }
      continue;
    }

    const usable = found
      .filter((s) => toBase(1, s.unit).unit === need.unit)
      .sort((a, b) => (a.expires ?? "9999").localeCompare(b.expires ?? "9999"));
    if (found.length && !usable.length) {
      unclear.push({ name: ing.name, amount: round(need.amount), unit: need.unit });
      continue;
    }

    let rest = need.amount;
    for (const s of usable) {
      if (rest <= 0.0005) break;
      const factor = toBase(1, s.unit).amount;
      const take = Math.min(rest, s.amount * factor);
      rest -= take;
      s.amount = round(s.amount - take / factor);
      uses.push({ id: s.id, name: s.name, amount: round(take / factor), unit: s.unit, left: s.amount });
    }
    if (rest > 0.0005) missing.push({ name: ing.name, amount: round(rest), unit: need.unit });
  }
  return { uses, missing, unclear };
}

/** Kalorien aus den Zutaten summieren; Packungsangaben aus dem Vorrat gehen vor Schätzungen. */
export function withKcal<T extends { ingredients: Ingredient[]; servings: number }>(recipe: T, items: Item[]) {
  const ingredients = recipe.ingredients.map((ing) => {
    const item = items.find((i) => i.id === ing.stockId);
    const known = item?.kcal100 != null && (ing.unit === "g" || ing.unit === "ml") && toBase(1, item.unit).unit === ing.unit;
    return known ? { ...ing, kcal: Math.round((ing.amount * item.kcal100!) / 100) } : ing;
  });
  const total = ingredients.reduce((sum, i) => sum + i.kcal, 0);
  return { ...recipe, ingredients, kcalPerServing: Math.round(total / recipe.servings) };
}
