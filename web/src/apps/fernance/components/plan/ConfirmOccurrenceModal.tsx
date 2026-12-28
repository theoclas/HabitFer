import { App, Button, DatePicker, Modal } from "antd";
import dayjs from "dayjs";
import { useEffect, useState } from "react";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { confirmRecurring, fetchRecurringMatches, linkRecurring, skipRecurring } from "../../api";
import { currencyHasCents, formatMoneyIn, fullDate } from "../../money";
import type { Recurring, RecurringTxMatch } from "../../types";
import { Field } from "../credit/Field";
import { MoneyInput } from "../MoneyInput";

export type ConfirmTarget = { recurring: Recurring; dueDate: string; date: string };

type Props = {
  target: ConfirmTarget | null;
  onClose: () => void;
  onDone: () => void;
};

/**
 * Confirmar una vez de un fijo: ahí sí se anota el movimiento real (uno solo, aunque se toque dos veces). Si el valor
 * cambió (un fijo estimado), se escribe el real. También se puede saltar esa vez. Si ya se anotó un gasto parecido a
 * mano, se ofrece usar ese en lugar de anotar otro.
 */
export function ConfirmOccurrenceModal({ target, onClose, onDone }: Props) {
  const { message } = App.useApp();
  const today = todayKey();
  const r = target?.recurring ?? null;
  const [amount, setAmount] = useState<number | null>(null);
  const [toAmount, setToAmount] = useState<number | null>(null);
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState<"confirm" | "skip" | "link" | null>(null);
  const [matches, setMatches] = useState<RecurringTxMatch[]>([]);

  useEffect(() => {
    if (!target) return;
    setAmount(target.recurring.amount);
    setToAmount(null);
    setDate(target.date <= today ? target.date : today);
  }, [target, today]);

  useEffect(() => {
    setMatches([]);
    if (!target || target.recurring.type === "TRANSFER") return undefined;
    const ctrl = new AbortController();
    fetchRecurringMatches(target.recurring.id, target.dueDate, ctrl.signal)
      .then(setMatches)
      .catch(() => {
        /* sin esa ayuda, se confirma como siempre */
      });
    return () => ctrl.abort();
  }, [target]);

  if (!r || !target) return <Modal open={false} />;
  const cross = r.type === "TRANSFER" && r.toCurrency && r.toCurrency !== r.currency;
  const cents = currencyHasCents(r.currency);
  const canConfirm = Boolean(amount && amount >= 1 && (!cross || (toAmount && toAmount >= 1)));

  const confirm = async () => {
    if (!canConfirm || !amount) return;
    setBusy("confirm");
    try {
      const res = await confirmRecurring(r.id, {
        dueDate: target.dueDate,
        amount,
        date,
        ...(cross && toAmount ? { toAmount } : {}),
      });
      if (res.alreadyConfirmed) message.info("Ya estaba confirmado: no se anotó dos veces.");
      else message.success(`Anotado: ${r.name} por ${formatMoneyIn(amount, r.currency)}`);
      onDone();
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo confirmar"));
    } finally {
      setBusy(null);
    }
  };

  const link = async (m: RecurringTxMatch) => {
    setBusy("link");
    try {
      const res = await linkRecurring(r.id, target.dueDate, m.id);
      if (res.alreadyConfirmed) message.info("Ya estaba confirmado.");
      else message.success(`«${r.name}» quedó con lo que ya habías anotado`);
      onDone();
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo marcar"));
    } finally {
      setBusy(null);
    }
  };

  const skip = async () => {
    setBusy("skip");
    try {
      await skipRecurring(r.id, target.dueDate);
      message.success("Saltado: esa vez ya no cuenta");
      onDone();
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo saltar"));
    } finally {
      setBusy(null);
    }
  };

  const verb = r.type === "INCOME" ? "¿Te llegó" : r.type === "TRANSFER" ? "¿Hiciste" : "¿Pagaste";
  return (
    <Modal
      open
      title={`${verb} «${r.name}»?`}
      okText="Sí, anotarlo"
      cancelText="Cancelar"
      okButtonProps={{ disabled: !canConfirm, loading: busy === "confirm" }}
      onOk={() => void confirm()}
      onCancel={onClose}
      footer={(_, { OkBtn, CancelBtn }) => (
        <div className="ff-actions" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="ff-linkbtn" onClick={() => void skip()} disabled={busy !== null}>
            Esta vez no (saltar)
          </button>
          <CancelBtn />
          <OkBtn />
        </div>
      )}
    >
      <div className="ff-form-stack">
        <p className="ff-hint">
          Le tocaba el {fullDate(target.dueDate)}
          {target.date !== target.dueDate ? ` (se corre al ${fullDate(target.date)} por el fin de semana)` : ""}. Al confirmarlo se anota un solo
          movimiento {r.type === "TRANSFER" ? `de ${r.accountName} a ${r.toAccountName ?? "la otra cuenta"}` : `en ${r.accountName}`}.
        </p>
        {matches.length > 0 && (
          <section className="ff-note ff-note--info ff-matches" aria-label="Ya anotado">
            <span>¿Ya lo anotaste? Si es uno de estos, úsalo para no contarlo dos veces:</span>
            <ul>
              {matches.map((m) => (
                <li key={m.id}>
                  <span>
                    <strong>{formatMoneyIn(m.amount, m.currency)}</strong> · {m.title} · {fullDate(m.date)}, {m.accountName}
                  </span>
                  <Button size="small" disabled={busy !== null} onClick={() => void link(m)}>
                    Es este
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <Field id="ff-conf-amount" label={r.estimated ? "Valor real (el anotado era un estimado)" : "Valor"}>
          <MoneyInput
            id="ff-conf-amount"
            cents={cents}
            prefix={cents ? r.currency : "$"}
            value={amount ?? undefined}
            onChange={(v) => setAmount(v === null || v === undefined ? null : Number(v))}
          />
        </Field>
        {cross && r.toCurrency && (
          <Field id="ff-conf-to" label={`Llegaron (${r.toCurrency})`} extra="Las cuentas tienen monedas distintas: escribe lo que llegó, tal como lo dice el banco.">
            <MoneyInput
              id="ff-conf-to"
              cents={currencyHasCents(r.toCurrency)}
              prefix={r.toCurrency === "COP" ? "$" : r.toCurrency}
              value={toAmount ?? undefined}
              onChange={(v) => setToAmount(v === null || v === undefined ? null : Number(v))}
            />
          </Field>
        )}
        <Field id="ff-conf-date" label="Fecha del movimiento">
          <DatePicker
            id="ff-conf-date"
            value={dayjs(date)}
            onChange={(d) => d && setDate(d.format("YYYY-MM-DD"))}
            format="D MMM YYYY"
            allowClear={false}
            disabledDate={(d) => d.isAfter(dayjs(today), "day")}
            style={{ width: "100%" }}
          />
        </Field>
      </div>
    </Modal>
  );
}
