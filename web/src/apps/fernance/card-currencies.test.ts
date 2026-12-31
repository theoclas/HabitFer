import assert from "node:assert/strict";
import { test } from "node:test";
import { cardFamily, currencyTitle, currencyWord, groupCards } from "./card-currencies.ts";

const list = [
  { id: "ahorros", partOfId: null, currency: "COP" },
  { id: "oro", partOfId: null, currency: "COP" },
  { id: "oro-usd", partOfId: "oro", currency: "USD" },
];

test("una tarjeta en dos monedas sale una sola vez", () => {
  assert.deepEqual(
    groupCards(list).map((g) => [g.main.id, g.parts.map((p) => p.id)]),
    [
      ["ahorros", []],
      ["oro", ["oro-usd"]],
    ],
  );
});

test("un saldo sin su tarjeta en la lista sale por su cuenta", () => {
  assert.deepEqual(
    groupCards([list[2]]).map((g) => g.main.id),
    ["oro-usd"],
  );
});

test("desde cualquiera de los saldos se llega a toda la tarjeta", () => {
  for (const id of ["oro", "oro-usd"])
    assert.deepEqual(
      cardFamily(list, id).map((a) => a.id),
      ["oro", "oro-usd"],
    );
  assert.deepEqual(
    cardFamily(list, "ahorros").map((a) => a.id),
    ["ahorros"],
  );
  assert.deepEqual(cardFamily(list, null), []);
});

test("nombres de las monedas", () => {
  assert.equal(currencyWord("USD"), "dólares");
  assert.equal(currencyTitle(undefined), "Pesos");
});
