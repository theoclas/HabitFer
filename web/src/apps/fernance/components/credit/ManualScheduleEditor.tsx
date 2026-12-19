import { DeleteOutlined, PlusOutlined, SnippetsOutlined } from "@ant-design/icons";
import { Button, DatePicker, Input } from "antd";
import dayjs from "dayjs";
import { useState } from "react";
import { parseScheduleText, type ManualRowForm } from "../../credit-form";
import { addMonthsKey, formatMoney } from "../../money";
import { MoneyInput } from "../MoneyInput";

type Props = {
  value: ManualRowForm[];
  onChange: (next: ManualRowForm[]) => void;
  /** «manual»: el cronograma completo del banco (con partes opcionales). «custom»: solo las cuotas distintas. */
  variant: "manual" | "custom";
  maxRows?: number;
};

let seq = 0;
const newKey = () => `row-${Date.now()}-${seq++}`;

/** Escribir o pegar el cronograma del banco: una cuota por línea, con su fecha y su valor. */
export function ManualScheduleEditor({ value, onChange, variant, maxRows = 600 }: Props) {
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasted, setPasted] = useState("");
  const [pasteNote, setPasteNote] = useState<string | null>(null);
  const manual = variant === "manual";
  const total = value.reduce((s, r) => s + (r.amount ?? 0), 0);

  const update = (key: string, patch: Partial<ManualRowForm>) => onChange(value.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const remove = (key: string) => onChange(value.filter((r) => r.key !== key));
  const add = () => {
    const last = [...value].reverse().find((r) => r.dueDate);
    onChange([...value, { key: newKey(), dueDate: last?.dueDate ? addMonthsKey(last.dueDate, 1) : null, amount: last?.amount ?? null }]);
  };
  const readPaste = () => {
    const { rows, skipped } = parseScheduleText(pasted);
    if (!rows.length) {
      setPasteNote("No encontré cuotas. Pon una por línea: la fecha y el valor, por ejemplo «13/01/2027 299.015».");
      return;
    }
    onChange(rows.slice(0, maxRows).map((r) => ({ key: newKey(), dueDate: r.dueDate, amount: r.amount })));
    setPasteNote(
      `Leí ${rows.length} ${rows.length === 1 ? "cuota" : "cuotas"}.` +
        (skipped.length ? ` No entendí ${skipped.length === 1 ? "la línea" : "las líneas"} ${skipped.slice(0, 8).join(", ")}${skipped.length > 8 ? "…" : ""}: revísalas abajo.` : ""),
    );
    setPasted("");
    setPasteOpen(false);
  };

  return (
    <div className="ff-manual">
      <div className="ff-actions">
        <Button icon={<SnippetsOutlined />} onClick={() => setPasteOpen((o) => !o)} aria-expanded={pasteOpen}>
          Pegar desde el banco
        </Button>
        <Button icon={<PlusOutlined />} onClick={add} disabled={value.length >= maxRows}>
          Agregar cuota
        </Button>
      </div>
      {pasteOpen && (
        <div className="ff-manual__paste">
          <Input.TextArea
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            autoSize={{ minRows: 4, maxRows: 10 }}
            placeholder={"13/01/2027  299.015\n13/02/2027  299.015\n…"}
            aria-label="Cronograma pegado"
          />
          <div className="ff-actions">
            <Button type="primary" onClick={readPaste} disabled={!pasted.trim()}>
              Leer las cuotas
            </Button>
            <Button onClick={() => setPasteOpen(false)}>Cerrar</Button>
          </div>
        </div>
      )}
      {pasteNote && (
        <p className="ff-hint" role="status">
          {pasteNote}
        </p>
      )}
      {value.length === 0 ? (
        <p className="ff-hint">{manual ? "Todavía no hay cuotas. Agrégalas una por una o pega el cronograma." : "Sin cuotas distintas: todas serán de la cuota normal."}</p>
      ) : (
        <ol className="ff-manual__list">
          {value.map((r, k) => (
            <li key={r.key} className="ff-manual__row">
              <span className="ff-manual__n" aria-hidden="true">
                {k + 1}
              </span>
              <DatePicker
                format="D MMM YYYY"
                aria-label={`Fecha de la cuota ${k + 1}`}
                value={r.dueDate ? dayjs(r.dueDate) : null}
                status={r.dueDate ? undefined : "error"}
                onChange={(d) => update(r.key, { dueDate: d ? d.format("YYYY-MM-DD") : null })}
              />
              <MoneyInput cents aria-label={`Valor de la cuota ${k + 1}`} value={r.amount ?? undefined} status={r.amount ? undefined : "error"} onChange={(v) => update(r.key, { amount: v ?? null })} />
              {manual && (
                <>
                  <MoneyInput cents allowZero placeholder="Capital (opcional)" aria-label={`Capital de la cuota ${k + 1}`} value={r.principal ?? undefined} onChange={(v) => update(r.key, { principal: v ?? null })} />
                  <MoneyInput cents allowZero placeholder="Intereses (opcional)" aria-label={`Intereses de la cuota ${k + 1}`} value={r.interest ?? undefined} onChange={(v) => update(r.key, { interest: v ?? null })} />
                </>
              )}
              <Button type="text" danger icon={<DeleteOutlined />} aria-label={`Quitar la cuota ${k + 1}`} onClick={() => remove(r.key)} />
            </li>
          ))}
        </ol>
      )}
      {value.length > 0 && (
        <p className="ff-hint">
          {value.length} {value.length === 1 ? "cuota" : "cuotas"} · suman {formatMoney(total)}
        </p>
      )}
    </div>
  );
}
