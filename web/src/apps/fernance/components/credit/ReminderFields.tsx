import { DatePicker, Select } from "antd";
import dayjs from "dayjs";
import { todayKey } from "../../../../utils/dates";
import { firstReminder, REMINDER_EVERY, REMINDER_LABELS, type ReminderForm } from "../../open-credit";
import type { ReminderEvery } from "../../types";
import { Field } from "./Field";

/** Cada cuánto recordar el abono de una deuda sin fecha fija, y desde qué día. */
export function ReminderFields({ value, onChange, idPrefix }: { value: ReminderForm; onChange: (v: ReminderForm) => void; idPrefix: string }) {
  return (
    <div className="ff-grid2">
      <Field id={`${idPrefix}-every`} label="¿Te recuerdo abonar?" extra={value.every ? "Sale en tus avisos ese día, hasta que abones algo. Nunca cuenta como vencida." : undefined}>
        <Select
          id={`${idPrefix}-every`}
          value={value.every ?? "NONE"}
          onChange={(v: ReminderEvery | "NONE") => onChange(v === "NONE" ? { every: null, from: null } : { every: v, from: firstReminder(v, todayKey()) })}
          options={[{ value: "NONE", label: "No me recuerdes" }, ...REMINDER_EVERY.map((k) => ({ value: k, label: REMINDER_LABELS[k] }))]}
        />
      </Field>
      {value.every && (
        <Field id={`${idPrefix}-from`} label="Primer recordatorio">
          <DatePicker
            id={`${idPrefix}-from`}
            format="D MMM YYYY"
            allowClear={false}
            style={{ width: "100%" }}
            value={value.from ? dayjs(value.from) : null}
            onChange={(d) => d && onChange({ ...value, from: d.format("YYYY-MM-DD") })}
          />
        </Field>
      )}
    </div>
  );
}
