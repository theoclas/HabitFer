import { formatCop, fullDate } from "../money";
import { useFxRates } from "./useReferenceRate";

/**
 * El equivalente en pesos de un valor en dólares o euros, con la tasa de referencia más reciente: «≈ $ 3.024.120 en
 * pesos (tasa del 19 de diciembre de 2026)». Así se ven siempre los dos valores. En pesos, o sin tasa, no muestra
 * nada: el aviso de la tasa que falta va en Cuentas › Dólares y euros.
 */
export function InPesos({
  amount,
  currency,
  className = "ff-hint",
  short = false,
}: {
  amount: number;
  currency?: string | null;
  className?: string;
  /** Solo «≈ $ 3.024.120», para los lugares pequeños. */
  short?: boolean;
}) {
  const data = useFxRates(Boolean(currency && currency !== "COP"));
  const reference = data?.summary.find((s) => s.currency === currency)?.reference;
  const rate = reference ? Number(reference.rate) : NaN;
  if (!reference || !Number.isFinite(rate)) return null;
  return (
    <span className={className}>
      ≈ {formatCop(amount * rate)}
      {short ? "" : ` en pesos (tasa del ${fullDate(reference.date)})`}
    </span>
  );
}
