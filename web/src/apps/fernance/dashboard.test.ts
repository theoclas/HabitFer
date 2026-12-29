import assert from "node:assert/strict";
import { test } from "node:test";
import { CASH_OUT, cashIn, cashRows, donutSlices, earlierText, evolutionRows } from "./dashboard.ts";
import type { CashMonth, CashParts, DebtSlice, EvolutionScenario } from "./types.ts";

// Números genéricos: nada de los datos reales de nadie.
const slice = (n: number, principal: number, pct: number): DebtSlice => ({
  creditId: `c${n}`,
  name: `Crédito ${n}`,
  converted: false,
  principal,
  pct,
  currentDebt: principal,
  accruedInterest: 0,
  pendingCost: 0,
  projectedTotal: principal,
  payoffDate: null,
});

test("la dona: hasta ocho, cada uno con su color; con más, los pequeños se juntan y todo suma", () => {
  assert.deepEqual(
    donutSlices([slice(1, 100, 25), slice(2, 300, 75)]).map((s) => [s.id, s.color]),
    [
      ["c1", 0],
      ["c2", 1],
    ],
  );
  const many = Array.from({ length: 10 }, (_, i) => slice(i, i === 0 ? 0.1 : i * 100 + 0.1, i === 0 ? 0.1 : 11.1));
  const out = donutSlices(many);
  assert.equal(out.length, 8);
  assert.equal(out.at(-1)!.name, "Otros 3");
  assert.equal(out.at(-1)!.others.length, 3);
  // Los que quedan conservan su orden.
  assert.deepEqual(out.slice(0, 7).map((s) => s.id), ["c3", "c4", "c5", "c6", "c7", "c8", "c9"]);
  const total = (l: { principal: number }[]) => Math.round(l.reduce((t, s) => t + s.principal, 0) * 100);
  assert.equal(total(out), total(many));
  assert.equal(Math.round(out.reduce((t, s) => t + s.pct, 0) * 10), 1000);
});

test("cuánto antes terminas, en palabras", () => {
  assert.equal(earlierText(null), "");
  assert.equal(earlierText(0), "");
  assert.equal(earlierText(-2), "");
  assert.equal(earlierText(1), "1 mes antes");
  assert.equal(earlierText(12), "1 año antes");
  assert.equal(earlierText(26), "2 años y 2 meses antes");
});

test("los tres escenarios quedan en las mismas fechas", () => {
  const s = (key: EvolutionScenario["key"], values: string[]) =>
    ({ key, points: values.map((principal, i) => ({ date: `2027-0${i + 1}-28`, principal, capital: "0", interest: "5", charges: "0", paid: "0", voluntary: "0" })) }) as EvolutionScenario;
  const list = [s("CONTRACT", ["300.50", "200"]), s("PLAN", ["300.50", "100"]), s("EXTRA", ["300.50", "0"])];
  assert.deepEqual(evolutionRows(list, "principal"), [
    { date: "2027-01-28", CONTRACT: 300.5, PLAN: 300.5, EXTRA: 300.5 },
    { date: "2027-02-28", CONTRACT: 200, PLAN: 100, EXTRA: 0 },
  ]);
  assert.equal(evolutionRows(list, "interest")[0].PLAN, 5);
});

const parts = (over: Partial<CashParts> = {}): CashParts => ({ income: 0, extraIncome: 0, fromSavings: 0, personal: 0, responsibilities: 0, installments: 0, extraPayments: 0, savings: 0, ...over });

test("flujo de caja: lo real y lo proyectado de cada mes van aparte y la línea no se corta", () => {
  const months: CashMonth[] = [
    { month: "2026-11", kind: "REAL", real: parts({ income: 100, personal: 40 }), projected: null, total: parts(), free: 60 },
    { month: "2026-12", kind: "CURRENT", real: parts({ income: 100, extraIncome: 50, personal: 30 }), projected: parts({ personal: 10, installments: 20 }), total: parts(), free: 90 },
    { month: "2027-01", kind: "PROJECTED", real: null, projected: parts({ income: 100, savings: 15 }), total: parts(), free: null },
  ];
  const rows = cashRows(months);
  assert.deepEqual(rows.map((r) => [r.freeR, r.freeP]), [
    [60, 60],
    [null, 90],
    [null, null],
  ]);
  assert.deepEqual([rows[1].inR, rows[1].inP, rows[1].personalR, rows[1].personalP, rows[1].installmentsP], [150, 0, 30, 10, 20]);
  assert.equal(rows[2].savingsP, 15);
  assert.equal(cashIn(null), 0);
  // Todas las partes de la salida están en la gráfica.
  assert.deepEqual(CASH_OUT.map((c) => c.key).sort(), ["extraPayments", "installments", "personal", "responsibilities", "savings"]);
});
