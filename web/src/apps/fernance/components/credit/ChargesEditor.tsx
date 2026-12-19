import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { Button, Checkbox, DatePicker, Input, Select } from "antd";
import dayjs from "dayjs";
import { CHARGE_CALC_LABELS, CHARGE_FREQUENCY_LABELS, CHARGE_TYPE_LABELS, type ChargeForm } from "../../credit-form";
import type { ChargeCalc, ChargeFrequency, ChargeType } from "../../types";
import { FfHelp } from "../FfHelp";
import { MoneyInput } from "../MoneyInput";
import { PercentInput } from "./PercentInput";

const MAX_CHARGES = 10;

type Props = {
  value: ChargeForm[];
  onChange: (next: ChargeForm[]) => void;
  /** Crédito que va por la mitad: se puede decir lo ya causado de cada cargo. */
  showAccrued?: boolean;
};

let seq = 0;
const newKey = () => `ch-${Date.now()}-${seq++}`;

/** Seguros y cargos: valor fijo o porcentaje, cada cuántos, si vienen dentro de la cuota o se cobran aparte. */
export function ChargesEditor({ value, onChange, showAccrued = false }: Props) {
  const update = (key: string, patch: Partial<ChargeForm>) => onChange(value.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  const remove = (key: string) => onChange(value.filter((c) => c.key !== key));
  const add = () =>
    onChange([
      ...value,
      { key: newKey(), name: CHARGE_TYPE_LABELS.LIFE_INSURANCE, type: "LIFE_INSURANCE", calc: "FIXED", value: null, frequency: "EVERY_PERIOD", included: true },
    ]);

  return (
    <div className="ff-charges">
      {value.length === 0 && <p className="ff-hint">Sin seguros ni cargos. Si el extracto muestra un seguro de vida o una cuota de manejo, agrégalo aquí.</p>}
      {value.map((c, k) => {
        const pct = c.calc !== "FIXED";
        return (
          <fieldset key={c.key} className="ff-charge">
            <legend className="ff-charge__legend">
              Cargo {k + 1}
              <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Quitar el cargo ${k + 1}`} onClick={() => remove(c.key)} />
            </legend>
            <div className="ff-grid2">
              <div className="ff-field">
                <span>Qué es</span>
                <Select
                  aria-label={`Qué es el cargo ${k + 1}`}
                  value={c.type}
                  onChange={(t: ChargeType) =>
                    update(c.key, {
                      type: t,
                      // Si el nombre era el del tipo anterior, se cambia con el tipo.
                      ...(c.name === CHARGE_TYPE_LABELS[c.type] || !c.name.trim() ? { name: CHARGE_TYPE_LABELS[t] } : {}),
                    })
                  }
                  options={(Object.keys(CHARGE_TYPE_LABELS) as ChargeType[]).map((t) => ({ value: t, label: CHARGE_TYPE_LABELS[t] }))}
                />
              </div>
              <div className="ff-field">
                <span>Nombre</span>
                <Input aria-label={`Nombre del cargo ${k + 1}`} value={c.name} maxLength={80} onChange={(e) => update(c.key, { name: e.target.value })} status={c.name.trim() ? undefined : "error"} />
              </div>
              <div className="ff-field">
                <span>Cómo se calcula</span>
                <Select
                  aria-label={`Cómo se calcula el cargo ${k + 1}`}
                  value={c.calc}
                  onChange={(v: ChargeCalc) => update(c.key, { calc: v, value: null })}
                  options={(Object.keys(CHARGE_CALC_LABELS) as ChargeCalc[]).map((v) => ({ value: v, label: CHARGE_CALC_LABELS[v] }))}
                />
              </div>
              <div className="ff-field">
                <span>{pct ? "Porcentaje" : "Valor"}</span>
                {pct ? (
                  <PercentInput aria-label={`Porcentaje del cargo ${k + 1}`} value={c.value ?? undefined} placeholder="0,05" onChange={(v) => update(c.key, { value: v ?? null })} />
                ) : (
                  <MoneyInput cents aria-label={`Valor del cargo ${k + 1}`} value={c.value ?? undefined} onChange={(v) => update(c.key, { value: v ?? null })} />
                )}
              </div>
              <div className="ff-field">
                <span>Cada cuánto</span>
                <Select
                  aria-label={`Cada cuánto se cobra el cargo ${k + 1}`}
                  value={c.frequency}
                  onChange={(v: ChargeFrequency) => update(c.key, { frequency: v })}
                  options={(Object.keys(CHARGE_FREQUENCY_LABELS) as ChargeFrequency[]).map((v) => ({ value: v, label: CHARGE_FREQUENCY_LABELS[v] }))}
                />
              </div>
              {showAccrued && (
                <div className="ff-field">
                  <span>Ya causado a la fecha del saldo</span>
                  <MoneyInput cents allowZero aria-label={`Ya causado a la fecha del saldo (cargo ${k + 1})`} value={c.accrued ?? undefined} onChange={(v) => update(c.key, { accrued: v ?? null })} />
                </div>
              )}
              <div className="ff-field">
                <span>Desde (opcional)</span>
                <DatePicker
                  aria-label={`Desde cuándo se cobra el cargo ${k + 1}`}
                  format="D MMM YYYY"
                  style={{ width: "100%" }}
                  value={c.startDate ? dayjs(c.startDate) : null}
                  onChange={(d) => update(c.key, { startDate: d ? d.format("YYYY-MM-DD") : null })}
                />
              </div>
              <div className="ff-field">
                <span>Hasta (opcional)</span>
                <DatePicker
                  aria-label={`Hasta cuándo se cobra el cargo ${k + 1}`}
                  format="D MMM YYYY"
                  style={{ width: "100%" }}
                  value={c.endDate ? dayjs(c.endDate) : null}
                  onChange={(d) => update(c.key, { endDate: d ? d.format("YYYY-MM-DD") : null })}
                />
              </div>
            </div>
            <span className="ff-check-help">
              <Checkbox checked={c.included} onChange={(e) => update(c.key, { included: e.target.checked })}>
                Ya viene dentro del valor de la cuota
              </Checkbox>
              <FfHelp term="seguroIncluido" />
            </span>
          </fieldset>
        );
      })}
      <Button icon={<PlusOutlined />} onClick={add} disabled={value.length >= MAX_CHARGES}>
        Agregar seguro o cargo
      </Button>
    </div>
  );
}
