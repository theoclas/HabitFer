import { EditOutlined, PlusOutlined, UndoOutlined } from "@ant-design/icons";
import { App, Button, DatePicker, Input, Modal, Select, Skeleton } from "antd";
import dayjs from "dayjs";
import { useEffect, useState } from "react";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { fetchCreditPayments, reverseCreditPayment, updateCreditPayment } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { paymentParts, paymentTitle } from "../../credit-payments";
import { formatMoney, fullDate } from "../../money";
import { ALLOCATION_PART_LABELS, type Credit, type CreditPaymentHistory } from "../../types";
import { FfHelp } from "../FfHelp";
import { Money } from "../Money";
import { Field } from "./Field";

type HistoryPayment = CreditPaymentHistory["payments"][number];

type Props = {
  credit: Credit;
  /** Se puede registrar un pago (crédito activo con cuotas por pagar). */
  canPay: boolean;
  onPay: () => void;
  onChanged: (credit: Credit) => void;
};

/** Los pagos de verdad del crédito: lo mínimo para quedar al día, lo pagado y el historial, con corregir y reversar. */
export function CreditPaymentsPanel({ credit, canPay, onPay, onChanged }: Props) {
  const { accounts } = useFinanceContext();
  const [data, setData] = useState<CreditPaymentHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<HistoryPayment | null>(null);
  const [reversing, setReversing] = useState<HistoryPayment | null>(null);
  const today = todayKey();

  // Se vuelve a pedir cada vez que el crédito cambia (un pago, una corrección, condiciones nuevas…).
  useEffect(() => {
    let alive = true;
    setError(null);
    fetchCreditPayments(credit.id)
      .then((d) => alive && setData(d))
      .catch((err: unknown) => alive && setError(apiErrorMessage(err, "No se pudieron cargar los pagos.")));
    return () => {
      alive = false;
    };
  }, [credit]);

  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? (id === credit.accountId ? credit.account.name : "Otra cuenta");

  if (error)
    return (
      <p className="ff-note ff-note--error" role="alert">
        {error}
      </p>
    );
  if (!data) return <Skeleton active paragraph={{ rows: 5 }} />;
  const s = data.summary;
  const active = data.payments.filter((p) => p.status === "ACTIVE");

  return (
    <div className="ff-payhist">
      <dl className="ff-kv">
        <div>
          <dt className="ff-help-label">
            {s.overdueCount > 0 ? "Para ponerte al día" : "Lo de este periodo"} <FfHelp term="minimo" />
          </dt>
          <dd>{s.minimumDue > 0 ? formatMoney(s.minimumDue) : "Nada por pagar"}</dd>
          {s.minimumDue > 0 && (
            <span className="ff-kv__sub">
              {s.overdueCount > 0
                ? `${s.overdueCount === 1 ? "1 cuota vencida" : `${s.overdueCount} cuotas vencidas`}${s.nextDueDate ? ` y la del ${fullDate(s.nextDueDate)}` : ""}`
                : s.nextDueDate
                  ? `Cuota que vence el ${fullDate(s.nextDueDate)}`
                  : null}
            </span>
          )}
        </div>
        {s.minimumPayment !== null && (
          <div>
            <dt className="ff-help-label">
              Pago mínimo del banco <FfHelp term="pagoMinimo" />
            </dt>
            <dd>{formatMoney(s.minimumPayment)}</dd>
          </div>
        )}
        {s.plannedPayment !== null && (
          <div>
            <dt>Lo que planeas pagar</dt>
            <dd>{formatMoney(s.plannedPayment)}</dd>
            <span className="ff-kv__sub">Voluntario: si un mes pagas solo la cuota, nada queda vencido.</span>
          </div>
        )}
        <div>
          <dt>Pagado este mes</dt>
          <dd>{formatMoney(s.paidThisMonth)}</dd>
        </div>
        <div>
          <dt className="ff-help-label">
            Abonado a capital <FfHelp term="abono" />
          </dt>
          <dd>{formatMoney(s.extraPrincipalTotal)}</dd>
          <span className="ff-kv__sub">Por fuera de las cuotas</span>
        </div>
      </dl>

      {canPay && (
        <div className="ff-actions">
          <Button type="primary" icon={<PlusOutlined />} onClick={onPay}>
            Registrar pago
          </Button>
        </div>
      )}

      <h3 className="ff-section-title">Historial de pagos</h3>
      {data.payments.length === 0 ? (
        <p className="ff-hint">
          Todavía no hay pagos registrados con «Registrar pago».{data.legacy.length > 0 ? " Abajo están las cuotas que marcaste pagadas antes." : ""}
        </p>
      ) : (
        <ul className="ff-payhist__list">
          {data.payments.map((p) => {
            const reversed = p.status === "REVERSED";
            const t = p.totals;
            const parts = paymentParts(t, p.kind);
            const byInstallment = p.allocations.filter((a) => a.part !== "WAIVED" || a.amount > 0);
            return (
              <li key={p.id} className={`ff-payhist__item${reversed ? " is-reversed" : ""}`}>
                <div className="ff-payhist__head">
                  <span className="ff-row__main">
                    <span className="ff-row__title">
                      {paymentTitle(p)} · <Money value={p.amount} cents />
                    </span>
                    <span className="ff-row__meta">
                      {reversed ? <span className="ff-chip">Reversado</span> : null}
                      {fullDate(p.date)} · desde {accountName(p.accountId)}
                      {p.extraAmount > 0 && p.extraStrategy ? ` · ${p.extraStrategy === "REDUCE_TERM" ? "reduce el plazo" : "reduce la cuota"}` : ""}
                    </span>
                  </span>
                  {!reversed && (
                    <span className="ff-payhist__actions">
                      <Button size="small" icon={<EditOutlined />} onClick={() => setEditing(p)}>
                        Corregir
                      </Button>
                      {p.canReverse && (
                        <Button size="small" icon={<UndoOutlined />} onClick={() => setReversing(p)}>
                          Reversar
                        </Button>
                      )}
                    </span>
                  )}
                </div>
                {parts.length > 0 && (
                  <span className="ff-row__meta ff-inst__parts">
                    {parts.map((r) => (
                      <span key={r.key}>
                        {r.swatch && <i className={`ff-swatch ff-swatch--${r.swatch}`} aria-hidden="true" />} {r.label} {formatMoney(r.value)}
                      </span>
                    ))}
                    {t.waived > 0 && <span>No cobrado {formatMoney(t.waived)}</span>}
                  </span>
                )}
                {p.note && <span className="ff-row__meta">«{p.note}»</span>}
                {reversed && (
                  <span className="ff-row__meta">
                    Reversado{p.reversedAt ? ` el ${fullDate(dayjs(p.reversedAt).format("YYYY-MM-DD"))}` : ""}
                    {p.reversalReason ? `: ${p.reversalReason}` : ""}. No cuenta en saldos ni en la deuda.
                  </span>
                )}
                {byInstallment.length > 0 && (
                  <details className="ff-payhist__detail">
                    <summary>Ver el reparto</summary>
                    <ul>
                      {byInstallment.map((a, k) => (
                        <li key={`${a.installmentId ?? "x"}-${a.part}-${k}`}>
                          {a.installmentId ? `Cuota${a.seq ? ` ${a.seq}` : ""}${a.dueDate ? ` del ${fullDate(a.dueDate)}` : ""}` : a.part === "OTHER" || a.part === "WAIVED" ? "Aparte" : "Abono"} ·{" "}
                          {ALLOCATION_PART_LABELS[a.part]} {formatMoney(a.amount)}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {active.length > 1 && <p className="ff-hint">Solo se reversa el último pago: así las cuotas vuelven exactamente a como estaban.</p>}

      {data.legacy.length > 0 && (
        <details className="ff-replaced">
          <summary>{data.legacy.length === 1 ? "1 cuota pagada con «Pagar» (antes)" : `${data.legacy.length} cuotas pagadas con «Pagar» (antes)`}</summary>
          <p className="ff-hint">Se marcaron pagadas antes de los pagos con reparto. Siguen contando igual en tus saldos.</p>
          <ul>
            {data.legacy.map((i) => (
              <li key={i.installmentId}>
                Cuota{i.seq ? ` ${i.seq}` : ""} del {fullDate(i.dueDate)} · {formatMoney(i.amount)}
                {i.date ? ` · pagada el ${fullDate(i.date)}` : ""} · desde {accountName(i.accountId)}
              </li>
            ))}
          </ul>
        </details>
      )}

      <EditPaymentModal payment={editing} today={today} from={editing?.dateFrom ?? credit.terms?.paymentsFrom ?? credit.terms?.effectiveFrom ?? null} creditAccount={credit.account} onClose={() => setEditing(null)} onDone={onChanged} />
      <ReversePaymentModal payment={reversing} accountName={reversing ? accountName(reversing.accountId) : ""} onClose={() => setReversing(null)} onDone={onChanged} />
    </div>
  );
}

function EditPaymentModal({
  payment,
  today,
  from,
  creditAccount,
  onClose,
  onDone,
}: {
  payment: HistoryPayment | null;
  today: string;
  from: string | null;
  creditAccount: Credit["account"];
  onClose: () => void;
  onDone: (credit: Credit) => void;
}) {
  const { message } = App.useApp();
  const { accounts, bumpData } = useFinanceContext();
  const [accountId, setAccountId] = useState("");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!payment) return;
    setAccountId(payment.accountId);
    setDate(payment.date);
    setNote(payment.note ?? "");
  }, [payment]);

  const options = accounts.map((a) => ({ value: a.id, label: a.name }));
  if (payment && !accounts.some((a) => a.id === payment.accountId))
    options.unshift({ value: payment.accountId, label: payment.accountId === creditAccount.id ? `${creditAccount.name} (archivada)` : "Cuenta archivada" });

  const save = async () => {
    if (!payment) return;
    const patch: { accountId?: string; date?: string; note?: string } = {};
    if (accountId !== payment.accountId) patch.accountId = accountId;
    if (date !== payment.date) patch.date = date;
    if (note.trim() !== (payment.note ?? "")) patch.note = note.trim();
    if (!Object.keys(patch).length) {
      onClose();
      return;
    }
    setSaving(true);
    try {
      const r = await updateCreditPayment(payment.id, patch);
      message.success("Pago corregido");
      bumpData();
      onDone(r.credit);
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo corregir el pago"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={Boolean(payment)} title="Corregir el pago" okText="Guardar" cancelText="Cancelar" confirmLoading={saving} onOk={() => void save()} onCancel={onClose} destroyOnHidden>
      {payment && (
        <div className="ff-form-stack">
          <p className="ff-hint">
            {paymentTitle(payment)} de {formatMoney(payment.amount)}. El valor y el reparto no se cambian aquí: si el valor está mal, reversa el pago y regístralo de nuevo.
          </p>
          <Field id="edit-pay-account" label="Salió de la cuenta">
            <Select id="edit-pay-account" value={accountId} onChange={setAccountId} options={options} />
          </Field>
          <Field
            id="edit-pay-date"
            label="Día en que pagaste"
            extra={payment.canEditDate ? undefined : "Este pago tiene un abono que cambió la tabla desde ese día: para cambiar el día, reversa el pago y regístralo de nuevo."}
          >
            <DatePicker
              id="edit-pay-date"
              format="D MMM YYYY"
              allowClear={false}
              style={{ width: "100%" }}
              disabled={!payment.canEditDate}
              value={dayjs(date)}
              disabledDate={(d) => {
                const k = d.format("YYYY-MM-DD");
                return k > today || Boolean(from && k < from);
              }}
              onChange={(d) => d && setDate(d.format("YYYY-MM-DD"))}
            />
          </Field>
          <Field id="edit-pay-note" label="Nota">
            <Input id="edit-pay-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
      )}
    </Modal>
  );
}

function ReversePaymentModal({
  payment,
  accountName,
  onClose,
  onDone,
}: {
  payment: HistoryPayment | null;
  accountName: string;
  onClose: () => void;
  onDone: (credit: Credit) => void;
}) {
  const { message } = App.useApp();
  const { bumpData } = useFinanceContext();
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (payment) setReason("");
  }, [payment]);

  const reverse = async () => {
    if (!payment) return;
    setSaving(true);
    try {
      const r = await reverseCreditPayment(payment.id, reason.trim() || undefined);
      message.success(`Pago reversado: ${formatMoney(payment.amount)} vuelven a ${accountName}.`);
      bumpData();
      onDone(r.credit);
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo reversar el pago"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={Boolean(payment)}
      title="¿Reversar este pago?"
      okText="Reversar pago"
      okButtonProps={{ danger: true }}
      cancelText="Volver"
      confirmLoading={saving}
      onOk={() => void reverse()}
      onCancel={onClose}
      destroyOnHidden
    >
      {payment && (
        <div className="ff-form-stack">
          <p>
            {paymentTitle(payment)} de {formatMoney(payment.amount)} del {fullDate(payment.date)}. {formatMoney(payment.amount)} vuelven a {accountName}
            {payment.extraAmount > 0 ? " y las cuotas vuelven a las de antes del abono" : " y las cuotas que pagó vuelven a quedar por pagar"}. El pago queda en el historial como
            reversado. <FfHelp term="reversar" />
          </p>
          <Field id="reverse-reason" label="¿Por qué? (opcional)">
            <Input id="reverse-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Ej.: lo anoté dos veces" />
          </Field>
        </div>
      )}
    </Modal>
  );
}
