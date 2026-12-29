import type { Db } from "./db.ts";
import type { ItemInput } from "./schemas.ts";

/** `days`: wie lange der letzte Kauf haltbar war. */
export type Product = Omit<ItemInput, "expires"> & { days: number | null; source: "eigene" | "openfoodfacts" };

const has = (tags: string[], ...needles: string[]) => needles.some((n) => tags.includes(`en:${n}`));

/** Wandelt eine Open-Food-Facts-Antwort in unser Format um; null, wenn kein Name bekannt ist. */
export function fromOpenFoodFacts(barcode: string, p: any): Product | null {
  const title = String(p?.product_name_de || p?.product_name || "").trim();
  if (!title) return null;
  const quantity = Number(p.product_quantity);
  const unit = String(p.product_quantity_unit ?? "g").toLowerCase() === "ml" ? "ml" : "g";
  const kcal = Number(p.nutriments?.["energy-kcal_100g"]);
  const tags: string[] = Array.isArray(p.categories_tags) ? p.categories_tags : [];
  return {
    barcode,
    name: title.slice(0, 120),
    ...(quantity > 0 ? { amount: quantity, unit } : { amount: 1, unit: "Packung" as const }),
    location: has(tags, "frozen-foods")
      ? "Gefrierfach"
      : has(tags, "dairies", "meats", "refrigerated-foods", "eggs", "fresh-foods")
        ? "Kühlschrank"
        : "Vorratsschrank",
    kcal100: p.nutriments?.["energy-kcal_100g"] != null && kcal >= 0 && kcal <= 1000 ? Math.round(kcal) : null,
    days: null,
    source: "openfoodfacts",
  };
}

export async function lookup(db: Db, barcode: string): Promise<Product | null> {
  const own = db.get<Omit<Product, "source">>("SELECT * FROM products WHERE barcode = ?", barcode);
  if (own) return { ...own, source: "eigene" };

  const base = process.env.OFF_BASE_URL ?? "https://world.openfoodfacts.org";
  // Ohne "quantity" lässt die API product_quantity in dieser Kombination weg.
  const fields = "product_name,product_name_de,quantity,product_quantity,product_quantity_unit,nutriments,categories_tags";
  const res = await fetch(`${base}/api/v2/product/${barcode}.json?fields=${fields}`, {
    headers: { "User-Agent": "PantryTracker/1.0" },
    signal: AbortSignal.timeout(8000),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Open Food Facts: HTTP ${res.status}`);
  const body: any = await res.json();
  return body.status === 0 ? null : fromOpenFoodFacts(barcode, body.product);
}
