/** Ayudas de «Planear» (calendario, fijos y presupuesto) sin React, para poder probarlas. */
import type { CashEvent, FortnightCellStatus, FortnightGroup, Recurring } from "./types";

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const WEEKDAYS = ["domingos", "lunes", "martes", "miércoles", "jueves", "viernes", "sábados"];

/** «2027-01» → el mes corrido `delta` meses. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** «enero de 2027». */
export function monthTitle(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS[m - 1]} de ${y}`;
}

/** Del primero al último día del mes. */
export function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

/** Las semanas del mes (de lunes a domingo); los días de otros meses van en null. */
export function monthGrid(month: string): (string | null)[][] {
  const { to } = monthBounds(month);
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); // 0 = domingo
  const lead = (first + 6) % 7; // lunes primero
  const days = Number(to.slice(8, 10));
  const cells: (string | null)[] = [...Array<null>(lead).fill(null)];
  for (let d = 1; d <= days; d++) cells.push(`${month}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** Cómo se repite, en palabras: «Cada quincena: el 15 y el 30». */
export function recurrenceText(r: Pick<Recurring, "frequency" | "intervalCount" | "dayOfMonth" | "secondDay" | "month" | "startDate">): string {
  const [y, mo, d] = r.startDate.split("-").map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()];
  const day = r.dayOfMonth ?? d;
  switch (r.frequency) {
    case "ONCE":
      return `Una vez, el ${d} de ${MONTHS[mo - 1]} de ${y}`;
    case "WEEKLY":
      return r.intervalCount > 1 ? `Cada ${r.intervalCount} semanas (los ${weekday})` : `Cada semana (los ${weekday})`;
    case "BIWEEKLY":
      return `Cada 14 días (desde el ${d} de ${MONTHS[mo - 1]})`;
    case "SEMIMONTHLY":
      return `Cada quincena: el ${r.dayOfMonth ?? 15} y el ${r.secondDay ?? 30}`;
    case "MONTHLY":
      return r.intervalCount > 1 ? `Cada ${r.intervalCount} meses, el día ${day}` : `Cada mes, el día ${day}`;
    case "YEARLY":
      return `Cada año, el ${day} de ${MONTHS[(r.month ?? mo) - 1]}`;
    case "DAYS":
      return r.intervalCount > 1 ? `Cada ${r.intervalCount} días (desde el ${d} de ${MONTHS[mo - 1]})` : "Todos los días";
    default:
      return "";
  }
}

/** La parte de la llave de un evento: «recurring:abc» → { kind: "recurring", id: "abc" }. */
export function refOf(ref: string | null | undefined): { kind: string; id: string } | null {
  if (!ref) return null;
  const i = ref.indexOf(":");
  if (i <= 0) return null;
  return { kind: ref.slice(0, i), id: ref.slice(i + 1) };
}

/** ¿Este evento es un fijo que ya tocó y se puede confirmar desde el calendario? */
export function confirmableEvent(e: Pick<CashEvent, "projected" | "date"> & { ref?: string | null; dueDate?: string | null }, today: string): boolean {
  return Boolean(e.projected && refOf(e.ref)?.kind === "recurring" && (e.dueDate ?? e.date) <= today);
}

export const FORTNIGHT_GROUP_LABELS: Record<FortnightGroup, string> = {
  INCOME: "Lo que entra",
  DEBT: "Deudas y tarjetas",
  FIXED: "Fijos",
  OTHER: "Otros gastos",
};
export const FORTNIGHT_STATUS_LABELS: Record<FortnightCellStatus, string> = {
  PAID: "Ya pasó",
  PENDING: "Falta",
  PARTIAL: "Una parte ya pasó",
  UNCONFIRMED: "Sin confirmar",
};

/** «1 al 15». */
export function fortnightDays(c: { from: string; to: string }): string {
  return `${Number(c.from.slice(8, 10))} al ${Number(c.to.slice(8, 10))}`;
}

/** «Primera quincena» o, si se ven varios meses, «Del 1 al 15 de enero». */
export function fortnightTitle(c: { key: string; from: string; to: string }, withMonth: boolean): string {
  if (withMonth) return `Del ${fortnightDays(c)} de ${MONTHS[Number(c.key.slice(5, 7)) - 1]}`;
  return c.key.endsWith("Q1") ? "Primera quincena" : "Segunda quincena";
}

/** El ancho de una barra, de 0 a 100. */
export function barPercent(value: number, max: number): number {
  if (!(max > 0) || !(value > 0)) return 0;
  return Math.min(100, (value / max) * 100);
}

/** El primer día `day` del mes desde una fecha (en un mes corto, el último): «desde el 1 de febrero, los 31» → 28 de febrero. */
export function firstPayDay(from: string, day: number): string {
  const at = (month: string) => `${month}-${String(Math.min(day, Number(monthBounds(month).to.slice(8, 10)))).padStart(2, "0")}`;
  const month = from.slice(0, 7);
  return at(month) >= from ? at(month) : at(shiftMonth(month, 1));
}
