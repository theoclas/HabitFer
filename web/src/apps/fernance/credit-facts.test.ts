import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { creditEndDate, creditFacts, creditStateText, kindText, rateText, requiredPayment } from "./credit-facts.ts";
import type { Credit, CreditInstallment } from "./types";

const inst = (dueDate: string, status: CreditInstallment["status"], amount = 100): CreditInstallment =>
  ({ id: dueDate, dueDate, status, amount }) as CreditInstallment;

const base = {
  mode: "SIMPLE",
  status: "ACTIVE",
  kind: null,
  institution: null,
  currency: "COP",
  originalPrincipal: null,
  totalAmount: 1200000,
  principalOutstanding: null,
  pendingTotal: 800000,
  terms: null,
  minimumPayment: null,
  plannedPayment: null,
  installmentAmount: 100000,
  installments: [inst("2027-01-10", "PAID"), inst("2027-03-10", "PENDING"), inst("2027-02-10", "PENDING"), inst("2026-12-10", "SKIPPED")],
  paidCount: 4,
  pendingCount: 8,
  overdueCount: 0,
  nextDue: { id: "x", dueDate: "2027-02-10", amount: 100000, daysLate: 0 },
} as unknown as Credit;

describe("datos de un crédito (sección 23)", () => {
  it("la fecha de fin es la última cuota por pagar (las reemplazadas no cuentan)", () => {
    assert.equal(creditEndDate(base), "2027-03-10");
    assert.equal(creditEndDate({ installments: [inst("2027-01-10", "PAID")] }), null);
  });

  it("la cuota obligatoria: el mínimo registrado, la próxima cuota o la de siempre", () => {
    assert.equal(requiredPayment(base), 100000);
    assert.equal(requiredPayment({ ...base, minimumPayment: 70000 }), 70000);
    assert.equal(requiredPayment({ ...base, status: "PAID_OFF", nextDue: null }), 100000);
    assert.equal(requiredPayment({ ...base, nextDue: null, installmentAmount: 0 }), null);
  });

  it("el estado en palabras", () => {
    assert.equal(creditStateText(base), "Al día");
    assert.equal(creditStateText({ status: "ACTIVE", overdueCount: 1 }), "1 cuota vencida");
    assert.equal(creditStateText({ status: "ACTIVE", overdueCount: 3 }), "3 cuotas vencidas");
    assert.equal(creditStateText({ status: "PAID_OFF", overdueCount: 0 }), "Pagado");
    assert.equal(creditStateText({ status: "CANCELLED", overdueCount: 2 }), "Cancelado");
  });

  it("la tasa: con su forma, estimada si salió de los datos, o sin registrar", () => {
    assert.equal(rateText(base), "Sin registrar");
    const terms = { hasInterest: true, rateLabels: { ea: "29,25% E.A.", em: "2,16% M.V." }, rateSource: "CONTRACT" } as Credit["terms"];
    assert.equal(rateText({ mode: "FINANCIAL", terms }), "29,25% E.A. · 2,16% M.V.");
    assert.equal(rateText({ mode: "FINANCIAL", terms: { ...terms!, rateSource: "IMPLIED" } }), "29,25% E.A. · 2,16% M.V. (estimada)");
    assert.equal(rateText({ mode: "FINANCIAL", terms: { ...terms!, hasInterest: false } }), "Sin intereses");
  });

  it("el tipo y la entidad", () => {
    assert.equal(kindText({ kind: "VEHICLE", institution: "Banco X" }), "Vehículo · Banco X");
    assert.equal(kindText({ kind: null, institution: null }), "");
  });

  it("un crédito sin tasa: total, falta y lo que se sabe; el fin es estimado", () => {
    const facts = creditFacts(base);
    const by = Object.fromEntries(facts.map((f) => [f.label, f]));
    assert.deepEqual(
      facts.map((f) => f.label),
      ["Total", "Falta", "Tasa", "Cuota obligatoria", "Pago presupuestado", "Cuotas", "Próximo vencimiento", "Terminas"],
    );
    assert.equal(by["Total"].value, "$ 1.200.000");
    assert.equal(by["Pago presupuestado"].value, "Igual a la cuota");
    assert.equal(by["Cuotas"].value, "4 pagadas · 8 pendientes");
    assert.equal(by["Próximo vencimiento"].value, "10 de febrero de 2027 · $ 100.000");
    assert.equal(by["Terminas"].value, "10 de marzo de 2027");
    assert.equal(by["Terminas"].estimated, true);
  });

  it("un crédito con tasa: capital original, capital pendiente y lo que falta (estimado)", () => {
    const facts = creditFacts({
      ...base,
      mode: "FINANCIAL",
      originalPrincipal: 10000000,
      principalOutstanding: 6426566.62,
      plannedPayment: 400000,
      terms: { hasInterest: true, rateLabels: { ea: "29,25% E.A.", em: "2,16% M.V." }, rateSource: "CONTRACT", installment: 299015 } as Credit["terms"],
    });
    const by = Object.fromEntries(facts.map((f) => [f.label, f]));
    assert.equal(by["Capital original"].value, "$ 10.000.000");
    assert.equal(by["Capital pendiente"].value, "$ 6.426.566,62");
    assert.equal(by["Falta con intereses"].estimated, true);
    assert.equal(by["Pago presupuestado"].value, "$ 400.000");
  });

  it("uno pagado no tiene próximo vencimiento ni fecha de fin", () => {
    const by = Object.fromEntries(creditFacts({ ...base, status: "PAID_OFF" }).map((f) => [f.label, f]));
    assert.equal(by["Próximo vencimiento"].value, "—");
    assert.equal(by["Terminas"].value, "Ya está pagado");
    assert.equal(by["Terminas"].estimated, false);
  });
});
