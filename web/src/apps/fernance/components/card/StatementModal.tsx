import { App, DatePicker, Input, Modal } from "antd";
import dayjs from "dayjs";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "../../../habitfer/format";
import { createCardStatement, updateCardStatement } from "../../api";
import { currencyHasCents } from "../../money";
import type { CardDetail, CardStatement, CardStatementPayload } from "../../types";
import { Field } from "../credit/Field";
import { MoneyInput } from "../MoneyInput";

type Draft = {
  statementDate: string | null;
  dueDate: string | null;
  totalDue: number | null;
  minimumDue: number | null;
  interestCharged: number | null;
  feesCharged: number | null;
  note: string;
};

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

function initial(card: CardDetail, s: CardStatement | null): Draft {
  if (s)
    return {
      statementDate: s.statementDate,
      dueDate: s.dueDate,
      totalDue: s.totalDue,
      minimumDue: s.minimumDue,
      interestCharged: s.interestCharged,
      feesCharged: s.feesCharged,
      note: s.note ?? "",
    };
  // Lo más probable: el último corte que ya pasó y su fecha límite.
  const last = card.cycles?.last ?? null;
  return { statementDate: last?.cutoff ?? null, dueDate: last?.due ?? null, totalDue: null, minimumDue: null, interestCharged: null, feesCharged: null, note: "" };
}

/** Anotar el extracto tal como lo manda el banco: corte, fecha límite, pago total y pago mínimo. */
export function StatementModal({
  card,
  statement,
  open,
  onClose,
  onSaved,
}: {
  card: CardDetail;
  statement: CardStatement | null;
  open: boolean;
  onClose: () => void;
  onSaved: (c: CardDetail) => void;
}) {
  const { message } = App.useApp();
  const [d, setD] = useState<Draft>(() => initial(card, statement));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cents = currencyHasCents(card.currency);
  const prefix = cents ? card.currency : "$";

  useEffect(() => {
    if (open) {
      setD(initial(card, statement));
      setError(null);
    }
  }, [open, card, statement]);

  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const problem = !d.statementDate
    ? "Escribe la fecha de corte."
    : !d.dueDate
      ? "Escribe la fecha límite de pago."
      : d.dueDate <= d.statementDate
        ? "La fecha límite de pago va después de la fecha de corte."
        : d.totalDue === null
          ? "Escribe el pago total del extracto (si no debes nada, 0)."
          : d.minimumDue !== null && d.minimumDue > d.totalDue
            ? "El pago mínimo no puede ser más que el pago total."
            : null;

  const save = async () => {
    if (problem || !d.statementDate || !d.dueDate || d.totalDue === null) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    const payload: CardStatementPayload = {
      statementDate: d.statementDate,
      dueDate: d.dueDate,
      totalDue: d.totalDue,
      minimumDue: d.minimumDue,
      interestCharged: d.interestCharged,
      feesCharged: d.feesCharged,
      note: d.note.trim(),
    };
    try {
      const c = statement ? await updateCardStatement(statement.id, payload) : await createCardStatement(card.id, payload);
      message.success(statement ? "Extracto actualizado" : "Extracto anotado: el próximo pago sale de aquí");
      onSaved(c);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudo guardar el extracto"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={statement ? "Editar extracto" : "Anotar el extracto"}
      okText="Guardar"
      cancelText="Cancelar"
      confirmLoading={saving}
      onOk={() => void save()}
      onCancel={onClose}
      destroyOnHidden
      width={560}
    >
      <div className="ff-form-stack">
        <p className="ff-hint">Cópialo tal como sale en el extracto del banco. Con el extracto, el pago deja de ser estimado.</p>
        <div className="ff-grid2">
          <Field id="ff-st-cut" label="Fecha de corte" help="corte">
            <DatePicker
              id="ff-st-cut"
              value={d.statementDate ? dayjs(d.statementDate) : null}
              onChange={(x) => set({ statementDate: x ? x.format("YYYY-MM-DD") : null })}
              format="D MMM YYYY"
              style={{ width: "100%" }}
            />
          </Field>
          <Field id="ff-st-due" label="Fecha límite de pago" help="fechaLimite">
            <DatePicker
              id="ff-st-due"
              value={d.dueDate ? dayjs(d.dueDate) : null}
              onChange={(x) => set({ dueDate: x ? x.format("YYYY-MM-DD") : null })}
              format="D MMM YYYY"
              style={{ width: "100%" }}
            />
          </Field>
        </div>
        <div className="ff-grid2">
          <Field id="ff-st-total" label="Pago total">
            <MoneyInput id="ff-st-total" cents={cents} prefix={prefix} allowZero value={d.totalDue ?? undefined} onChange={(v) => set({ totalDue: num(v) })} />
          </Field>
          <Field id="ff-st-min" label="Pago mínimo" help="minimoTarjeta">
            <MoneyInput id="ff-st-min" cents={cents} prefix={prefix} allowZero value={d.minimumDue ?? undefined} onChange={(v) => set({ minimumDue: num(v) })} />
          </Field>
        </div>
        <div className="ff-grid2">
          <Field id="ff-st-int" label="Intereses del mes (opcional)">
            <MoneyInput id="ff-st-int" cents={cents} prefix={prefix} allowZero value={d.interestCharged ?? undefined} onChange={(v) => set({ interestCharged: num(v) })} />
          </Field>
          <Field id="ff-st-fees" label="Cuota de manejo y comisiones (opcional)">
            <MoneyInput id="ff-st-fees" cents={cents} prefix={prefix} allowZero value={d.feesCharged ?? undefined} onChange={(v) => set({ feesCharged: num(v) })} />
          </Field>
        </div>
        <Input value={d.note} onChange={(e) => set({ note: e.target.value })} placeholder="Nota (opcional)" aria-label="Nota" maxLength={300} />
        {error && (
          <p className="ff-note ff-note--error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
