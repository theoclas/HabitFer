import { App, Button, Checkbox, DatePicker, Drawer, Input, Radio, Segmented, Select } from "antd";
import axios from "axios";
import dayjs from "dayjs";
import { useMemo, useRef, useState } from "react";
import { useIsMobile } from "../../../../hooks/useIsMobile";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { createCreditPayment, previewCreditPayment } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { keyFor, minimumDueOn, paymentParts } from "../../credit-payments";
import { CurrencyProvider, useMoneyFormat } from "../../context/CurrencyContext";
import { formatMoneyIn, fullDate, toAmount, unitWord } from "../../money";
import { suggestedPayment } from "../../open-credit";
import type { Credit, CreditExtraStrategy, CreditPayment, CreditPaymentInput, CreditPaymentKind, ExtraComparison, PaymentExchange, PaymentPreview } from "../../types";
import { FfHelp } from "../FfHelp";
import { MoneyInput } from "../MoneyInput";
import { EMPTY_EXCHANGE, ExchangeFields, exchangePayload, exchangeReady, type ExchangeValue } from "./ExchangeFields";
import { Field } from "./Field";
import { Assumptions, EngineNote } from "./SolvePreview";
import { useLiveApi } from "./useLiveApi";

/** Con qué se abre la hoja: pagar la cuota, abonar o cancelar todo (y, desde el simulador, el valor y el día). */
export type PaymentIntent = { kind: CreditPaymentKind; amount?: number; date?: string };

type Props = {
  intent: PaymentIntent | null;
  credit: Credit;
  onClose: () => void;
  onDone: (credit: Credit) => void;
  /** Vuelve a cargar el crédito (cuando la API dice que cambió mientras tanto). */
  onStale: () => Promise<void>;
};

const KIND_OPTIONS: { value: CreditPaymentKind; label: string }[] = [
  { value: "INSTALLMENT", label: "Cuota" },
  { value: "EXTRA", label: "Abono" },
  { value: "PAYOFF", label: "Cancelar todo" },
];

const KIND_HINTS: Record<CreditPaymentKind, string> = {
  INSTALLMENT: "Paga lo vencido y la cuota de este periodo, aunque venza después. Si pagas más, lo de más va como abono a capital.",
  EXTRA: "Plata aparte de la cuota. Primero cubre lo vencido y los intereses causados hasta ese día; lo demás baja el capital.",
  PAYOFF: "Pagas todo lo que debes ese día y el crédito queda en cero, sin más cuotas.",
};

/** En una deuda sin fecha fija solo hay dos maneras de pagar: abonar algo o pagarla toda. */
const OPEN_KIND_OPTIONS: { value: CreditPaymentKind; label: string }[] = [
  { value: "EXTRA", label: "Abonar" },
  { value: "PAYOFF", label: "Pagarla toda" },
];

/** Un valor muy alto para preguntarle a la API cuánto se necesita para cancelar todo (no se guarda nunca). */
const PAYOFF_PROBE = 999_999_999_999;

/** Registrar un pago de verdad: el valor, el día y la cuenta. Antes de guardar se ve cómo se reparte y qué cambia. */
export function RegisterPaymentSheet({ intent, credit, onClose, onDone, onStale }: Props) {
  const isMobile = useIsMobile();
  return (
    <Drawer
      title={credit.open ? "Abonar" : "Registrar pago"}
      open={Boolean(intent)}
      onClose={onClose}
      placement={isMobile ? "bottom" : "right"}
      size={isMobile ? "92dvh" : 560}
      rootClassName="ff-drawer ff-wizard"
      destroyOnHidden
      styles={{ body: { padding: 0, display: "flex", flexDirection: "column", overflow: "hidden" }, wrapper: isMobile ? { maxWidth: "100vw" } : undefined }}
    >
      {intent && (
        <CurrencyProvider value={credit.currency}>
          <Body intent={intent} credit={credit} onClose={onClose} onDone={onDone} onStale={onStale} />
        </CurrencyProvider>
      )}
    </Drawer>
  );
}

function successText(p: CreditPayment, accountName: string, accountCurrency: string, open: boolean) {
  const what = open ? (p.kind === "PAYOFF" ? "¡Deuda pagada!" : "Abono registrado") : p.kind === "PAYOFF" ? "Crédito cancelado: quedó en cero" : p.kind === "EXTRA" ? "Abono registrado" : p.extraAmount > 0 ? "Cuota y abono registrados" : "Pago de la cuota registrado";
  return `${what}. ${accountName} baja ${formatMoneyIn(p.accountAmount ?? p.amount, accountCurrency)}.`;
}

function Body({ intent, credit, onClose, onDone, onStale }: Omit<Props, "intent"> & { intent: PaymentIntent }) {
  const formatMoney = useMoneyFormat();
  const { message } = App.useApp();
  const { accounts } = useFinanceContext();
  const today = todayKey();
  const noDate = credit.open ?? null;
  const from = noDate?.since ?? credit.terms?.paymentsFrom ?? credit.terms?.effectiveFrom ?? null;
  const [kind, setKind] = useState<CreditPaymentKind>(intent.kind);
  const [date, setDate] = useState(intent.date && intent.date <= today ? intent.date : today);
  const [typed, setTyped] = useState<number | null>(intent.amount ?? null);
  const [touched, setTouched] = useState(intent.amount !== undefined);
  const [accountId, setAccountId] = useState(credit.accountId);
  const [strategy, setStrategy] = useState<CreditExtraStrategy>("REDUCE_TERM");
  const [bankCharged, setBankCharged] = useState(false);
  const [note, setNote] = useState("");
  const [cambio, setCambio] = useState<ExchangeValue>(EMPTY_EXCHANGE);
  const [saving, setSaving] = useState(false);
  // Sube cuando el crédito se vuelve a cargar: la vista previa se pide otra vez.
  const [version, setVersion] = useState(0);
  const keyRef = useRef<{ body: string; key: string } | null>(null);

  const fetcher = useMemo(
    () =>
      ({ v: _v, ...p }: CreditPaymentInput & { v: number }, signal: AbortSignal) =>
        previewCreditPayment(credit.id, p, signal),
    [credit.id],
  );
  // Al cancelar: cuánto se necesita ese día (la API lo calcula con un valor de sobra y responde lo justo).
  const accountCurrency = accounts.find((a) => a.id === accountId)?.currency ?? credit.account.currency ?? "COP";
  // Si la cuenta está en otra moneda hay que decir cuánto salió (o la tasa): no se supone.
  const crosses = accountCurrency !== credit.currency;
  const probe = useLiveApi(kind === "PAYOFF" && !noDate ? { kind: "PAYOFF" as const, date, amount: PAYOFF_PROBE, accountId, v: version } : null, fetcher, 250);
  const needed = noDate ? noDate.owed : probe.data ? toAmount(probe.data.needed) : null;

  const suggested = kind === "INSTALLMENT" ? minimumDueOn(credit, date) : kind === "PAYOFF" ? needed : suggestedPayment(credit);
  const amount = touched ? typed : suggested;
  const input: CreditPaymentInput | null =
    amount && amount > 0
      ? {
          kind,
          date,
          amount,
          accountId,
          ...(kind !== "PAYOFF" && !noDate ? { strategy } : {}),
          ...(kind === "INSTALLMENT" && bankCharged ? { bankCharged: true } : {}),
          ...(crosses ? exchangePayload(cambio) : {}),
        }
      : null;
  const live = useLiveApi(input ? { ...input, v: version } : null, fetcher, 350);
  const p = live.data && input ? live.data : null;
  const fresh = Boolean(p && !live.loading && !live.error);
  const canSave = fresh && (!crosses || exchangeReady(cambio));
  // Al cancelar no hay nada que recalcular: la estrategia solo cuenta en un abono (o en la cuota pagada con algo de más).
  const showStrategy = (!noDate && kind === "EXTRA") || (kind === "INSTALLMENT" && Boolean(p?.extra));
  const reduceInstallmentOk = p ? p.supportsReduceInstallment : true;
  const effectiveStrategy: CreditExtraStrategy = strategy === "REDUCE_INSTALLMENT" && !reduceInstallmentOk ? "REDUCE_TERM" : strategy;

  const options = accounts.map((a) => ({ value: a.id, label: a.currency === credit.currency ? a.name : `${a.name} (${a.currency})` }));
  if (!accounts.some((a) => a.id === credit.accountId)) options.unshift({ value: credit.accountId, label: `${credit.account.name} (cuenta del crédito)` });
  const accountName = accounts.find((a) => a.id === accountId)?.name ?? (accountId === credit.accountId ? credit.account.name : "La cuenta");
  const changeAccount = (id: string) => {
    const next = accounts.find((a) => a.id === id)?.currency ?? "COP";
    if (next !== accountCurrency) setCambio(EMPTY_EXCHANGE);
    setAccountId(id);
  };

  const setAmount = (v: number | null) => {
    setTouched(true);
    setTyped(v);
  };
  const changeKind = (k: CreditPaymentKind) => {
    setKind(k);
    setTouched(false);
    setTyped(null);
  };

  const submit = async () => {
    if (!input || !p || !canSave) return;
    const body = { ...input, ...(input.strategy ? { strategy: effectiveStrategy } : {}), ...(note.trim() ? { note: note.trim() } : {}) };
    // El mismo pago reenviado (doble clic, reintento) lleva la misma clave: la API lo guarda una sola vez.
    keyRef.current = keyFor(keyRef.current, body);
    setSaving(true);
    try {
      const r = await createCreditPayment(credit.id, { ...body, idempotencyKey: keyRef.current.key, stateToken: p.stateToken });
      if (r.duplicate) message.info("Ese pago ya estaba registrado: no se anotó dos veces.");
      else message.success(successText(r.payment, accountName, accountCurrency, Boolean(noDate)));
      // Quien abre la hoja recarga los datos con onDone (una sola vez).
      onDone(r.credit);
      onClose();
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        message.warning(apiErrorMessage(err, "El crédito cambió mientras tanto. Ya cargué lo último: revisa el reparto y confirma de nuevo."));
        keyRef.current = null;
        await onStale();
        setVersion((v) => v + 1);
      } else {
        message.error(apiErrorMessage(err, "No se pudo registrar el pago"));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="ff-wizard__scroll">
        <p className="ff-hint">
          {noDate ? (
            <>
              <strong>{credit.name}</strong>: debes {formatMoney(noDate.owed)}. Anota lo que le pagaste de verdad: baja lo que debes y sale de tu cuenta.
            </>
          ) : (
            <>
              <strong>{credit.name}</strong>: anota lo que pagaste de verdad. Antes de guardar ves cómo se reparte entre capital, intereses y seguros.
            </>
          )}
        </p>

        <Segmented aria-label="Qué vas a pagar" className="ff-tabs" block value={kind} onChange={(v) => changeKind(v as CreditPaymentKind)} options={noDate ? OPEN_KIND_OPTIONS : KIND_OPTIONS} />
        {!noDate && (
          <p className="ff-hint ff-pay__kindhint">
            {KIND_HINTS[kind]} {kind === "EXTRA" ? <FfHelp term="abono" /> : kind === "PAYOFF" ? <FfHelp term="cancelar" /> : null}
          </p>
        )}

        <div className="ff-grid2">
          <Field
            id="pay-amount"
            label={noDate ? "Cuánto abonaste" : kind === "PAYOFF" ? "Lo que pagas para cancelar" : "Lo que pagaste"}
            extra={
              noDate
                ? kind === "EXTRA" && !touched && suggested
                  ? "Es tu pago sugerido. Cámbialo si abonaste otro valor."
                  : undefined
                :
              !touched && kind === "INSTALLMENT" && suggested
                ? "Es lo que falta de lo vencido y de la cuota de este periodo. Cámbialo si pagaste otro valor."
                : !touched && kind === "PAYOFF" && needed
                  ? `Es lo calculado para cancelar el ${fullDate(date)}. Si el banco te cobró otro valor, escríbelo.`
                  : undefined
            }
          >
            <MoneyInput cents id="pay-amount" value={amount ?? undefined} onChange={(v) => setAmount(v ?? null)} />
          </Field>
          <Field id="pay-date" label="Día en que pagaste">
            <DatePicker
              id="pay-date"
              format="D MMM YYYY"
              allowClear={false}
              style={{ width: "100%" }}
              value={dayjs(date)}
              disabledDate={(d) => {
                const k = d.format("YYYY-MM-DD");
                return k > today || Boolean(from && k < from);
              }}
              onChange={(d) => d && setDate(d.format("YYYY-MM-DD"))}
            />
          </Field>
        </div>

        <div className="ff-grid2">
          <Field id="pay-account" label="Salió de la cuenta">
            <Select id="pay-account" value={accountId} onChange={changeAccount} options={options} />
          </Field>
          <Field id="pay-note" label="Nota (opcional)">
            <Input id="pay-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Ej.: pago por la app del banco" />
          </Field>
        </div>

        {crosses && (
          <ExchangeFields
            creditCurrency={credit.currency}
            accountCurrency={accountCurrency}
            accountName={accountName}
            value={cambio}
            onChange={setCambio}
            date={date}
            amount={amount}
            exchange={p?.exchange}
            idPrefix="pay-fx"
          />
        )}

        {kind === "INSTALLMENT" && (
          <div className="ff-pay__check">
            <Checkbox checked={bankCharged} onChange={(e) => setBankCharged(e.target.checked)}>
              El banco me cobró exactamente este valor por la cuota
            </Checkbox>
            <FfHelp term="cobroBanco" />
          </div>
        )}

        {showStrategy && (
          <fieldset className="ff-pay__strategy">
            <legend className="ff-terms__title">¿Qué hace el abono?</legend>
            <Radio.Group className="ff-choices" value={effectiveStrategy} onChange={(e) => setStrategy(e.target.value as CreditExtraStrategy)}>
              <Radio value="REDUCE_TERM" className="ff-choice">
                <strong>
                  Reducir el plazo <FfHelp term="reducirPlazo" />
                </strong>
                <span>Misma cuota, terminas antes. Suele ahorrar más intereses.</span>
              </Radio>
              <Radio value="REDUCE_INSTALLMENT" className="ff-choice" disabled={!reduceInstallmentOk}>
                <strong>
                  Reducir la cuota <FfHelp term="reducirCuota" />
                </strong>
                <span>{reduceInstallmentOk ? "Misma fecha de fin, cada cuota más baja." : "Este crédito no permite bajar la cuota con un abono."}</span>
              </Radio>
            </Radio.Group>
            <p className="ff-hint">Elige lo mismo que le dijiste al banco: es el banco el que aplica el abono.</p>
          </fieldset>
        )}

        <section className="ff-pay__preview" aria-labelledby="pay-preview-title" aria-busy={live.loading}>
          <h3 id="pay-preview-title" className="ff-section-title">
            Así queda
          </h3>
          {!input && <p className="ff-hint">{kind === "PAYOFF" && probe.loading ? "Calculando cuánto necesitas…" : noDate ? "Escribe cuánto abonaste para ver cuánto te queda." : "Escribe cuánto pagaste para ver el reparto."}</p>}
          {kind === "PAYOFF" && probe.error && !live.error && (
            <p className="ff-note ff-note--error" role="alert">
              {probe.error}
            </p>
          )}
          {input && live.error && (
            <div className="ff-note ff-note--error" role="alert">
              <p>{live.error}</p>
              {noDate && kind !== "PAYOFF" && amount !== null && amount > noDate.owed && (
                <Button size="small" onClick={() => changeKind("PAYOFF")}>
                  Pagarla toda: {formatMoney(noDate.owed)}
                </Button>
              )}
              {live.code === "PAYOFF_SHORT" && needed !== null && (
                <Button size="small" onClick={() => setAmount(needed)}>
                  Usar {formatMoney(needed)}
                </Button>
              )}
              {live.code === "PAYMENT_EXCEEDS_DEBT" && kind !== "PAYOFF" && (
                <Button size="small" onClick={() => changeKind("PAYOFF")}>
                  Mejor cancelar el crédito
                </Button>
              )}
            </div>
          )}
          {input && live.loading && !p && <p className="ff-hint">Calculando…</p>}
          {p && noDate && <OpenPreview p={p} before={noDate.owed} accountName={accountName} loading={live.loading} />}
          {p && !noDate && <PreviewBody p={p} accountName={accountName} strategy={effectiveStrategy} loading={live.loading} />}
          {p && crosses && !exchangeReady(cambio) && <p className="ff-note ff-note--info">Escribe cuánto salió de {accountName} (o la tasa) para poder guardar.</p>}
        </section>
      </div>

      <footer className="ff-wizard__foot">
        <Button size="large" onClick={onClose}>
          Cancelar
        </Button>
        <Button size="large" type="primary" loading={saving} disabled={!canSave || saving} onClick={() => void submit()}>
          {noDate ? (kind === "PAYOFF" ? "Pagarla toda" : "Guardar abono") : kind === "PAYOFF" ? "Cancelar el crédito" : "Registrar pago"}
        </Button>
      </footer>
    </>
  );
}

/** Un abono a una deuda sin fecha fija: lo que debías, lo que abonas y lo que queda. */
function OpenPreview({ p, before, accountName, loading }: { p: PaymentPreview; before: number; accountName: string; loading: boolean }) {
  const formatMoney = useMoneyFormat();
  const x = p.exchange ?? null;
  return (
    <div className={loading ? "is-loading" : undefined}>
      <ul className="ff-pay__parts" aria-label="Cómo queda la deuda">
        <li>
          <span>Debes</span>
          <b>{formatMoney(before)}</b>
        </li>
        <li>
          <span>Abonas</span>
          <b>{formatMoney(p.amount)}</b>
        </li>
        {x && x.accountCurrency !== x.creditCurrency && (
          <li>
            <span>
              Sale de {accountName}
              {x.suggested ? " (estimado)" : ""}
            </span>
            <b>{x.accountAmount === null ? "Falta decirlo" : formatMoneyIn(x.accountAmount, x.accountCurrency)}</b>
          </li>
        )}
        <li className="ff-pay__total">
          <span>Quedas debiendo</span>
          <b>{formatMoney(p.owedAfter ?? 0)}</b>
        </li>
      </ul>
      {x && <ExchangeLine x={x} />}
      {p.paysOff && <p className="ff-note ff-note--info">Con este abono la deuda queda en cero.</p>}
    </div>
  );
}

function PreviewBody({ p, accountName, strategy, loading }: { p: PaymentPreview; accountName: string; strategy: CreditExtraStrategy; loading: boolean }) {
  const formatMoney = useMoneyFormat();
  const parts = paymentParts(p.totals, p.kind);
  const x = p.exchange ?? null;
  const waived = toAmount(p.waived) ?? 0;
  const excess = toAmount(p.excess) ?? 0;
  return (
    <div className={loading ? "is-loading" : undefined}>
      {p.overdueCount > 0 && p.kind !== "PAYOFF" && (
        <p className="ff-note ff-note--warning">
          {p.overdueCount === 1 ? "Tienes 1 cuota vencida" : `Tienes ${p.overdueCount} cuotas vencidas`}: el pago va primero a la más vieja.
        </p>
      )}
      <ul className="ff-pay__parts" aria-label="Cómo se reparte el pago">
        {parts.map((r) => (
          <li key={r.key}>
            <span>
              {r.swatch && <i className={`ff-swatch ff-swatch--${r.swatch}`} aria-hidden="true" />}
              {r.label}
            </span>
            <b>{formatMoney(r.value)}</b>
          </li>
        ))}
        <li className="ff-pay__total">
          <span>{x && x.accountCurrency !== x.creditCurrency ? "Pagas del crédito" : "Sale de la cuenta"}</span>
          <b>{formatMoney(p.amount)}</b>
        </li>
        {x && x.accountCurrency !== x.creditCurrency && (
          <li className="ff-pay__total">
            <span>
              Sale de {accountName}
              {x.suggested ? " (estimado)" : ""}
            </span>
            <b>{x.accountAmount === null ? "Falta decirlo" : formatMoneyIn(x.accountAmount, x.accountCurrency)}</b>
          </li>
        )}
      </ul>
      {x && <ExchangeLine x={x} />}
      {waived > 0 && <p className="ff-hint">El banco no cobró {formatMoney(waived)} de la cuota: queda anotado aparte y la cuota queda pagada.</p>}
      {excess > 0 && <p className="ff-hint">Pagas {formatMoney(excess)} más de lo calculado para cancelar: queda anotado como cobrado de más (no baja el capital).</p>}

      {p.installments.length > 0 && (
        <ul className="ff-pay__insts" aria-label="Las cuotas que paga">
          {p.installments.map((i) => {
            const left = toAmount(i.owedAfter) ?? 0;
            return (
              <li key={i.id}>
                <span>
                  Cuota{i.seq ? ` ${i.seq}` : ""} del {fullDate(i.dueDate)}
                </span>
                <span className={`ff-chip ${i.completes ? "ff-chip--ok" : "ff-chip--gold"}`}>{i.completes ? "Queda pagada" : `Faltan ${formatMoney(left)}`}</span>
              </li>
            );
          })}
        </ul>
      )}

      {p.paysOff && <p className="ff-note ff-note--info">Con este pago el crédito queda en cero y ya no hay más cuotas.</p>}
      {p.extra && p.comparison && !p.paysOff && <ExtraEffect c={p.comparison} strategy={strategy} extraAmount={p.extra.amount} extraDate={p.extra.date} />}

      {p.messages.map((m, k) => (
        <EngineNote key={`${m.code}-${k}`} m={m} />
      ))}
      <Assumptions items={p.assumptions} />
    </div>
  );
}

/** La tasa del pago y lo que se debe solo a que cambió desde que se anotó la deuda: aparte de intereses y capital. */
function ExchangeLine({ x }: { x: PaymentExchange }) {
  if (x.rate === null) return null;
  const unit = unitWord(x.creditCurrency !== "COP" ? x.creditCurrency : x.accountCurrency);
  const estimated = x.suggested || !x.real;
  return (
    <p className="ff-hint">
      A {formatMoneyIn(x.rate)} por {unit}
      {estimated ? `, la tasa de referencia${x.rateDate ? ` del ${fullDate(x.rateDate)}` : ""} (estimado)` : ""}.
      {x.diff !== null && x.diff !== 0 && x.baseRate !== null && (
        <>
          {" "}
          Diferencia en cambio: <strong>{formatMoneyIn(Math.abs(x.diff))}</strong> {x.diff > 0 ? "de más" : "de menos"} frente a los {formatMoneyIn(x.baseRate)} con que anotaste la deuda. No
          es interés ni abono. <FfHelp term="diferenciaCambio" />
        </>
      )}
    </p>
  );
}

/** Lo que cambia en la tabla con el abono: sin él y con él (la estrategia elegida). */
function ExtraEffect({ c, strategy, extraAmount, extraDate }: { c: ExtraComparison; strategy: CreditExtraStrategy; extraAmount: string; extraDate: string }) {
  const formatMoney = useMoneyFormat();
  const s = strategy === "REDUCE_INSTALLMENT" ? c.reduceInstallment : c.reduceTerm;
  const b = c.before;
  if (!s) return null;
  // Lo ahorrado cuenta intereses, seguros y cargos: si hay seguros o cargos, se dice.
  const withCharges = [b.futureCharges, s.futureCharges].some((v) => (toAmount(v) ?? 0) > 0);
  const rows = [
    { label: "Cuota", before: formatMoney(b.nextInstallment), after: formatMoney(s.nextInstallment) },
    { label: "Cuotas que faltan", before: String(b.remainingInstallments), after: String(s.remainingInstallments) },
    { label: "Última cuota", before: b.endDate ? fullDate(b.endDate) : "—", after: s.endDate ? fullDate(s.endDate) : "—" },
    { label: "Intereses que faltan", before: formatMoney(b.futureInterest), after: formatMoney(s.futureInterest) },
  ];
  return (
    <div className="ff-pay__extra">
      <p className="ff-hint">
        Abonas {formatMoney(extraAmount)} a capital desde el {fullDate(extraDate)}. Las cuotas que faltan se recalculan (las de antes quedan guardadas: si reversas el pago, vuelven).
      </p>
      <div className="ff-compare" role="region" aria-label="La tabla sin el abono y con el abono">
        <table className="ff-compare__table">
          <thead>
            <tr>
              <th scope="col">
                <span className="ff-sr">Dato</span>
              </th>
              <th scope="col">Sin el abono</th>
              <th scope="col">Con el abono</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                <td>{r.before}</td>
                <td>{r.after}</td>
              </tr>
            ))}
            <tr className="is-strong">
              <th scope="row">{withCharges ? "Te ahorras en intereses y seguros" : "Te ahorras en intereses"}</th>
              <td>—</td>
              <td>{formatMoney(s.interestSaved)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
