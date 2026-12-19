import { Select } from "antd";
import { useMemo } from "react";
import { engineRates } from "../../api";
import { COMPOUNDING_LABELS, RATE_KIND_LABELS } from "../../credit-form";
import type { RateKind, RatePayload, RateTiming } from "../../types";
import { PercentInput } from "./PercentInput";
import { useLiveApi } from "./useLiveApi";

type Props = {
  percent: number | null | undefined;
  kind: RateKind | undefined;
  compoundingPerYear: number | null | undefined;
  timing: RateTiming | undefined;
  periodMonths?: number;
  onChange: (patch: { ratePercent?: number | null; rateKind?: RateKind; compoundingPerYear?: number | null; rateTiming?: RateTiming }) => void;
  id?: string;
  status?: "error" | "warning";
};

/** La tasa como sale en el contrato (29,25 y su forma) y, debajo, sus equivalencias calculadas por la API. */
export function RateInput({ percent, kind = "EA", compoundingPerYear, timing, periodMonths = 1, onChange, id, status }: Props) {
  const payload = useMemo<(RatePayload & { periodMonths?: number }) | null>(() => {
    if (!percent || percent <= 0) return null;
    return {
      percent,
      kind,
      ...(kind === "NOMINAL" ? { compoundingPerYear: compoundingPerYear ?? 12 } : {}),
      ...(timing === "ANTICIPADA" ? { timing } : {}),
      ...(periodMonths !== 1 ? { periodMonths } : {}),
    };
  }, [percent, kind, compoundingPerYear, timing, periodMonths]);
  const live = useLiveApi(payload, engineRates, 350);
  const eq = live.error ? null : live.data;

  return (
    <div className="ff-rate">
      <div className="ff-rate__row">
        <PercentInput id={id} value={percent ?? undefined} status={status} placeholder="Ej.: 24,5" onChange={(v) => onChange({ ratePercent: v ?? null })} aria-label="Tasa de interés" />
        <Select
          value={kind}
          aria-label="Forma de la tasa"
          onChange={(v: RateKind) => onChange({ rateKind: v, ...(v === "NOMINAL" && !compoundingPerYear ? { compoundingPerYear: 12 } : {}) })}
          options={(Object.keys(RATE_KIND_LABELS) as RateKind[]).map((k) => ({ value: k, label: RATE_KIND_LABELS[k] }))}
        />
      </div>
      {kind === "NOMINAL" && (
        <div className="ff-rate__row">
          <Select
            value={compoundingPerYear ?? 12}
            aria-label="Capitalización"
            onChange={(v: number) => onChange({ compoundingPerYear: v })}
            options={[12, 6, 4, 2, 1].map((n) => ({ value: n, label: COMPOUNDING_LABELS[n] }))}
          />
          <Select
            value={timing ?? "VENCIDA"}
            aria-label="Vencida o anticipada"
            onChange={(v: RateTiming) => onChange({ rateTiming: v })}
            options={[
              { value: "VENCIDA", label: "Vencida (lo usual)" },
              { value: "ANTICIPADA", label: "Anticipada" },
            ]}
          />
        </div>
      )}
      <p className={`ff-rate__eq${live.loading ? " is-loading" : ""}`} role="status" aria-live="polite">
        {!payload
          ? "Escribe la tasa como sale en el contrato o el extracto. Si no la sabes, déjala vacía."
          : live.error
            ? <span className="ff-error">{live.error}</span>
            : eq
              ? `Equivale a ${eq.labels.ea} · ${eq.labels.emPrecise} · ${eq.labels.daily}.`
              : "Calculando las equivalencias…"}
      </p>
      {eq?.messages.map((m) => (
        <p key={m.code} className="ff-note ff-note--warning">
          {m.text}
        </p>
      ))}
    </div>
  );
}
