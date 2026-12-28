import { App, Checkbox, DatePicker, Input, InputNumber, Modal, Segmented, Select } from "antd";
import dayjs from "dayjs";
import { useEffect, useMemo, useRef, useState } from "react";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { createCardPurchase, previewCardPurchase, updateCardPurchase } from "../../api";
import { keyFor } from "../../credit-payments";
import { currencyHasCents, formatMoneyIn, fullDate } from "../../money";
import type { CardDetail, CardPurchase, CardPurchaseLedger, CardPurchasePayload, CardRateSource, RateKind, RateTiming } from "../../types";
import { CategoryChips } from "../CategoryPicker";
import { Field } from "../credit/Field";
import { RateInput } from "../credit/RateInput";
import { useLiveApi } from "../credit/useLiveApi";
import { MoneyInput } from "../MoneyInput";

export type PurchaseIntent = { purchase?: CardPurchase | null; linkExpenseId?: string | null };

type Draft = {
  ledger: CardPurchaseLedger;
  transactionId: string | null;
  kind: "PURCHASE" | "CASH_ADVANCE";
  description: string;
  date: string;
  amount: number | null;
  installments: number | null;
  system: "GERMAN" | "FRENCH";
  hasInterest: boolean;
  ownRate: boolean;
  ratePercent: number | null;
  rateKind: RateKind;
  compoundingPerYear: number | null;
  rateTiming: RateTiming;
  rateSource: CardRateSource;
  /** Al editar: si no se tocó la tasa, la compra conserva la suya (aunque la de la tarjeta haya cambiado). */
  rateTouched: boolean;
  paidInstallmentsDeclared: number | null;
  balanceDeclared: number | null;
  balanceDate: string | null;
  firstDueDate: string | null;
  foreign: boolean;
  originalAmount: number | null;
  originalCurrency: "USD" | "EUR";
  categoryId: string | null;
  note: string;
};

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

function initial(card: CardDetail, intent: PurchaseIntent): Draft {
  const p = intent.purchase ?? null;
  const exp = intent.linkExpenseId ? card.unlinkedExpenses.find((e) => e.id === intent.linkExpenseId) : undefined;
  const inst = p?.installments ?? card.profile?.defaultInstallments ?? 1;
  return {
    ledger: p?.ledger ?? (exp ? "LINKED" : "NEW_MOVEMENT"),
    transactionId: p?.transactionId ?? exp?.id ?? null,
    kind: p?.kind === "CASH_ADVANCE" ? "CASH_ADVANCE" : "PURCHASE",
    description: p?.description ?? exp?.merchant ?? exp?.note ?? "",
    date: p?.date ?? exp?.date ?? todayKey(),
    amount: p?.amount ?? exp?.amount ?? null,
    installments: inst,
    system: p?.system ?? "GERMAN",
    hasInterest: p ? p.hasInterest : inst > 1,
    ownRate: Boolean(p?.rate),
    ratePercent: p?.rate?.percent ?? null,
    rateKind: p?.rate?.kind ?? "EM",
    compoundingPerYear: null,
    rateTiming: "VENCIDA",
    rateSource: p?.rateSource === "USER_ESTIMATE" ? "USER_ESTIMATE" : "CONTRACT",
    rateTouched: false,
    paidInstallmentsDeclared: p?.paidInstallmentsDeclared ?? null,
    balanceDeclared: p?.balanceDeclared ?? null,
    balanceDate: p?.balanceDate ?? null,
    firstDueDate: p?.firstDueDate ?? null,
    foreign: Boolean(p?.originalAmount),
    originalAmount: p?.originalAmount ?? null,
    originalCurrency: p?.originalCurrency === "EUR" ? "EUR" : "USD",
    categoryId: null,
    note: p?.note ?? "",
  };
}

function toPayload(d: Draft): CardPurchasePayload {
  return {
    kind: d.kind,
    description: d.description.trim(),
    date: d.date,
    ...(d.amount !== null ? { amount: d.amount } : {}),
    installments: d.installments ?? 1,
    system: d.system,
    hasInterest: d.hasInterest,
    rate:
      d.hasInterest && d.ownRate && d.ratePercent && d.ratePercent > 0
        ? { percent: d.ratePercent, kind: d.rateKind, ...(d.rateKind === "NOMINAL" ? { compoundingPerYear: d.compoundingPerYear ?? 12, timing: d.rateTiming } : {}) }
        : null,
    ...(d.hasInterest && d.ownRate ? { rateSource: d.rateSource } : {}),
    paidInstallmentsDeclared: d.ledger === "IN_BALANCE" ? d.paidInstallmentsDeclared : null,
    balanceDeclared: d.ledger === "IN_BALANCE" ? d.balanceDeclared : null,
    balanceDate: d.ledger === "IN_BALANCE" && d.balanceDeclared !== null ? (d.balanceDate ?? todayKey()) : null,
    firstDueDate: d.firstDueDate,
    originalAmount: d.foreign ? d.originalAmount : null,
    originalCurrency: d.foreign && d.originalAmount ? d.originalCurrency : null,
    note: d.note.trim(),
  };
}

/**
 * Una compra a cuotas en la tarjeta: una nueva (se anota el gasto), un gasto ya anotado que se detalla, o una compra
 * vieja que ya está en el saldo. Antes de guardar muestra sus cuotas, calculadas por la API.
 */
export function PurchaseModal({
  card,
  intent,
  onClose,
  onSaved,
}: {
  card: CardDetail;
  intent: PurchaseIntent | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { message } = App.useApp();
  const open = intent !== null;
  const editing = intent?.purchase ?? null;
  const locked = Boolean(editing && editing.status !== "ACTIVE");
  const redeferred = editing?.kind === "REDEFERRED";
  const [d, setD] = useState<Draft>(() => initial(card, intent ?? {}));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cents = currencyHasCents(card.currency);
  const prefix = cents ? card.currency : "$";
  const fm = (v: number | string) => formatMoneyIn(v, card.currency);

  useEffect(() => {
    if (intent) {
      setD(initial(card, intent));
      setError(null);
    }
    // Solo al abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent]);

  const last = useRef<{ body: string; key: string } | null>(null);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const linked = d.ledger === "LINKED" ? card.unlinkedExpenses.find((e) => e.id === d.transactionId) : undefined;

  const problem = !d.description.trim()
    ? "Escribe qué compraste."
    : d.ledger === "LINKED" && !d.transactionId && !editing
      ? "Elige el gasto que vas a detallar."
      : d.amount === null || d.amount <= 0
        ? "Escribe el valor de la compra."
        : !d.installments || d.installments < 1
          ? "Escribe en cuántas cuotas."
          : d.ledger === "IN_BALANCE" && d.paidInstallmentsDeclared !== null && d.paidInstallmentsDeclared >= (d.installments ?? 1)
            ? "Las cuotas pagadas deben ser menos que el total."
            : null;

  const previewPayload = useMemo(() => (open && !problem && !locked ? { ...toPayload(d), accountId: card.id } : null), [open, problem, locked, d, card.id]);
  const live = useLiveApi(previewPayload, (p) => previewCardPurchase(p), 450);
  const pv = live.data;

  const save = async () => {
    if (problem && !locked) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (editing) {
        const body: Partial<CardPurchasePayload> = locked ? { description: d.description.trim(), note: d.note.trim() } : toPayload(d);
        if (redeferred) {
          delete body.amount;
          delete body.date;
        }
        if (!d.rateTouched) {
          delete body.rate;
          delete body.rateSource;
        }
        await updateCardPurchase(editing.id, body);
        message.success("Compra actualizada");
      } else {
        const body = {
          ...toPayload(d),
          ledger: d.ledger,
          ...(d.ledger === "LINKED" ? { transactionId: d.transactionId ?? undefined } : {}),
          ...(d.ledger === "NEW_MOVEMENT" ? { categoryId: d.categoryId } : {}),
        };
        // La misma compra enviada dos veces lleva la misma clave: se guarda una sola vez.
        last.current = keyFor(last.current, { card: card.id, ...body });
        await createCardPurchase(card.id, { ...body, idempotencyKey: last.current.key });
        last.current = null;
        message.success(d.ledger === "NEW_MOVEMENT" ? "Compra anotada: también quedó el gasto en la tarjeta" : "Compra detallada");
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudo guardar la compra"));
    } finally {
      setSaving(false);
    }
  };

  const rateHint = card.profile?.rate
    ? `Si no escribes otra, usa la de la tarjeta (${card.profile.rate.labels.em}).`
    : "La tarjeta no tiene tasa: escribe la de esta compra o las cuotas van sin intereses (y se marca).";

  return (
    <Modal
      open={open}
      title={editing ? "Editar compra" : "Compra a cuotas"}
      okText="Guardar"
      cancelText="Cancelar"
      confirmLoading={saving}
      onOk={() => void save()}
      onCancel={onClose}
      destroyOnHidden
      width={640}
    >
      <div className="ff-form-stack">
        {!editing && (
          <div className="ff-field">
            <span className="ff-field__label">¿Qué es?</span>
            <Segmented
              block
              value={d.ledger}
              onChange={(v) => {
                const ledger = v as CardPurchaseLedger;
                const first = ledger === "LINKED" ? card.unlinkedExpenses[0] : undefined;
                set({
                  ledger,
                  ...(first ? { transactionId: first.id, amount: first.amount, date: first.date, description: d.description || first.merchant || first.note || "" } : {}),
                  ...(ledger !== "LINKED" ? { transactionId: null } : {}),
                });
              }}
              options={[
                { value: "NEW_MOVEMENT", label: "Compra nueva" },
                { value: "LINKED", label: "Un gasto ya anotado", disabled: card.unlinkedExpenses.length === 0 },
                { value: "IN_BALANCE", label: "Compra vieja" },
              ]}
            />
            <p className="ff-field__extra">
              {d.ledger === "NEW_MOVEMENT"
                ? "Se anota el gasto en la tarjeta (sube lo que debes) y se guardan sus cuotas."
                : d.ledger === "LINKED"
                  ? "El gasto ya está anotado: solo se le agregan las cuotas. No se cuenta dos veces."
                  : "Una compra de antes que ya está en el saldo de la tarjeta: no se anota ningún gasto, solo sus cuotas."}
            </p>
          </div>
        )}
        {locked && <p className="ff-note ff-note--info">Esta compra ya se rediferió o se anuló: solo se le cambian la descripción y la nota.</p>}

        {d.ledger === "LINKED" && !editing && (
          <Field id="ff-pur-tx" label="El gasto que detallas">
            <Select
              id="ff-pur-tx"
              value={d.transactionId ?? undefined}
              onChange={(id: string) => {
                const e = card.unlinkedExpenses.find((x) => x.id === id);
                set({ transactionId: id, ...(e ? { amount: e.amount, date: e.date, description: d.description || e.merchant || e.note || "" } : {}) });
              }}
              options={card.unlinkedExpenses.map((e) => ({
                value: e.id,
                label: `${fullDate(e.date)} · ${e.merchant ?? e.note ?? e.categoryName ?? "Gasto"} · ${fm(e.amount)}`,
              }))}
              style={{ width: "100%" }}
            />
          </Field>
        )}

        <Segmented
          aria-label="Compra o avance"
          value={d.kind}
          disabled={locked || redeferred}
          onChange={(v) => set({ kind: v as "PURCHASE" | "CASH_ADVANCE" })}
          options={[
            { value: "PURCHASE", label: "Compra" },
            { value: "CASH_ADVANCE", label: "Avance en efectivo" },
          ]}
        />
        <Field id="ff-pur-desc" label="Qué compraste">
          <Input id="ff-pur-desc" value={d.description} onChange={(e) => set({ description: e.target.value })} maxLength={120} placeholder="Nevera, tiquetes, mercado…" />
        </Field>
        <div className="ff-grid2">
          <Field id="ff-pur-date" label="Fecha de la compra">
            <DatePicker
              id="ff-pur-date"
              value={dayjs(d.date)}
              disabled={locked || redeferred || Boolean(linked)}
              onChange={(x) => x && set({ date: x.format("YYYY-MM-DD") })}
              format="D MMM YYYY"
              allowClear={false}
              style={{ width: "100%" }}
            />
          </Field>
          <Field id="ff-pur-amount" label={`Valor${cents ? ` (${card.currency})` : ""}`} extra={linked ? "Sale del gasto; si cambió, corrígelo en el gasto." : undefined}>
            <MoneyInput
              id="ff-pur-amount"
              cents={cents}
              prefix={prefix}
              disabled={locked || redeferred || Boolean(linked)}
              value={d.amount ?? undefined}
              onChange={(v) => set({ amount: num(v) })}
            />
          </Field>
        </div>
        <div className="ff-grid2">
          <Field id="ff-pur-inst" label="Cuotas">
            <InputNumber
              id="ff-pur-inst"
              min={1}
              max={120}
              precision={0}
              disabled={locked}
              value={d.installments ?? undefined}
              onChange={(v) => {
                const n = num(v);
                set({ installments: n, ...(n !== null && d.installments === 1 && n > 1 && !editing ? { hasInterest: true } : {}) });
              }}
              style={{ width: "100%" }}
            />
          </Field>
          <Field id="ff-pur-system" label="Cómo se paga">
            <Select
              id="ff-pur-system"
              value={d.system}
              disabled={locked}
              onChange={(v: "GERMAN" | "FRENCH") => set({ system: v })}
              options={[
                { value: "GERMAN", label: "Capital fijo (lo usual en tarjetas)" },
                { value: "FRENCH", label: "Cuota fija" },
              ]}
              style={{ width: "100%" }}
            />
          </Field>
        </div>
        <Checkbox checked={d.hasInterest} disabled={locked} onChange={(e) => set({ hasInterest: e.target.checked, rateTouched: true })}>
          Tiene intereses (a una cuota casi nunca)
        </Checkbox>
        {d.hasInterest && !locked && (
          <>
            <Checkbox checked={d.ownRate} onChange={(e) => set({ ownRate: e.target.checked, rateTouched: true })}>
              Esta compra tiene otra tasa
            </Checkbox>
            {d.ownRate ? (
              <>
                <RateInput
                  percent={d.ratePercent}
                  kind={d.rateKind}
                  compoundingPerYear={d.compoundingPerYear}
                  timing={d.rateTiming}
                  onChange={(p) =>
                    set({
                      rateTouched: true,
                      ...(p.ratePercent !== undefined ? { ratePercent: p.ratePercent } : {}),
                      ...(p.rateKind ? { rateKind: p.rateKind } : {}),
                      ...(p.compoundingPerYear !== undefined ? { compoundingPerYear: p.compoundingPerYear } : {}),
                      ...(p.rateTiming ? { rateTiming: p.rateTiming } : {}),
                    })
                  }
                />
                <Segmented
                  block
                  aria-label="De dónde sale la tasa"
                  value={d.rateSource}
                  onChange={(v) => set({ rateSource: v as CardRateSource, rateTouched: true })}
                  options={[
                    { value: "CONTRACT", label: "Del extracto" },
                    { value: "USER_ESTIMATE", label: "La supongo yo" },
                  ]}
                />
              </>
            ) : (
              <p className="ff-hint">{rateHint}</p>
            )}
          </>
        )}

        {d.ledger === "IN_BALANCE" && !locked && (
          <div className="ff-grid2">
            <Field id="ff-pur-paid" label="Cuotas ya pagadas (opcional)">
              <InputNumber
                id="ff-pur-paid"
                min={0}
                max={119}
                precision={0}
                value={d.paidInstallmentsDeclared ?? undefined}
                onChange={(v) => set({ paidInstallmentsDeclared: num(v) })}
                style={{ width: "100%" }}
              />
            </Field>
            <Field id="ff-pur-bal" label="Capital que falta hoy (opcional)" extra="Si el extracto lo dice, cópialo: manda sobre lo calculado.">
              <MoneyInput id="ff-pur-bal" cents={cents} prefix={prefix} value={d.balanceDeclared ?? undefined} onChange={(v) => set({ balanceDeclared: num(v) })} />
            </Field>
          </div>
        )}

        {d.ledger === "NEW_MOVEMENT" && !editing && (
          <div className="ff-field">
            <span className="ff-field__label">Categoría del gasto (opcional)</span>
            <CategoryChips kind="EXPENSE" value={d.categoryId} onChange={(id) => set({ categoryId: id })} />
          </div>
        )}

        {!locked && (
          <Checkbox checked={d.foreign} onChange={(e) => set({ foreign: e.target.checked })}>
            Fue en otra moneda (dólares o euros)
          </Checkbox>
        )}
        {d.foreign && !locked && (
          <div className="ff-grid2">
            <Field id="ff-pur-orig" label="Valor original">
              <MoneyInput id="ff-pur-orig" cents prefix={d.originalCurrency} value={d.originalAmount ?? undefined} onChange={(v) => set({ originalAmount: num(v) })} />
            </Field>
            <Field id="ff-pur-cur" label="Moneda">
              <Segmented
                id="ff-pur-cur"
                block
                value={d.originalCurrency}
                onChange={(v) => set({ originalCurrency: v as "USD" | "EUR" })}
                options={[
                  { value: "USD", label: "Dólares" },
                  { value: "EUR", label: "Euros" },
                ]}
              />
            </Field>
          </div>
        )}
        <Input value={d.note} onChange={(e) => set({ note: e.target.value })} placeholder="Nota (opcional)" aria-label="Nota" maxLength={300} />

        {!locked && (
          <div className="ff-preview" aria-live="polite">
            {problem ? (
              <span className="ff-hint">{problem}</span>
            ) : live.error ? (
              <span className="ff-error">{live.error}</span>
            ) : !pv ? (
              <span className="ff-hint">Calculando las cuotas…</span>
            ) : pv.schedule ? (
              <PurchasePreview p={pv} fm={fm} />
            ) : (
              <span className="ff-hint">{pv.planError ?? "Faltan datos para calcular las cuotas."}</span>
            )}
          </div>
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

function PurchasePreview({ p, fm }: { p: CardPurchase; fm: (v: number | string) => string }) {
  const s = p.schedule;
  if (!s) return null;
  const rows = s.rows;
  const first = p.state?.next ?? rows[0];
  const last = rows[rows.length - 1];
  return (
    <div className="ff-form-stack">
      <p style={{ margin: 0 }}>
        {first ? (
          <>
            Próxima cuota: <b>{fm(first.payment)}</b> el {fullDate(first.due)}
            {last && last.seq !== first.seq ? `; la última, el ${fullDate(last.due)}` : ""}. Intereses en total: <b>{fm(s.totalInterest)}</b>.
          </>
        ) : (
          "Esta compra ya no tiene cuotas por pagar."
        )}
      </p>
      {s.rateUnknown && <p className="ff-note ff-note--warning">Sin tasa: las cuotas van sin intereses y es un estimado.</p>}
      {[...s.messages.map((m) => m.text), ...s.assumptions].map((t) => (
        <p key={t} className="ff-note">
          {t}
        </p>
      ))}
      {rows.length > 1 && (
        <div className="ff-mini">
          <table className="ff-mini__table">
            <caption className="ff-sr">Las cuotas de la compra</caption>
            <thead>
              <tr>
                <th>#</th>
                <th>Se paga</th>
                <th className="is-num">Capital</th>
                <th className="is-num">Intereses</th>
                <th className="is-num">Cuota</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 24).map((r) => (
                <tr key={r.seq}>
                  <td>{r.seq}</td>
                  <td>{fullDate(r.due)}</td>
                  <td className="is-num">{fm(r.principal)}</td>
                  <td className="is-num">{fm(r.interest)}</td>
                  <td className="is-num">{fm(r.payment)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 24 && <p className="ff-hint">Y {rows.length - 24} cuotas más.</p>}
        </div>
      )}
    </div>
  );
}
