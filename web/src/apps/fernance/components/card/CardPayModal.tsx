import { App, DatePicker, Modal, Select } from "antd";
import dayjs from "dayjs";
import { useEffect, useMemo, useState } from "react";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { currencyTitle, currencyWord } from "../../card-currencies";
import { useFinanceContext } from "../../context/FinanceContext";
import { currencyHasCents, formatMoneyIn } from "../../money";
import type { CardDetail } from "../../types";
import { Field } from "../credit/Field";
import { InPesos } from "../InPesos";
import { MoneyInput } from "../MoneyInput";
import { useCreateTransaction } from "../useCreateTransaction";

type Line = { on: boolean; amount: number | null; charged: number | null };

/** Lo más probable para pagar: lo que falta del extracto, lo que planeas o, si no, todo lo que debes. */
function suggested(c: CardDetail): number | null {
  const v = (c.next?.source === "STATEMENT" ? c.next.total : (c.next?.planned || c.next?.total)) ?? c.debt;
  return v > 0 ? v : null;
}

/** Pagar una tarjeta en dos monedas: los pesos, los dólares o los dos, desde una de tus cuentas. */
export function CardPayModal({
  card,
  currency,
  open,
  onClose,
  onDone,
}: {
  /** La tarjeta, con sus saldos en otras monedas. */
  card: CardDetail;
  /** La moneda que se está mirando: es la que abre escogida. */
  currency: string;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const { message } = App.useApp();
  const { accounts } = useFinanceContext();
  const create = useCreateTransaction();
  const [from, setFrom] = useState<string | null>(null);
  const [date, setDate] = useState(todayKey());
  const [lines, setLines] = useState<Record<string, Line>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const balances = useMemo(() => [card, ...(card.parts ?? [])], [card]);
  const cash = accounts.filter((a) => a.kind !== "CREDIT_CARD");
  const fromCur = cash.find((a) => a.id === from)?.currency ?? "COP";

  useEffect(() => {
    if (!open) return;
    setFrom(card.payFrom && !card.payFrom.archived ? card.payFrom.id : null);
    setDate(todayKey());
    setError(null);
    setLines(Object.fromEntries([card, ...(card.parts ?? [])].map((c) => [c.id, { on: c.currency === currency, amount: suggested(c), charged: null }])));
    // Solo al abrir: si la tarjeta se recarga después de guardar una parte, no se borra lo escrito.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const set = (id: string, patch: Partial<Line>) => setLines((l) => ({ ...l, [id]: { ...l[id], ...patch } }));
  const chosen = balances.filter((c) => lines[c.id]?.on);
  const problem = !chosen.length
    ? "Escoge qué vas a pagar."
    : !from
      ? "Escoge de qué cuenta sale la plata."
      : (chosen
          .map((c) => {
            const l = lines[c.id];
            if (!l.amount || l.amount <= 0) return `Escribe cuántos ${currencyWord(c.currency)} pagas.`;
            if (c.currency !== fromCur && (!l.charged || l.charged <= 0)) return `Escribe cuántos ${currencyWord(fromCur)} te cobró el banco por los ${currencyWord(c.currency)}.`;
            return null;
          })
          .find(Boolean) ?? null);

  const save = async () => {
    if (problem || !from) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    let saved = 0;
    try {
      for (const c of chosen) {
        const l = lines[c.id];
        const cross = c.currency !== fromCur;
        const item = await create({
          type: "TRANSFER",
          accountId: from,
          toAccountId: c.id,
          amount: cross ? (l.charged as number) : (l.amount as number),
          ...(cross ? { toAmount: l.amount as number } : {}),
          date,
          source: "MANUAL",
        });
        if (!item) continue;
        saved++;
        // Lo ya guardado se quita: si la otra parte falla, al reintentar no se repite.
        set(c.id, { on: false });
      }
      if (saved) {
        message.success(saved > 1 ? "Pagos anotados" : "Pago anotado");
        onDone();
        onClose();
      }
    } catch (err) {
      const text = apiErrorMessage(err, "No se pudo anotar el pago");
      setError(saved ? `Una parte ya quedó anotada. Lo que falta: ${text}` : text);
      if (saved) onDone();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} title={`Pagar ${card.name}`} okText="Anotar pago" cancelText="Cancelar" confirmLoading={saving} onOk={() => void save()} onCancel={onClose} destroyOnHidden>
      <div className="ff-form-stack">
        <div className="ff-field">
          <span className="ff-field__label">¿Qué pagas? Puedes escoger los dos.</span>
          <div className="ff-chips" role="group" aria-label="Qué pagas">
            {balances.map((c) => (
              <button key={c.id} type="button" className="ff-pick" aria-pressed={Boolean(lines[c.id]?.on)} onClick={() => set(c.id, { on: !lines[c.id]?.on })}>
                {currencyTitle(c.currency)} · debes {formatMoneyIn(c.debt, c.currency)}
              </button>
            ))}
          </div>
        </div>
        <Field id="ff-cardpay-from" label="Sale de">
          <Select
            id="ff-cardpay-from"
            value={from ?? undefined}
            onChange={(v: string) => setFrom(v)}
            options={cash.map((a) => ({ value: a.id, label: a.currency === "COP" ? a.name : `${a.name} (${a.currency})` }))}
            placeholder="Escoge la cuenta"
            style={{ width: "100%" }}
          />
        </Field>
        {chosen.map((c) => {
          const l = lines[c.id];
          const cross = c.currency !== fromCur;
          const w = currencyWord(c.currency);
          return (
            <div key={c.id} className={cross ? "ff-grid2" : undefined}>
              <Field id={`ff-cardpay-${c.currency}`} label={`${currencyTitle(c.currency)} que pagas`}>
                <MoneyInput
                  id={`ff-cardpay-${c.currency}`}
                  cents={currencyHasCents(c.currency)}
                  prefix={c.currency === "COP" ? "$" : c.currency}
                  value={l.amount ?? undefined}
                  onChange={(v) => set(c.id, { amount: v ? Number(v) : null })}
                />
              </Field>
              {cross && (
                <div className="ff-field">
                  <Field id={`ff-cardpay-${c.currency}-real`} label={`${currencyTitle(fromCur)} que te cobró el banco`}>
                    <MoneyInput
                      id={`ff-cardpay-${c.currency}-real`}
                      cents={currencyHasCents(fromCur)}
                      prefix={fromCur === "COP" ? "$" : fromCur}
                      value={l.charged ?? undefined}
                      onChange={(v) => set(c.id, { charged: v ? Number(v) : null })}
                    />
                  </Field>
                  {fromCur === "COP" && l.amount ? <InPesos amount={l.amount} currency={c.currency} /> : <span className="ff-hint">Lo que salió de tu cuenta por esos {w}.</span>}
                </div>
              )}
            </div>
          );
        })}
        <Field id="ff-cardpay-date" label="Fecha del pago">
          <DatePicker
            id="ff-cardpay-date"
            value={dayjs(date)}
            onChange={(d) => d && setDate(d.format("YYYY-MM-DD"))}
            format="D MMM YYYY"
            allowClear={false}
            disabledDate={(d) => d.isAfter(dayjs(todayKey()), "day")}
            style={{ width: "100%" }}
          />
        </Field>
        <p className="ff-hint">Se anota como plata que pasa de tu cuenta a la tarjeta: baja lo que debes y no cuenta como un gasto nuevo.</p>
        {error && (
          <p className="ff-note ff-note--error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
