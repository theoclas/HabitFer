import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dayMonth, dayPassed, fareNote, fareTotal, firstMonthly, firstYearly, monthName, occurrenceText, paidShare, payableOccurrence, shownDate } from "./responsibilities.ts";

const occ = (over: Record<string, unknown>) => ({
  dueDate: "2026-12-10",
  date: "2026-12-10",
  status: "PENDING" as const,
  amount: 100_000,
  paidAmount: null,
  paidDate: null,
  ...over,
});

describe("fechas de las responsabilidades", () => {
  it("la primera vez de algo mensual: este mes si el día no ha pasado; si no, el próximo", () => {
    assert.equal(firstMonthly(25, "2026-12-19"), "2026-12-25");
    assert.equal(firstMonthly(19, "2026-12-19"), "2026-12-19");
    assert.equal(firstMonthly(5, "2026-12-19"), "2027-01-05");
    // El 31 en un mes de 30 es el 30; en febrero, el último día.
    assert.equal(firstMonthly(31, "2026-11-10"), "2026-11-30");
    assert.equal(firstMonthly(31, "2027-02-01"), "2027-02-28");
    assert.equal(firstMonthly(30, "2027-01-31"), "2027-02-28");
  });

  it("¿ya pasó el día este mes?", () => {
    assert.equal(dayPassed(5, "2026-12-19"), true);
    assert.equal(dayPassed(19, "2026-12-19"), false);
    assert.equal(dayPassed(31, "2026-11-30"), false);
  });

  it("lo de cada año: este año si no ha pasado; si no, el siguiente", () => {
    assert.equal(firstYearly(3, 15, "2026-12-19"), "2027-03-15");
    assert.equal(firstYearly(12, 20, "2026-12-19"), "2026-12-20");
    assert.equal(firstYearly(2, 29, "2027-01-01"), "2027-02-28");
  });

  it("textos cortos de fecha", () => {
    assert.equal(dayMonth("2026-12-05"), "5 dic");
    assert.equal(monthName("2026-12"), "diciembre");
  });
});

describe("pasajes", () => {
  it("valor del pasaje × viajes al día × días", () => {
    assert.equal(fareTotal(2950, 2, 22), 129_800);
    assert.equal(fareTotal(3200, 4, 20), 256_000);
    assert.equal(fareTotal(1.5, 2, 21), 63);
  });
  it("si falta algo o no tiene sentido, no calcula", () => {
    assert.equal(fareTotal(null, 2, 22), null);
    assert.equal(fareTotal(2950, 0, 22), null);
    assert.equal(fareTotal(2950, 2, 32), null);
    assert.equal(fareTotal(2950, 2.5, 22), null);
    assert.equal(fareTotal(-100, 2, 22), null);
  });
  it("la nota que queda guardada", () => {
    const money = (v: number) => `$${v}`;
    assert.equal(fareNote(2950, 2, 22, money), "Pasaje $2950 × 2 viajes al día × 22 días");
    assert.equal(fareNote(2950, 1, 1, money), "Pasaje $2950 × 1 viaje al día × 1 día");
  });
});

describe("qué se paga y qué se muestra", () => {
  it("«Pagar» toma la más vieja sin pagar; si no hay, la pendiente o la próxima", () => {
    const r = {
      earlier: [occ({ dueDate: "2026-11-10", date: "2026-11-10", status: "OVERDUE" })],
      thisMonth: [occ({ status: "OVERDUE" })],
      pending: [],
      next: { dueDate: "2027-01-10", date: "2027-01-10" },
    };
    assert.deepEqual(payableOccurrence(r), { dueDate: "2026-11-10", date: "2026-11-10" });
    assert.deepEqual(payableOccurrence({ ...r, earlier: [] }), { dueDate: "2026-12-10", date: "2026-12-10" });
    const paid = { ...r, earlier: [], thisMonth: [occ({ status: "PAID" })] };
    assert.deepEqual(payableOccurrence(paid), { dueDate: "2027-01-10", date: "2027-01-10" });
    assert.deepEqual(payableOccurrence({ ...paid, pending: [{ dueDate: "2026-10-10", date: "2026-10-12" }] }), {
      dueDate: "2026-10-10",
      date: "2026-10-12",
    });
    assert.equal(payableOccurrence({ ...paid, next: null }), null);
  });

  it("la fecha que se ve: lo vencido primero, luego lo de este mes, luego la próxima", () => {
    const next = { dueDate: "2027-03-15", date: "2027-03-15" };
    assert.equal(shownDate({ earlier: [occ({ date: "2026-11-10" })], thisMonth: [occ({})], next }), "2026-11-10");
    assert.equal(shownDate({ earlier: [], thisMonth: [occ({ status: "PAID", date: "2026-12-05" })], next }), "2026-12-05");
    assert.equal(shownDate({ earlier: [], thisMonth: [], next }), "2027-03-15");
    assert.equal(shownDate({ earlier: [], thisMonth: [], next: null }), null);
  });

  it("la frase de cada estado", () => {
    assert.equal(occurrenceText(occ({ status: "PAID", paidDate: "2026-12-04" })), "Pagada el 4 dic");
    assert.equal(occurrenceText(occ({ status: "OVERDUE" })), "Se pasó la fecha (10 dic)");
    assert.equal(occurrenceText(occ({ status: "TODAY" })), "Vence hoy");
    assert.equal(occurrenceText(occ({ date: "2026-12-25" })), "Vence el 25 dic");
    assert.equal(occurrenceText(occ({ status: "SKIPPED" })), "No aplicó (10 dic)");
  });

  it("la barra de lo pagado", () => {
    assert.equal(paidShare(1_290_000, 1_530_000), 84);
    assert.equal(paidShare(0, 100), 0);
    assert.equal(paidShare(50, 0), 0);
    assert.equal(paidShare(120, 100), 100);
  });
});
