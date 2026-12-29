import { Checkbox } from "antd";
import { formatMoneyIn, formatMoneyInSigned } from "../money";
import type { MovementItem } from "../types";
import { Money } from "./Money";

const TYPE_ICON: Record<MovementItem["type"], string> = {
  INCOME: "💰",
  EXPENSE: "🧾",
  TRANSFER: "🔁",
  ADJUSTMENT: "⚖️",
  INSTALLMENT: "💳",
};

type Props = {
  m: MovementItem;
  onOpen: () => void;
  /** Modo de escoger varios. */
  selectable?: boolean;
  selected?: boolean;
  onToggle?: () => void;
  /** La moneda de lo que se mira (la de los totales): en ella va el efecto. */
  scopeCurrency?: string;
};

/** Una fila de la lista de movimientos: ícono, qué fue, de qué cuenta y cuánto (verde entra, cobre sale). */
export function MovementRow({ m, onOpen, selectable = false, selected = false, onToggle, scopeCurrency = "COP" }: Props) {
  const icon = m.categoryIcon ?? TYPE_ICON[m.type];
  const where =
    m.type === "TRANSFER" ? `${m.accountName} → ${m.toAccountName ?? "Cuenta"}` : m.accountName;
  const category = m.categoryName && m.categoryName !== m.title ? m.categoryName : null;
  // Lo pagado a un crédito, por partes (si se sabe) y en la moneda de la cuenta: cuánto bajó la deuda y cuánto fue costo.
  const b = m.breakdown;
  const principal = b ? b.principal : 0;
  const cost = b ? Math.round((b.interest + b.charges + b.other) * 100) / 100 : 0;
  // Monedas: el efecto va en la moneda de lo que se mira; si el movimiento es de otra, también sale en la suya.
  const currency = m.currency ?? "COP";
  const fx = Boolean(m.type === "TRANSFER" && m.toAmount && m.toCurrency && m.toCurrency !== currency);
  const fxChip = fx
    ? scopeCurrency === m.toCurrency && scopeCurrency !== currency
      ? `salieron ${formatMoneyIn(m.amount, currency)}`
      : `llegaron ${formatMoneyIn(m.toAmount, m.toCurrency)}`
    : null;
  // Un pago a una deuda en otra moneda: cuánto pagó de ella, a qué tasa y lo que se debe solo al cambio.
  const x = m.creditFx ?? null;
  const paidChip = x
    ? `${x.creditCurrency !== currency ? formatMoneyIn(x.creditAmount, x.creditCurrency) : ""}${x.rate !== null ? `${x.creditCurrency !== currency ? " a " : "a "}${formatMoneyIn(x.rate)}${x.real ? "" : " (referencia)"}` : ""}`
    : "";
  const otherCurrency = !fx && currency !== scopeCurrency ? formatMoneyIn(m.amount, currency) : null;
  const amountLabel =
    m.effect === 0
      ? `${formatMoneyIn(m.amount, currency)}, entre tus cuentas`
      : `${m.effect > 0 ? "entró" : "salió"} ${formatMoneyIn(Math.abs(m.effect), scopeCurrency)}`;

  return (
    <div className={`ff-mrow${selected ? " is-selected" : ""}`}>
      {selectable && (
        <Checkbox checked={selected} onChange={onToggle} aria-label={`Escoger «${m.title}»`} disabled={m.kind !== "tx"} />
      )}
      <button
        type="button"
        className="ff-mrow__btn"
        onClick={selectable && m.kind === "tx" ? onToggle : onOpen}
        aria-label={`${m.title}, ${amountLabel}. ${selectable ? "Toca para escoger" : "Toca para ver o editar"}`}
      >
        <span className="ff-mrow__icon" aria-hidden="true">
          {icon}
        </span>
        <span className="ff-row__main">
          <span className="ff-row__title">{m.title}</span>
          <span className="ff-row__meta">
            {category && <span>{category}</span>}
            {category && <span aria-hidden="true">·</span>}
            <span className="ff-dot" style={{ background: m.accountColor ?? undefined }} />
            <span>{where}</span>
            {m.type === "ADJUSTMENT" && <span className="ff-chip">Cuadre</span>}
            {m.extraordinary && (
              <span className="ff-chip" title="No es un ingreso de cada mes: en Salud va aparte">
                Extraordinario
              </span>
            )}
            {m.history && (
              <span className="ff-chip" title="Es de antes del saldo inicial de la cuenta: ya está dentro de ese saldo y no lo cambia">
                Antes de tu saldo inicial
              </span>
            )}
            {fxChip && <span className="ff-chip ff-chip--gold">{fxChip}</span>}
            {paidChip && <span className="ff-chip ff-chip--gold">{paidChip}</span>}
            {otherCurrency && <span className="ff-chip">{otherCurrency}</span>}
            {b && (principal > 0 || cost > 0) && (
              <span className="ff-mrow__parts">
                {principal > 0 && (
                  <span>
                    <i className="ff-swatch ff-swatch--capital" aria-hidden="true" /> capital {formatMoneyIn(principal, currency)}
                  </span>
                )}
                {cost > 0 && (
                  <span>
                    <i className="ff-swatch ff-swatch--interest" aria-hidden="true" /> intereses y cargos {formatMoneyIn(cost, currency)}
                  </span>
                )}
                {x?.diff ? <span title="Los pesos que se deben solo a que la tasa cambió desde que anotaste la deuda">diferencia en cambio {formatMoneyInSigned(x.diff)}</span> : null}
              </span>
            )}
            {m.source === "TEXT" && (
              <span className="ff-chip" title="Lo escribiste como hablas">
                Escrito
              </span>
            )}
          </span>
        </span>
        <span className="ff-row__end">
          {m.effect === 0 ? (
            <span className="ff-amount ff-amount--muted">↔ {formatMoneyIn(m.amount, currency)}</span>
          ) : scopeCurrency !== "COP" ? (
            <span className={`ff-amount ff-amount--${m.effect > 0 ? "in" : "out"}`}>{formatMoneyInSigned(m.effect, scopeCurrency)}</span>
          ) : (
            <Money value={m.effect} signed tone={m.effect > 0 ? "in" : "out"} cents={m.kind === "payment" || currency !== "COP" || fx} />
          )}
        </span>
      </button>
    </div>
  );
}
