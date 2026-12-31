import type { CreditPaymentKind, PaymentTotals } from "./types";

type OpenInstallment = { id: string; status: string; dueDate: string; amount: number; remaining?: number };

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Lo que falta de lo vencido a ese día y de la cuota de ese periodo (la primera que vence ese día o después): lo que
 * se propone al pagar la cuota. Es la misma regla con que la API reparte un pago de cuota.
 */
export function minimumDueOn(credit: { installments: OpenInstallment[] }, date: string): number {
  const open = credit.installments.filter((i) => i.status === "PENDING").sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const current = open.find((i) => i.dueDate >= date);
  return round2(open.filter((i) => i.dueDate < date || i.id === current?.id).reduce((s, i) => s + (i.remaining ?? i.amount), 0));
}

/** El nombre de un pago en el historial. */
export function paymentTitle(p: { kind: CreditPaymentKind; extraAmount: number }, open = false): string {
  // En una deuda sin fecha fija no hay cuotas ni capital aparte: cada pago es un abono.
  if (open && p.kind !== "INSTALLMENT" && p.extraAmount === 0) return p.kind === "PAYOFF" ? "Abono final" : "Abono";
  if (p.kind === "PAYOFF") return "Cancelación";
  if (p.kind === "EXTRA") return "Abono a capital";
  return p.extraAmount > 0 ? "Cuota y abono" : "Cuota";
}

export type PaymentPart = { key: string; label: string; value: number; swatch: "capital" | "interest" | "insurance" | null };

/**
 * En qué se fue un pago, en el orden en que se lee (solo lo que tiene valor). Lo no cobrado no es plata: va aparte. Al
 * cancelar, el capital por fuera de las cuotas no es un abono: es lo que faltaba de la deuda.
 */
export function paymentParts(t: PaymentTotals, kind?: CreditPaymentKind): PaymentPart[] {
  const parts: PaymentPart[] = [
    { key: "principal", label: "Capital de las cuotas", value: t.principal, swatch: "capital" },
    { key: "extra", label: kind === "PAYOFF" ? "Capital que faltaba" : "Abono a capital", value: t.extraPrincipal, swatch: "capital" },
    { key: "interest", label: "Intereses", value: t.interest, swatch: "interest" },
    { key: "charges", label: "Seguros y cargos", value: t.charges, swatch: "insurance" },
    { key: "other", label: "Cobrado de más", value: t.other, swatch: null },
  ];
  return parts.filter((p) => p.value > 0);
}

/** Una clave por pago: la misma en los reintentos (doble clic, red), otra si el pago cambia. */
export function newPaymentKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Guarda la clave del último pago enviado: si se envía otra vez lo mismo (reintento), es la misma clave y la API no lo
 * guarda dos veces; si cambió algo (otro valor, otro día), es un pago distinto y lleva clave nueva.
 */
export function keyFor(last: { body: string; key: string } | null, body: unknown, make: () => string = newPaymentKey): { body: string; key: string } {
  const json = JSON.stringify(body);
  return last && last.body === json ? last : { body: json, key: make() };
}
