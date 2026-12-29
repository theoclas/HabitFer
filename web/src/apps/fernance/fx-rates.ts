import type { FxRate } from "./types";

/**
 * La tasa de referencia que regía un día: la última escrita o la TRM hasta ese día (la de presupuesto es solo para
 * planear). Solo se escoge entre las guardadas; si todas son de después, la más cercana. null = no hay ninguna.
 */
export function referenceOn(rates: Pick<FxRate, "currency" | "date" | "rate" | "source">[], currency: string, on: string) {
  const list = rates.filter((r) => r.currency === currency && r.source !== "BUDGET").sort((a, b) => a.date.localeCompare(b.date) || Number(a.source === "MANUAL") - Number(b.source === "MANUAL"));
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
