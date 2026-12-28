import assert from "node:assert/strict";
import { test } from "node:test";
import { beforeAfterRows, emptyStatement, installmentChoiceText, rowDifference, rowsToShow, rowValue, statementPayload } from "./reconcile.ts";
import type { CorrectionView, ReconcileRow } from "./types.ts";

// Números genéricos: nada de los datos reales de nadie.

const row = (over: Partial<ReconcileRow>): ReconcileRow => ({ concept: "PRINCIPAL", ours: "1000000.00", bank: "1000500.00", derived: false, difference: "500.00", days: null, matches: false, ...over });

test("solo se envía lo escrito: un campo vacío no es cero", () => {
  const f = emptyStatement("2026-12-20");
  assert.equal(statementPayload(f), null);
  assert.deepEqual(statementPayload({ ...f, principal: 1_000_000, interest: 0 }), { date: "2026-12-20", principal: 1_000_000, interest: 0 });
  assert.deepEqual(statementPayload({ ...f, total: 0 }), { date: "2026-12-20", total: 0 });
});

test("la diferencia es banco menos FerFinance, con su signo", () => {
  assert.equal(rowDifference(row({}), "COP"), "+$ 500");
  assert.equal(rowDifference(row({ difference: "-20000.50" }), "COP"), "−$ 20.000,50");
  assert.equal(rowDifference(row({ difference: "0.00" }), "COP"), "$ 0");
  assert.equal(rowDifference(row({ difference: null }), "COP"), "—");
});

test("no se muestran los conceptos en cero que el extracto no trae", () => {
  const zero = { ours: "0.00", difference: "0.00", matches: true };
  const rows = [
    row({}),
    row({ concept: "INSURANCE", ...zero, bank: "0.00", derived: true }),
    row({ concept: "FEES", ...zero, bank: null, difference: null, matches: null }),
    row({ concept: "LATE_INTEREST", ...zero, bank: "0.00" }),
    row({ concept: "NEXT_DUE_DATE", ours: "2027-01-05", bank: null, difference: null, matches: null }),
  ];
  assert.deepEqual(rowsToShow(rows).map((r) => r.concept), ["PRINCIPAL", "LATE_INTEREST", "NEXT_DUE_DATE"]);
});

test("en la fecha, la diferencia son días", () => {
  const due = (days: number | null) => rowDifference(row({ concept: "NEXT_DUE_DATE", days, difference: null }), "COP");
  assert.equal(due(1), "1 día después");
  assert.equal(due(-3), "3 días antes");
  assert.equal(due(0), "Igual");
  assert.equal(due(null), "—");
  assert.match(rowValue({ concept: "NEXT_DUE_DATE" }, "2027-01-05", "COP"), /2027/);
  assert.equal(rowValue({ concept: "TOTAL" }, null, "COP"), "—");
});

const view = (over: Partial<CorrectionView> = {}): CorrectionView => ({
  principal: "1000000.00",
  interest: "0.00",
  lateInterest: "0.00",
  insurance: "0.00",
  fees: "0.00",
  currentDebt: "1000000.00",
  nextDueDate: "2027-01-05",
  nextPayment: "100000.00",
  installment: "100000.00",
  installments: 11,
  overdue: 0,
  endDate: "2027-11-05",
  futureInterest: "100000.00",
  futureCharges: "0.00",
  projectedTotal: "1100000.00",
  ...over,
});

test("antes y después: marca lo que cambia y no muestra lo que está en cero en los dos", () => {
  const rows = beforeAfterRows(view(), view({ principal: "990000.00", currentDebt: "990500.00", interest: "500.00" }), "COP");
  const by = (k: string) => rows.find((r) => r.key === k);
  assert.equal(by("currentDebt")?.after, "$ 990.500");
  assert.equal(by("currentDebt")?.changed, true);
  assert.equal(by("interest")?.before, "$ 0");
  assert.equal(by("installments")?.changed, false);
  assert.equal(by("lateInterest"), undefined);
  assert.equal(by("fees"), undefined);
});

test("las opciones de la cuota dicen el valor de cada una", () => {
  assert.match(installmentChoiceText("KEEP", "120000.00", "100000.00", "COP").title, /\$ 100\.000/);
  assert.match(installmentChoiceText("NEXT", "120000.00", "100000.00", "COP").title, /\$ 120\.000/);
  assert.match(installmentChoiceText("ALL", "120000.00", "100000.00", "COP").title, /\$ 120\.000/);
});
