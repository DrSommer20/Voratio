import assert from "node:assert/strict";
import test from "node:test";
import { allocate, withKcal } from "../server/stock.ts";

const ing = (name: string, amount: number, unit: any, stockId: number | null = null) => ({ name, amount, unit, stockId, kcal: 100 });
const lot = (id: number, name: string, amount: number, unit: any, expires: string | null = null) => ({ id, name, amount, unit, expires });

test("rechnet Einheiten um und nimmt zuerst, was früher abläuft", () => {
  const stock = [lot(1, "Milch", 1, "l", "2027-02-01"), lot(2, "Milch", 200, "ml", "2027-01-01")];
  const { uses, missing } = allocate([ing("milch", 500, "ml", 1)], stock);
  assert.deepEqual(uses, [
    { id: 2, name: "Milch", amount: 200, unit: "ml", left: 0 },
    { id: 1, name: "Milch", amount: 0.3, unit: "l", left: 0.7 },
  ]);
  assert.deepEqual(missing, []);
});

test("mehrere Rezepte teilen sich denselben Vorrat", () => {
  const stock = [lot(1, "Reis", 0.5, "kg")];
  assert.equal(allocate([ing("Reis", 300, "g", 1)], stock).missing.length, 0);
  assert.deepEqual(allocate([ing("Reis", 300, "g", 1)], stock).missing, [{ name: "Reis", amount: 100, unit: "g" }]);
});

test("unpassende Einheiten werden gemeldet statt falsch verrechnet", () => {
  const stock = [lot(1, "Zwiebeln", 3, "Stück")];
  const r = allocate([ing("Zwiebeln", 200, "g", 1)], stock);
  assert.deepEqual([r.uses, r.missing, r.unclear.length], [[], [], 1]);
  assert.equal(stock[0]!.amount, 3);
});

test("skaliert Portionen; Salz wird nur einmal gekauft", () => {
  const stock = [lot(1, "Eier", 6, "Stück")];
  assert.equal(allocate([ing("Eier", 2, "Stück", 1)], stock, 2).uses[0]!.left, 2);
  assert.equal(allocate([ing("Salz", 1, "Prise")], stock).missing.length, 1);
  assert.equal(allocate([ing("Salz", 1, "Prise")], stock).missing.length, 0);
});

test("Kalorien von der Packung ersetzen die Schätzung", () => {
  const items = [{ ...lot(1, "Milch", 1, "l"), kcal100: 64 }] as any;
  const r = withKcal({ servings: 2, ingredients: [ing("Milch", 500, "ml", 1), ing("Mehl", 100, "g")] }, items);
  assert.equal(r.ingredients[0]!.kcal, 320);
  assert.equal(r.kcalPerServing, 210);
});
