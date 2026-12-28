import { formatMoneyIn, formatMoneyInSigned, fullDate, shortDate, toAmount } from "./money.ts";
import type { BankStatement, CorrectionView, InstallmentChoice, ReconcileConcept, ReconcileRow, ReconcileStatus } from "./types";

/** «Conciliar con el banco»: los textos y lo que se muestra. Las cuentas las hace la API. */

export const CONCEPT_LABELS: Record<ReconcileConcept, string> = {
  PRINCIPAL: "Capital",
  INTEREST: "Intereses corrientes",
  LATE_INTEREST: "Intereses de mora",
  INSURANCE: "Seguros",
  FEES: "Otros cargos",
  TOTAL: "Saldo total",
  NEXT_PAYMENT: "Próxima cuota",
  NEXT_DUE_DATE: "Vence",
};

export const STATUS_INFO: Record<ReconcileStatus, { label: string; tone: "ok" | "gold" | "late"; text: string }> = {
  MATCH: { label: "Cuadra", tone: "ok", text: "FerFinance y el banco dicen lo mismo." },
  EXPECTED: { label: "Diferencias normales", tone: "gold", text: "El banco cuenta algo distinto, pero la deuda es la misma: no hay nada que corregir." },
  DIFFERENT: { label: "No cuadra", tone: "late", text: "Hay diferencias por revisar. Abajo está de dónde pueden salir." },
};

export type StatementForm = {
  date: string;
  principal: number | null;
  interest: number | null;
  lateInterest: number | null;
  insurance: number | null;
  fees: number | null;
  total: number | null;
  nextPayment: number | null;
  nextDueDate: string | null;
};

export const emptyStatement = (date: string): StatementForm => ({
  date,
  principal: null,
  interest: null,
  lateInterest: null,
  insurance: null,
  fees: null,
  total: null,
  nextPayment: null,
  nextDueDate: null,
});

/** Lo que se envía: solo lo escrito (un campo vacío no es cero). null = todavía no hay con qué comparar. */
export function statementPayload(f: StatementForm): BankStatement | null {
  if (f.principal === null && f.total === null) return null;
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== null && v !== "")) as BankStatement;
}

/** Un valor de la tabla: plata, una fecha o «—» si no se sabe. */
export function rowValue(row: Pick<ReconcileRow, "concept">, value: string | null, currency: string): string {
  if (value === null) return "—";
  return row.concept === "NEXT_DUE_DATE" ? fullDate(value) : formatMoneyIn(value, currency);
}

/** Lo que el extracto no dijo (o se tomó en cero) y en FerFinance también está en cero no aporta nada. */
export const rowsToShow = (rows: ReconcileRow[]): ReconcileRow[] =>
  rows.filter((r) => {
    if (r.concept === "NEXT_DUE_DATE") return r.ours !== null || r.bank !== null;
    return Boolean(toAmount(r.ours)) || (r.bank !== null && (!r.derived || Boolean(toAmount(r.bank))));
  });

/** La diferencia (banco − FerFinance), con su signo; en la fecha, los días. */
export function rowDifference(row: ReconcileRow, currency: string): string {
  if (row.concept === "NEXT_DUE_DATE") {
    if (row.days === null) return "—";
    if (row.days === 0) return "Igual";
    const n = Math.abs(row.days);
    return `${n} ${n === 1 ? "día" : "días"} ${row.days > 0 ? "después" : "antes"}`;
  }
  const n = toAmount(row.difference);
  return n === null ? "—" : formatMoneyInSigned(n, currency);
}

export type BeforeAfterRow = { key: string; label: string; before: string; after: string; changed: boolean; strong?: boolean };

/** El crédito antes y después de corregirlo. Lo que está en cero en los dos no se muestra. */
export function beforeAfterRows(b: CorrectionView, a: CorrectionView, currency: string): BeforeAfterRow[] {
  const zero = (v: string | null) => !toAmount(v);
  const text = (v: string | null) => (v === null ? "—" : formatMoneyIn(v, currency));
  const day = (v: string | null) => (v === null ? "—" : shortDate(v));
  const row = (key: string, label: string, before: string, after: string, strong = false): BeforeAfterRow => ({ key, label, before, after, changed: before !== after, ...(strong ? { strong } : {}) });
  const money = (key: keyof CorrectionView, label: string, strong = false) => row(key, label, text(b[key] as string | null), text(a[key] as string | null), strong);
  const optional = (key: keyof CorrectionView, label: string) => (zero(b[key] as string | null) && zero(a[key] as string | null) ? [] : [money(key, label)]);
  return [
    money("currentDebt", "Debes ese día", true),
    money("principal", "Capital"),
    ...optional("interest", "Intereses corrientes"),
    ...optional("lateInterest", "Intereses de mora"),
    ...optional("insurance", "Seguros"),
    ...optional("fees", "Otros cargos"),
    money("nextPayment", "Próxima cuota"),
    row("nextDueDate", "Vence", day(b.nextDueDate), day(a.nextDueDate)),
    money("installment", "Cuota de siempre"),
    row("installments", "Cuotas por pagar", String(b.installments), String(a.installments)),
    row("endDate", "Última cuota", day(b.endDate), day(a.endDate)),
    ...optional("futureInterest", "Intereses que faltan"),
    ...optional("futureCharges", "Seguros y cargos que faltan"),
    money("projectedTotal", "Total por pagar"),
  ];
}

/** Las opciones cuando el banco cobra otra próxima cuota. */
export function installmentChoiceText(choice: InstallmentChoice, bank: string, ours: string, currency: string): { title: string; text: string } {
  if (choice === "KEEP") return { title: `Dejar la de FerFinance: ${formatMoneyIn(ours, currency)}`, text: "Si crees que el extracto cuenta otra cosa en ese valor." };
  if (choice === "NEXT") return { title: `Cambiar solo la próxima: ${formatMoneyIn(bank, currency)}`, text: "Después sigue tu cuota de siempre." };
  return { title: `Cambiar todas: ${formatMoneyIn(bank, currency)}`, text: "Si el banco te subió o te bajó la cuota de ahora en adelante." };
}
