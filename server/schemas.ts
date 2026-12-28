import { z } from "zod";

export const UNITS = ["g", "kg", "ml", "l", "Stück", "Packung"] as const;
export const LOCATIONS = ["Kühlschrank", "Gefrierfach", "Vorratsschrank"] as const;
export const MEALS = ["Frühstück", "Mittagessen", "Abendessen", "Snack"] as const;

export const Day = z.iso.date();
const Kcal = z.number().min(0).max(20000);

export const ItemInput = z.object({
  name: z.string().trim().min(1).max(120),
  amount: z.number().positive().max(1_000_000),
  unit: z.enum(UNITS),
  location: z.enum(LOCATIONS),
  expires: Day.nullable().default(null),
  /** kcal je 100 g bzw. 100 ml */
  kcal100: z.number().min(0).max(1000).nullable().default(null),
  barcode: z.string().regex(/^\d{8,14}$/).nullable().default(null),
});
export type ItemInput = z.infer<typeof ItemInput>;
export type Item = ItemInput & { id: number };

export const ShoppingInput = ItemInput.pick({ name: true, amount: true, unit: true });
export type ShoppingItem = z.infer<typeof ShoppingInput> & { id: number; done: number; source: "manual" | "plan" };

export const LogInput = z.object({ date: Day, name: z.string().trim().min(1).max(120), kcal: Kcal });

export const Settings = z.object({
  kcalGoal: z.number().int().min(800).max(6000).default(2000),
  persons: z.number().int().min(1).max(12).default(2),
  diet: z.string().trim().max(500).default(""),
});
export type Settings = z.infer<typeof Settings>;

// --- Von Claude erzeugte Daten. Beschreibungen landen im JSON-Schema. ---

export const Ingredient = z.object({
  name: z.string(),
  amount: z.number().describe("Menge für das gesamte Rezept"),
  unit: z.enum(["g", "ml", "Stück", "Packung", "Prise"]),
  stockId: z.number().nullable().describe("id des passenden Vorratsartikels, sonst null"),
  kcal: z.number().describe("Kalorien dieser Zutatenmenge (gesamtes Rezept)"),
});
export type Ingredient = z.infer<typeof Ingredient>;

export const Recipe = z.object({
  title: z.string(),
  description: z.string().describe("Ein Satz, was das Gericht ausmacht"),
  minutes: z.number().describe("Gesamtzeit in Minuten"),
  servings: z.number().describe("Anzahl Portionen, die das Rezept ergibt"),
  ingredients: z.array(Ingredient),
  steps: z.array(z.string()),
  proteinG: z.number().describe("Eiweiß pro Portion in g"),
  carbsG: z.number().describe("Kohlenhydrate pro Portion in g"),
  fatG: z.number().describe("Fett pro Portion in g"),
});
export type Recipe = z.infer<typeof Recipe>;

export const RecipeList = z.object({ recipes: z.array(Recipe) });

export const PlanResult = z.object({
  meals: z.array(z.object({ date: z.string().describe("YYYY-MM-DD"), meal: z.enum(MEALS), recipe: Recipe })),
});

/** Was der Client speichern darf: ein Rezept mit berechneten Kalorien. */
export const StoredRecipe = Recipe.extend({
  title: z.string().trim().min(1).max(200),
  servings: z.number().positive().max(50),
  kcalPerServing: Kcal,
});
export type StoredRecipe = z.infer<typeof StoredRecipe>;

export const RecipeRequest = z.object({
  wish: z.string().trim().max(500).default(""),
  servings: z.number().int().min(1).max(12),
  maxKcal: z.number().int().min(50).max(5000).nullable().default(null),
  maxMinutes: z.number().int().min(5).max(600).nullable().default(null),
  onlyStock: z.boolean().default(false),
  today: Day,
});
export type RecipeRequest = z.infer<typeof RecipeRequest>;

export const PlanRequest = z.object({
  start: Day,
  days: z.number().int().min(1).max(7),
  meals: z.array(z.enum(MEALS)).min(1),
  wish: z.string().trim().max(500).default(""),
  today: Day,
});
export type PlanRequest = z.infer<typeof PlanRequest>;
