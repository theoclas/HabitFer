import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildTermsPayload, capitalProgressSince, creditTags, generalPayload, looksLikeCardNumber, missingText, parseScheduleText, type TermsForm } from "./credit-form.ts";

describe("buildTermsPayload: solo viaja lo que se escribió", () => {
  it("modo rápido con tasa: capital, tasa, cuotas y fecha", () => {
    const f: TermsForm = { system: "FRENCH", principal: 10_000_000, ratePercent: 29.25, rateKind: "EA", periods: 60, firstDueDate: "2027-01-13", installment: null };
    assert.deepEqual(buildTermsPayload(f), {
      system: "FRENCH",
      principal: 10_000_000,
      periods: 60,
      firstDueDate: "2027-01-13",
      rate: { percent: 29.25, kind: "EA" },
    });
  });

  it("sin intereses no manda la tasa aunque esté escrita", () => {
    const p = buildTermsPayload({ system: "FRENCH", principal: 1_200_000, installment: 100_000, noInterest: true, ratePercent: 2, rateKind: "EM" });
    assert.equal(p.noInterest, true);
    assert.equal(p.rate, undefined);
  });

  it("nominal lleva su capitalización; los valores en cero o vacíos no viajan", () => {
    const p = buildTermsPayload({ system: "FRENCH", principal: 0, ratePercent: 24, rateKind: "NOMINAL", compoundingPerYear: 4, periods: null, installment: undefined });
    assert.deepEqual(p.rate, { percent: 24, kind: "NOMINAL", compoundingPerYear: 4 });
    assert.equal(p.principal, undefined);
    assert.equal(p.periods, undefined);
  });

  it("los cargos a medias no viajan y los completos sí", () => {
    const p = buildTermsPayload({
      system: "FRENCH",
      charges: [
        { key: "a", name: "Seguro de vida", type: "LIFE_INSURANCE", calc: "PCT_BALANCE", value: 0.05, frequency: "EVERY_PERIOD", included: true },
        { key: "b", name: "", type: "OTHER", calc: "FIXED", value: 5000, frequency: "EVERY_PERIOD", included: false },
        { key: "c", name: "Manejo", type: "HANDLING_FEE", calc: "FIXED", value: null, frequency: "EVERY_PERIOD", included: false },
      ],
    });
    assert.equal(p.charges?.length, 1);
    assert.equal(p.charges?.[0].name, "Seguro de vida");
  });

  it("el cronograma del banco ordena las filas y omite las incompletas", () => {
    const p = buildTermsPayload({
      system: "MANUAL",
      principal: 500_000,
      installment: 99,
      periods: 3,
      manualRows: [
        { key: "2", dueDate: "2027-03-01", amount: 180_000 },
        { key: "1", dueDate: "2027-02-01", amount: 180_000, interest: 10_000 },
        { key: "3", dueDate: null, amount: 180_000 },
      ],
    });
    assert.equal(p.installment, undefined, "en el cronograma manual la cuota sale de las filas");
    assert.deepEqual(
      p.manualRows?.map((r) => r.dueDate),
      ["2027-02-01", "2027-03-01"],
    );
    assert.equal(p.manualRows?.[0].interest, 10_000);
  });

  it("lo ya causado y la deuda del extracto viajan juntos", () => {
    const p = buildTermsPayload({ system: "FRENCH", accruedInterest: 18_000, accruedLate: 0, declaredDebt: 1_018_000.5, startDate: "2026-12-18" });
    assert.deepEqual(p.accrued, { interest: 18_000 });
    assert.equal(p.declaredDebt, 1_018_000.5);
    assert.equal(p.startDate, "2026-12-18");
  });
});

describe("missingText: qué falta, en español", () => {
  it("una o varias cosas", () => {
    assert.equal(missingText([]), "");
    assert.equal(missingText(["rate"]), "Falta la tasa de interés.");
    assert.equal(missingText(["rate", "periods"]), "Falta la tasa de interés y el número de cuotas.");
  });
});

describe("parseScheduleText: pegar el cronograma del banco", () => {
  it("fechas en los dos formatos, con o sin número de cuota", () => {
    const { rows, skipped } = parseScheduleText("1  13/01/2027  $ 299.015\n2027-02-13;299.015,50\n\nTotal 598.030\n3 13/03/2027");
    assert.deepEqual(rows, [
      { dueDate: "2027-01-13", amount: 299015 },
      { dueDate: "2027-02-13", amount: 299015.5 },
    ]);
    assert.deepEqual(skipped, [4, 5]);
  });

  it("rechaza fechas imposibles", () => {
    const { rows, skipped } = parseScheduleText("31/02/2027 100.000\n29/02/2028 100.000");
    assert.deepEqual(rows, [{ dueDate: "2028-02-29", amount: 100000 }]);
    assert.deepEqual(skipped, [1]);
  });
});

describe("capitalProgressSince: desde cuándo cuenta el capital pagado", () => {
  const terms = { id: "t2", effectiveFrom: "2026-12-18" } as never;
  const inst = (status: string, termsId: string | null) => ({ status, termsId }) as never;
  const own = [inst("PENDING", "t2"), inst("PAID", "t2")];
  const withHistory = [inst("PAID", null), inst("PAID", "t1"), inst("PENDING", "t2")];
  it("con el capital original, desde siempre", () => {
    assert.equal(capitalProgressSince({ originalPrincipal: 1_000_000, terms, installments: withHistory }), null);
  });
  it("crédito nuevo con tasa (sus pagos son de estas condiciones): desde siempre", () => {
    assert.equal(capitalProgressSince({ originalPrincipal: null, terms, installments: own }), null);
  });
  it("con cuotas pagadas antes de estas condiciones: desde las condiciones vigentes", () => {
    assert.equal(capitalProgressSince({ originalPrincipal: null, terms, installments: withHistory }), "2026-12-18");
  });
  it("las reemplazadas no cuentan como historia pagada", () => {
    assert.equal(capitalProgressSince({ originalPrincipal: null, terms, installments: [inst("SKIPPED", "t1"), inst("PENDING", "t2")] }), null);
  });
  it("sin condiciones no hay avance de capital", () => {
    assert.equal(capitalProgressSince({ originalPrincipal: null, terms: null, installments: withHistory }), null);
  });
});

describe("creditTags: lo que dice la tarjeta", () => {
  const base = { mode: "FINANCIAL" as const, status: "ACTIVE" as const, lenderType: null, kind: null, ownership: "OWN" as const, ownSharePct: null, terms: null };
  it("falta información solo en los activos de antes", () => {
    assert.deepEqual(creditTags({ ...base, mode: "SIMPLE" }), ["Falta información"]);
    assert.deepEqual(creditTags({ ...base, mode: "SIMPLE", status: "PAID_OFF" }), []);
  });
  it("familiar y compartida", () => {
    assert.deepEqual(creditTags({ ...base, lenderType: "FAMILY", ownership: "SHARED", ownSharePct: 40 }), ["De un familiar", "Compartida 40 %"]);
  });
});

describe("generalPayload: crear manda lo escrito; editar borra lo vacío", () => {
  it("al crear no viajan los vacíos", () => {
    assert.deepEqual(generalPayload({ ownership: "OWN", institution: "  ", reference: "OBL-1", minimumPayment: 0 }), { ownership: "OWN", reference: "OBL-1" });
  });
  it("al editar lo vacío viaja como null", () => {
    const p = generalPayload({ ownership: "OWN", institution: "" }, true);
    assert.equal(p.institution, null);
    assert.equal(p.kind, null);
    assert.equal(p.ownSharePct, undefined, "«tu parte» solo en las compartidas");
  });
  it("compartida sin porcentaje toma la mitad", () => {
    assert.equal(generalPayload({ ownership: "SHARED" }).ownSharePct, 50);
  });
});

describe("looksLikeCardNumber: nunca el número completo de una tarjeta", () => {
  it("con espacios o guiones", () => {
    assert.equal(looksLikeCardNumber("4111 1111 1111 1111"), true);
    assert.equal(looksLikeCardNumber("4111-1111-1111-1111"), true);
    assert.equal(looksLikeCardNumber("OBL-0042"), false);
  });
});
