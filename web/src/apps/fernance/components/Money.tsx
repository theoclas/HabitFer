import { formatCop, formatCopSigned, formatMoney, formatMoneyIn, formatMoneyInSigned } from "../money";

type Props = {
  value: number;
  /** Con signo: «+$ 850.000» o «−$ 300.000». */
  signed?: boolean;
  /** in = esmeralda (entra), out = cobre (sale), auto = según el signo. */
  tone?: "in" | "out" | "muted" | "auto";
  className?: string;
  /** Con centavos cuando los hay (créditos con tasa): «$ 6.426.566,62». */
  cents?: boolean;
  /** Otra moneda (USD, EUR): «USD 1.234,50». Sin esto, pesos. */
  currency?: string | null;
};

/** Un valor en pesos (o en su moneda), con cifras alineadas. */
export function Money({ value, signed = false, tone, className, cents = false, currency }: Props) {
  const resolved = tone === "auto" ? (value > 0 ? "in" : value < 0 ? "out" : undefined) : tone;
  const classes = ["ff-amount", resolved ? `ff-amount--${resolved}` : "", className ?? ""].filter(Boolean).join(" ");
  const text = currency && currency !== "COP"
    ? signed
      ? formatMoneyInSigned(value, currency)
      : formatMoneyIn(value, currency)
    : cents ? (signed && Math.round(value * 100) > 0 ? "+" : "") + formatMoney(value) : signed ? formatCopSigned(value) : formatCop(value);
  return <span className={classes}>{text}</span>;
}
