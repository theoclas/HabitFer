/** Ayudas de «Responsabilidades» sin React, para poder probarlas. Las sumas del mes las hace la API. */
import type { Responsibility, ResponsibilityOccurrence, ResponsibilityStatus } from "./types";

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export const STATUS_TEXT: Record<ResponsibilityStatus, string> = {
  PAID: "Pagada",
  SKIPPED: "No aplicó",
  OVERDUE: "Se pasó la fecha",
  TODAY: "Vence hoy",
  PENDING: "Por pagar",
};

/** La clase del chip de cada estado (pagada en verde, se pasó en cobre, hoy en oro). */
export const STATUS_CHIP: Record<ResponsibilityStatus, string> = {
  PAID: "ff-chip ff-chip--ok",
  SKIPPED: "ff-chip",
  OVERDUE: "ff-chip ff-chip--late",
  TODAY: "ff-chip ff-chip--gold",
  PENDING: "ff-chip",
};

/** «5 dic». */
export function dayMonth(key: string): string {
  const [, m, d] = key.split("-").map(Number);
  if (!m || !d) return key;
  return `${d} ${MONTHS_SHORT[m - 1]}`;
}

/** «diciembre». */
export function monthName(month: string): string {
  const m = Number(month.slice(5, 7));
  return MONTHS[m - 1] ?? month;
}

/** El último día de un mes (1 a 12). */
function lastDay(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** El día `day` de ese mes, o el último si el mes es más corto (igual que la API). */
function dayIn(year: number, month: number, day: number): string {
  const d = Math.min(day, lastDay(year, month));
  return `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** ¿Ya pasó ese día en el mes de hoy? (el 31 en un mes de 30 es el 30). */
export function dayPassed(day: number, today: string): boolean {
  const [y, m] = today.split("-").map(Number);
  return dayIn(y, m, day) < today;
}

/** La primera vez de algo mensual que empieza hoy: este mes si el día no ha pasado; si ya pasó, el mes que viene. */
export function firstMonthly(day: number, today: string): string {
  const [y, m] = today.split("-").map(Number);
  const here = dayIn(y, m, day);
  if (here >= today) return here;
  return m === 12 ? dayIn(y + 1, 1, day) : dayIn(y, m + 1, day);
}

/** La primera vez de algo de cada año que empieza hoy (el SOAT, el predial). */
export function firstYearly(month: number, day: number, today: string): string {
  const y = Number(today.slice(0, 4));
  const here = dayIn(y, month, day);
  return here >= today ? here : dayIn(y + 1, month, day);
}

/**
 * Pasajes: valor del pasaje × viajes al día × días. Solo llena el valor: lo que se guarda es el valor, que la API
 * revisa como cualquier otro. null si falta algo o no tiene sentido.
 */
export function fareTotal(fare: number | null | undefined, trips: number | null | undefined, days: number | null | undefined): number | null {
  if (!fare || !trips || !days) return null;
  if (!(fare > 0) || !Number.isInteger(trips) || trips < 1 || trips > 12 || !Number.isInteger(days) || days < 1 || days > 31) return null;
  return Math.round(fare * trips * days * 100) / 100;
}

/** La nota que queda con el cálculo de los pasajes. */
export function fareNote(fare: number, trips: number, days: number, money: (v: number) => string): string {
  return `Pasaje ${money(fare)} × ${trips} ${trips === 1 ? "viaje" : "viajes"} al día × ${days} ${days === 1 ? "día" : "días"}`;
}

/** Hasta cuántos días va «cada cierto número de días» (el mismo tope de la API). */
export const MAX_DAYS = 365;

/** Cuántos días completos dura algo que se gasta de a poco: un bulto de 10 kg a 250 g al día dura 40. null si falta algo. */
export function supplyDays(kilos: number | null | undefined, gramsPerDay: number | null | undefined): number | null {
  if (!kilos || !gramsPerDay || !(kilos > 0) || !(gramsPerDay > 0)) return null;
  // En gramos enteros, para que 0,3 kg no se vuelva 299,99.
  const days = Math.floor(Math.round(kilos * 1000) / gramsPerDay);
  return days >= 1 && days <= MAX_DAYS ? days : null;
}

/** La fecha `days` días después («2027-01-01», 50 → «2027-02-20»). */
export function plusDays(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const isOpen = (o: ResponsibilityOccurrence) => o.status !== "PAID" && o.status !== "SKIPPED";

/**
 * La vez que se paga al tocar «Pagar»: la más vieja sin pagar (de antes o de este mes), luego las pendientes de los
 * últimos dos meses, y si no hay, la próxima.
 */
export function payableOccurrence(r: Pick<Responsibility, "earlier" | "thisMonth" | "pending" | "next">): { dueDate: string; date: string } | null {
  const open = [...r.earlier, ...r.thisMonth].find(isOpen);
  if (open) return { dueDate: open.dueDate, date: open.date };
  const late = r.pending[0];
  if (late) return { dueDate: late.dueDate, date: late.date };
  return r.next ? { dueDate: r.next.dueDate, date: r.next.date } : null;
}

/** La fecha que se muestra al lado: la que falta (lo vencido primero), la de este mes o la próxima. */
export function shownDate(r: Pick<Responsibility, "earlier" | "thisMonth" | "next">): string | null {
  return r.earlier[0]?.date ?? r.thisMonth.find(isOpen)?.date ?? r.thisMonth[0]?.date ?? r.next?.date ?? null;
}

/** La frase de una vez del mes: «Pagada el 4 dic», «Se pasó la fecha (10 dic)», «Vence el 25 dic»… */
export function occurrenceText(o: ResponsibilityOccurrence): string {
  switch (o.status) {
    case "PAID":
      return o.paidDate ? `Pagada el ${dayMonth(o.paidDate)}` : "Pagada";
    case "SKIPPED":
      return `No aplicó (${dayMonth(o.date)})`;
    case "OVERDUE":
      return `Se pasó la fecha (${dayMonth(o.date)})`;
    case "TODAY":
      return "Vence hoy";
    case "PENDING":
      return `Vence el ${dayMonth(o.date)}`;
  }
}

/** Lo pagado del mes, de 0 a 100 (para la barra). */
export function paidShare(paid: number, total: number): number {
  if (!(total > 0) || !(paid > 0)) return 0;
  return Math.min(100, Math.round((paid / total) * 100));
}

