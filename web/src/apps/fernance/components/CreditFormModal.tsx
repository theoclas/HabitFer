import { App, Input, Modal, Select } from "antd";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "../../habitfer/format";
import { updateCredit } from "../api";
import { useFinanceContext } from "../context/FinanceContext";
import { generalFormFromCredit, generalPayload, type GeneralForm } from "../credit-form";
import type { Credit } from "../types";
import { Field } from "./credit/Field";
import { GeneralFields, referenceError } from "./credit/GeneralFields";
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
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const simple = credit.mode === "SIMPLE";

  useEffect(() => {
    if (!open) return;
    setName(credit.name);
    setAccountId(credit.accountId);
    setInstallment(credit.installmentAmount);
    setGeneral(generalFormFromCredit(credit));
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
        ...generalPayload(general, true),
      });
      message.success("Crédito actualizado");
      onDone(saved);
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar el crédito"));
    } finally {
      setSaving(false);
    }
  };

  const options = accounts.map((a) => ({ value: a.id, label: a.name }));
  if (!accounts.some((a) => a.id === credit.accountId)) options.unshift({ value: credit.accountId, label: credit.account.name });

  return (
    <Modal
      open={open}
      title="Editar crédito"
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
        {!simple && <p className="ff-hint">La cuota de este crédito sale de su tabla: para cambiarla usa «Cambiar condiciones».</p>}
        <h3 className="ff-terms__title">Datos generales</h3>
        <GeneralFields value={general} onChange={(patch) => setGeneral((g) => ({ ...g, ...patch }))} idPrefix="ed-g" showKind />
      </div>
    </Modal>
  );
}
