import { AutoComplete, DatePicker, Input, InputNumber, Segmented, Select } from "antd";
import dayjs from "dayjs";
import { CREDIT_KIND_ICONS, CREDIT_KIND_LABELS, CREDIT_KINDS, LENDER_TYPE_LABELS, looksLikeCardNumber, type GeneralForm } from "../../credit-form";
import { INSTITUTIONS, type CreditKind, type CreditLenderType, type CreditOwnership } from "../../types";
import { MoneyInput } from "../MoneyInput";
import { Field } from "./Field";

type Props = {
  value: GeneralForm;
  onChange: (patch: Partial<GeneralForm>) => void;
  idPrefix: string;
  /** Muestra el tipo de obligación (en el asistente ya se escogió en el primer paso). */
  showKind?: boolean;
  /** Muestra lo que te prestaron al principio (en el asistente va con las condiciones). */
  showOriginal?: boolean;
  /** Una deuda sin fecha fija: sin lo que solo tiene sentido con cuotas (mínimo, plazo, cuotas pagadas). */
  open?: boolean;
};

const OWNERSHIP_OPTIONS: { value: CreditOwnership; label: string }[] = [
  { value: "OWN", label: "Es mía" },
  { value: "THIRD_PARTY", label: "Ayudo a pagarla" },
  { value: "SHARED", label: "Compartida" },
];

/** El texto del error si la referencia parece el número completo de una tarjeta. */
export function referenceError(reference: string | null | undefined): string | null {
  return reference && looksLikeCardNumber(reference) ? "No guardes el número completo de una tarjeta: usa el número de la obligación o solo los últimos 4." : null;
}

/** Datos generales de un crédito: se guardan sin recalcular la tabla. */
export function GeneralFields({ value: g, onChange, idPrefix, showKind = false, showOriginal = true, open = false }: Props) {
  const id = (name: string) => `${idPrefix}-${name}`;
  const refError = referenceError(g.reference);

  return (
    <div className="ff-general">
      {showKind && (
        <Field id={id("kind")} label="Tipo de deuda">
          <Select
            id={id("kind")}
            allowClear
            placeholder="Escoge el tipo"
            value={g.kind ?? undefined}
            onChange={(v: CreditKind | undefined) => onChange({ kind: v ?? null })}
            options={CREDIT_KINDS.map((k) => ({ value: k, label: `${CREDIT_KIND_ICONS[k]} ${CREDIT_KIND_LABELS[k]}` }))}
          />
        </Field>
      )}
      <div className="ff-grid2">
        <Field id={id("lenderType")} label="¿Quién te prestó?">
          <Select
            id={id("lenderType")}
            allowClear
            placeholder="Opcional"
            value={g.lenderType ?? undefined}
            onChange={(v: CreditLenderType | undefined) => onChange({ lenderType: v ?? null })}
            options={(Object.keys(LENDER_TYPE_LABELS) as CreditLenderType[]).map((k) => ({ value: k, label: LENDER_TYPE_LABELS[k] }))}
          />
        </Field>
        <Field id={id("institution")} label="Entidad o persona">
          <AutoComplete
            id={id("institution")}
            value={g.institution ?? ""}
            maxLength={80}
            placeholder="Bancolombia, mi tía…"
            options={INSTITUTIONS.map((name) => ({ value: name }))}
            filterOption={(input, option) => String(option?.value ?? "").toLowerCase().includes(input.toLowerCase())}
            onChange={(v: string) => onChange({ institution: v })}
          />
        </Field>
      </div>

      <div className="ff-field">
        <div className="ff-field__head">
          <span className="ff-field__label" aria-hidden="true">
            ¿De quién es la deuda?
          </span>
        </div>
        <Segmented
          aria-label="¿De quién es la deuda?"
          block
          value={g.ownership}
          onChange={(v) => onChange({ ownership: v as CreditOwnership })}
          options={OWNERSHIP_OPTIONS}
        />
      </div>
      {g.ownership !== "OWN" && (
        <div className="ff-grid2">
          {g.ownership === "SHARED" && (
            <Field id={id("ownSharePct")} label="Tu parte (%)" extra="Lo que te toca pagar de cada cuota.">
              <InputNumber<number>
                id={id("ownSharePct")}
                min={1}
                max={99}
                precision={2}
                inputMode="decimal"
                suffix="%"
                style={{ width: "100%" }}
                value={g.ownSharePct ?? 50}
                onChange={(v) => onChange({ ownSharePct: v ?? null })}
              />
            </Field>
          )}
          <Field id={id("holderName")} label="A nombre de">
            <Input id={id("holderName")} maxLength={120} value={g.holderName ?? ""} onChange={(e) => onChange({ holderName: e.target.value })} />
          </Field>
        </div>
      )}

      <div className="ff-grid2">
        <Field id={id("reference")} label="Número de la obligación (opcional)" error={refError}>
          <Input id={id("reference")} maxLength={40} value={g.reference ?? ""} status={refError ? "error" : undefined} autoComplete="off" onChange={(e) => onChange({ reference: e.target.value })} />
        </Field>
        <Field id={id("paymentDay")} label={open ? "Día en que sueles abonar" : "Día de pago"}>
          <InputNumber<number>
            id={id("paymentDay")}
            min={1}
            max={31}
            precision={0}
            inputMode="numeric"
            style={{ width: "100%" }}
            value={g.paymentDay ?? undefined}
            onChange={(v) => onChange({ paymentDay: v ?? null })}
          />
        </Field>
        {!open && (
          <Field id={id("minimumPayment")} label="Pago mínimo" help="pagoMinimo">
            <MoneyInput cents id={id("minimumPayment")} value={g.minimumPayment ?? undefined} onChange={(v) => onChange({ minimumPayment: v ?? null })} />
          </Field>
        )}
        {!open && <Field id={id("plannedPayment")} label="Lo que planeas pagar cada mes" extra="Si es más que la cuota, en «Amortización» ves tu plan: cuándo terminas y cuánto ahorras.">
          <MoneyInput cents id={id("plannedPayment")} value={g.plannedPayment ?? undefined} onChange={(v) => onChange({ plannedPayment: v ?? null })} />
        </Field>}
      </div>

      <div className="ff-grid2">
        {showOriginal && !open && (
          <Field id={id("originalPrincipal")} label="Lo que te prestaron al principio">
            <MoneyInput cents id={id("originalPrincipal")} value={g.originalPrincipal ?? undefined} onChange={(v) => onChange({ originalPrincipal: v ?? null })} />
          </Field>
        )}
        <Field id={id("disbursementDate")} label={open ? "Cuándo te prestaron" : "Fecha del desembolso"}>
          <DatePicker
            id={id("disbursementDate")}
            format="D MMM YYYY"
            style={{ width: "100%" }}
            value={g.disbursementDate ? dayjs(g.disbursementDate) : null}
            onChange={(d) => onChange({ disbursementDate: d ? d.format("YYYY-MM-DD") : null })}
          />
        </Field>
        {!open && <Field id={id("originalTermPeriods")} label="Plazo original (cuotas)">
          <InputNumber<number>
            id={id("originalTermPeriods")}
            min={1}
            max={600}
            precision={0}
            inputMode="numeric"
            style={{ width: "100%" }}
            value={g.originalTermPeriods ?? undefined}
            onChange={(v) => onChange({ originalTermPeriods: v ?? null })}
          />
        </Field>}
        {!open && <Field id={id("installmentsPaidDeclared")} label="Cuotas ya pagadas">
          <InputNumber<number>
            id={id("installmentsPaidDeclared")}
            min={0}
            max={600}
            precision={0}
            inputMode="numeric"
            style={{ width: "100%" }}
            value={g.installmentsPaidDeclared ?? undefined}
            onChange={(v) => onChange({ installmentsPaidDeclared: v ?? null })}
          />
        </Field>}
      </div>

      <Field id={id("description")} label="Descripción (opcional)">
        <Input.TextArea id={id("description")} maxLength={300} autoSize={{ minRows: 2, maxRows: 4 }} value={g.description ?? ""} onChange={(e) => onChange({ description: e.target.value })} />
      </Field>
    </div>
  );
}
