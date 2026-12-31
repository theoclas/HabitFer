import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { barPercent, confirmableEvent, firstPayDay, fortnightDays, fortnightTitle, monthBounds, monthGrid, monthTitle, recurrenceText, refOf, shiftMonth } from "./planning.ts";

describe("meses del calendario", () => {
  it("corre los meses, también entre años", () => {
    assert.equal(shiftMonth("2027-01", -1), "2026-12");
    assert.equal(shiftMonth("2026-12", 1), "2027-01");
    assert.equal(shiftMonth("2027-03", 12), "2028-03");
  });
  it("da el primero y el último día (febrero bisiesto incluido)", () => {
    assert.deepEqual(monthBounds("2028-02"), { from: "2028-02-01", to: "2028-02-29" });
    assert.deepEqual(monthBounds("2027-02"), { from: "2027-02-01", to: "2027-02-28" });
    assert.equal(monthTitle("2027-06"), "junio de 2027");
  });
  it("arma las semanas de lunes a domingo", () => {
    // Marzo de 2027 empieza un lunes y tiene 31 días.
    const weeks = monthGrid("2027-03");
    assert.equal(weeks[0][0], "2027-03-01");
    assert.equal(weeks.every((w) => w.length === 7), true);
    assert.equal(weeks.flat().filter(Boolean).length, 31);
    // Agosto de 2027 empieza un domingo: seis huecos antes.
    const aug = monthGrid("2027-08");
    assert.deepEqual(aug[0].slice(0, 7), [null, null, null, null, null, null, "2027-08-01"]);
  });
});

describe("recurrenceText", () => {
  const base = { intervalCount: 1, dayOfMonth: null, secondDay: null, month: null, startDate: "2027-01-04" };
  it("dice cómo se repite cada fijo", () => {
    assert.equal(recurrenceText({ ...base, frequency: "SEMIMONTHLY", dayOfMonth: 15, secondDay: 30 }), "Cada quincena: el 15 y el 30");
    assert.equal(recurrenceText({ ...base, frequency: "MONTHLY", dayOfMonth: 5 }), "Cada mes, el día 5");
    assert.equal(recurrenceText({ ...base, frequency: "MONTHLY", intervalCount: 2, dayOfMonth: 5 }), "Cada 2 meses, el día 5");
    assert.equal(recurrenceText({ ...base, frequency: "WEEKLY" }), "Cada semana (los lunes)");
    assert.equal(recurrenceText({ ...base, frequency: "YEARLY", month: 6, dayOfMonth: 20 }), "Cada año, el 20 de junio");
    assert.equal(recurrenceText({ ...base, frequency: "ONCE" }), "Una vez, el 4 de enero de 2027");
    assert.equal(recurrenceText({ ...base, frequency: "DAYS", intervalCount: 40 }), "Cada 40 días (desde el 4 de enero)");
    assert.equal(recurrenceText({ ...base, frequency: "DAYS" }), "Todos los días");
  });
});

describe("eventos del calendario", () => {
  it("lee la llave y sabe cuándo se puede confirmar un fijo", () => {
    assert.deepEqual(refOf("recurring:abc"), { kind: "recurring", id: "abc" });
    assert.equal(refOf("nada"), null);
    const e = { date: "2027-01-15", amount: "0", kind: "INCOME" as const, label: "Sin confirmar: Quincena", projected: true, ref: "recurring:abc", dueDate: "2027-01-15" };
    assert.equal(confirmableEvent(e, "2027-01-20"), true);
    assert.equal(confirmableEvent(e, "2027-01-10"), false);
    assert.equal(confirmableEvent({ ...e, projected: false }, "2027-01-20"), false);
    assert.equal(confirmableEvent({ ...e, ref: "credit:x" }, "2027-01-20"), false);
  });
});

describe("el mes por quincenas", () => {
  const q = { key: "2027-02-Q2", from: "2027-02-16", to: "2027-02-28" };
  it("nombra cada quincena", () => {
    assert.equal(fortnightDays(q), "16 al 28");
    assert.equal(fortnightTitle(q, false), "Segunda quincena");
    assert.equal(fortnightTitle(q, true), "Del 16 al 28 de febrero");
    assert.equal(fortnightTitle({ ...q, key: "2027-02-Q1" }, false), "Primera quincena");
  });
  it("las barras van de 0 a 100, también sin plata", () => {
    assert.equal(barPercent(50, 200), 25);
    assert.equal(barPercent(300, 200), 100);
    assert.equal(barPercent(-5, 200), 0);
    assert.equal(barPercent(5, 0), 0);
  });
  it("dice cuándo sale el primer pago", () => {
    assert.equal(firstPayDay("2027-03-17", 17), "2027-03-17");
    assert.equal(firstPayDay("2027-04-04", 17), "2027-04-17");
    assert.equal(firstPayDay("2027-12-20", 17), "2028-01-17");
    assert.equal(firstPayDay("2027-02-01", 31), "2027-02-28");
  });
});
