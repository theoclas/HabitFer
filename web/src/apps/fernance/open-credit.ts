import { formatMoneyIn, fullDate } from "./money.ts";
import type { Credit, OpenCredit, ReminderEvery, ReminderPayload } from "./types";

/**
 * Deudas «sin fecha fija»: cómo se leen en la tarjeta, en el detalle y en los formularios. Lo que se debe, lo abonado y
 * cuándo toca recordar lo calcula la API: aquí solo se dice en palabras.
 */

export const REMINDER_LABELS: Record<ReminderEvery, string> = {
  WEEKLY: "Cada semana",
  SEMIMONTHLY: "Cada quincena (el 1 y el 15)",
  MONTHLY: "Cada mes",
  BIMONTHLY: "Cada dos meses",
  QUARTERLY: "Cada tres meses",
};
export const REMINDER_EVERY = Object.keys(REMINDER_LABELS) as ReminderEvery[];

export const isOpen = (c: Pick<Credit, "mode">) => c.mode === "OPEN";

/** Lo que se escoge en el formulario: cada cuánto (null = sin recordatorio) y desde qué día. */
export type ReminderForm = { every: ReminderEvery | null; from: string | null };

const key = (y: number, m: number, d: number) => {
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
};

/** El primer recordatorio que se propone: dentro de una semana, el próximo 1 o 15, o dentro de uno, dos o tres meses. */
export function firstReminder(every: ReminderEvery, today: string): string {
  const [y, m, d] = today.split("-").map(Number);
  const inMonths = (n: number, day: number) => key(y + Math.floor((m - 1 + n) / 12), ((m - 1 + n) % 12) + 1, day);
  if (every === "WEEKLY") return new Date(Date.UTC(y, m - 1, d + 7)).toISOString().slice(0, 10);
  if (every === "SEMIMONTHLY") return d < 15 ? key(y, m, 15) : inMonths(1, 1);
  return inMonths(every === "MONTHLY" ? 1 : every === "BIMONTHLY" ? 2 : 3, d);
}

/** Con lo que abre el formulario: recordar cada mes (se puede cambiar o quitar). */
export const monthlyReminder = (today: string): ReminderForm => ({ every: "MONTHLY", from: firstReminder("MONTHLY", today) });

export function reminderForm(open: OpenCredit | null | undefined): ReminderForm {
  return { every: open?.reminder?.every ?? null, from: open?.reminder?.from ?? null };
}

/** Lo que se manda: sin frecuencia, se quita el recordatorio. */
export function reminderPayload(f: ReminderForm): ReminderPayload {
  return f.every ? { reminderEvery: f.every, ...(f.from ? { reminderFrom: f.from } : {}) } : { reminderEvery: null };
}

/** «Ya es hora de abonar» o «Te recuerdo abonar el 15 ene 2027». null si no hay nada que recordar. */
export function reminderText(open: OpenCredit): string | null {
  const r = open.reminder;
  if (!r) return null;
  if (r.due) return "Ya es hora de abonar algo";
  return r.next ? `Te recuerdo abonar el ${fullDate(r.next)}` : null;
}

/** Cuánto va abonado de lo que se debía, en % (para la barra). */
export function openPercent(open: OpenCredit): number {
  return open.base > 0 ? Math.min(100, Math.max(0, Math.round((open.paid / open.base) * 100))) : 0;
}

/** El abono que se propone: el pago sugerido, sin pasarse de lo que se debe. */
export function suggestedPayment(c: Pick<Credit, "plannedPayment"> & { open?: OpenCredit | null }): number | null {
  if (!c.open || !c.plannedPayment) return null;
  return Math.min(c.plannedPayment, c.open.owed);
}

export function openFacts(c: Pick<Credit, "currency" | "plannedPayment" | "status"> & { open: OpenCredit }): { label: string; value: string }[] {
  const fm = (v: number) => formatMoneyIn(v, c.currency);
  const o = c.open;
  const active = c.status === "ACTIVE" && o.owed > 0;
  return [
    { label: "Lo que debes", value: fm(o.owed) },
    { label: "Abonado", value: fm(o.paid) },
    { label: "Debías", value: `${fm(o.base)}${o.since ? `, desde el ${fullDate(o.since)}` : ""}` },
    { label: "Pago sugerido", value: c.plannedPayment ? `${fm(c.plannedPayment)} al mes (opcional)` : "Sin definir: abonas lo que puedas" },
    { label: "Último abono", value: o.lastPaymentDate ? fullDate(o.lastPaymentDate) : "Todavía ninguno" },
    { label: "Recordatorio", value: o.reminder ? `${REMINDER_LABELS[o.reminder.every]}${active && o.reminder.next ? ` · el próximo, ${fullDate(o.reminder.next)}` : ""}` : "Sin recordatorio" },
  ];
}
