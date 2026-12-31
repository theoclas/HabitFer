import { EditOutlined, PlusOutlined, UndoOutlined } from "@ant-design/icons";
import { App, Button, DatePicker, Input, Modal, Select, Skeleton } from "antd";
import dayjs from "dayjs";
import { useEffect, useState } from "react";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { fetchCreditPayments, reverseCreditPayment, updateCreditPayment } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { paymentParts, paymentTitle } from "../../credit-payments";
import { useCurrency, useMoneyFormat } from "../../context/CurrencyContext";
import { formatMoneyIn, fullDate, unitWord } from "../../money";
import { ALLOCATION_PART_LABELS, type Credit, type CreditPaymentHistory } from "../../types";
import { FfHelp } from "../FfHelp";
import { Money } from "../Money";
import { EMPTY_EXCHANGE, ExchangeFields, exchangePayload, exchangeReady, type ExchangeValue } from "./ExchangeFields";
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
  const formatMoney = useMoneyFormat();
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
  const currencyOf = (id: string) => accounts.find((a) => a.id === id)?.currency ?? (id === credit.accountId ? credit.account.currency : null) ?? "COP";

  if (error)
    return (
      <p className="ff-note ff-note--error" role="alert">
        {error}
      </p>
    );
  if (!data) return <Skeleton active paragraph={{ rows: 5 }} />;
  const s = data.summary;
  const open = credit.open ?? null;
  const active = data.payments.filter((p) => p.status === "ACTIVE");

  return (
    <div className="ff-payhist">
      {!open && <dl className="ff-kv">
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
      </dl>}
      {open && s.paidThisMonth > 0 && (
        <p className="ff-hint">
          Este mes has abonado <strong>{formatMoney(s.paidThisMonth)}</strong>.
        </p>
      )}

      {canPay && !open && (
        <div className="ff-actions">
          <Button type="primary" icon={<PlusOutlined />} onClick={onPay}>
            Registrar pago
          </Button>
        </div>
      )}

      {!open && <h3 className="ff-section-title">Historial de pagos</h3>}
      {data.payments.length === 0 ? (
        <p className="ff-hint">
          {open ? "Todavía no has abonado." : "Todavía no hay pagos registrados con «Registrar pago»."}{data.legacy.length > 0 ? " Abajo están las cuotas que marcaste pagadas antes." : ""}
        </p>
      ) : (
        <ul className="ff-payhist__list">
          {data.payments.map((p) => {
            const reversed = p.status === "REVERSED";
            const t = p.totals;
            // Un abono a una deuda sin fecha fija no se reparte: todo baja lo que se debe.
            const whole = Boolean(open) && p.allocations.every((a) => !a.installmentId);
            const parts = whole ? [] : paymentParts(t, p.kind);
            const byInstallment = whole ? [] : p.allocations.filter((a) => a.part !== "WAIVED" || a.amount > 0);
            return (
              <li key={p.id} className={`ff-payhist__item${reversed ? " is-reversed" : ""}`}>
                <div className="ff-payhist__head">
                  <span className="ff-row__main">
                    <span className="ff-row__title">
                      {paymentTitle(p, whole)} · <Money value={p.amount} cents currency={credit.currency} />
                    </span>
                    <span className="ff-row__meta">
                      {reversed ? <span className="ff-chip">Reversado</span> : null}
                      {fullDate(p.date)} · desde {accountName(p.accountId)}
                      {p.accountAmount ? ` · salieron ${formatMoneyIn(p.accountAmount, currencyOf(p.accountId))}` : ""}
                      {p.fxRate ? ` · a ${formatMoneyIn(p.fxRate)} por ${unitWord(credit.currency !== "COP" ? credit.currency : currencyOf(p.accountId))}${p.accountAmount ? "" : " (referencia)"}` : ""}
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
      {active.length > 1 && <p className="ff-hint">{open ? "Solo se reversa el último abono: si otro está mal, reversa primero los de después." : "Solo se reversa el último pago: así las cuotas vuelven exactamente a como estaban."}</p>}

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

      <EditPaymentModal open={Boolean(open)} payment={editing} today={today} from={editing?.dateFrom ?? open?.since ?? credit.terms?.paymentsFrom ?? credit.terms?.effectiveFrom ?? null} creditAccount={credit.account} onClose={() => setEditing(null)} onDone={onChanged} />
      <ReversePaymentModal open={Boolean(open)} payment={reversing} accountName={reversing ? accountName(reversing.accountId) : ""} accountCurrency={reversing ? currencyOf(reversing.accountId) : "COP"} onClose={() => setReversing(null)} onDone={onChanged} />
    </div>
  );
}

function EditPaymentModal({
  open,
  payment,
  today,
  from,
  creditAccount,
  onClose,
  onDone,
}: {
  /** De una deuda sin fecha fija. */
  open: boolean;
  payment: HistoryPayment | null;
  today: string;
  from: string | null;
  creditAccount: Credit["account"];
  onClose: () => void;
  onDone: (credit: Credit) => void;
}) {
  const formatMoney = useMoneyFormat();
  const creditCurrency = useCurrency();
  const { message } = App.useApp();
  const { accounts } = useFinanceContext();
  const [cambio, setCambio] = useState<ExchangeValue>(EMPTY_EXCHANGE);
  const [accountId, setAccountId] = useState("");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!payment) return;
    setAccountId(payment.accountId);
    setDate(payment.date);
    setNote(payment.note ?? "");
    setCambio({ by: "AMOUNT", accountAmount: payment.accountAmount ?? null, fxRate: payment.accountAmount ? (payment.fxRate ?? null) : null });
  }, [payment]);

  const currencyOf = (id: string) => accounts.find((a) => a.id === id)?.currency ?? (id === creditAccount.id ? creditAccount.currency : null) ?? "COP";
  const accountCurrency = currencyOf(accountId);
  const crosses = Boolean(payment) && accountCurrency !== creditCurrency;
  const options = accounts.map((a) => ({ value: a.id, label: a.currency === creditCurrency ? a.name : `${a.name} (${a.currency})` }));
  const changeAccount = (id: string) => {
    if (currencyOf(id) !== accountCurrency) setCambio(EMPTY_EXCHANGE);
    setAccountId(id);
  };
  if (payment && !accounts.some((a) => a.id === payment.accountId))
    options.unshift({ value: payment.accountId, label: payment.accountId === creditAccount.id ? `${creditAccount.name} (archivada)` : "Cuenta archivada" });

  const save = async () => {
    if (!payment) return;
    const patch: { accountId?: string; date?: string; note?: string; accountAmount?: number; fxRate?: number } = {};
    if (accountId !== payment.accountId) patch.accountId = accountId;
    if (date !== payment.date) patch.date = date;
    if (note.trim() !== (payment.note ?? "")) patch.note = note.trim();
    if (crosses) {
      const typed = exchangePayload(cambio);
      const same = typed.accountAmount !== undefined && typed.accountAmount === payment.accountAmount && accountCurrency === currencyOf(payment.accountId);
      if (!same) Object.assign(patch, typed);
    }
    if (!Object.keys(patch).length) {
      onClose();
      return;
    }
    setSaving(true);
    try {
      const r = await updateCreditPayment(payment.id, patch);
      message.success("Pago corregido");
      // Quien abre la hoja recarga los datos con onDone (una sola vez).
      onDone(r.credit);
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo corregir el pago"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={Boolean(payment)} title="Corregir el pago" okText="Guardar" cancelText="Cancelar" confirmLoading={saving} okButtonProps={{ disabled: crosses && !exchangeReady(cambio) }} onOk={() => void save()} onCancel={onClose} destroyOnHidden>
      {payment && (
        <div className="ff-form-stack">
          <p className="ff-hint">
            {paymentTitle(payment, open)} de {formatMoney(payment.amount)}. El valor{open ? " no se cambia" : " y el reparto no se cambian"} aquí: si está mal, reversa el pago y regístralo de nuevo.
          </p>
          <Field id="edit-pay-account" label="Salió de la cuenta">
            <Select id="edit-pay-account" value={accountId} onChange={changeAccount} options={options} />
          </Field>
          {crosses && (
            <ExchangeFields
              creditCurrency={creditCurrency}
              accountCurrency={accountCurrency}
              accountName={accounts.find((a) => a.id === accountId)?.name ?? creditAccount.name}
              value={cambio}
              onChange={setCambio}
              date={date}
              amount={payment.amount}
              idPrefix="edit-pay-fx"
            />
          )}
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
  open,
  payment,
  accountName,
  accountCurrency,
  onClose,
  onDone,
}: {
  open: boolean;
  payment: HistoryPayment | null;
  accountName: string;
  accountCurrency: string;
  onClose: () => void;
  onDone: (credit: Credit) => void;
}) {
  const formatMoney = useMoneyFormat();
  const back = payment ? formatMoneyIn(payment.accountAmount ?? payment.amount, accountCurrency) : "";
  const { message } = App.useApp();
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
      message.success(`Pago reversado: ${back} vuelven a ${accountName}.`);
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
            {paymentTitle(payment, open)} de {formatMoney(payment.amount)} del {fullDate(payment.date)}. {back} vuelven a {accountName}
            {open ? " y vuelves a deber ese valor" : payment.extraAmount > 0 ? " y las cuotas vuelven a las de antes del abono" : " y las cuotas que pagó vuelven a quedar por pagar"}. El pago queda en el historial como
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
