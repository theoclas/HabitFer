import { ArrowLeftOutlined, DownOutlined, UpOutlined } from "@ant-design/icons";
import { App, Button, Checkbox, DatePicker, Drawer, Input, Segmented, Select } from "antd";
import dayjs from "dayjs";
import { useEffect, useMemo, useRef, useState } from "react";
import { useIsMobile } from "../../../../hooks/useIsMobile";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { createCredit, createFinancialCredit, engineSolve, previewSimpleCredit, updateCredit } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import {
  buildTermsPayload,
  CREDIT_KIND_ICONS,
  CREDIT_KIND_LABELS,
  CREDIT_KINDS,
  generalFormFromCredit,
  generalPayload,
  type GeneralForm,
  type TermsForm,
} from "../../credit-form";
import { CurrencyProvider, useMoneyFormat, useWholeFormat } from "../../context/CurrencyContext";
import { CURRENCY_WORDS, formatMoneyIn, fullDate, unitWord } from "../../money";
import { CURRENCIES, type Credit, type CreditKind, type LoanTermsPayload, type PlanDraft, type SolveResponse } from "../../types";
import { MoneyInput } from "../MoneyInput";
import { useReferenceRate } from "../useReferenceRate";
import { Field } from "./Field";
import { GeneralFields, referenceError } from "./GeneralFields";
import { OpenDebtForm } from "./OpenDebtForm";
import { SolvePreview } from "./SolvePreview";
import { TermsFields } from "./TermsFields";
import { useLiveApi } from "./useLiveApi";

type Props = {
  open: boolean;
  onClose: () => void;
  onDone: (credit: Credit) => void;
  /** «Pasar a otra moneda»: el crédito que se reemplaza (queda cancelado con su historia y se puede deshacer). */
  replaces?: Credit | null;
};

const STEPS = ["Tipo", "Lo que sabes", "Revisar"];

const EMPTY_TERMS: TermsForm = {
  system: "FRENCH",
  rateKind: "EA",
  rateTiming: "VENCIDA",
  rateType: "FIXED",
  periodMonths: 1,
  dayCount: "MONTHLY_UNIFORM",
  charges: [],
};

/** Quién suele prestar según el tipo (solo cuando el tipo lo dice; si no, se deja vacío). */
function lenderFor(kind: CreditKind): GeneralForm["lenderType"] {
  if (kind === "FAMILY_LOAN") return "FAMILY";
  if (kind === "PRIVATE_LOAN") return "PERSON";
  return null;
}

/** ¿Hay algo escrito que valga la pena mandar a calcular? */
function hasTermsData(p: LoanTermsPayload): boolean {
  return Boolean(p.principal || p.installment || p.manualRows?.length || p.customPayments?.length);
}

/** La hoja para registrar un crédito: el tipo, lo que sabes (rápido o con detalles) y la revisión antes de guardar. */
export function CreditWizard({ open, onClose, onDone, replaces = null }: Props) {
  const isMobile = useIsMobile();
  return (
    <Drawer
      title={replaces ? "Pasar a otra moneda" : "Nuevo crédito"}
      open={open}
      onClose={onClose}
      placement={isMobile ? "bottom" : "right"}
      size={isMobile ? "92dvh" : 560}
      rootClassName="ff-drawer ff-wizard"
      destroyOnHidden
      styles={{ body: { padding: 0, display: "flex", flexDirection: "column", overflow: "hidden" }, wrapper: isMobile ? { maxWidth: "100vw" } : undefined }}
    >
      {open && <WizardBody onClose={onClose} onDone={onDone} replaces={replaces} />}
    </Drawer>
  );
}

/** Los datos generales del crédito que se pasa a otra moneda. Los valores en plata no: están en la moneda de antes. */
function generalToMove(c: Credit): GeneralForm {
  return { ...generalFormFromCredit(c), minimumPayment: null, plannedPayment: null, originalPrincipal: null };
}

function WizardBody({ onClose, onDone, replaces }: { onClose: () => void; onDone: (credit: Credit) => void; replaces: Credit | null }) {
  const { message } = App.useApp();
  const { accounts, accountId, bumpData } = useFinanceContext();
  const [step, setStep] = useState(replaces ? 1 : 0);
  const [noDate, setNoDate] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Cada paso empieza arriba, con los pasos a la vista.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [step]);
  const [kind, setKind] = useState<CreditKind | null>(replaces?.kind ?? null);
  const [name, setName] = useState(replaces?.name ?? "");
  const [account, setAccount] = useState<string | undefined>(() => {
    const wanted = replaces?.accountId ?? accountId;
    return (accounts.find((a) => a.id === wanted) ?? accounts.find((a) => a.isDefault) ?? accounts[0])?.id;
  });
  // La moneda del crédito: la de la cuenta mientras no se escoja otra (una deuda en dólares se puede pagar en pesos).
  const [picked, setPicked] = useState<string | null>(null);
  const [baseRate, setBaseRate] = useState<number | null>(null);
  const [simple, setSimple] = useState(false);
  const [simpleTotal, setSimpleTotal] = useState<number | null>(null);
  const [simpleCuota, setSimpleCuota] = useState<number | null>(null);
  const [simpleFirst, setSimpleFirst] = useState<string | null>(null);
  const [terms, setTerms] = useState<TermsForm>(EMPTY_TERMS);
  const [general, setGeneral] = useState<GeneralForm>(() => (replaces ? generalToMove(replaces) : { ownership: "OWN" }));
  const [advanced, setAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!account && accounts[0]) setAccount(accounts[0].id);
  }, [account, accounts]);

  const accountCurrency = accounts.find((a) => a.id === account)?.currency ?? "COP";
  const currencies = CURRENCIES.filter((c) => c !== replaces?.currency);
  const currency = picked ?? (replaces ? (replaces.currency === "COP" ? "USD" : "COP") : accountCurrency);
  const foreign = currency !== "COP";
  const today = todayKey();
  // El día del que viene la deuda: el del saldo, si ya pasó (igual que la API).
  const debtDate = !simple && terms.startDate && terms.startDate < today ? terms.startDate : today;
  const reference = useReferenceRate(currency, debtDate);

  const payload = useMemo(() => buildTermsPayload(terms), [terms]);
  const live = useLiveApi(!simple && step >= 1 && hasTermsData(payload) ? { ...payload, currency } : null, engineSolve, 450);
  const result = live.data;
  // Las cuotas las calcula la API, con la misma regla con que se guardan.
  const simpleLive = useLiveApi(
    simple && simpleTotal && simpleCuota && simpleFirst && simpleCuota <= simpleTotal
      ? { totalAmount: simpleTotal, installmentAmount: simpleCuota, firstDueDate: simpleFirst, currency }
      : null,
    previewSimpleCredit,
    300,
  );
  const simplePreview = simpleLive.error ? null : simpleLive.data;
  const refError = referenceError(general.reference);

  const pickKind = (k: CreditKind) => {
    setKind(k);
    setGeneral((g) => ({ ...g, kind: k, lenderType: g.lenderType ?? lenderFor(k) }));
    if (!name.trim()) setName(CREDIT_KIND_LABELS[k]);
    if (k === "NO_INTEREST") setTerms((t) => ({ ...t, noInterest: true }));
    setStep(1);
  };

  const nameError = tried && !name.trim() ? "Ponle un nombre." : null;
  const accountError = tried && !account ? (accounts.length ? "Elige la cuenta desde la que pagas." : "Primero crea una cuenta en «Cuentas».") : null;
  const simpleError =
    simple && tried
      ? !simpleTotal
        ? "Escribe el valor total."
        : !simpleCuota
          ? "Escribe el valor de la cuota."
          : simpleCuota > simpleTotal
            ? "La cuota no puede ser mayor que el total."
            : !simpleFirst
              ? "Elige la fecha de la primera cuota."
              : null
      : null;

  const step1Ready = Boolean(name.trim() && account && !refError && (simple ? simplePreview && !simpleLive.loading : true));
  const canSave = simple ? Boolean(step1Ready && simplePreview) : Boolean(step1Ready && result?.status === "OK" && !live.error && !live.loading);

  const next = () => {
    setTried(true);
    if (step === 1 && !step1Ready) return;
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };

  const save = async () => {
    setTried(true);
    if (!canSave || !account) return;
    setSaving(true);
    const money = {
      currency,
      ...(foreign && baseRate ? { fxBaseRate: baseRate } : {}),
      ...(replaces ? { replacesCreditId: replaces.id } : {}),
    };
    try {
      let saved: Credit;
      if (simple) {
        saved = await createCredit({
          name: name.trim(),
          accountId: account,
          totalAmount: simpleTotal!,
          installmentAmount: simpleCuota!,
          firstDueDate: simpleFirst!,
          ...money,
        });
        // Los datos generales van aparte: el cuerpo de siempre no los lleva.
        try {
          saved = await updateCredit(saved.id, generalPayload(general));
        } catch (err) {
          message.warning(apiErrorMessage(err, "El crédito quedó creado, pero no se guardaron sus datos generales. Agrégalos con «Editar»."));
        }
      } else {
        saved = await createFinancialCredit({
          mode: "FINANCIAL",
          accountId: account,
          name: name.trim(),
          terms: payload,
          ...money,
          ...generalPayload(general),
        });
      }
      if (replaces) message.success(`«${replaces.name}» quedó en ${CURRENCY_WORDS[currency]}. El de antes se guarda cancelado, con su historia.`);
      else message.success(simple ? "Crédito creado con sus cuotas" : "Crédito creado con su tabla de amortización");
      bumpData();
      onDone(saved);
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar el crédito"));
    } finally {
      setSaving(false);
    }
  };

  if (noDate) return <OpenDebtForm onBack={() => setNoDate(false)} onClose={onClose} onDone={onDone} />;

  return (
    <CurrencyProvider value={currency}>
      <div className="ff-wizard__scroll" ref={scrollRef}>
        <ol className="ff-steps" aria-label="Pasos">
          {STEPS.map((label, k) => (
            <li key={label} className={k === step ? "is-current" : k < step ? "is-done" : ""} aria-current={k === step ? "step" : undefined}>
              <span className="ff-steps__n" aria-hidden="true">
                {k + 1}
              </span>
              <span className="ff-steps__label">{label}</span>
            </li>
          ))}
        </ol>

        {step === 0 && (
          <section aria-labelledby="wz-kind-title" className="ff-wizard__review">
            <button type="button" className="ff-openpick" onClick={() => setNoDate(true)}>
              <span className="ff-kind__icon" aria-hidden="true">
                🤝
              </span>
              <strong>Sin fecha fija ni cuotas</strong>
              <span>Le debes a alguien y abonas cuando puedas. Solo escribes a quién y cuánto.</span>
            </button>
            <h3 id="wz-kind-title" className="ff-section-title">
              O un crédito con cuotas: ¿de qué tipo es?
            </h3>
            <ul className="ff-kinds">
              {CREDIT_KINDS.map((k) => (
                <li key={k}>
                  <button type="button" className={`ff-kind${kind === k ? " is-active" : ""}`} aria-pressed={kind === k} onClick={() => pickKind(k)}>
                    <span className="ff-kind__icon" aria-hidden="true">
                      {CREDIT_KIND_ICONS[k]}
                    </span>
                    <span className="ff-kind__label">{CREDIT_KIND_LABELS[k]}</span>
                  </button>
                </li>
              ))}
            </ul>
            {kind === "CREDIT_CARD" && (
              <p className="ff-note ff-note--info">
                Aquí puedes anotar una compra a cuotas de la tarjeta. La tarjeta completa (cupo, extractos y pago mínimo) llega en una fase siguiente; mientras tanto,
                su deuda es el saldo de su cuenta.
              </p>
            )}
          </section>
        )}

        {step === 1 && (
          <section className="ff-wizard__form" aria-label="Lo que sabes">
            {replaces && (
              <p className="ff-note ff-note--info">
                Escribe los datos de hoy en {CURRENCY_WORDS[currency]}, como salen en el extracto: FerFinance no convierte el saldo solo. «{replaces.name}» queda cancelado con su historia y
                este lo reemplaza. Lo puedes deshacer mientras no anotes pagos aquí.
              </p>
            )}
            <div className="ff-grid2">
              <Field id="wz-name" label="Nombre" error={nameError}>
                <Input id="wz-name" maxLength={120} value={name} placeholder="Moto, préstamo del banco…" status={nameError ? "error" : undefined} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field id="wz-account" label="Cuenta desde la que pagas" error={accountError}>
                <Select
                  id="wz-account"
                  value={account}
                  status={accountError ? "error" : undefined}
                  placeholder={accounts.length ? "Elige la cuenta" : "Primero crea una cuenta"}
                  onChange={(v: string) => setAccount(v)}
                  options={accounts.map((a) => ({ value: a.id, label: a.currency === "COP" ? a.name : `${a.name} (${a.currency})` }))}
                />
              </Field>
            </div>
            <div className="ff-field">
              <div className="ff-field__head">
                <span className="ff-field__label" aria-hidden="true">
                  ¿En qué moneda está la deuda?
                </span>
              </div>
              <Segmented
                aria-label="¿En qué moneda está la deuda?"
                block
                value={currency}
                onChange={(v) => setPicked(v as string)}
                options={currencies.map((c) => ({ value: c, label: CURRENCY_WORDS[c].replace(/^./, (l) => l.toUpperCase()) }))}
              />
              {currency !== accountCurrency && (
                <p className="ff-field__extra">
                  La pagas desde una cuenta en {CURRENCY_WORDS[accountCurrency]}: en cada pago escribes cuánto salió y la tasa queda guardada.
                </p>
              )}
            </div>
            {foreign && (
              <Field
                id="wz-fx"
                label={`Tasa con que la anotas, en pesos por ${unitWord(currency)} (opcional)`}
                help="trm"
                extra={
                  reference
                    ? `Si la dejas vacía uso la de referencia: ${formatMoneyIn(reference.rate)}, del ${fullDate(reference.date)}.`
                    : "No hay una tasa guardada: escríbela aquí o toca «Actualizar dólar» en Cuentas › Dólares y euros. Sin ella no se ve la deuda en pesos."
                }
              >
                <MoneyInput id="wz-fx" cents currency="COP" value={baseRate ?? undefined} onChange={(v) => setBaseRate(v ?? null)} />
              </Field>
            )}

            <Checkbox checked={simple} onChange={(e) => setSimple(e.target.checked)}>
              Intereses incluidos en el total
            </Checkbox>
            <p className="ff-hint">
              {simple
                ? "Se guarda como antes: el total (cuota × número de cuotas), sin tasa ni tabla de intereses. Después puedes completar la información."
                : "Marca esta casilla si solo sabes el total a pagar y no la tasa."}
            </p>

            {simple ? (
              <div className="ff-terms">
                <Field id="wz-total" label="Valor total a pagar" extra="La suma de todas las cuotas, con intereses.">
                  <MoneyInput id="wz-total" value={simpleTotal ?? undefined} onChange={(v) => setSimpleTotal(v ?? null)} />
                </Field>
                <div className="ff-grid2">
                  <Field id="wz-cuota" label="Valor de cada cuota">
                    <MoneyInput id="wz-cuota" value={simpleCuota ?? undefined} onChange={(v) => setSimpleCuota(v ?? null)} />
                  </Field>
                  <Field id="wz-first" label="Primera cuota">
                    <DatePicker
                      id="wz-first"
                      format="D MMM YYYY"
                      style={{ width: "100%" }}
                      value={simpleFirst ? dayjs(simpleFirst) : null}
                      onChange={(d) => setSimpleFirst(d ? d.format("YYYY-MM-DD") : null)}
                    />
                  </Field>
                </div>
                {simpleError && (
                  <p className="ff-note ff-note--error" role="alert">
                    {simpleError}
                  </p>
                )}
                {simpleLive.error && (
                  <p className="ff-note ff-note--error" role="alert">
                    {simpleLive.error}
                  </p>
                )}
                {simplePreview && <SimpleSummary preview={simplePreview} />}
              </div>
            ) : (
              <>
                <TermsFields value={terms} onChange={(patch) => setTerms((t) => ({ ...t, ...patch }))} context="new" advanced={advanced} errorField={live.field} idPrefix="wz" />
                <QuickResult result={result} loading={live.loading} error={live.error} />
              </>
            )}

            <Button type="link" className="ff-more" icon={advanced ? <UpOutlined /> : <DownOutlined />} aria-expanded={advanced} onClick={() => setAdvanced((a) => !a)}>
              {advanced ? "Menos detalles" : "Más detalles"}
            </Button>
            {advanced && (
              <section className="ff-terms__group" aria-labelledby="wz-general-title">
                <h4 id="wz-general-title" className="ff-terms__title">
                  Datos generales
                </h4>
                <GeneralFields value={general} onChange={(patch) => setGeneral((g) => ({ ...g, ...patch }))} idPrefix="wz-g" showOriginal={simple} />
              </section>
            )}
          </section>
        )}

        {step === 2 && (
          <section aria-labelledby="wz-review-title" className="ff-wizard__review">
            <h3 id="wz-review-title" className="ff-section-title">
              {name.trim() || "Tu crédito"}
            </h3>
            <p className="ff-hint">
              {kind ? `${CREDIT_KIND_ICONS[kind]} ${CREDIT_KIND_LABELS[kind]} · ` : ""}
              Se paga desde {accounts.find((a) => a.id === account)?.name ?? "—"}.
              {foreign ? ` Está en ${CURRENCY_WORDS[currency]}${baseRate || reference ? `; se anota a ${formatMoneyIn(baseRate ?? reference?.rate)} por ${unitWord(currency)}` : ""}.` : ""}
            </p>
            {simple ? (
              simplePreview ? (
                <SimpleSummary preview={simplePreview} />
              ) : (
                <p className="ff-note ff-note--error">Faltan datos: vuelve al paso anterior.</p>
              )
            ) : (
              <SolvePreview result={result} loading={live.loading} error={live.error} />
            )}
          </section>
        )}
      </div>

      <footer className="ff-wizard__foot">
        {step > 0 ? (
          <Button size="large" icon={<ArrowLeftOutlined />} onClick={() => setStep((s) => s - 1)}>
            Atrás
          </Button>
        ) : (
          <Button size="large" onClick={onClose}>
            Cancelar
          </Button>
        )}
        {step < STEPS.length - 1 ? (
          <Button size="large" type="primary" disabled={step === 0 && !kind} onClick={next}>
            Siguiente
          </Button>
        ) : (
          <Button size="large" type="primary" loading={saving} disabled={!canSave} onClick={() => void save()}>
            {replaces ? `Pasar a ${CURRENCY_WORDS[currency]}` : "Guardar crédito"}
          </Button>
        )}
      </footer>
    </CurrencyProvider>
  );
}

/** El resumen de un crédito «como antes» (total y cuota, sin tasa). */
function SimpleSummary({ preview }: { preview: PlanDraft }) {
  const formatCop = useWholeFormat();
  const { count, amount, last, total } = preview;
  const end = fullDate(preview.lastKey ?? "");
  return (
    <p className="ff-preview" role="status">
      {count === 1
        ? `Una sola cuota de ${formatCop(total)}, el ${end}.`
        : last === amount
          ? `Quedan ${count} cuotas de ${formatCop(amount)}; la última el ${end}.`
          : `Quedan ${count} cuotas: ${count - 1} de ${formatCop(amount)} y la última de ${formatCop(last)}, el ${end}.`}
    </p>
  );
}

/** Lo que va saliendo mientras se escribe: la cuota o lo que falta, en una línea. */
function QuickResult({ result, loading, error }: { result: SolveResponse | null; loading: boolean; error: string | null }) {
  const formatMoney = useMoneyFormat();
  if (error)
    return (
      <p className="ff-note ff-note--error" role="alert">
        {error}
      </p>
    );
  if (!result) return loading ? <p className="ff-hint">Calculando…</p> : null;
  if (result.status === "MISSING") return <p className="ff-note ff-note--info">{result.messages[0]?.text}</p>;
  if (result.status === "INCONSISTENT")
    return <p className="ff-note ff-note--warning">{result.messages.find((m) => m.level !== "info")?.text ?? "Los datos no cuadran entre sí."}</p>;
  const s = result.schedule?.summary;
  if (!s) return null;
  return (
    <p className={`ff-quick${loading ? " is-loading" : ""}`} role="status" aria-live="polite">
      <strong>{formatMoney(result.values.installment ?? result.values.typicalPayment)}</strong> por cuota · {s.periods} {s.periods === 1 ? "cuota" : "cuotas"}
      {s.endDate ? ` · termina el ${fullDate(s.endDate)}` : ""}
      {result.rateSource === "IMPLIED" ? " · tasa estimada" : ""}
    </p>
  );
}
