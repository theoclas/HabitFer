import { AuditOutlined, UndoOutlined } from "@ant-design/icons";
import { App, Button, Input, Modal, Skeleton } from "antd";
import dayjs from "dayjs";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "../../../habitfer/format";
import { fetchReconciliations, undoAdjustment } from "../../api";
import { formatMoneyIn, fullDate } from "../../money";
import type { Credit, Reconciliation } from "../../types";
import { FfHelp } from "../FfHelp";
import { Field } from "./Field";
import { BeforeAfterTable, CauseList, ReconcileChip, ReconcileTable } from "./ReconcileParts";

const dayOf = (iso: string) => fullDate(dayjs(iso).format("YYYY-MM-DD"));

type Props = {
  credit: Credit;
  /** Abre la hoja para comparar (null = crédito cancelado). */
  onReconcile: (() => void) | null;
  onChanged: (credit: Credit) => void;
};

/** Las conciliaciones guardadas del crédito, con lo que se corrigió y la forma de deshacerlo. */
export function BankReconcileHistory({ credit, onReconcile, onChanged }: Props) {
  const [data, setData] = useState<Reconciliation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undoing, setUndoing] = useState<Reconciliation | null>(null);

  // Se vuelve a pedir cada vez que el crédito cambia: un pago nuevo puede impedir deshacer.
  useEffect(() => {
    let alive = true;
    setError(null);
    fetchReconciliations(credit.id)
      .then((d) => alive && setData(d.reconciliations))
      .catch((err: unknown) => alive && setError(apiErrorMessage(err, "No se pudo cargar el historial de conciliaciones.")));
    return () => {
      alive = false;
    };
  }, [credit]);

  return (
    <section className="ff-card" aria-labelledby="recon-history-title">
      <div className="ff-card__head">
        <h3 id="recon-history-title" className="ff-section-title ff-help-label">
          Conciliaciones con el banco <FfHelp term="conciliar" />
        </h3>
        {onReconcile && (
          <Button size="small" icon={<AuditOutlined />} onClick={onReconcile}>
            Conciliar
          </Button>
        )}
      </div>
      {error ? (
        <p className="ff-note ff-note--error" role="alert">
          {error}
        </p>
      ) : !data ? (
        <Skeleton active paragraph={{ rows: 2 }} />
      ) : data.length === 0 ? (
        <p className="ff-hint">Todavía no has comparado este crédito con un extracto.</p>
      ) : (
        <ul className="ff-payhist__list">
          {data.map((r) => (
            <HistoryItem key={r.id} item={r} currency={credit.currency} onUndo={() => setUndoing(r)} />
          ))}
        </ul>
      )}
      <UndoModal item={undoing} currency={credit.currency} onClose={() => setUndoing(null)} onDone={onChanged} />
    </section>
  );
}

function HistoryItem({ item: r, currency, onUndo }: { item: Reconciliation; currency: string; onUndo: () => void }) {
  const a = r.adjustment;
  const undone = a?.status === "UNDONE";
  return (
    <li className={`ff-payhist__item${undone ? " is-reversed" : ""}`}>
      <div className="ff-payhist__head">
        <span className="ff-row__main">
          <span className="ff-row__title">Extracto del {fullDate(r.statement.date)}</span>
          <span className="ff-row__meta">
            <ReconcileChip status={r.status} />
            {a && <span className={`ff-chip${undone ? "" : " ff-chip--ok"}`}>{undone ? "Corrección deshecha" : "Crédito corregido"}</span>}
            comparado el {dayOf(r.createdAt)}
          </span>
        </span>
        {a?.canUndo && (
          <span className="ff-payhist__actions">
            <Button size="small" icon={<UndoOutlined />} onClick={onUndo}>
              Deshacer
            </Button>
          </span>
        )}
      </div>
      {a && (
        <span className="ff-row__meta">
          {undone ? (
            <>
              Se deshizo{a.undoneAt ? ` el ${dayOf(a.undoneAt)}` : ""}
              {a.undoReason ? `: ${a.undoReason}` : ""}. El crédito volvió a como estaba.
            </>
          ) : (
            <>
              La deuda de ese día pasó de {formatMoneyIn(a.summary.before.currentDebt, currency)} a {formatMoneyIn(a.summary.after.currentDebt, currency)}.
            </>
          )}
        </span>
      )}
      {a && !undone && a.undoBlocked && <span className="ff-row__meta">{a.undoBlocked}</span>}
      {r.note && <span className="ff-row__meta">«{r.note}»</span>}
      <details className="ff-payhist__detail">
        <summary>Ver la comparación</summary>
        <div className="ff-recon__saved">
          <ReconcileTable rows={r.result.rows} currency={currency} />
          <CauseList causes={r.result.causes} />
          {a && (
            <>
              <h4 className="ff-terms__title">{undone ? "Lo que se había corregido" : "Lo que se corrigió"}</h4>
              <BeforeAfterTable before={a.summary.before} after={a.summary.after} currency={currency} />
            </>
          )}
        </div>
      </details>
    </li>
  );
}

function UndoModal({ item, currency, onClose, onDone }: { item: Reconciliation | null; currency: string; onClose: () => void; onDone: (credit: Credit) => void }) {
  const { message } = App.useApp();
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (item) setReason("");
  }, [item]);

  const a = item?.adjustment ?? null;
  const undo = async () => {
    if (!a) return;
    setSaving(true);
    try {
      const r = await undoAdjustment(a.id, reason.trim() || undefined);
      message.success("Corrección deshecha: el crédito volvió a como estaba.");
      onDone(r.credit);
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo deshacer la corrección"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={Boolean(item)} title="¿Deshacer esta corrección?" okText="Deshacer" cancelText="Volver" confirmLoading={saving} onOk={() => void undo()} onCancel={onClose} destroyOnHidden>
      {item && a && (
        <div className="ff-form-stack">
          <p>
            Vuelven las condiciones y las cuotas de antes del extracto del {fullDate(item.statement.date)}: ese día debías {formatMoneyIn(a.summary.before.currentDebt, currency)}, no{" "}
            {formatMoneyIn(a.summary.after.currentDebt, currency)}. La comparación queda en el historial.
          </p>
          <Field id="undo-reason" label="¿Por qué? (opcional)">
            <Input id="undo-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Ej.: era el extracto de otro crédito" />
          </Field>
        </div>
      )}
    </Modal>
  );
}
