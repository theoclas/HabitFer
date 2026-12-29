import { formatMoney, fullDate } from "./money.ts";
import type { FxRate, PickedRate, TrmUpdate } from "./types";

/** El mismo día manda la última que se guardó; si no se sabe cuál fue, la escrita a mano. Igual que la API. */
function byDateAndSaved(a: RateLike, b: RateLike) {
  if (a.date !== b.date) return a.date.localeCompare(b.date);
  if (a.updatedAt && b.updatedAt && a.updatedAt !== b.updatedAt) return a.updatedAt.localeCompare(b.updatedAt);
  return Number(a.source === "MANUAL") - Number(b.source === "MANUAL");
}
type RateLike = Pick<FxRate, "currency" | "date" | "rate" | "source" | "updatedAt">;

/** De dónde sale el dólar que se ve: «TRM oficial de hoy», «Escrita por ti el 19 de diciembre de 2026». */
export function dollarOrigin(r: Pick<PickedRate, "date" | "source">, today: string): string {
  return `${r.source === "TRM" ? "TRM oficial" : "Escrita por ti"} ${r.date === today ? "de hoy" : `del ${fullDate(r.date)}`}`;
}

/** Lo que se dice al actualizar: el valor nuevo y el de antes, o que ya estaba al día. */
export function dollarUpdateText(r: Pick<TrmUpdate, "rate" | "date" | "previous">): string {
  const now = formatMoney(r.rate, true);
  if (!r.previous) return `Dólar guardado: ${now} (TRM del ${fullDate(r.date)})`;
  if (r.previous.rate === r.rate) return `El dólar ya estaba al día: ${now}`;
  return `Dólar actualizado: ${now} (antes ${formatMoney(r.previous.rate, true)})`;
}

/**
 * La tasa de referencia que regía un día: la última escrita o la TRM hasta ese día (la de presupuesto es solo para
 * planear). Solo se escoge entre las guardadas; si todas son de después, la más cercana. null = no hay ninguna.
 */
export function referenceOn(rates: RateLike[], currency: string, on: string) {
  const list = rates.filter((r) => r.currency === currency && r.source !== "BUDGET").sort(byDateAndSaved);
  return [...list].reverse().find((r) => r.date <= on) ?? list[0] ?? null;
}

/** Si la tasa que resulta se aleja más de esto de la de referencia, se avisa (puede haber un cero de más). Igual que la API. */
const FAR_RATE = 0.2;

/**
 * Una guía mientras se escribe el cambio de un pago (lo que se guarda lo calcula la API): a cuánto sale la moneda con lo
 * que salió de la cuenta, o cuánto sale con esa tasa. null = faltan datos o ninguna de las dos monedas es pesos.
 */
export function exchangeGuide(p: {
  amount: number | null | undefined;
  creditCurrency: string;
  accountCurrency: string;
  accountAmount?: number | null;
  rate?: number | null;
  reference?: number | null;
}): { rate: number; out: number; far: boolean } | null {
  const { amount, creditCurrency, accountCurrency } = p;
  if (!amount || amount <= 0 || creditCurrency === accountCurrency) return null;
  const creditInPesos = creditCurrency === "COP";
  if (!creditInPesos && accountCurrency !== "COP") return null;
  const round = (n: number) => Math.round(n * 100) / 100;
  let rate: number;
  let out: number;
  if (p.accountAmount) {
    out = p.accountAmount;
    rate = creditInPesos ? amount / out : out / amount;
  } else if (p.rate) {
    rate = p.rate;
    out = creditInPesos ? amount / rate : amount * rate;
  } else return null;
  return { rate: round(rate), out: round(out), far: Boolean(p.reference && Math.abs(rate / p.reference - 1) > FAR_RATE) };
}
