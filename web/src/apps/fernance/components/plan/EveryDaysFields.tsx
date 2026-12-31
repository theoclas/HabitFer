import { DatePicker, InputNumber } from "antd";
import dayjs from "dayjs";
import { useState } from "react";
import { fullDate } from "../../money";
import { MAX_DAYS, plusDays, supplyDays } from "../../responsibilities";
import { Field } from "../credit/Field";

type Props = {
  /** Para que los id no se repitan entre formularios. */
  idPrefix: string;
  days: number | null;
  startDate: string;
  startLabel: string;
  onDays: (days: number | null) => void;
  onStart: (date: string) => void;
};

/**
 * «Cada cierto número de días»: cuántos, desde cuándo y, si es algo que se gasta de a poco (el cuido de la mascota), la
 * cuenta de cuánto dura. La cuenta solo llena los días: lo que se guarda es el número.
 */
export function EveryDaysFields({ idPrefix, days, startDate, startLabel, onDays, onStart }: Props) {
  const [kilos, setKilos] = useState<number | null>(null);
  const [grams, setGrams] = useState<number | null>(null);
  const lasts = supplyDays(kilos, grams);
  const calc = (k: number | null, g: number | null) => {
    setKilos(k);
    setGrams(g);
    const n = supplyDays(k, g);
    if (n) onDays(n);
  };
  return (
    <>
      <div className="ff-grid2">
        <Field id={`${idPrefix}-days`} label="Cada cuántos días">
          <InputNumber
            id={`${idPrefix}-days`}
            min={1}
            max={MAX_DAYS}
            precision={0}
            inputMode="numeric"
            value={days ?? undefined}
            onChange={(v) => onDays(v ?? null)}
            style={{ width: "100%" }}
          />
        </Field>
        <Field id={`${idPrefix}-from`} label={startLabel}>
          <DatePicker
            id={`${idPrefix}-from`}
            value={dayjs(startDate)}
            onChange={(x) => x && onStart(x.format("YYYY-MM-DD"))}
            format="D MMM YYYY"
            allowClear={false}
            style={{ width: "100%" }}
          />
        </Field>
      </div>
      <fieldset className="ff-resp-fare">
        <legend>¿Cuánto dura? (opcional)</legend>
        <div className="ff-resp-fare__grid ff-resp-fare__grid--2">
          <Field id={`${idPrefix}-kilos`} label="El bulto trae (kilos)">
            <InputNumber
              id={`${idPrefix}-kilos`}
              min={0}
              max={1000}
              decimalSeparator=","
              inputMode="decimal"
              value={kilos ?? undefined}
              onChange={(v) => calc(v ?? null, grams)}
              style={{ width: "100%" }}
            />
          </Field>
          <Field id={`${idPrefix}-grams`} label="Gasta al día (gramos)">
            <InputNumber
              id={`${idPrefix}-grams`}
              min={0}
              max={100000}
              decimalSeparator=","
              inputMode="decimal"
              value={grams ?? undefined}
              onChange={(v) => calc(kilos, v ?? null)}
              style={{ width: "100%" }}
            />
          </Field>
        </div>
        <p className="ff-hint" aria-live="polite">
          {lasts
            ? `Dura ${lasts} ${lasts === 1 ? "día" : "días"}. Lo pasé a los días (lo puedes cambiar).`
            : kilos && grams
              ? `Con esos datos no da entre 1 y ${MAX_DAYS} días: revísalos.`
              : "Para la comida de la mascota y otras cosas que se van gastando: los días se calculan solos."}
        </p>
      </fieldset>
      {!!days && days >= 1 && days <= MAX_DAYS && (
        <p className="ff-hint" aria-live="polite">
          Toca el {fullDate(startDate)}, después el {fullDate(plusDays(startDate, days))} y así cada {days === 1 ? "día" : `${days} días`}.
        </p>
      )}
    </>
  );
}
