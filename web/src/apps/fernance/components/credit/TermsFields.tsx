import { Checkbox, DatePicker, Input, InputNumber, Select } from "antd";
import dayjs from "dayjs";
import { DAY_COUNT_LABELS, PERIOD_LABELS, RATE_TYPE_LABELS, SYSTEM_LABELS, type TermsForm } from "../../credit-form";
import type { AmortizationSystem, DayCount, RateType } from "../../types";
import { MoneyInput } from "../MoneyInput";
import { ChargesEditor } from "./ChargesEditor";
import { Field } from "./Field";
import { ManualScheduleEditor } from "./ManualScheduleEditor";
import { RateInput } from "./RateInput";

/** Los sistemas que se ofrecen («sin intereses» es la casilla, no un sistema aparte). */
const SYSTEMS: AmortizationSystem[] = ["FRENCH", "GERMAN", "AMERICAN", "CUSTOM", "MANUAL"];

type Props = {
  value: TermsForm;
  onChange: (patch: Partial<TermsForm>) => void;
  /** «new»: un crédito nuevo. «today»: completar la información o cambiar las condiciones con los datos de hoy. */
  context: "new" | "today";
  /** Muestra las secciones avanzadas («Más detalles»). */
  advanced: boolean;
  /** El dato que la API pidió revisar (`principal`, `rate`, `periods`, `installment`, `firstDueDate`). */
  errorField?: string | null;
  idPrefix: string;
};

const dateValue = (key: string | null | undefined) => (key ? dayjs(key) : null);
const toKey = (d: dayjs.Dayjs | null) => (d ? d.format("YYYY-MM-DD") : null);

/** «Lo que sabes» de un crédito: lo rápido arriba y, con «Más detalles», el sistema, lo ya causado, los seguros… */
export function TermsFields({ value: f, onChange, context, advanced, errorField, idPrefix }: Props) {
  const id = (name: string) => `${idPrefix}-${name}`;
  const status = (field: string) => (errorField === field ? ("error" as const) : undefined);
  const fixedInstallment = f.system === "FRENCH";
  const tableSystems = f.system === "CUSTOM" || f.system === "MANUAL";
  const today = context === "today";

  return (
    <div className="ff-terms">
      <Field
        id={id("principal")}
        label={today ? "Lo que debes hoy (capital)" : "Lo que te prestaron o lo que debes hoy"}
        help="capital"
        extra={
          today
            ? "El capital que te falta según el banco, sin intereses ni seguros."
            : "Si es nuevo, lo que te prestaron. Si ya vas pagando, lo que debes hoy según el banco."
        }
      >
        <MoneyInput cents id={id("principal")} value={f.principal ?? undefined} status={status("principal")} onChange={(v) => onChange({ principal: v ?? null })} />
      </Field>

      {!tableSystems && (
        <div className="ff-grid2">
          {fixedInstallment && (
            <Field id={id("installment")} label="Valor de la cuota" extra="Si no lo sabes, déjalo vacío: sale de la tasa y las cuotas.">
              <MoneyInput cents id={id("installment")} value={f.installment ?? undefined} status={status("installment")} onChange={(v) => onChange({ installment: v ?? null })} />
            </Field>
          )}
          <Field id={id("periods")} label={today ? "Cuotas que faltan" : "Número de cuotas"} extra={fixedInstallment ? "Opcional si sabes la cuota y la tasa." : undefined}>
            <InputNumber<number>
              id={id("periods")}
              min={1}
              max={600}
              precision={0}
              inputMode="numeric"
              style={{ width: "100%" }}
              value={f.periods ?? undefined}
              status={status("periods")}
              onChange={(v) => onChange({ periods: v ?? null })}
            />
          </Field>
        </div>
      )}

      {f.system !== "MANUAL" && (
        <Field id={id("firstDueDate")} label={today ? "Fecha de la próxima cuota" : "Fecha de la primera cuota"}>
          <DatePicker
            id={id("firstDueDate")}
            format="D MMM YYYY"
            style={{ width: "100%" }}
            value={dateValue(f.firstDueDate)}
            status={status("firstDueDate")}
            onChange={(d) => onChange({ firstDueDate: toKey(d) })}
          />
        </Field>
      )}

      <Checkbox checked={Boolean(f.noInterest)} onChange={(e) => onChange({ noInterest: e.target.checked })}>
        Sin intereses
      </Checkbox>

      {!f.noInterest && (
        <Field
          id={id("rate")}
          label={`Tasa de interés ${f.system === "MANUAL" ? "(opcional: sale del cronograma)" : "(opcional)"}`}
          help="ea"
          error={errorField === "rate" ? "Revisa la tasa." : null}
        >
          <RateInput
            id={id("rate")}
            percent={f.ratePercent}
            kind={f.rateKind}
            compoundingPerYear={f.compoundingPerYear}
            timing={f.rateTiming}
            periodMonths={f.periodMonths}
            status={status("rate")}
            onChange={(patch) => onChange(patch)}
          />
          {f.ratePercent ? (
            <Checkbox checked={Boolean(f.rateIsEstimate)} onChange={(e) => onChange({ rateIsEstimate: e.target.checked })}>
              Es una tasa aproximada, no la del contrato
            </Checkbox>
          ) : null}
        </Field>
      )}

      {advanced && (
        <div className="ff-terms__more">
          <section className="ff-terms__group" aria-labelledby={id("g-system")}>
            <h4 id={id("g-system")} className="ff-terms__title">
              Cómo se paga
            </h4>
            <div className="ff-grid2">
              <Field id={id("system")} label="Sistema de amortización" help="amortizacion">
                <Select
                  id={id("system")}
                  value={f.system}
                  onChange={(v: AmortizationSystem) => onChange({ system: v })}
                  options={SYSTEMS.map((s) => ({ value: s, label: SYSTEM_LABELS[s] }))}
                />
              </Field>
              <Field id={id("periodMonths")} label="Cada cuánto se paga">
                <Select
                  id={id("periodMonths")}
                  value={f.periodMonths ?? 1}
                  onChange={(v: number) => onChange({ periodMonths: v })}
                  options={[1, 2, 3, 6, 12].map((n) => ({ value: n, label: PERIOD_LABELS[n] }))}
                />
              </Field>
              <Field id={id("rateType")} label="La tasa es">
                <Select
                  id={id("rateType")}
                  value={f.rateType ?? "FIXED"}
                  onChange={(v: RateType) => onChange({ rateType: v })}
                  options={(Object.keys(RATE_TYPE_LABELS) as RateType[]).map((k) => ({ value: k, label: RATE_TYPE_LABELS[k] }))}
                />
              </Field>
              <Field id={id("dayCount")} label="Cómo cuenta los días">
                <Select
                  id={id("dayCount")}
                  value={f.dayCount ?? "MONTHLY_UNIFORM"}
                  onChange={(v: DayCount) => onChange({ dayCount: v })}
                  options={(Object.keys(DAY_COUNT_LABELS) as DayCount[]).map((k) => ({ value: k, label: DAY_COUNT_LABELS[k] }))}
                />
              </Field>
            </div>
            {f.rateType === "VARIABLE" && <p className="ff-hint">Con tasa variable la tabla usa la tasa de hoy. Cuando cambie, actualiza las condiciones.</p>}
          </section>

          {f.system === "CUSTOM" && (
            <section className="ff-terms__group" aria-labelledby={id("g-custom")}>
              <h4 id={id("g-custom")} className="ff-terms__title">
                Cuotas que tú decides
              </h4>
              <Field id={id("customDefault")} label="Cuota normal" extra="La que pagas casi siempre. Abajo, solo las cuotas distintas (primas, meses más bajos…).">
                <MoneyInput cents id={id("customDefault")} value={f.customDefault ?? undefined} onChange={(v) => onChange({ customDefault: v ?? null })} />
              </Field>
              <ManualScheduleEditor variant="custom" value={f.customPayments ?? []} onChange={(rows) => onChange({ customPayments: rows })} />
            </section>
          )}

          {f.system === "MANUAL" && (
            <section className="ff-terms__group" aria-labelledby={id("g-manual")}>
              <h4 id={id("g-manual")} className="ff-terms__title">
                El cronograma del banco
              </h4>
              <p className="ff-hint">Copia las cuotas como salen en el plan de pagos. El capital y los intereses de cada una son opcionales.</p>
              <ManualScheduleEditor variant="manual" value={f.manualRows ?? []} onChange={(rows) => onChange({ manualRows: rows })} />
            </section>
          )}

          <section className="ff-terms__group" aria-labelledby={id("g-running")}>
            <h4 id={id("g-running")} className="ff-terms__title">
              Si ya vas pagando
            </h4>
            <p className="ff-hint">Con el extracto a la mano: así la próxima cuota y la deuda cuadran con las del banco.</p>
            <div className="ff-grid2">
              <Field id={id("startDate")} label="Fecha del saldo" extra="El día del extracto o de tu último pago.">
                <DatePicker
                  id={id("startDate")}
                  format="D MMM YYYY"
                  style={{ width: "100%" }}
                  value={dateValue(f.startDate)}
                  onChange={(d) => onChange({ startDate: toKey(d) })}
                />
              </Field>
              <Field id={id("accruedInterest")} label="Intereses ya causados" help="causados">
                <MoneyInput cents allowZero id={id("accruedInterest")} value={f.accruedInterest ?? undefined} onChange={(v) => onChange({ accruedInterest: v ?? null })} />
              </Field>
              <Field id={id("accruedLate")} label="Intereses de mora">
                <MoneyInput cents allowZero id={id("accruedLate")} value={f.accruedLate ?? undefined} onChange={(v) => onChange({ accruedLate: v ?? null })} />
              </Field>
              <Field id={id("accruedOther")} label="Otros cargos pendientes">
                <MoneyInput cents allowZero id={id("accruedOther")} value={f.accruedOther ?? undefined} onChange={(v) => onChange({ accruedOther: v ?? null })} />
              </Field>
              <Field id={id("declaredDebt")} label="Deuda total a la fecha" extra="Lo que dice el extracto que debes en total. Se revisa contra lo calculado.">
                <MoneyInput cents id={id("declaredDebt")} value={f.declaredDebt ?? undefined} onChange={(v) => onChange({ declaredDebt: v ?? null })} />
              </Field>
              {!today && (
                <Field id={id("originalPrincipal")} label="Lo que te prestaron al principio" extra="Opcional: para ver cuánto capital llevas pagado.">
                  <MoneyInput cents id={id("originalPrincipal")} value={f.originalPrincipal ?? undefined} onChange={(v) => onChange({ originalPrincipal: v ?? null })} />
                </Field>
              )}
            </div>
          </section>

          <section className="ff-terms__group" aria-labelledby={id("g-charges")}>
            <h4 id={id("g-charges")} className="ff-terms__title">
              Seguros y cargos
            </h4>
            <ChargesEditor value={f.charges ?? []} onChange={(charges) => onChange({ charges })} showAccrued={Boolean(f.startDate)} />
          </section>

          <Field id={id("note")} label="Nota (opcional)">
            <Input.TextArea id={id("note")} value={f.note ?? ""} maxLength={300} autoSize={{ minRows: 2, maxRows: 4 }} onChange={(e) => onChange({ note: e.target.value })} />
          </Field>
        </div>
      )}
    </div>
  );
}
