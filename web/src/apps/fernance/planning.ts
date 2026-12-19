/** Ayudas de «Planear» (calendario, fijos y presupuesto) sin React, para poder probarlas. */
import type { CashEvent, Recurring } from "./types";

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
    default:
      return "";
  }
}

/** La parte de la llave de un evento: «recurring:abc» → { kind: "recurring", id: "abc" }. */
export function refOf(ref: string | undefined): { kind: string; id: string } | null {
  if (!ref) return null;
  const i = ref.indexOf(":");
  if (i <= 0) return null;
  return { kind: ref.slice(0, i), id: ref.slice(i + 1) };
}

/** ¿Este evento es un fijo que ya tocó y se puede confirmar desde el calendario? */
export function confirmableEvent(e: CashEvent, today: string): boolean {
  return Boolean(e.projected && refOf(e.ref)?.kind === "recurring" && (e.dueDate ?? e.date) <= today);
}
