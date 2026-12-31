import { App, Input, Modal } from "antd";
import axios from "axios";
import { useEffect, useState } from "react";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { convertToOpen, updateOwed } from "../../api";
import { formatMoneyIn } from "../../money";
import { monthlyReminder, reminderPayload, type ReminderForm } from "../../open-credit";
import type { Credit } from "../../types";
import { MoneyInput } from "../MoneyInput";
import { Field } from "./Field";
import { ReminderFields } from "./ReminderFields";

type Props = { open: boolean; credit: Credit; onClose: () => void; onDone: (credit: Credit) => void; onStale: () => Promise<void> };

/** «Cambiar lo que debo»: te prestaron más, o estaba mal anotado. Los abonos no se tocan. */
export function UpdateOwedModal({ open, credit, onClose, onDone, onStale }: Props) {
  const { message } = App.useApp();
  const seen = credit.open?.owed ?? 0;
  const [owed, setOwed] = useState<number | null>(seen);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setOwed(seen);
    setNote("");
  }, [open, seen]);

  const save = async () => {
    if (!owed) return;
    setSaving(true);
    try {
      onDone(await updateOwed(credit.id, { owed, seenOwed: seen, ...(note.trim() ? { note: note.trim() } : {}) }));
      message.success("Listo: cambié lo que debes");
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo cambiar lo que debes"));
      if (axios.isAxiosError(err) && err.response?.status === 409) await onStale();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} title="Cambiar lo que debo" okText="Guardar" cancelText="Volver" confirmLoading={saving} okButtonProps={{ disabled: !owed || owed === seen }} onOk={() => void save()} onCancel={onClose} destroyOnHidden>
      <div className="ff-form-stack">
        <p className="ff-hint">
          Hoy aparece que debes {formatMoneyIn(seen, credit.currency)}. Cámbialo si te prestaron más o si estaba mal anotado. Si lo que hiciste fue pagar, usa «Abonar»: así
          sale de tu cuenta.
        </p>
        <Field id="owed-new" label="Lo que debes hoy">
          <MoneyInput id="owed-new" cents currency={credit.currency} value={owed ?? undefined} onChange={(v) => setOwed(v ?? null)} />
        </Field>
        <Field id="owed-note" label="¿Por qué? (opcional)">
          <Input id="owed-note" value={note} maxLength={300} placeholder="Ej.: me prestó otra vez" onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

/** «Quitar las cuotas»: el crédito queda sin fecha fija con lo que le falta. Se puede deshacer mientras no tenga abonos. */
export function ConvertOpenModal({ open, credit, onClose, onDone }: Omit<Props, "onStale">) {
  const { message } = App.useApp();
  const [reminder, setReminder] = useState<ReminderForm>(() => monthlyReminder(todayKey()));
  const [planned, setPlanned] = useState<number | null>(credit.plannedPayment);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setReminder(monthlyReminder(todayKey()));
    setPlanned(credit.plannedPayment);
  }, [open, credit.plannedPayment]);

  const save = async () => {
    setSaving(true);
    try {
      onDone(await convertToOpen(credit.id, { ...(reminder.every ? reminderPayload(reminder) : {}), plannedPayment: planned }));
      message.success("Listo: esta deuda ya no tiene fecha fija");
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudieron quitar las cuotas"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} title="¿Dejar esta deuda sin fecha fija?" okText="Quitar las cuotas" cancelText="Volver" confirmLoading={saving} onOk={() => void save()} onCancel={onClose} destroyOnHidden>
      <div className="ff-form-stack">
        <p>
          Seguirás debiendo <strong>{formatMoneyIn(credit.pendingTotal, credit.currency)}</strong>, pero sin cuotas ni vencimientos: abonas lo que quieras, cuando quieras. Lo que ya
          pagaste no cambia. Puedes volver a tus cuotas mientras no hagas abonos nuevos.
        </p>
        <Field id="conv-planned" label="Pago sugerido al mes (opcional)">
          <MoneyInput id="conv-planned" cents currency={credit.currency} value={planned ?? undefined} onChange={(v) => setPlanned(v ?? null)} />
        </Field>
        <ReminderFields idPrefix="conv-rem" value={reminder} onChange={setReminder} />
      </div>
    </Modal>
  );
}
