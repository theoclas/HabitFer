import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  changeNeeds,
  changeProblem,
  cleanChange,
  defaultView,
  fitView,
  goalPayload,
  goalProblem,
  monthsBetween,
  moveKey,
  partialPeriod,
  pathMessage,
  periodTitle,
  rangesProblem,
  syncOrder,
  viewsFor,
  type GoalDraft,
} from "./forecast.ts";
import type { PathPoint, ScenarioChange } from "./types";

const fm = (v: string | number) => "$ " + Math.round(Number(v)).toLocaleString("es-CO");

describe("vistas de la proyección", () => {
  it("día a día solo hasta 3 meses y por año desde 12", () => {
    assert.deepEqual(viewsFor(1), ["DAY", "WEEK", "QUINCENA", "MONTH"]);
    assert.deepEqual(viewsFor(6), ["WEEK", "QUINCENA", "MONTH"]);
    assert.deepEqual(viewsFor(36), ["WEEK", "QUINCENA", "MONTH", "YEAR"]);
  });
  it("si la vista no sirve para el horizonte nuevo, usa la de siempre", () => {
    assert.equal(defaultView(1), "WEEK");
    assert.equal(defaultView(3), "QUINCENA");
    assert.equal(defaultView(12), "MONTH");
    assert.equal(fitView("DAY", 12), "MONTH");
    assert.equal(fitView("YEAR", 6), "MONTH");
    assert.equal(fitView("WEEK", 24), "WEEK");
  });
  it("nombra cada periodo", () => {
    assert.equal(periodTitle("DAY", { key: "2026-12-22", from: "2026-12-22", to: "2026-12-22" }), "mar 22 dic");
    assert.equal(periodTitle("WEEK", { key: "2026-12-28", from: "2026-12-28", to: "2027-01-03" }), "28 dic – 3 ene");
    assert.equal(periodTitle("QUINCENA", { key: "2027-01-Q2", from: "2027-01-16", to: "2027-01-31" }), "2.ª quincena de enero 2027");
    assert.equal(periodTitle("MONTH", { key: "2027-02", from: "2027-02-01", to: "2027-02-28" }), "febrero 2027");
    assert.equal(periodTitle("YEAR", { key: "2028", from: "2028-01-01", to: "2028-12-31" }), "2028");
  });
  it("avisa cuando un periodo no se ve completo", () => {
    assert.equal(partialPeriod("MONTH", { key: "2026-12", from: "2026-12-19", to: "2026-12-31" }), true);
    assert.equal(partialPeriod("MONTH", { key: "2027-02", from: "2027-02-01", to: "2027-02-28" }), false);
    assert.equal(partialPeriod("QUINCENA", { key: "2027-01-Q1", from: "2027-01-01", to: "2027-01-15" }), false);
    assert.equal(partialPeriod("QUINCENA", { key: "2027-01-Q1", from: "2027-01-01", to: "2027-01-10" }), true);
    assert.equal(partialPeriod("WEEK", { key: "2026-12-14", from: "2026-12-19", to: "2026-12-20" }), true);
    assert.equal(partialPeriod("YEAR", { key: "2027", from: "2027-01-01", to: "2027-12-31" }), false);
    assert.equal(partialPeriod("YEAR", { key: "2026", from: "2026-12-19", to: "2026-12-31" }), true);
  });
});

describe("rangos de la carga", () => {
  it("van de menor a mayor y entre 1 % y 100 %", () => {
    assert.equal(rangesProblem({ low: 20, moderate: 30, high: 40 }), null);
    assert.match(rangesProblem({ low: 30, moderate: 30, high: 40 }) ?? "", /menor a mayor/);
    assert.match(rangesProblem({ low: 0, moderate: 30, high: 40 }) ?? "", /1 % a 100 %/);
    assert.match(rangesProblem({ low: 20, moderate: null, high: 40 }) ?? "", /tres/);
  });
});

describe("«Tu camino» y las estrategias", () => {
  const point = (p: Partial<PathPoint>): PathPoint => ({
    extra: "0",
    debtFreeDate: "2029-01-15",
    monthsEarlier: 0,
    totalInterest: "1000000",
    interestSaved: "0",
    cardsFreeDate: null,
    firstFreed: null,
    ...p,
  });
  it("dice cuántos meses antes y cuánto te ahorras", () => {
    assert.equal(pathMessage(point({}), fm), "Así vas con lo que pagas hoy.");
    assert.equal(pathMessage(point({ extra: "100000", monthsEarlier: 7, interestSaved: "840000" }), fm), `Terminarías 7 meses antes. Ahorrarías ${fm(840000)} en intereses.`);
    assert.equal(pathMessage(point({ extra: "10000", monthsEarlier: 1, interestSaved: "0" }), fm), "Terminarías 1 mes antes.");
    assert.match(pathMessage(point({ extra: "10000", debtFreeDate: null }), fm), /sigue sin terminar/);
  });
  it("cuenta meses por calendario", () => {
    assert.equal(monthsBetween("2027-01-31", "2027-03-01"), 2);
    assert.equal(monthsBetween("2026-12-19", "2028-06-01"), 18);
  });
  it("mueve deudas en el orden y lo pone al día", () => {
    assert.deepEqual(moveKey(["a", "b", "c"], "b", -1), ["b", "a", "c"]);
    assert.deepEqual(moveKey(["a", "b", "c"], "c", 1), ["a", "b", "c"]);
    assert.deepEqual(syncOrder(["c", "x", "a"], ["a", "b", "c"]), ["c", "a", "b"]);
  });
});

describe("cambios de un escenario", () => {
  const base: ScenarioChange = { kind: "EXTRA_PAYMENT", debtKey: null, amount: null, date: "2027-01-10", endDate: null, eaRate: null, termMonths: null, name: null };
  it("sabe qué pide cada tipo", () => {
    assert.deepEqual(changeNeeds("PAYOFF"), { debt: true, amount: "none", endDate: false, eaRate: "none", term: "none", name: "none" });
    assert.deepEqual(changeNeeds("NEW_DEBT"), { debt: false, amount: "required", endDate: false, eaRate: "required", term: "required", name: "required" });
    assert.equal(changeNeeds("INCOME_MONTHLY").endDate, true);
  });
  it("dice lo que falta", () => {
    const today = "2026-12-19";
    assert.equal(changeProblem(base, today), "Elige la deuda.");
    assert.equal(changeProblem({ ...base, debtKey: "credit:a" }, today), "Escribe el valor.");
    assert.equal(changeProblem({ ...base, debtKey: "credit:a", amount: 500000 }, today), null);
    assert.match(changeProblem({ ...base, debtKey: "credit:a", amount: 500000, date: "2026-12-01" }, today) ?? "", /de hoy en adelante/);
    assert.match(changeProblem({ ...base, kind: "REFINANCE", debtKey: "credit:a", eaRate: 20 }, today) ?? "", /plazo/);
    assert.match(changeProblem({ ...base, kind: "NEW_DEBT", amount: 1000000, eaRate: 24, termMonths: 12 }, today) ?? "", /nombre/);
    assert.match(changeProblem({ ...base, kind: "INCOME_MONTHLY", amount: 100000, endDate: "2027-01-01" }, today) ?? "", /después/);
  });
  it("limpia lo que el tipo no usa", () => {
    const c = cleanChange({ ...base, kind: "PAYOFF", debtKey: "card:v", amount: 5, endDate: "2027-05-01", eaRate: 3, termMonths: 4, name: "x" });
    assert.deepEqual(c, { ...base, kind: "PAYOFF", debtKey: "card:v" });
    const i = cleanChange({ ...base, kind: "INCOME_ONCE", debtKey: "card:v", amount: 900000, name: "  Prima  " });
    assert.equal(i.debtKey, null);
    assert.equal(i.name, "Prima");
  });
});

describe("metas", () => {
  const draft = (p: Partial<GoalDraft>): GoalDraft => ({
    name: "Fondo",
    kind: "EMERGENCY_FUND",
    targetAmount: 3000000,
    savedAmount: 500000,
    targetPct: null,
    targetDate: null,
    priority: 3,
    monthlyContribution: 200000,
    accountId: null,
    useAccountBalance: false,
    debtKeys: [],
    note: "",
    ...p,
  });
  it("dice lo que falta", () => {
    const today = "2026-12-19";
    assert.equal(goalProblem(draft({}), today), null);
    assert.match(goalProblem(draft({ targetAmount: null }), today) ?? "", /cuánto/);
    assert.match(goalProblem(draft({ kind: "DEBT_LOAD", targetPct: null }), today) ?? "", /carga/);
    assert.equal(goalProblem(draft({ kind: "DEBT_LOAD", targetPct: 25, targetAmount: null }), today), null);
    assert.match(goalProblem(draft({ useAccountBalance: true }), today) ?? "", /cuenta/);
    assert.match(goalProblem(draft({ targetDate: "2026-12-19" }), today) ?? "", /después de hoy/);
  });
  it("manda solo lo que usa cada tipo", () => {
    const debt = goalPayload(draft({ kind: "DEBT_PAYOFF", debtKeys: ["credit:a"] }), true);
    assert.equal(debt.kind, "DEBT_PAYOFF");
    assert.equal(debt.targetAmount, null);
    assert.equal(debt.monthlyContribution, null);
    assert.deepEqual(debt.debtKeys, ["credit:a"]);
    assert.equal("savedAmount" in debt, false);
    const saving = goalPayload(draft({ accountId: "acc1", useAccountBalance: true }), false);
    assert.equal(saving.kind, undefined);
    assert.equal("savedAmount" in saving, false);
    assert.equal(saving.useAccountBalance, true);
    const manual = goalPayload(draft({ accountId: "acc1" }), false);
    assert.equal(manual.savedAmount, 500000);
    assert.equal(manual.debtKeys, null);
  });
});
