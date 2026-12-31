import { CREDIT_KIND_LABELS } from "./credit-form.ts";
import { formatMoneyIn, fullDate } from "./money.ts";
import { openFacts } from "./open-credit.ts";
import type { Credit } from "./types";

/**
 * Los datos de un crédito tal como se leen en su tarjeta, en la vista para imprimir y en «Más datos» (sección 23).
 * Todo sale de lo que ya trae la API: aquí no se calcula plata nueva, solo se escoge y se dice en palabras.
 */

type CreditLike = Pick<
  Credit,
  | "mode"
  | "status"
  | "kind"
  | "institution"
  | "currency"
  | "originalPrincipal"
  | "totalAmount"
  | "principalOutstanding"
  | "pendingTotal"
  | "terms"
  | "minimumPayment"
  | "plannedPayment"
  | "installmentAmount"
  | "installments"
  | "paidCount"
  | "pendingCount"
  | "overdueCount"
  | "nextDue"
  | "open"
>;

export type CreditFact = { label: string; value: string; estimated?: boolean };

/** La fecha de la última cuota por pagar: cuándo terminas si pagas como va (estimado). null si no queda nada. */
export function creditEndDate(c: Pick<Credit, "installments">): string | null {
  let end: string | null = null;
  for (const i of c.installments) if (i.status === "PENDING" && (end === null || i.dueDate > end)) end = i.dueDate;
  return end;
}

/** La cuota que te toca: el mínimo que registraste, la próxima cuota de la tabla o la cuota de siempre. */
export function requiredPayment(c: Pick<Credit, "minimumPayment" | "nextDue" | "terms" | "installmentAmount" | "status" | "requiredPayment">): number | null {
  // La calcula la API (una sola cuenta); lo de abajo es lo mismo, para una respuesta vieja guardada sin conexión.
  if (c.requiredPayment !== undefined) return c.requiredPayment;
  if (c.minimumPayment !== null && c.minimumPayment > 0) return c.minimumPayment;
  if (c.status === "ACTIVE" && c.nextDue) return c.nextDue.amount;
  if (c.terms?.installment) return c.terms.installment;
  return c.installmentAmount > 0 ? c.installmentAmount : null;
}

/** «Al día», «2 cuotas vencidas», «Pagado» o «Cancelado». */
export function creditStateText(c: Pick<Credit, "status" | "overdueCount"> & { mode?: Credit["mode"] }): string {
  if (c.status === "PAID_OFF") return "Pagado";
  if (c.status === "CANCELLED") return "Cancelado";
  if (c.mode === "OPEN") return "Sin fecha fija";
  if (c.overdueCount > 0) return c.overdueCount === 1 ? "1 cuota vencida" : `${c.overdueCount} cuotas vencidas`;
  return "Al día";
}

/** La tasa como se lee: «29,25% E.A. · 2,16% M.V.» (con «estimada» si salió de los datos), «Sin intereses» o «—». */
export function rateText(c: Pick<Credit, "mode" | "terms">): string {
  if (c.mode === "OPEN") return "—";
  if (c.mode !== "FINANCIAL" || !c.terms) return "Sin registrar";
  if (!c.terms.hasInterest) return "Sin intereses";
  if (!c.terms.rateLabels) return "—";
  const estimated = c.terms.rateSource === "IMPLIED" || c.terms.rateSource === "USER_ESTIMATE";
  return `${c.terms.rateLabels.ea} · ${c.terms.rateLabels.em}${estimated ? " (estimada)" : ""}`;
}

export function kindText(c: Pick<Credit, "kind" | "institution">): string {
  return [c.kind ? CREDIT_KIND_LABELS[c.kind] : null, c.institution].filter(Boolean).join(" · ");
}

/** Todos los datos de la sección 23, en orden. Lo que viene de la tabla (lo que falta y la fecha de fin) es estimado. */
export function creditFacts(c: CreditLike): CreditFact[] {
  // Sin cuotas no hay tasa, vencimiento ni fecha de fin que decir.
  if (c.open) return openFacts({ ...c, open: c.open });
  const fm = (v: number) => formatMoneyIn(v, c.currency);
  const financial = c.mode === "FINANCIAL";
  const facts: CreditFact[] = financial
    ? [
        { label: "Capital original", value: c.originalPrincipal !== null ? fm(c.originalPrincipal) : "Sin registrar" },
        { label: "Capital pendiente", value: c.principalOutstanding !== null ? fm(c.principalOutstanding) : "—" },
        { label: "Falta con intereses", value: fm(c.pendingTotal), estimated: true },
      ]
    : [
        { label: "Total", value: fm(c.totalAmount) },
        { label: "Falta", value: fm(c.pendingTotal) },
      ];
  facts.push({ label: "Tasa", value: rateText(c) });
  const required = requiredPayment(c);
  facts.push({ label: "Cuota obligatoria", value: required !== null ? fm(required) : "—" });
  facts.push({ label: "Pago presupuestado", value: c.plannedPayment !== null && c.plannedPayment > 0 ? fm(c.plannedPayment) : "Igual a la cuota" });
  facts.push({ label: "Cuotas", value: `${c.paidCount} pagadas · ${c.pendingCount} pendientes` });
  const next = c.status === "ACTIVE" ? c.nextDue : null;
  facts.push({ label: "Próximo vencimiento", value: next ? `${fullDate(next.dueDate)} · ${fm(next.remaining ?? next.amount)}` : "—" });
  const end = c.status === "ACTIVE" ? creditEndDate(c) : null;
  facts.push({ label: "Terminas", value: end ? fullDate(end) : c.status === "PAID_OFF" ? "Ya está pagado" : "—", estimated: Boolean(end) });
  return facts;
}
