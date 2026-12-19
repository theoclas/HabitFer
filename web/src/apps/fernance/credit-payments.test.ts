import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keyFor, minimumDueOn, newPaymentKey, paymentParts, paymentTitle } from "./credit-payments.ts";

const inst = (id: string, dueDate: string, amount: number, extra: { status?: string; remaining?: number } = {}) => ({
  id,
  dueDate,
  amount,
  status: extra.status ?? "PENDING",
  ...(extra.remaining !== undefined ? { remaining: extra.remaining } : {}),
});

describe("minimumDueOn: lo vencido y la cuota de este periodo", () => {
  it("sin vencidas: solo la próxima cuota, aunque venza después", () => {
    const c = { installments: [inst("a", "2027-01-15", 300_000), inst("b", "2027-02-15", 300_000)] };
    assert.equal(minimumDueOn(c, "2027-01-10"), 300_000);
  });
  it("con una vencida: la vencida y la del periodo", () => {
    const c = { installments: [inst("a", "2027-01-15", 300_000), inst("b", "2027-02-15", 300_000), inst("c", "2027-03-15", 300_000)] };
    assert.equal(minimumDueOn(c, "2027-01-20"), 600_000);
  });
  it("el día del vencimiento la cuota todavía es la de este periodo", () => {
    const c = { installments: [inst("a", "2027-01-15", 300_000), inst("b", "2027-02-15", 300_000)] };
    assert.equal(minimumDueOn(c, "2027-01-15"), 300_000);
  });
  it("una cuota pagada en parte cuenta solo lo que falta (con centavos)", () => {
    const c = { installments: [inst("a", "2027-01-15", 312_345.67, { remaining: 12_345.67 }), inst("b", "2027-02-15", 312_345.67)] };
    assert.equal(minimumDueOn(c, "2027-01-10"), 12_345.67);
  });
  it("las pagadas no cuentan y el orden no importa", () => {
    const c = { installments: [inst("b", "2027-02-15", 300_000), inst("a", "2027-01-15", 300_000, { status: "PAID" })] };
    assert.equal(minimumDueOn(c, "2027-01-20"), 300_000);
  });
  it("todo vencido: la suma de lo que falta", () => {
    const c = { installments: [inst("a", "2026-11-15", 100_000.1), inst("b", "2026-12-15", 100_000.2)] };
    assert.equal(minimumDueOn(c, "2027-01-20"), 200_000.3);
  });
  it("nada por pagar: 0", () => {
    assert.equal(minimumDueOn({ installments: [] }, "2027-01-20"), 0);
  });
});

describe("paymentTitle", () => {
  it("cuota, cuota y abono, abono y cancelación", () => {
    assert.equal(paymentTitle({ kind: "INSTALLMENT", extraAmount: 0 }), "Cuota");
    assert.equal(paymentTitle({ kind: "INSTALLMENT", extraAmount: 50_000 }), "Cuota y abono");
    assert.equal(paymentTitle({ kind: "EXTRA", extraAmount: 50_000 }), "Abono a capital");
    assert.equal(paymentTitle({ kind: "PAYOFF", extraAmount: 0 }), "Cancelación");
  });
});

describe("paymentParts: solo lo que tiene valor, en orden de lectura", () => {
  it("separa el capital de las cuotas del abono, y deja fuera lo no cobrado", () => {
    const parts = paymentParts({ principal: 200_000, extraPrincipal: 50_000, interest: 90_000, charges: 0, other: 0, waived: 1_000 });
    assert.deepEqual(
      parts.map((p) => [p.key, p.value]),
      [
        ["principal", 200_000],
        ["extra", 50_000],
        ["interest", 90_000],
      ],
    );
  });
  it("al cancelar, el capital de fuera de las cuotas es lo que faltaba, no un abono", () => {
    const parts = paymentParts({ principal: 0, extraPrincipal: 3_107_765.08, interest: 0, charges: 0, other: 0, waived: 0 }, "PAYOFF");
    assert.deepEqual(parts.map((p) => p.label), ["Capital que faltaba"]);
  });
  it("lo cobrado de más va al final y sin color de capital", () => {
    const parts = paymentParts({ principal: 0, extraPrincipal: 0, interest: 0, charges: 12_000, other: 350, waived: 0 });
    assert.deepEqual(
      parts.map((p) => [p.key, p.swatch]),
      [
        ["charges", "insurance"],
        ["other", null],
      ],
    );
  });
});

describe("keyFor: la misma clave para el mismo pago", () => {
  let n = 0;
  const make = () => `k${++n}`;
  it("el primer envío lleva clave nueva", () => {
    assert.equal(keyFor(null, { amount: 1 }, make).key, "k1");
  });
  it("reintentar lo mismo usa la misma clave (no se guarda dos veces)", () => {
    const first = keyFor(null, { kind: "EXTRA", amount: 500_000, date: "2027-01-10" }, make);
    const again = keyFor(first, { kind: "EXTRA", amount: 500_000, date: "2027-01-10" }, make);
    assert.equal(again.key, first.key);
  });
  it("si cambió el valor es otro pago: clave nueva", () => {
    const first = keyFor(null, { kind: "EXTRA", amount: 500_000 }, make);
    const changed = keyFor(first, { kind: "EXTRA", amount: 600_000 }, make);
    assert.notEqual(changed.key, first.key);
  });
  it("newPaymentKey da claves distintas y cortas (la API acepta hasta 64)", () => {
    const a = newPaymentKey();
    const b = newPaymentKey();
    assert.notEqual(a, b);
    assert.ok(a.length >= 16 && a.length <= 64);
  });
});
