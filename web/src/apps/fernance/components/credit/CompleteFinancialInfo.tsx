import { ArrowLeftOutlined, DownOutlined, UpOutlined } from "@ant-design/icons";
import { App, Button, Drawer, Radio } from "antd";
import axios from "axios";
import { useEffect, useMemo, useRef, useState } from "react";
import { useIsMobile } from "../../../../hooks/useIsMobile";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { applyFinancial, engineSolve, previewFinancial } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { buildTermsPayload, LEGACY_MEANING_LABELS, termsFormFromCredit, type TermsForm } from "../../credit-form";
import { useMoneyFormat, useWholeFormat } from "../../context/CurrencyContext";
import { fullDate } from "../../money";
import { TERMS_REASON_LABELS, type CompleteFinancialPayload, type Credit, type CreditTermsReason, type FinancialPreview, type LegacyTotalMeaning, type OverdueAction, type SolveResponse } from "../../types";
import { SolvePreview } from "./SolvePreview";
import { TermsFields } from "./TermsFields";
import { useLiveApi } from "./useLiveApi";

type Props = {
  open: boolean;
  credit: Credit;
  /** «complete»: un crédito de antes pasa a tener tasa y tabla. «change»: un crédito con tasa cambia sus condiciones. */
  mode: "complete" | "change";
  onClose: () => void;
  onDone: (credit: Credit) => void;
  /** Vuelve a cargar el crédito (cuando la API dice que cambió mientras tanto). */
  onStale: () => Promise<void>;
  /** «Refinanciar» desde la tarjeta del crédito: el motivo ya viene escogido (se puede cambiar). */
  initialReason?: CreditTermsReason | null;
};

const LEGACY_ORDER: LegacyTotalMeaning[] = ["TOTAL_TO_PAY", "PRINCIPAL", "CURRENT_BALANCE", "UNKNOWN"];

/** Por qué cambian las condiciones: queda con la versión nueva, en el historial. */
const REASON_ORDER: { value: Exclude<CreditTermsReason, "INITIAL">; text: string }[] = [
  { value: "REFINANCE", text: "El banco te dio un crédito nuevo para pagar este (otra tasa, otro plazo o más plata)." },
  { value: "RATE_CHANGE", text: "Cambió la tasa (por ejemplo, una tasa variable) y el banco recalculó la cuota." },
  { value: "CORRECTION", text: "Los datos que anotaste estaban mal y los corriges con los del extracto." },
  { value: "OTHER", text: "Cambió otra cosa: el plazo, la fecha de pago, los seguros…" },
];

export function CompleteFinancialInfo({ open, credit, mode, onClose, onDone, onStale, initialReason }: Props) {
  const isMobile = useIsMobile();
  return (
    <Drawer
      title={mode === "complete" ? "Completar información financiera" : "Cambiar condiciones"}
      open={open}
      onClose={onClose}
      placement={isMobile ? "bottom" : "right"}
      size={isMobile ? "92dvh" : 600}
      rootClassName="ff-drawer ff-wizard"
      destroyOnHidden
      styles={{ body: { padding: 0, display: "flex", flexDirection: "column", overflow: "hidden" }, wrapper: isMobile ? { maxWidth: "100vw" } : undefined }}
    >
      {open && <Body credit={credit} mode={mode} onClose={onClose} onDone={onDone} onStale={onStale} initialReason={initialReason} />}
    </Drawer>
  );
}

function Body({ credit, mode, onClose, onDone, onStale, initialReason }: Omit<Props, "open">) {
  const formatCop = useWholeFormat();
  const { message } = App.useApp();
  const { bumpData } = useFinanceContext();
  const steps = mode === "complete" ? ["El total de antes", "Los datos de hoy", "Antes y después"] : ["Las condiciones de hoy", "Antes y después"];
  const reviewStep = steps.length - 1;
  const [step, setStep] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Cada paso empieza arriba, con los pasos a la vista.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [step]);
  const [legacy, setLegacy] = useState<LegacyTotalMeaning | null>(credit.legacyTotalMeaning);
  const [terms, setTerms] = useState<TermsForm>(() => termsFormFromCredit(credit, todayKey()));
  const [advanced, setAdvanced] = useState(() => Boolean(credit.terms && (credit.terms.system !== "FRENCH" || credit.charges.length > 0 || credit.terms.periodMonths !== 1)));
  const [overdueAction, setOverdueAction] = useState<OverdueAction | null>(null);
  const [reason, setReason] = useState<CreditTermsReason | null>(mode === "change" ? (initialReason ?? null) : null);
  const [saving, setSaving] = useState(false);
  const formStep = mode === "complete" ? 1 : 0;

  const termsPayload = useMemo(() => buildTermsPayload(terms), [terms]);
  const payload = useMemo<CompleteFinancialPayload>(
    () => ({
      expectedVersion: credit.terms?.version ?? 0,
      ...(mode === "complete" && legacy ? { legacyTotalMeaning: legacy } : {}),
      ...(overdueAction ? { overdueAction } : {}),
      ...(mode === "change" && reason ? { reason } : {}),
      terms: termsPayload,
    }),
    [credit.terms?.version, mode, legacy, overdueAction, reason, termsPayload],
  );
  // Mientras se escriben los datos, una línea con la cuota; en la revisión, el antes y después completo.
  const quick = useLiveApi(step === formStep ? { ...termsPayload, currency: credit.currency } : null, engineSolve, 450);
  const fetchPreview = useMemo(() => (p: CompleteFinancialPayload, signal: AbortSignal) => previewFinancial(credit.id, p, signal), [credit.id]);
  const preview = useLiveApi(step === reviewStep ? payload : null, fetchPreview, 250);
  const p = preview.data;

  const canNext = step === 0 ? (mode === "complete" ? Boolean(legacy) : Boolean(reason)) : true;
  const canApply = Boolean(p && p.status === "OK" && p.after && p.versionMatches && !preview.error && !preview.loading && (!p.needsOverdueAction || overdueAction));

  const apply = async () => {
    if (!canApply) return;
    setSaving(true);
    try {
      const saved = await applyFinancial(credit.id, payload);
      message.success(mode === "complete" ? "Listo: el crédito ya tiene su tasa y su tabla de amortización" : "Condiciones actualizadas");
      bumpData();
      onDone(saved);
      onClose();
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        message.warning("Las condiciones cambiaron mientras tanto (quizá en otra pestaña). Ya cargué lo último: revisa el antes y después y confirma de nuevo.");
        await onStale();
      } else {
        message.error(apiErrorMessage(err, "No se pudo guardar"));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="ff-wizard__scroll" ref={scrollRef}>
        <ol className="ff-steps" aria-label="Pasos">
          {steps.map((label, k) => (
            <li key={label} className={k === step ? "is-current" : k < step ? "is-done" : ""} aria-current={k === step ? "step" : undefined}>
              <span className="ff-steps__n" aria-hidden="true">
                {k + 1}
              </span>
              <span className="ff-steps__label">{label}</span>
            </li>
          ))}
        </ol>

        {mode === "complete" && step === 0 && (
          <section aria-labelledby="cf-legacy-title" className="ff-wizard__review">
            <h3 id="cf-legacy-title" className="ff-section-title">
              ¿Qué era el total que anotaste?
            </h3>
            <p className="ff-hint">
              Cuando lo anotaste pusiste un total de {formatCop(credit.totalAmount)} y cuotas de {formatCop(credit.installmentAmount)}. Es solo para la historia: lo que
              cuenta desde ahora son los datos de hoy.
            </p>
            <Radio.Group className="ff-choices" value={legacy} onChange={(e) => setLegacy(e.target.value as LegacyTotalMeaning)}>
              {LEGACY_ORDER.map((k) => (
                <Radio key={k} value={k} className="ff-choice">
                  <strong>{LEGACY_MEANING_LABELS[k].title}</strong>
                  <span>{LEGACY_MEANING_LABELS[k].text}</span>
                </Radio>
              ))}
            </Radio.Group>
          </section>
        )}

        {step === formStep && mode === "change" && (
          <fieldset className="ff-pay__strategy" aria-describedby="cf-reason-hint">
            <legend className="ff-terms__title">¿Por qué cambian?</legend>
            <Radio.Group className="ff-choices" value={reason} onChange={(e) => setReason(e.target.value as CreditTermsReason)}>
              {REASON_ORDER.map((r) => (
                <Radio key={r.value} value={r.value} className="ff-choice">
                  <strong>{TERMS_REASON_LABELS[r.value]}</strong>
                  <span>{r.text}</span>
                </Radio>
              ))}
            </Radio.Group>
            <p id="cf-reason-hint" className="ff-hint">
              Queda anotado con las condiciones nuevas. Los pagos ya hechos no cambian.
            </p>
          </fieldset>
        )}

        {step === formStep && (
          <section className="ff-wizard__form" aria-label={steps[formStep]}>
            <p className="ff-hint">
              {credit.paidCount > 0
                ? `${credit.paidCount === 1 ? "La cuota pagada se queda como está" : `Las ${credit.paidCount} cuotas pagadas se quedan como están`}. `
                : ""}
              Escribe lo que dice el banco hoy: lo que debes, la próxima cuota y, si la sabes, la tasa.
            </p>
            <TermsFields value={terms} onChange={(patch) => setTerms((t) => ({ ...t, ...patch }))} context="today" advanced={advanced} errorField={quick.field} idPrefix="cf" />
            <QuickLine data={quick.data} loading={quick.loading} error={quick.error} />
            <Button type="link" className="ff-more" icon={advanced ? <UpOutlined /> : <DownOutlined />} aria-expanded={advanced} onClick={() => setAdvanced((a) => !a)}>
              {advanced ? "Menos detalles" : "Más detalles"}
            </Button>
          </section>
        )}

        {step === reviewStep && (
          <section aria-labelledby="cf-review-title" className="ff-wizard__review">
            <h3 id="cf-review-title" className="ff-section-title">
              Antes y después
            </h3>
            {p && !p.versionMatches && (
              <p className="ff-note ff-note--warning" role="alert">
                Las condiciones de este crédito cambiaron mientras tanto. Cierra y vuelve a abrirlo para ver lo último.
              </p>
            )}
            {p?.savings && <SavingsLine s={p.savings} />}
            {p?.after && <Comparison p={p} />}
            {p?.needsOverdueAction && <OverdueChoice p={p} value={overdueAction} onChange={setOverdueAction} />}
            <SolvePreview result={p} loading={preview.loading} error={preview.error} />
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
        {step < reviewStep ? (
          <Button size="large" type="primary" disabled={!canNext} onClick={() => setStep((s) => s + 1)}>
            Siguiente
          </Button>
        ) : (
          <Button size="large" type="primary" loading={saving} disabled={!canApply} onClick={() => void apply()}>
            {mode === "complete" ? "Guardar información" : "Aplicar condiciones"}
          </Button>
        )}
      </footer>
    </>
  );
}

function QuickLine({ data, loading, error }: { data: SolveResponse | null; loading: boolean; error: string | null }) {
  const formatMoney = useMoneyFormat();
  if (error)
    return (
      <p className="ff-note ff-note--error" role="alert">
        {error}
      </p>
    );
  if (!data) return loading ? <p className="ff-hint">Calculando…</p> : null;
  if (data.status !== "OK" || !data.schedule)
    return <p className="ff-note ff-note--info">{data.messages.find((m) => m.level !== "info")?.text ?? data.messages[0]?.text ?? "Faltan datos."}</p>;
  const s = data.schedule.summary;
  return (
    <p className={`ff-quick${loading ? " is-loading" : ""}`} role="status" aria-live="polite">
      <strong>{formatMoney(data.values.installment ?? data.values.typicalPayment)}</strong> por cuota · {s.periods} {s.periods === 1 ? "cuota" : "cuotas"}
      {s.endDate ? ` · termina el ${fullDate(s.endDate)}` : ""}
      {data.rateSource === "IMPLIED" ? " · tasa estimada" : ""}
    </p>
  );
}

/** Lo que cambia con las condiciones nuevas, en una frase: intereses y cargos que faltan, cuota, cuotas y fecha de fin. */
function SavingsLine({ s }: { s: NonNullable<FinancialPreview["savings"]> }) {
  const formatMoney = useMoneyFormat();
  const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);
  const extras = [
    s.installment > 0 ? `la cuota baja ${formatMoney(s.installment)}` : s.installment < 0 ? `la cuota sube ${formatMoney(-s.installment)}` : null,
    s.installmentsLess > 0
      ? plural(s.installmentsLess, "1 cuota menos", "cuotas menos")
      : s.installmentsLess < 0
        ? plural(-s.installmentsLess, "1 cuota más", "cuotas más")
        : null,
    s.endDateAfter && s.endDateBefore && s.endDateAfter !== s.endDateBefore ? `terminas el ${fullDate(s.endDateAfter)} (antes el ${fullDate(s.endDateBefore)})` : null,
  ].filter(Boolean);
  const head =
    s.costs > 0 ? (
      <>
        Con las condiciones nuevas pagas <strong>{formatMoney(s.costs)} menos</strong> en intereses y cargos
      </>
    ) : s.costs < 0 ? (
      <>
        Con las condiciones nuevas pagas <strong>{formatMoney(-s.costs)} más</strong> en intereses y cargos
      </>
    ) : (
      <>Los intereses y cargos que faltan quedan iguales</>
    );
  return (
    <>
      <p className={`ff-savings${s.costs < 0 ? " is-cost" : ""}`} role="status">
        {head}
        {extras.length ? `: ${extras.join(", ")}.` : "."}
      </p>
      <p className="ff-hint">Si el banco cobra algo por el cambio (estudio de crédito, comisión), agrégalo como cargo para que la comparación sea justa.</p>
    </>
  );
}

/** Cómo quedan las cuotas pendientes: antes (lo anotado) y después (con la tasa y los datos de hoy). */
function Comparison({ p }: { p: FinancialPreview }) {
  const formatMoney = useMoneyFormat();
  const b = p.before;
  const a = p.after!;
  const rows: { label: string; before: string; after: string }[] = [
    { label: "Cuotas por pagar", before: String(b.pendingCount), after: String(a.count) },
    { label: "Cuota", before: formatMoney(b.installmentAmount), after: formatMoney(a.typicalPayment) },
    { label: "Total por pagar", before: formatMoney(b.pendingTotal), after: formatMoney(a.total) },
    { label: "Intereses por pagar", before: b.pendingInterest === null ? "Sin dato" : formatMoney(b.pendingInterest), after: formatMoney(a.interest) },
    { label: "Seguros y cargos", before: b.pendingCharges === null ? "Sin dato" : formatMoney(b.pendingCharges), after: formatMoney(a.charges) },
    { label: "Próxima cuota", before: b.nextDueDate ? fullDate(b.nextDueDate) : "—", after: fullDate(a.firstDueDate) },
    { label: "Última cuota", before: b.endDate ? fullDate(b.endDate) : "—", after: a.endDate ? fullDate(a.endDate) : "—" },
  ];
  return (
    <div className="ff-compare" role="region" aria-label="Antes y después">
      <table className="ff-compare__table">
        <thead>
          <tr>
            <th scope="col">
              <span className="ff-sr">Dato</span>
            </th>
            <th scope="col">Antes</th>
            <th scope="col">Después</th>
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
        </tbody>
      </table>
      <ul className="ff-compare__notes">
        {b.paidCount > 0 && <li>{b.paidCount === 1 ? "La cuota pagada no cambia." : `Las ${b.paidCount} cuotas pagadas no cambian.`}</li>}
        {p.replacedCount > 0 && (
          <li>
            {p.replacedCount === 1 ? "La cuota pendiente se reemplaza" : `Las ${p.replacedCount} cuotas pendientes se reemplazan`} por las nuevas: quedan guardadas en el historial, no se borran.
          </li>
        )}
        <li>El saldo de tus cuentas no cambia por esto.</li>
      </ul>
    </div>
  );
}

/** Las cuotas vencidas sin marcar: o ya se pagaron, o el saldo de hoy ya las incluye. */
function OverdueChoice({ p, value, onChange }: { p: FinancialPreview; value: OverdueAction | null; onChange: (v: OverdueAction) => void }) {
  const formatMoney = useMoneyFormat();
  const total = p.overdue.reduce((s, i) => s + i.amount, 0);
  const n = p.overdue.length;
  return (
    <div className="ff-overdue" role="group" aria-labelledby="cf-overdue-title">
      <h4 id="cf-overdue-title" className="ff-terms__title">
        {n === 1 ? "Hay 1 cuota vencida sin marcar" : `Hay ${n} cuotas vencidas sin marcar`}
      </h4>
      <ul className="ff-overdue__list">
        {p.overdue.map((i) => (
          <li key={i.id}>
            {fullDate(i.dueDate)} · {formatMoney(i.amount)}
          </li>
        ))}
      </ul>
      <Radio.Group className="ff-choices" value={value} onChange={(e) => onChange(e.target.value as OverdueAction)}>
        <Radio value="PAID" className="ff-choice">
          <strong>{n === 1 ? "La pagué" : "Las pagué"}</strong>
          <span>
            Se marcan como pagadas en su fecha, desde la cuenta del crédito: el saldo de esa cuenta baja {formatMoney(total)}.
          </span>
        </Radio>
        <Radio value="INCLUDED_IN_BALANCE" className="ff-choice">
          <strong>El saldo de hoy ya {n === 1 ? "la incluye" : "las incluye"}</strong>
          <span>No se marcan como pagadas: quedan en el historial y lo que debes hoy ya las cuenta.</span>
        </Radio>
      </Radio.Group>
    </div>
  );
}
