import { App, DatePicker, InputNumber, Modal, Segmented, Select } from "antd";
import dayjs from "dayjs";
import { useEffect, useState } from "react";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { saveCardProfile } from "../../api";
import { currencyWord } from "../../card-currencies";
import { useFinanceContext } from "../../context/FinanceContext";
import { currencyHasCents } from "../../money";
import type { CardDetail, CardDetailMode, CardProfilePayload, CardRateSource, RateKind, RateTiming } from "../../types";
import { Field } from "../credit/Field";
import { RateInput } from "../credit/RateInput";
import { MoneyInput } from "../MoneyInput";

const FRANCHISES = ["Visa", "Mastercard", "American Express", "Diners", "Otra"];

type Draft = {
  detailMode: CardDetailMode;
  statementDay: number | null;
  dueDay: number | null;
  creditLimit: number | null;
  availableReported: number | null;
  availableReportedAt: string | null;
  ratePercent: number | null;
  rateKind: RateKind;
  compoundingPerYear: number | null;
  rateTiming: RateTiming;
  rateSource: CardRateSource;
  handlingFee: number | null;
  plannedPayment: number | null;
  defaultInstallments: number | null;
  payFromAccountId: string | null;
  franchise: string | null;
};

function initial(card: CardDetail): Draft {
  const p = card.profile;
  return {
    detailMode: p?.detailMode ?? "SIMPLE",
    statementDay: p?.statementDay ?? null,
    dueDay: p?.dueDay ?? null,
    creditLimit: p?.creditLimit ?? null,
    availableReported: p?.availableReported ?? null,
    availableReportedAt: p?.availableReportedAt ?? null,
    ratePercent: p?.rate?.percent ?? null,
    rateKind: p?.rate?.kind ?? "EM",
    compoundingPerYear: null,
    rateTiming: "VENCIDA",
    rateSource: p?.rateSource === "USER_ESTIMATE" ? "USER_ESTIMATE" : "CONTRACT",
    handlingFee: p?.handlingFee ?? null,
    plannedPayment: p?.plannedPayment ?? null,
    defaultInstallments: p?.defaultInstallments ?? null,
    payFromAccountId: p?.payFromAccountId ?? null,
    franchise: p?.franchise ?? null,
  };
}

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

/** Los datos de la tarjeta: corte, fecha límite, cupo, tasa, cuota de manejo y cómo la llevas (simple o detallada). */
export function CardProfileModal({ card, open, onClose, onSaved }: { card: CardDetail; open: boolean; onClose: () => void; onSaved: (c: CardDetail) => void }) {
  const { message } = App.useApp();
  const { accounts } = useFinanceContext();
  const [d, setD] = useState<Draft>(() => initial(card));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cents = currencyHasCents(card.currency);
  const prefix = cents ? card.currency : "$";
  // El saldo en otra moneda: el cupo, los días y la cuenta de pago son los de la tarjeta.
  const isPart = Boolean(card.partOfId);

  useEffect(() => {
    if (open) {
      setD(initial(card));
      setError(null);
    }
  }, [open, card]);

  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const daysProblem =
    (d.statementDay === null) !== (d.dueDay === null)
      ? "Escribe los dos días: el de corte y el límite de pago."
      : d.statementDay !== null && d.statementDay === d.dueDay
        ? "El día de corte y el día límite de pago no pueden ser el mismo."
        : null;

  const save = async () => {
    if (daysProblem) {
      setError(daysProblem);
      return;
    }
    setSaving(true);
    setError(null);
    const payload: CardProfilePayload = {
      detailMode: d.detailMode,
      ...(isPart
        ? {}
        : {
            statementDay: d.statementDay,
            dueDay: d.dueDay,
            creditLimit: d.creditLimit,
            availableReported: d.availableReported,
            availableReportedAt: d.availableReported !== null ? (d.availableReportedAt ?? todayKey()) : null,
            handlingFee: d.handlingFee,
            payFromAccountId: d.payFromAccountId,
            franchise: d.franchise,
          }),
      rate:
        d.ratePercent && d.ratePercent > 0
          ? {
              percent: d.ratePercent,
              kind: d.rateKind,
              ...(d.rateKind === "NOMINAL" ? { compoundingPerYear: d.compoundingPerYear ?? 12, timing: d.rateTiming } : {}),
            }
          : null,
      rateSource: d.rateSource,
      plannedPayment: d.plannedPayment,
      defaultInstallments: d.defaultInstallments,
    };
    try {
      const c = await saveCardProfile(card.id, payload);
      message.success("Tarjeta guardada");
      onSaved(c);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudo guardar la tarjeta"));
    } finally {
      setSaving(false);
    }
  };

  const payAccounts = accounts.filter((a) => a.kind !== "CREDIT_CARD" && a.id !== card.id);

  return (
    <Modal
      open={open}
      title={`Datos de ${card.name}`}
      okText="Guardar"
      cancelText="Cancelar"
      confirmLoading={saving}
      onOk={() => void save()}
      onCancel={onClose}
      destroyOnHidden
      width={620}
    >
      <div className="ff-form-stack">
        <div className="ff-field">
          <span className="ff-field__label">Cómo la llevas</span>
          <Segmented
            block
            value={d.detailMode}
            onChange={(v) => set({ detailMode: v as CardDetailMode })}
            options={[
              { value: "SIMPLE", label: "Solo el saldo" },
              { value: "DETAILED", label: "Con compras a cuotas" },
            ]}
          />
          <p className="ff-field__extra">
            {d.detailMode === "SIMPLE"
              ? "Lo que debes es el saldo de la tarjeta. El pago sale del extracto que anotes o de lo que piensas pagar."
              : "Anotas cada compra con sus cuotas y FerFinance estima el pago de cada mes (marcado como estimado hasta que anotes el extracto)."}
          </p>
        </div>

        {isPart ? (
          <p className="ff-note ff-note--info">
            El cupo, los días de corte y de pago, y la cuenta de donde la pagas son los mismos de la tarjeta. Aquí va solo lo de los {currencyWord(card.currency)}.
          </p>
        ) : (
          <>
          <div className="ff-grid2">
            <Field id="ff-card-cut" label="Día de corte" help="corte">
              <InputNumber id="ff-card-cut" min={1} max={31} precision={0} value={d.statementDay ?? undefined} onChange={(v) => set({ statementDay: num(v) })} style={{ width: "100%" }} placeholder="Ej.: 15" />
            </Field>
            <Field id="ff-card-due" label="Día límite de pago" help="fechaLimite">
              <InputNumber id="ff-card-due" min={1} max={31} precision={0} value={d.dueDay ?? undefined} onChange={(v) => set({ dueDay: num(v) })} style={{ width: "100%" }} placeholder="Ej.: 3" />
            </Field>
          </div>
          {daysProblem && <p className="ff-field__error">{daysProblem}</p>}

          <div className="ff-grid2">
            <Field id="ff-card-limit" label="Cupo" help="cupo">
              <MoneyInput id="ff-card-limit" cents={cents} prefix={prefix} value={d.creditLimit ?? undefined} onChange={(v) => set({ creditLimit: num(v) })} />
            </Field>
            <Field id="ff-card-avail" label="Disponible que dice el banco (opcional)">
              <MoneyInput id="ff-card-avail" cents={cents} prefix={prefix} allowZero value={d.availableReported ?? undefined} onChange={(v) => set({ availableReported: num(v) })} />
            </Field>
          </div>
          {d.availableReported !== null && (
            <Field id="ff-card-avail-date" label="De qué día es ese disponible">
              <DatePicker
                id="ff-card-avail-date"
                value={dayjs(d.availableReportedAt ?? todayKey())}
                onChange={(x) => x && set({ availableReportedAt: x.format("YYYY-MM-DD") })}
                format="D MMM YYYY"
                allowClear={false}
                disabledDate={(x) => x.isAfter(dayjs(), "day")}
                style={{ width: "100%" }}
              />
            </Field>
          )}
          </>
        )}

        <Field id="ff-card-rate" label="Tasa de interés de las compras (opcional)" extra="Sale en el extracto. Si no la sabes, déjala vacía: FerFinance no inventa tasas.">
          <RateInput
            id="ff-card-rate"
            percent={d.ratePercent}
            kind={d.rateKind}
            compoundingPerYear={d.compoundingPerYear}
            timing={d.rateTiming}
            onChange={(p) =>
              set({
                ...(p.ratePercent !== undefined ? { ratePercent: p.ratePercent } : {}),
                ...(p.rateKind ? { rateKind: p.rateKind } : {}),
                ...(p.compoundingPerYear !== undefined ? { compoundingPerYear: p.compoundingPerYear } : {}),
                ...(p.rateTiming ? { rateTiming: p.rateTiming } : {}),
              })
            }
          />
        </Field>
        {d.ratePercent ? (
          <Segmented
            block
            aria-label="De dónde sale la tasa"
            value={d.rateSource}
            onChange={(v) => set({ rateSource: v as CardRateSource })}
            options={[
              { value: "CONTRACT", label: "Del extracto o el contrato" },
              { value: "USER_ESTIMATE", label: "La supongo yo" },
            ]}
          />
        ) : null}

        <div className="ff-grid2">
          {!isPart && (
            <Field id="ff-card-fee" label="Cuota de manejo al mes (opcional)">
              <MoneyInput id="ff-card-fee" cents={cents} prefix={prefix} allowZero value={d.handlingFee ?? undefined} onChange={(v) => set({ handlingFee: num(v) })} />
            </Field>
          )}
          <Field id="ff-card-planned" label={`Lo que piensas pagar al mes${isPart || card.parts?.length ? `, en ${currencyWord(card.currency)}` : ""} (opcional)`} extra="Para proyectar cuándo terminas si no anotas extractos.">
            <MoneyInput id="ff-card-planned" cents={cents} prefix={prefix} value={d.plannedPayment ?? undefined} onChange={(v) => set({ plannedPayment: num(v) })} />
          </Field>
        </div>

        <div className="ff-grid2">
          {!isPart && (
            <Field id="ff-card-from" label="La pagas desde">
              <Select
                id="ff-card-from"
                allowClear
                value={d.payFromAccountId ?? undefined}
                onChange={(v: string | undefined) => set({ payFromAccountId: v ?? null })}
                options={payAccounts.map((a) => ({ value: a.id, label: a.name }))}
                placeholder="Tu cuenta de nómina, por ejemplo"
                style={{ width: "100%" }}
              />
            </Field>
          )}
          <Field id="ff-card-inst" label="Cuotas que sueles diferir (opcional)">
            <InputNumber id="ff-card-inst" min={1} max={120} precision={0} value={d.defaultInstallments ?? undefined} onChange={(v) => set({ defaultInstallments: num(v) })} style={{ width: "100%" }} placeholder="Ej.: 1" />
          </Field>
        </div>
        {!isPart && (
          <Field id="ff-card-fr" label="Franquicia (opcional)" extra="Nunca escribas el número de la tarjeta ni el código de seguridad: FerFinance no los necesita.">
            <Select
              id="ff-card-fr"
              allowClear
              value={d.franchise ?? undefined}
              onChange={(v: string | undefined) => set({ franchise: v ?? null })}
              options={FRANCHISES.map((f) => ({ value: f, label: f }))}
              style={{ width: "100%" }}
            />
          </Field>
        )}
        {error && (
          <p className="ff-note ff-note--error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
