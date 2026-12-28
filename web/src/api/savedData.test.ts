import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { forgetSaved, oldestSaved, savedLabel, subscribeSaved, trackResponse } from "./savedData.ts";

const T1 = "2027-01-10T15:00:00.000Z";
const T2 = "2027-01-10T20:45:00.000Z";

beforeEach(() => forgetSaved(true));

test("dice el dato guardado más viejo, y deja de decirlo cuando llega el del servidor", () => {
  assert.equal(oldestSaved("/fernance"), null);
  trackResponse("/fernance/summary", T2);
  trackResponse("/fernance/accounts", T1);
  trackResponse("/habits/today", "2026-01-01T00:00:00.000Z");
  assert.equal(oldestSaved("/fernance"), Date.parse(T1));
  trackResponse("/fernance/accounts", undefined);
  assert.equal(oldestSaved("/fernance"), Date.parse(T2));
  trackResponse("/fernance/summary?x=1", undefined);
  assert.equal(oldestSaved("/fernance"), null);
});

test("al cambiar de pantalla se olvida lo de la anterior, pero no lo que comparten todas", () => {
  trackResponse("/fernance/summary", T1);
  trackResponse("/fernance/accounts", T2);
  forgetSaved();
  assert.equal(oldestSaved("/fernance"), Date.parse(T2));
  forgetSaved(true);
  assert.equal(oldestSaved("/fernance"), null);
});

test("solo avisa cuando algo cambia", () => {
  let n = 0;
  const stop = subscribeSaved(() => n++);
  trackResponse("/fernance/summary", undefined);
  assert.equal(n, 0);
  trackResponse("/fernance/summary", T1);
  trackResponse("/fernance/summary", T1);
  assert.equal(n, 1);
  stop();
  trackResponse("/fernance/summary", undefined);
  assert.equal(n, 1);
});

test("la hora va en la de Colombia", () => {
  assert.equal(savedLabel(Date.parse(T2), Date.parse(T2)), "de las 3:45 p. m.");
  assert.equal(savedLabel(Date.parse("2027-01-10T18:05:00Z"), Date.parse(T2)), "de la 1:05 p. m.");
  // Las 11 de la noche del 9 en Colombia, aunque en UTC ya sea 10.
  assert.equal(savedLabel(Date.parse("2027-01-10T04:00:00Z"), Date.parse(T2)), "del 9 ene, 11:00 p. m.");
  assert.equal(savedLabel(Date.parse("2027-01-10T05:10:00Z"), Date.parse(T2)), "de las 12:10 a. m.");
});
