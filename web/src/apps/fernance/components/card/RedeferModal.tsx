import { App, Checkbox, DatePicker, InputNumber, Modal, Select } from "antd";
import dayjs from "dayjs";
import { useEffect, useMemo, useState } from "react";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { applyRedefer, previewRedefer } from "../../api";
import { currencyHasCents, formatMoneyIn, fullDate } from "../../money";
import type { CardDetail, RateKind, RateTiming, RedeferPayload } from "../../types";
import { Field } from "../credit/Field";
import { RateInput } from "../credit/RateInput";
import { useLiveApi } from "../credit/useLiveApi";
import { FfHelp } from "../FfHelp";
import { MoneyInput } from "../MoneyInput";

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

/**
 * Rediferir: pasar lo que falta de unas compras (o del saldo) a un plazo nuevo. Siempre muestra antes y después: casi
 * siempre baja la cuota pero se pagan más intereses.
 */
export function RedeferModal({ card, open, onClose, onSaved }: { card: CardDetail; open: boolean; onClose: () => void; onSaved: () => void }) {
  const { message, modal } = App.useApp();
  const active = card.purchaseList.filter((p) => p.status === "ACTIVE" && (p.state?.outstanding ?? 0) > 0);
  const [ids, setIds] = useState<string[]>([]);
  const [amount, setAmount] = useState<number | null>(null);
  const [date, setDate] = useState(todayKey());
  const [installments, setInstallments] = useState<number | null>(12);
  const [system, setSystem] = useState<"GERMAN" | "FRENCH">("GERMAN");
  const [hasInterest, setHasInterest] = useState(true);
  const [ownRate, setOwnRate] = useState(false);
  const [rate, setRate] = useState<{ percent: number | null; kind: RateKind; compounding: number | null; timing: RateTiming }>({
    percent: null,
    kind: "EM",
    compounding: null,
    timing: "VENCIDA",
  });
  const [previous, setPrevious] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cents = currencyHasCents(card.currency);
  const fm = (v: number | string) => formatMoneyIn(v, card.currency);

  useEffect(() => {
    if (!open) return;
    setIds([]);
    setAmount(null);
    setDate(todayKey());
    setInstallments(12);
    setError(null);
  }, [open]);

  const payload = useMemo<RedeferPayload | null>(() => {
    if (!open || !installments) return null;
    if (!ids.length && card.debt <= 0) return null;
    return {
      ...(ids.length ? { purchaseIds: ids } : amount ? { amount } : {}),
      date,
      installments,
      system,
      hasInterest,
      rate:
        hasInterest && ownRate && rate.percent && rate.percent > 0
          ? { percent: rate.percent, kind: rate.kind, ...(rate.kind === "NOMINAL" ? { compoundingPerYear: rate.compounding ?? 12, timing: rate.timing } : {}) }
          : null,
      ...(!ids.length && previous ? { previousInstallments: previous } : {}),
    };
  }, [open, ids, amount, date, installments, system, hasInterest, ownRate, rate, previous, card.debt]);

  const live = useLiveApi(payload, (p) => previewRedefer(card.id, p), 450);
  const pv = live.data;

  const apply = () => {
    if (!payload || !pv) return;
    modal.confirm({
      title: "¿Rediferir?",
      content: `Se pasan ${fm(pv.amount)} a ${installments} cuotas. Las compras que juntas quedan cerradas (con su historia) y nace una compra nueva con el plazo nuevo. No se mueve plata.`,
      okText: "Rediferir",
      cancelText: "Cancelar",
      onOk: async () => {
        setSaving(true);
        try {
          await applyRedefer(card.id, payload);
          message.success("Rediferido: la compra nueva ya está en la tarjeta");
          onSaved();
          onClose();
        } catch (err) {
          setError(apiErrorMessage(err, "No se pudo rediferir"));
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const diff = pv?.difference ?? null;
  return (
    <Modal
      open={open}
      title={
        <span className="ff-help-label">
          Rediferir <FfHelp term="rediferir" />
        </span>
      }
      okText="Rediferir"
      cancelText="Cancelar"
      okButtonProps={{ disabled: !pv || live.loading, loading: saving }}
      onOk={apply}
      onCancel={onClose}
      destroyOnHidden
      width={620}
    >
      <div className="ff-form-stack">
        {active.length > 0 ? (
          <div className="ff-field">
            <span className="ff-field__label">Qué compras juntas</span>
            <Checkbox.Group value={ids} onChange={(v) => setIds(v as string[])} className="ff-checklist">
              {active.map((p) => (
                <Checkbox key={p.id} value={p.id}>
                  {p.description} · falta {fm(p.state?.outstanding ?? 0)}
                </Checkbox>
              ))}
            </Checkbox.Group>
            <p className="ff-field__extra">{ids.length ? "Se rediferirá lo que falta de esas compras." : "Sin elegir compras, se redifiere el saldo de la tarjeta."}</p>
          </div>
        ) : (
          <p className="ff-hint">Se redifiere el saldo de la tarjeta ({fm(card.debt)}).</p>
        )}
        {!ids.length && (
          <div className="ff-grid2">
            <Field id="ff-rd-amount" label="Valor (opcional)" extra="Por defecto, todo lo que debes.">
              <MoneyInput id="ff-rd-amount" cents={cents} prefix={cents ? card.currency : "$"} value={amount ?? undefined} onChange={(v) => setAmount(num(v))} />
            </Field>
            <Field id="ff-rd-prev" label="Cuotas que te faltaban (opcional)" extra="Para comparar con lo de antes.">
              <InputNumber id="ff-rd-prev" min={1} max={120} precision={0} value={previous ?? undefined} onChange={(v) => setPrevious(num(v))} style={{ width: "100%" }} />
            </Field>
          </div>
        )}
        <div className="ff-grid2">
          <Field id="ff-rd-date" label="Fecha">
            <DatePicker id="ff-rd-date" value={dayjs(date)} onChange={(x) => x && setDate(x.format("YYYY-MM-DD"))} format="D MMM YYYY" allowClear={false} style={{ width: "100%" }} />
          </Field>
          <Field id="ff-rd-inst" label="Cuotas nuevas">
            <InputNumber id="ff-rd-inst" min={1} max={120} precision={0} value={installments ?? undefined} onChange={(v) => setInstallments(num(v))} style={{ width: "100%" }} />
          </Field>
        </div>
        <Select
          aria-label="Cómo se paga"
          value={system}
          onChange={(v: "GERMAN" | "FRENCH") => setSystem(v)}
          options={[
            { value: "GERMAN", label: "Capital fijo (lo usual en tarjetas)" },
            { value: "FRENCH", label: "Cuota fija" },
          ]}
        />
        <Checkbox checked={hasInterest} onChange={(e) => setHasInterest(e.target.checked)}>
          Con intereses
        </Checkbox>
        {hasInterest && (
          <>
            <Checkbox checked={ownRate} onChange={(e) => setOwnRate(e.target.checked)}>
              El banco me da otra tasa para el rediferido
            </Checkbox>
            {ownRate ? (
              <RateInput
                percent={rate.percent}
                kind={rate.kind}
                compoundingPerYear={rate.compounding}
                timing={rate.timing}
                onChange={(p) =>
                  setRate((r) => ({
                    percent: p.ratePercent !== undefined ? p.ratePercent : r.percent,
                    kind: p.rateKind ?? r.kind,
                    compounding: p.compoundingPerYear !== undefined ? p.compoundingPerYear : r.compounding,
                    timing: p.rateTiming ?? r.timing,
                  }))
                }
              />
            ) : (
              <p className="ff-hint">{card.profile?.rate ? `Con la tasa de la tarjeta (${card.profile.rate.labels.em}).` : "La tarjeta no tiene tasa: escríbela o el cálculo va sin intereses (estimado)."}</p>
            )}
          </>
        )}

        <div className="ff-preview" aria-live="polite">
          {!payload ? (
            <span className="ff-hint">{card.debt <= 0 && !ids.length ? "La tarjeta no tiene saldo para rediferir." : "Escribe en cuántas cuotas."}</span>
          ) : live.error ? (
            <span className="ff-error">{live.error}</span>
          ) : !pv ? (
            <span className="ff-hint">Calculando…</span>
          ) : (
            <div className="ff-form-stack">
              <div className="ff-compare__swipe">
                <table className="ff-compare__table">
                  <caption className="ff-sr">Antes y después de rediferir</caption>
                  <thead>
                    <tr>
                      <th />
                      <th>Antes</th>
                      <th>Después</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">Primera cuota</th>
                      <td>{pv.before ? fm(pv.before.firstPayment) : "—"}</td>
                      <td>{fm(pv.after.firstPayment)}</td>
                    </tr>
                    <tr>
                      <th scope="row">Intereses que faltan</th>
                      <td>{pv.before ? fm(pv.before.remainingInterest) : "—"}</td>
                      <td>{fm(pv.after.remainingInterest)}</td>
                    </tr>
                    <tr>
                      <th scope="row">Pagas en total</th>
                      <td>{pv.before ? fm(pv.before.remainingTotal) : "—"}</td>
                      <td>{fm(pv.after.remainingTotal)}</td>
                    </tr>
                    <tr>
                      <th scope="row">Terminas</th>
                      <td>{pv.before?.endDate ? fullDate(pv.before.endDate) : "—"}</td>
                      <td>{pv.after.endDate ? fullDate(pv.after.endDate) : "—"}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              {diff && (
                <p className={`ff-note ${diff.interest > 0 ? "ff-note--warning" : "ff-note--info"}`}>
                  {diff.firstPayment < 0 ? `La cuota baja ${fm(-diff.firstPayment)}` : diff.firstPayment > 0 ? `La cuota sube ${fm(diff.firstPayment)}` : "La cuota queda igual"}
                  {diff.interest > 0 ? `, pero pagas ${fm(diff.interest)} más de intereses.` : diff.interest < 0 ? ` y pagas ${fm(-diff.interest)} menos de intereses.` : ", con los mismos intereses."}
                </p>
              )}
              {pv.switchesToDetailed && <p className="ff-note">La tarjeta pasa a llevarse con compras a cuotas (detallada).</p>}
              {[...pv.notes, ...pv.schedule.messages.map((m) => m.text), ...pv.schedule.assumptions].map((t) => (
                <p key={t} className="ff-note">
                  {t}
                </p>
              ))}
            </div>
          )}
        </div>
        {error && (
          <p className="ff-note ff-note--error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
