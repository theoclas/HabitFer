import { App, DatePicker, Input, Modal, Select } from "antd";
import dayjs from "dayjs";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "../../habitfer/format";
import { updateCredit } from "../api";
import { todayKey } from "../../../utils/dates";
import { useFinanceContext } from "../context/FinanceContext";
import { generalFormFromCredit, generalPayload, type GeneralForm } from "../credit-form";
import { unitWord } from "../money";
import { reminderForm, reminderPayload, type ReminderForm } from "../open-credit";
import type { Credit } from "../types";
import { Field } from "./credit/Field";
import { GeneralFields, referenceError } from "./credit/GeneralFields";
import { ReminderFields } from "./credit/ReminderFields";
import { MoneyInput } from "./MoneyInput";

type Props = {
  open: boolean;
  /** El crédito que se edita (para crear uno nuevo está el asistente). */
  credit: Credit;
  onClose: () => void;
  onDone: (credit: Credit) => void;
};

/** Editar un crédito: nombre, cuenta, la cuota de referencia (solo los de antes) y sus datos generales. */
export function CreditFormModal({ open, credit, onClose, onDone }: Props) {
  const { message } = App.useApp();
  const { accounts } = useFinanceContext();
  const [name, setName] = useState(credit.name);
  const [accountId, setAccountId] = useState(credit.accountId);
  const [installment, setInstallment] = useState<number | null>(credit.installmentAmount);
  const [general, setGeneral] = useState<GeneralForm>(() => generalFormFromCredit(credit));
  const [baseRate, setBaseRate] = useState<number | null>(credit.fxBaseRate ?? null);
  const [baseDate, setBaseDate] = useState<string | null>(credit.fxBaseDate ?? null);
  const foreign = credit.currency !== "COP";
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const simple = credit.mode === "SIMPLE";
  const noDate = credit.mode === "OPEN";
  const [reminder, setReminder] = useState<ReminderForm>(() => reminderForm(credit.open));

  useEffect(() => {
    if (!open) return;
    setName(credit.name);
    setAccountId(credit.accountId);
    setInstallment(credit.installmentAmount);
    setGeneral(generalFormFromCredit(credit));
    setBaseRate(credit.fxBaseRate ?? null);
    setBaseDate(credit.fxBaseDate ?? null);
    setReminder(reminderForm(credit.open));
    setTried(false);
  }, [open, credit]);

  const nameError = tried && !name.trim() ? "Ponle un nombre." : null;
  const installmentError = tried && simple && !installment ? "Escribe el valor de la cuota." : null;
  const refError = referenceError(general.reference);

  const submit = async () => {
    setTried(true);
    if (!name.trim() || (simple && !installment) || refError) return;
    setSaving(true);
    try {
      const saved = await updateCredit(credit.id, {
        name: name.trim(),
        accountId,
        ...(simple && installment ? { installmentAmount: installment } : {}),
        ...(foreign && baseRate && (baseRate !== credit.fxBaseRate || baseDate !== credit.fxBaseDate) ? { fxBaseRate: baseRate, ...(baseDate ? { fxBaseDate: baseDate } : {}) } : {}),
        ...generalPayload(general, true),
        ...(noDate ? reminderPayload(reminder) : {}),
      });
      message.success(noDate ? "Deuda actualizada" : "Crédito actualizado");
      onDone(saved);
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar el crédito"));
    } finally {
      setSaving(false);
    }
  };

  const options = accounts.map((a) => ({ value: a.id, label: a.currency === credit.currency ? a.name : `${a.name} (${a.currency})` }));
  if (!accounts.some((a) => a.id === credit.accountId)) options.unshift({ value: credit.accountId, label: credit.account.name });

  return (
    <Modal
      open={open}
      title={noDate ? "Editar deuda" : "Editar crédito"}
      okText="Guardar"
      cancelText="Cancelar"
      confirmLoading={saving}
      onOk={() => void submit()}
      onCancel={onClose}
      destroyOnHidden
      width={640}
    >
      <div className="ff-form">
        <div className="ff-grid2">
          <Field id="ed-name" label="Nombre" error={nameError}>
            <Input id="ed-name" value={name} maxLength={120} status={nameError ? "error" : undefined} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field id="ed-account" label="Cuenta" extra={credit.paidCount ? "Los pagos que ya hiciste se quedan en la cuenta de donde salieron." : undefined}>
            <Select id="ed-account" value={accountId} onChange={(v: string) => setAccountId(v)} options={options} />
          </Field>
        </div>
        {simple && (
          <Field id="ed-installment" label="Cuota de referencia" extra="Para cambiar las cuotas que faltan usa «Rehacer cuotas»." error={installmentError}>
            <MoneyInput id="ed-installment" value={installment ?? undefined} status={installmentError ? "error" : undefined} onChange={(v) => setInstallment(v ?? null)} />
          </Field>
        )}
        {noDate && (
          <>
            <Field id="ed-planned" label="Pago sugerido al mes (opcional)" extra="Con él puedo calcular cuándo terminas. Si un mes no lo pagas, no pasa nada.">
              <MoneyInput id="ed-planned" cents currency={credit.currency} value={general.plannedPayment ?? undefined} onChange={(v) => setGeneral((g) => ({ ...g, plannedPayment: v ?? null }))} />
            </Field>
            <ReminderFields idPrefix="ed-rem" value={reminder} onChange={setReminder} />
          </>
        )}
        {!simple && !noDate && <p className="ff-hint">La cuota de este crédito sale de su tabla: para cambiarla usa «Cambiar condiciones».</p>}
        {foreign && (
          <div className="ff-grid2">
            <Field id="ed-fx-rate" label={`Tasa con que anotaste la deuda (pesos por ${unitWord(credit.currency)})`} extra="Desde ella se mide la diferencia en cambio. No cambia lo que debes ni lo ya pagado.">
              <MoneyInput id="ed-fx-rate" cents currency="COP" value={baseRate ?? undefined} onChange={(v) => setBaseRate(v ?? null)} />
            </Field>
            <Field id="ed-fx-date" label="Día de esa tasa">
              <DatePicker
                id="ed-fx-date"
                format="D MMM YYYY"
                style={{ width: "100%" }}
                value={baseDate ? dayjs(baseDate) : null}
                disabledDate={(d) => d.format("YYYY-MM-DD") > todayKey()}
                onChange={(d) => setBaseDate(d ? d.format("YYYY-MM-DD") : null)}
              />
            </Field>
          </div>
        )}
        <h3 className="ff-terms__title">Datos generales</h3>
        <GeneralFields value={general} onChange={(patch) => setGeneral((g) => ({ ...g, ...patch }))} idPrefix="ed-g" showKind open={noDate} />
      </div>
    </Modal>
  );
}
