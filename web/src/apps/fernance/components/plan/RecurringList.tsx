import { EditOutlined, InboxOutlined, PlusOutlined, UndoOutlined } from "@ant-design/icons";
import { App, Button, Dropdown, Skeleton, Switch } from "antd";
import { useState } from "react";
import { apiErrorMessage } from "../../../habitfer/format";
import { archiveRecurring, restoreRecurring, unconfirmRecurring } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { formatMoneyIn, fullDate } from "../../money";
import { recurrenceText } from "../../planning";
import { ACCOUNT_KIND_ICONS, RECURRING_TYPE_LABELS, type Recurring, type RecurringType } from "../../types";
import { EmptyState } from "../bits";
import type { ConfirmTarget } from "./ConfirmOccurrenceModal";

const GROUP_TITLE: Record<RecurringType, string> = { INCOME: "Lo que entra", EXPENSE: "Lo que sale", TRANSFER: "Lo que mueves entre cuentas" };

type Props = {
  items: Recurring[] | null;
  archived: Recurring[] | null;
  showArchived: boolean;
  onShowArchived: (v: boolean) => void;
  error: string | null;
  onRetry: () => void;
  onNew: () => void;
  onEdit: (r: Recurring) => void;
  onConfirm: (t: ConfirmTarget) => void;
  onChanged: () => void;
  today: string;
};

/** Tus fijos: la quincena, el arriendo, los servicios. Cada vez que toca, lo confirmas y ahí sí se anota. */
export function RecurringList({ items, archived, showArchived, onShowArchived, error, onRetry, onNew, onEdit, onConfirm, onChanged, today }: Props) {
  const { message, modal } = App.useApp();
  const { bumpData } = useFinanceContext();
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (id: string, fn: () => Promise<unknown>, ok: string, fail: string) => {
    setBusy(id);
    try {
      await fn();
      message.success(ok);
      onChanged();
      bumpData();
    } catch (err) {
      message.error(apiErrorMessage(err, fail));
    } finally {
      setBusy(null);
    }
  };

  const archive = (r: Recurring) =>
    modal.confirm({
      title: `¿Archivar «${r.name}»?`,
      content: "Deja de salir en el calendario y en tu mes. Lo que ya confirmaste se queda en tus movimientos. Lo puedes restaurar.",
      okText: "Archivar",
      cancelText: "Cancelar",
      onOk: () => run(r.id, () => archiveRecurring(r.id), "Fijo archivado", "No se pudo archivar"),
    });

  const undo = (r: Recurring) => {
    const last = r.lastConfirmed;
    if (!last) return;
    modal.confirm({
      title: "¿Deshacer la última vez?",
      content: last.linked
        ? `La del ${fullDate(last.dueDate)} vuelve a quedar pendiente. El movimiento con que la marcaste se queda.`
        : last.transactionId
        ? `Se borra el movimiento que se anotó al confirmar la del ${fullDate(last.dueDate)}, y esa vez vuelve a quedar pendiente.`
        : `La del ${fullDate(last.dueDate)} vuelve a quedar pendiente.`,
      okText: "Deshacer",
      okType: "danger",
      cancelText: "Cancelar",
      onOk: () => run(r.id, () => unconfirmRecurring(r.id, last.dueDate), "Listo: esa vez quedó pendiente otra vez", "No se pudo deshacer"),
    });
  };

  if (error)
    return (
      <EmptyState title="No se pudieron cargar tus fijos" action={<Button onClick={onRetry}>Reintentar</Button>}>
        {error}
      </EmptyState>
    );
  if (!items) return <Skeleton active paragraph={{ rows: 4 }} />;

  return (
    <section className="ff-card" aria-labelledby="ff-fijos-title">
      <div className="ff-card__head">
        <h2 id="ff-fijos-title" className="ff-section-title">
          Tus fijos
        </h2>
        <Button type="primary" icon={<PlusOutlined />} onClick={onNew}>
          Nuevo fijo
        </Button>
      </div>
      <p className="ff-hint">
        Lo que se repite: la quincena, el arriendo, los servicios, el ahorro. Sale en el calendario como proyectado y no toca tu saldo hasta que lo
        confirmas.
      </p>
      {items.length === 0 && (
        <EmptyState title="Todavía no tienes fijos">
          Agrega tu quincena y tus gastos fijos para ver cuánto te queda cada mes y en qué día te puedes quedar corto.
        </EmptyState>
      )}
      {(["INCOME", "EXPENSE", "TRANSFER"] as RecurringType[]).map((t) => {
        const list = items.filter((r) => r.type === t);
        if (!list.length) return null;
        return (
          <div key={t} className="ff-fijos__group">
            <h3 className="ff-budget__title">{GROUP_TITLE[t]}</h3>
            <ul className="ff-fijos">
              {list.map((r) => {
                // Lo que ya tocó y falta confirmar: lo de días pasados y lo de hoy.
                const dueToday = r.next && r.next.date <= today && !r.pending.some((p) => p.dueDate === r.next?.dueDate) ? [r.next] : [];
                const due = [...r.pending, ...dueToday];
                return (
                  <li key={r.id} className={`ff-fijo${due.length ? " ff-fijo--due" : ""}`}>
                    <div className="ff-fijo__main">
                      <span className="ff-fijo__name">
                        {r.categoryIcon && <span aria-hidden="true">{r.categoryIcon} </span>}
                        {r.name}
                        {r.estimated && <span className="ff-chip ff-chip--gold">estimado</span>}
                        {r.family && <span className="ff-chip">familia</span>}
                        {r.extraordinary && <span className="ff-chip">extraordinario</span>}
                      </span>
                      <span className="ff-row__meta">
                        {recurrenceText(r)} · <span aria-hidden="true">{ACCOUNT_KIND_ICONS[r.accountKind]}</span> {r.accountName}
                        {r.type === "TRANSFER" && r.toAccountName ? ` → ${r.toAccountName}` : ""}
                        {r.endDate ? ` · hasta el ${fullDate(r.endDate)}` : ""}
                      </span>
                      {r.next && r.next.date > today && <span className="ff-row__meta">Próxima: {fullDate(r.next.date)}</span>}
                    </div>
                    <div className="ff-fijo__end">
                      <b className={r.type === "INCOME" ? "ff-amount--in" : undefined}>{formatMoneyIn(r.amount, r.currency)}</b>
                      <span className="ff-actions">
                        <Button size="small" icon={<EditOutlined />} aria-label={`Editar «${r.name}»`} onClick={() => onEdit(r)} />
                        <Dropdown
                          trigger={["click"]}
                          menu={{
                            items: [
                              ...(r.lastConfirmed ? [{ key: "undo", icon: <UndoOutlined />, label: "Deshacer la última vez" }] : []),
                              { key: "archive", icon: <InboxOutlined />, label: "Archivar" },
                            ],
                            onClick: ({ key }) => (key === "undo" ? undo(r) : archive(r)),
                          }}
                        >
                          <Button size="small" loading={busy === r.id} aria-label={`Más opciones de «${r.name}»`}>
                            ···
                          </Button>
                        </Dropdown>
                      </span>
                    </div>
                    {due.length > 0 && (
                      <div className="ff-fijo__due">
                        {due.slice(0, 3).map((o) => (
                          <Button key={o.dueDate} size="small" type="primary" onClick={() => onConfirm({ recurring: r, dueDate: o.dueDate, date: o.date })}>
                            {r.type === "INCOME" ? "¿Llegó" : "¿Pagaste"} la del {fullDate(o.dueDate)}?
                          </Button>
                        ))}
                        {due.length > 3 && <span className="ff-hint">y {due.length - 3} más</span>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}

      <label className="ff-field--switch">
        <Switch size="small" checked={showArchived} onChange={onShowArchived} /> Ver los archivados
      </label>
      {showArchived &&
        (archived === null ? (
          <Skeleton active paragraph={{ rows: 2 }} />
        ) : archived.length === 0 ? (
          <p className="ff-hint">No tienes fijos archivados.</p>
        ) : (
          <ul className="ff-fijos ff-fijos--archived">
            {archived.map((r) => (
              <li key={r.id} className="ff-fijo">
                <div className="ff-fijo__main">
                  <span className="ff-fijo__name">{r.name}</span>
                  <span className="ff-row__meta">
                    {RECURRING_TYPE_LABELS[r.type]} · {recurrenceText(r)} · {formatMoneyIn(r.amount, r.currency)}
                  </span>
                </div>
                <div className="ff-fijo__end">
                  <Button size="small" loading={busy === r.id} onClick={() => void run(r.id, () => restoreRecurring(r.id), "Fijo restaurado", "No se pudo restaurar")}>
                    Restaurar
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}
