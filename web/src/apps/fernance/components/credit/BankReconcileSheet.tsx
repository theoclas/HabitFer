import { App, Button, Checkbox, DatePicker, Drawer, Input, Radio } from "antd";
import axios from "axios";
import dayjs from "dayjs";
import { useMemo, useRef, useState } from "react";
import { useIsMobile } from "../../../../hooks/useIsMobile";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { previewReconcile, saveReconciliation } from "../../api";
import { DAY_COUNT_LABELS } from "../../credit-form";
import { keyFor } from "../../credit-payments";
import { formatMoneyIn, fullDate, keepMoneyTogether } from "../../money";
import { emptyStatement, installmentChoiceText, statementPayload, STATUS_INFO, type StatementForm } from "../../reconcile";
import type { BankStatement, CorrectionOptions, Credit, InstallmentChoice, ReconcileCause, ReconcilePreview } from "../../types";
import { FfHelp } from "../FfHelp";
import { MoneyInput } from "../MoneyInput";
import { Field } from "./Field";
import { BeforeAfterTable, CauseList, ReconcileChip, ReconcileTable } from "./ReconcileParts";
import { EngineNote } from "./SolvePreview";
import { useLiveApi } from "./useLiveApi";

type Props = {
  open: boolean;
  credit: Credit;
  /** Se le puede registrar un pago o cambiar las condiciones (activo y con cuotas por pagar). */
  changeable: boolean;
  onClose: () => void;
  /** Se guardó. `applied` = además se corrigió el crédito. */
  onDone: (credit: Credit, applied: boolean) => void;
  /** Vuelve a cargar el crédito (cuando la API dice que cambió mientras tanto). */
  onStale: () => Promise<void>;
  onPay: () => void;
  onChangeTerms: () => void;
};

/** Comparar un crédito con el extracto del banco y, solo si lo confirmas, corregirlo. */
export function BankReconcileSheet({ open, ...props }: Props) {
  const isMobile = useIsMobile();
  return (
    <Drawer
      title="Conciliar con el banco"
      open={open}
      onClose={props.onClose}
      placement={isMobile ? "bottom" : "right"}
      size={isMobile ? "92dvh" : 620}
      rootClassName="ff-drawer ff-wizard"
      destroyOnHidden
      styles={{ body: { padding: 0, display: "flex", flexDirection: "column", overflow: "hidden" }, wrapper: isMobile ? { maxWidth: "100vw" } : undefined }}
    >
      {open && <Body {...props} />}
    </Drawer>
  );
}

type MoneyField = Exclude<keyof StatementForm, "date" | "nextDueDate">;
const PARTS: { key: MoneyField; label: string }[] = [
  { key: "principal", label: "Capital" },
  { key: "interest", label: "Intereses corrientes" },
  { key: "lateInterest", label: "Intereses de mora" },
  { key: "insurance", label: "Seguros" },
  { key: "fees", label: "Otros cargos" },
  { key: "total", label: "Saldo total" },
];

function Body({ credit, changeable, onClose, onDone, onStale, onPay, onChangeTerms }: Omit<Props, "open">) {
  const { message } = App.useApp();
  const today = todayKey();
  const from = credit.terms?.paymentsFrom ?? credit.terms?.effectiveFrom ?? null;
  const [form, setForm] = useState<StatementForm>(() => emptyStatement(today));
  const [note, setNote] = useState("");
  const [step, setStep] = useState<"compare" | "correct">("compare");
  const [options, setOptions] = useState<CorrectionOptions>({});
  const [saving, setSaving] = useState(false);
  // El dato que falta para poder corregir: al volver, se señala en su campo.
  const [missing, setMissing] = useState<{ field: string; text: string } | null>(null);
  // Sube cuando el crédito se vuelve a cargar: la comparación se pide otra vez.
  const [version, setVersion] = useState(0);
  const keyRef = useRef<{ body: string; key: string } | null>(null);

  const statement = statementPayload(form);
  const fetcher = useMemo(
    () =>
      ({ v: _v, ...p }: { statement: BankStatement; correct?: CorrectionOptions; v: number }, signal: AbortSignal) =>
        previewReconcile(credit.id, p, signal),
    [credit.id],
  );
  const live = useLiveApi(statement ? { statement, v: version, ...(step === "correct" ? { correct: options } : {}) } : null, fetcher, step === "correct" ? 0 : 450);
  const p: ReconcilePreview | null = live.error ? null : live.data;
  const fresh = Boolean(p && !live.loading);
  const set = <K extends keyof StatementForm>(key: K, value: StatementForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setMissing(null);
  };
  const errorOf = (key: string) => (live.error && live.field === key ? live.error : missing?.field === key ? missing.text : null);
  const known = ["date", "nextDueDate", "nextPayment", ...PARTS.map((x) => x.key)];

  const save = async (apply: boolean) => {
    if (!statement || !p || !fresh || (apply && !p.correction)) return;
    const body = {
      statement,
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(apply && p.correction ? { apply: { ...options, token: p.correction.token } } : {}),
    };
    // Lo mismo reenviado (doble clic, reintento) lleva la misma clave: la API lo guarda una sola vez.
    keyRef.current = keyFor(keyRef.current, body);
    setSaving(true);
    try {
      const r = await saveReconciliation(credit.id, { ...body, idempotencyKey: keyRef.current.key, stateToken: p.stateToken });
      if (r.duplicate) message.info("Esa conciliación ya estaba guardada: no se repitió.");
      else if (apply && p.correction)
        message.success(`Crédito corregido: el ${fullDate(statement.date)} debías ${formatMoneyIn(p.correction.after.currentDebt, credit.currency)}. Si algo quedó mal, puedes deshacer la corrección aquí mismo.`, 6);
      else message.success("Comparación guardada en el historial. El crédito no cambió.");
      onDone(r.credit, apply);
      onClose();
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        message.warning(apiErrorMessage(err, "El crédito cambió mientras tanto. Ya cargué lo último: revísalo otra vez."));
        keyRef.current = null;
        await onStale();
        setVersion((v) => v + 1);
      } else {
        message.error(apiErrorMessage(err, "No se pudo guardar"));
      }
    } finally {
      setSaving(false);
    }
  };

  const blockedField = p?.blocked?.field && known.includes(p.blocked.field) ? p.blocked.field : null;

  if (step === "correct")
    return (
      <>
        <div className="ff-wizard__scroll" key="correct">
          {!p?.blocked && (
            <p className="ff-hint">
              Así quedaría <strong>{credit.name}</strong> con el extracto del {fullDate(form.date)}. Todavía no ha cambiado nada.
            </p>
          )}
          {live.error && (
            <p className="ff-note ff-note--error" role="alert">
              {keepMoneyTogether(live.error)}
            </p>
          )}
          {p?.blocked && (
            <p className="ff-note ff-note--warning" role="alert">
              {keepMoneyTogether(p.blocked.text)}
            </p>
          )}
          {!live.error && !p?.blocked && !p?.correction && <p className="ff-hint">Calculando…</p>}
          {p?.correction && (
            <div className={`ff-recon__plan${live.loading ? " is-loading" : ""}`} aria-busy={live.loading}>
              <CorrectionChoices choices={p.correction.choices} currency={credit.currency} onChange={(o) => setOptions((prev) => ({ ...prev, ...o }))} />
              <section className="ff-recon__block" aria-labelledby="recon-ba-title">
                <h3 id="recon-ba-title" className="ff-section-title">
                  Antes y después
                </h3>
                <BeforeAfterTable before={p.correction.before} after={p.correction.after} currency={credit.currency} />
                {p.correction.dropped.map((d) => (
                  <p key={d.dueDate} className="ff-note ff-note--warning">
                    Se quita la cuota del {fullDate(d.dueDate)} ({formatMoneyIn(d.left, credit.currency)}
                    {d.partial ? " que le faltaban" : ""}): el banco ya no la espera.
                  </p>
                ))}
                {p.correction.messages.map((m, k) => (
                  <EngineNote key={`${m.code}-${k}`} m={{ ...m, text: keepMoneyTogether(m.text) }} />
                ))}
              </section>
              <section className="ff-recon__block" aria-labelledby="recon-check-title">
                <h3 id="recon-check-title" className="ff-section-title">
                  ¿Queda cuadrado? <ReconcileChip status={p.correction.check.status} />
                </h3>
                <p className="ff-hint">
                  {p.correction.check.status === "DIFFERENT" ? "Con la corrección todavía queda algo distinto:" : "Con la corrección, este extracto cuadra con FerFinance."}
                </p>
                <CauseList causes={p.correction.check.causes} />
              </section>
              <p className="ff-note ff-note--info">
                No toca tus pagos, tus cuentas ni tus movimientos. Las cuotas de antes quedan guardadas: puedes deshacer la corrección en el historial mientras no registres pagos nuevos.
              </p>
            </div>
          )}
        </div>
        <footer className="ff-wizard__foot">
          <Button
            size="large"
            type={blockedField ? "primary" : "default"}
            onClick={() => {
              setStep("compare");
              setOptions({});
              if (!blockedField || !p?.blocked) return;
              setMissing({ field: blockedField, text: p.blocked.text });
              // El campo se dibuja al volver: se enfoca en el siguiente cuadro.
              window.setTimeout(() => document.getElementById(`recon-${blockedField}`)?.focus(), 0);
            }}
          >
            {blockedField ? "Escribir ese dato" : "Volver"}
          </Button>
          <Button size="large" type="primary" loading={saving} disabled={!fresh || !p?.correction || saving} onClick={() => void save(true)}>
            Aplicar la corrección
          </Button>
        </footer>
      </>
    );

  const canCorrect = Boolean(p && !p.blocked);
  const causeAction = (c: ReconcileCause) => {
    if (!changeable || c.harmless) return null;
    if (c.action === "REGISTER_PAYMENT")
      return (
        <Button size="small" onClick={onPay}>
          Registrar el pago
        </Button>
      );
    if (c.action === "CHANGE_TERMS")
      return (
        <Button size="small" onClick={onChangeTerms}>
          Cambiar condiciones
        </Button>
      );
    return null;
  };

  return (
    <>
      <div className="ff-wizard__scroll" key="compare">
        <p className="ff-hint">
          Copia lo que dice el extracto de <strong>{credit.name}</strong>. Con el capital o el saldo total ya se puede comparar; lo que no traiga, déjalo vacío. <FfHelp term="conciliar" />
        </p>
        <div className="ff-grid2">
          <Field id="recon-date" label="Fecha del extracto" error={errorOf("date")}>
            <DatePicker
              id="recon-date"
              format="D MMM YYYY"
              allowClear={false}
              style={{ width: "100%" }}
              value={dayjs(form.date)}
              disabledDate={(d) => {
                const k = d.format("YYYY-MM-DD");
                return k > today || Boolean(from && k < from);
              }}
              onChange={(d) => d && set("date", d.format("YYYY-MM-DD"))}
            />
          </Field>
        </div>
        <div className="ff-recon__fields">
          {PARTS.map((x) => (
            <Field key={x.key} id={`recon-${x.key}`} label={x.label} error={errorOf(x.key)}>
              <MoneyInput cents allowZero id={`recon-${x.key}`} value={form[x.key] ?? undefined} onChange={(v) => set(x.key, v ?? null)} />
            </Field>
          ))}
          <Field id="recon-nextPayment" label="Próxima cuota" error={errorOf("nextPayment")}>
            <MoneyInput cents allowZero id="recon-nextPayment" value={form.nextPayment ?? undefined} onChange={(v) => set("nextPayment", v ?? null)} />
          </Field>
          <Field id="recon-nextDueDate" label="Fecha de vencimiento" error={errorOf("nextDueDate")}>
            <DatePicker
              id="recon-nextDueDate"
              format="D MMM YYYY"
              placeholder="Escoge el día"
              style={{ width: "100%" }}
              value={form.nextDueDate ? dayjs(form.nextDueDate) : null}
              disabledDate={(d) => d.format("YYYY-MM-DD") < form.date}
              onChange={(d) => set("nextDueDate", d ? d.format("YYYY-MM-DD") : null)}
            />
          </Field>
        </div>

        <section className="ff-recon" aria-labelledby="recon-title" aria-busy={live.loading} aria-live="polite">
          <h3 id="recon-title" className="ff-section-title">
            Comparación {p && <ReconcileChip status={p.status} />}
          </h3>
          {!statement && <p className="ff-hint">Escribe el capital o el saldo total para comparar.</p>}
          {statement && live.loading && !p && <p className="ff-hint">Comparando…</p>}
          {live.error && !known.includes(live.field ?? "") && (
            <p className="ff-note ff-note--error" role="alert">
              {keepMoneyTogether(live.error)}
            </p>
          )}
          {p && (
            <div className={`ff-recon__plan${live.loading ? " is-loading" : ""}`}>
              <p className="ff-hint">{STATUS_INFO[p.status].text}</p>
              <ReconcileTable rows={p.result.rows} currency={credit.currency} />
              {p.result.messages.map((m, k) => (
                <EngineNote key={`${m.code}-${k}`} m={{ ...m, text: keepMoneyTogether(m.text) }} />
              ))}
              {p.result.causes.length > 0 && (
                <>
                  <h4 className="ff-terms__title">¿De dónde sale la diferencia?</h4>
                  <CauseList causes={p.result.causes} action={causeAction} />
                </>
              )}
              {p.status === "DIFFERENT" && p.blocked && <p className="ff-note ff-note--warning">{keepMoneyTogether(p.blocked.text)}</p>}
              <Field id="recon-note" label="Nota (opcional)">
                <Input id="recon-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Ej.: extracto de diciembre" />
              </Field>
            </div>
          )}
        </section>
      </div>

      <footer className="ff-wizard__foot">
        <Button size="large" type={canCorrect ? "default" : "primary"} loading={saving} disabled={!fresh || saving} onClick={() => void save(false)}>
          {canCorrect ? "Solo guardar" : "Guardar en el historial"}
        </Button>
        {canCorrect && (
          <Button size="large" type="primary" disabled={!fresh || saving} onClick={() => setStep("correct")}>
            Ver la corrección
          </Button>
        )}
      </footer>
    </>
  );
}

function CorrectionChoices({
  choices,
  currency,
  onChange,
}: {
  choices: NonNullable<ReconcilePreview["correction"]>["choices"];
  currency: string;
  onChange: (o: CorrectionOptions) => void;
}) {
  const { installment, dayCount } = choices;
  if (!installment && !dayCount) return null;
  return (
    <section className="ff-recon__block" aria-label="Lo que puedes escoger">
      {installment && (
        <fieldset className="ff-pay__strategy">
          <legend className="ff-terms__title">El banco dice otra próxima cuota. ¿Qué hacemos?</legend>
          <Radio.Group className="ff-choices" value={installment.selected} onChange={(e) => onChange({ installment: e.target.value as InstallmentChoice })}>
            {installment.options.map((o) => {
              const t = installmentChoiceText(o, installment.bank, installment.ours, currency);
              return (
                <Radio key={o} value={o} className="ff-choice">
                  <strong>{keepMoneyTogether(t.title)}</strong>
                  <span>{t.text}</span>
                </Radio>
              );
            })}
          </Radio.Group>
        </fieldset>
      )}
      {dayCount && (
        <Checkbox checked={dayCount.selected} onChange={(e) => onChange({ bankDayCount: e.target.checked })}>
          Contar los días de intereses como el banco: {DAY_COUNT_LABELS[dayCount.bank].toLowerCase()}
        </Checkbox>
      )}
    </section>
  );
}
