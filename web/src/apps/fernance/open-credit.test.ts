import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { creditFacts, creditStateText, rateText } from "./credit-facts.ts";
import { creditTags } from "./credit-form.ts";
import { paymentTitle } from "./credit-payments.ts";
import { firstReminder, openFacts, openPercent, reminderPayload, reminderText, suggestedPayment } from "./open-credit.ts";
import type { Credit, OpenCredit } from "./types";

// Números genéricos: nada de los datos reales de nadie.
const open: OpenCredit = { owed: 450_000, base: 600_000, paid: 150_000, since: "2027-03-10", lastPaymentDate: "2027-03-12", reminder: null, converted: false, canUndo: false };
const credit = { mode: "OPEN", status: "ACTIVE", currency: "COP", plannedPayment: null, open, installments: [], paidCount: 0, pendingCount: 0, overdueCount: 0, nextDue: null, terms: null, ownership: "OWN" } as unknown as Credit;
const value = (label: string, c = credit) => creditFacts(c).find((f) => f.label === label)?.value;

describe("deudas sin fecha fija", () => {
  it("se lee sin cuotas, sin vencimiento y sin «Falta información»", () => {
    assert.equal(creditStateText(credit), "Sin fecha fija");
    assert.deepEqual(creditTags(credit), []);
    assert.equal(rateText(credit), "—");
    const labels = creditFacts(credit).map((f) => f.label);
    assert.ok(!labels.some((l) => /cuota|vencimiento/i.test(l)));
    assert.match(value("Lo que debes")!, /450\.000/);
    assert.match(value("Pago sugerido")!, /lo que puedas/);
    assert.match(value("Pago sugerido", { ...credit, plannedPayment: 50_000 })!, /50\.000 al mes \(opcional\)/);
    assert.equal(value("Recordatorio"), "Sin recordatorio");
  });

  it("pagada o cancelada se lee como cualquier otra", () => {
    assert.equal(creditStateText({ ...credit, status: "PAID_OFF" }), "Pagado");
    assert.equal(creditStateText({ ...credit, status: "CANCELLED" }), "Cancelado");
  });

  it("el primer recordatorio que se propone", () => {
    assert.equal(firstReminder("WEEKLY", "2027-12-28"), "2028-01-04");
    assert.equal(firstReminder("SEMIMONTHLY", "2027-03-10"), "2027-03-15");
    assert.equal(firstReminder("SEMIMONTHLY", "2027-12-15"), "2028-01-01");
    assert.equal(firstReminder("MONTHLY", "2027-01-31"), "2027-02-28");
    assert.equal(firstReminder("BIMONTHLY", "2027-11-10"), "2028-01-10");
    assert.equal(firstReminder("QUARTERLY", "2027-10-05"), "2028-01-05");
  });

  it("el recordatorio se dice en palabras y nunca como vencido", () => {
    const r = { every: "MONTHLY", from: "2027-04-01", due: null, next: "2027-04-01" } as const;
    assert.equal(reminderText(open), null);
    assert.match(reminderText({ ...open, reminder: r })!, /^Te recuerdo abonar el 1/);
    const due = reminderText({ ...open, reminder: { ...r, due: "2027-04-01" } })!;
    assert.doesNotMatch(due, /venc/i);
  });

  it("sin frecuencia se quita el recordatorio", () => {
    assert.deepEqual(reminderPayload({ every: null, from: "2027-04-01" }), { reminderEvery: null });
    assert.deepEqual(reminderPayload({ every: "WEEKLY", from: "2027-04-01" }), { reminderEvery: "WEEKLY", reminderFrom: "2027-04-01" });
  });

  it("el avance y el abono propuesto no se pasan de lo que se debe", () => {
    assert.equal(openPercent(open), 25);
    assert.equal(openPercent({ ...open, base: 0, paid: 0 }), 0);
    assert.equal(suggestedPayment({ plannedPayment: null, open }), null);
    assert.equal(suggestedPayment({ plannedPayment: 90_000, open }), 90_000);
    assert.equal(suggestedPayment({ plannedPayment: 900_000, open }), 450_000);
    assert.equal(openFacts(credit as never)[1].label, "Abonado");
  });

  it("sus pagos se llaman abono, no «Abono a capital»", () => {
    assert.equal(paymentTitle({ kind: "EXTRA", extraAmount: 0 }, true), "Abono");
    assert.equal(paymentTitle({ kind: "PAYOFF", extraAmount: 0 }, true), "Abono final");
    assert.equal(paymentTitle({ kind: "EXTRA", extraAmount: 10 }), "Abono a capital");
  });
});
