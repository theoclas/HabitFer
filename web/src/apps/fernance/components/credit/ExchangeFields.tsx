import { Button, Segmented } from "antd";
import { exchangeGuide } from "../../fx-rates";
import { CURRENCY_WORDS, formatMoney, formatMoneyIn, fullDate, unitWord } from "../../money";
import type { PaymentExchange } from "../../types";
import { FfHelp } from "../FfHelp";
import { MoneyInput } from "../MoneyInput";
import { useReferenceRate } from "../useReferenceRate";
import { Field } from "./Field";

/** Lo que se escribe del cambio de un pago: cuánto salió de la cuenta o la tasa. Vacío = no se ha dicho. */
export type ExchangeValue = { by: "AMOUNT" | "RATE"; accountAmount: number | null; fxRate: number | null };

export const EMPTY_EXCHANGE: ExchangeValue = { by: "AMOUNT", accountAmount: null, fxRate: null };

/** Lo que viaja a la API: uno de los dos datos (el otro lo calcula ella). */
export function exchangePayload(v: ExchangeValue): { accountAmount?: number; fxRate?: number } {
  if (v.by === "RATE") return v.fxRate ? { fxRate: v.fxRate } : {};
  return v.accountAmount ? { accountAmount: v.accountAmount } : {};
}

export const exchangeReady = (v: ExchangeValue) => Object.keys(exchangePayload(v)).length > 0;

type Props = {
  creditCurrency: string;
  accountCurrency: string;
  accountName: string;
  value: ExchangeValue;
  onChange: (next: ExchangeValue) => void;
  /** El día del pago: para mostrar la tasa de referencia que regía. */
  date: string;
  /** Lo que se paga, en la moneda del crédito: para la guía mientras no hay vista previa. */
  amount?: number | null;
  /** Lo que calculó la API en la vista previa (si la hay): lo que sale con la tasa de referencia o la tasa que resulta. */
  exchange?: PaymentExchange | null;
  idPrefix: string;
};

/** Pagar desde una cuenta en otra moneda: cuánto salió de verdad (o a qué tasa). No se supone nada. */
export function ExchangeFields({ creditCurrency, accountCurrency, accountName, value, onChange, date, amount, exchange, idPrefix }: Props) {
  const foreign = creditCurrency !== "COP" ? creditCurrency : accountCurrency;
  const reference = useReferenceRate(foreign, date);
  if (creditCurrency === accountCurrency) return null;
  // Entre dólares y euros la tasa no dice nada: hace falta lo que salió.
  const canRate = creditCurrency === "COP" || accountCurrency === "COP";
  const unit = unitWord(foreign);
  const ref = exchange?.reference ?? reference;
  const suggested = exchange?.suggested && exchange.accountAmount ? exchange : null;
  const by = canRate ? value.by : "AMOUNT";
  // La vista previa manda; donde no hay (una cuota suelta), la misma cuenta mientras se escribe.
  const typed = exchangeGuide({ amount, creditCurrency, accountCurrency, ...(by === "RATE" ? { rate: value.fxRate } : { accountAmount: value.accountAmount }), reference: ref ? Number(ref.rate) : null });
  const rate = exchange && !exchange.suggested ? exchange.rate : exchange === undefined ? (typed?.rate ?? null) : null;
  const out = exchange && !exchange.suggested ? exchange.accountAmount : exchange === undefined ? (typed?.out ?? null) : null;
  const warning = exchange?.warning ?? (exchange === undefined && typed?.far ? `Sale a ${formatMoney(typed.rate)} por ${unit}, lejos de la tasa de referencia. Revisa que no sobre ni falte un cero.` : null);

  return (
    <fieldset className="ff-pay__strategy ff-exch">
      <legend className="ff-terms__title">
        El cambio <FfHelp term="tasaPago" />
      </legend>
      <p className="ff-hint">
        El crédito está en {CURRENCY_WORDS[creditCurrency] ?? creditCurrency} y «{accountName}» en {CURRENCY_WORDS[accountCurrency] ?? accountCurrency}.
      </p>
      {canRate && (
        <Segmented
          aria-label="Qué sabes del cambio"
          block
          value={by}
          onChange={(v) => onChange({ ...value, by: v as ExchangeValue["by"] })}
          options={[
            { value: "AMOUNT", label: "Sé cuánto salió" },
            { value: "RATE", label: "Sé la tasa" },
          ]}
        />
      )}
      {by === "AMOUNT" ? (
        <Field
          id={`${idPrefix}-out`}
          label={`Lo que salió de ${accountName}`}
          extra={value.accountAmount && canRate && rate ? `Queda a ${formatMoney(rate)} por ${unit}.` : "El valor que aparece en el movimiento de tu banco."}
        >
          <MoneyInput cents currency={accountCurrency} id={`${idPrefix}-out`} value={value.accountAmount ?? undefined} onChange={(v) => onChange({ ...value, accountAmount: v ?? null })} />
        </Field>
      ) : (
        <Field
          id={`${idPrefix}-rate`}
          label={`Pesos por ${unit}`}
          extra={value.fxRate && out ? `Salen ${formatMoneyIn(out, accountCurrency)} de ${accountName}.` : "La tasa que te cobraron ese día."}
        >
          <MoneyInput cents currency="COP" id={`${idPrefix}-rate`} value={value.fxRate ?? undefined} onChange={(v) => onChange({ ...value, fxRate: v ?? null })} />
        </Field>
      )}
      {ref && canRate && !exchangeReady(value) && (
        <div className="ff-exch__ref">
          <span className="ff-hint">
            Tasa de referencia: {formatMoney(ref.rate)} por {unit}, del {fullDate(ref.date)}
            {suggested ? `. Serían ${formatMoneyIn(suggested.accountAmount, accountCurrency)} (estimado)` : ""}.
          </span>
          <Button size="small" onClick={() => onChange({ ...value, by: "RATE", fxRate: Number(ref.rate) })}>
            Usar esa tasa
          </Button>
        </div>
      )}
      {warning && <p className="ff-note ff-note--warning">{warning}</p>}
    </fieldset>
  );
}
