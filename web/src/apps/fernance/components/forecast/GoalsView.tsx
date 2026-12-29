import { PlusOutlined } from "@ant-design/icons";
import { App, Button, Popconfirm, Skeleton } from "antd";
import { useCallback, useEffect, useState } from "react";
import { apiErrorMessage } from "../../../habitfer/format";
import { archiveGoal, deleteGoal, fetchGoals, restoreGoal } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { GOAL_KIND_ICONS, GOAL_STATUS_LABELS, goalStatusTone } from "../../forecast";
import { formatMoney, fullDate } from "../../money";
import { monthTitle } from "../../planning";
import type { Goal, GoalsResponse } from "../../types";
import { EmptyState } from "../bits";
import { GoalFormModal } from "./GoalFormModal";

const n = (v: string | number | null | undefined) => Number(v ?? 0);
const pctText = (v: number) => `${v.toFixed(1).replace(".", ",").replace(/,0$/, "")} %`;

function GoalCard({
  g,
  uncovered,
  onEdit,
  onChanged,
}: {
  g: Goal;
  uncovered: boolean;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const { message } = App.useApp();
  const p = g.progress;
  const pct = Math.max(0, Math.min(100, n(p.pct)));
  const [busy, setBusy] = useState(false);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      message.success(ok);
      onChanged();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo."));
    } finally {
      setBusy(false);
    }
  };

  const progressText =
    g.kind === "DEBT_LOAD"
      ? `Tu carga: ${g.current === null ? "—" : pctText(g.current)} · meta: ${g.targetPct === null ? "—" : pctText(g.targetPct)}${g.startPct !== null ? ` (empezaste en ${pctText(g.startPct)})` : ""}`
      : g.kind === "DEBT_PAYOFF"
        ? `Has pagado ${formatMoney(g.current ?? 0)} de ${formatMoney(g.startAmount ?? 0)} · faltan ${formatMoney(p.remaining)}`
        : `Llevas ${formatMoney(g.current ?? 0)} de ${formatMoney(g.targetAmount ?? 0)} · faltan ${formatMoney(p.remaining)}`;

  return (
    <li className={`ff-goal${g.archivedAt ? " is-archived" : ""}`}>
      <div className="ff-goal__top">
        <span className="ff-goal__name">
          <span aria-hidden="true">{GOAL_KIND_ICONS[g.kind]} </span>
          {g.name}
        </span>
        <span className={`ff-chip ${goalStatusTone(p.status)}`}>{GOAL_STATUS_LABELS[p.status]}</span>
      </div>
      <span className="ff-row__meta">
        {g.kindName} · prioridad {g.priority}
        {g.targetDate ? ` · para el ${fullDate(g.targetDate)}` : ""}
        {g.accountName ? ` · en ${g.accountName}${g.useAccountBalance ? " (su saldo)" : ""}` : ""}
        {g.kind === "DEBT_PAYOFF" ? ` · ${g.debtNames.length ? g.debtNames.join(", ") : "todas tus deudas"}` : ""}
      </span>
      <span className="ff-progress" role="img" aria-label={`Avance: ${pctText(pct)}`}>
        <i style={{ width: `${pct}%` }} />
      </span>
      <span className="ff-goal__nums">
        <span>{progressText}</span>
        <b>{pctText(n(p.pct))}</b>
      </span>
      <ul className="ff-goal__facts">
        {/* Lo que necesitas al mes y cuándo llegas ya vienen en `texts` (los calcula la API). */}
        {g.monthlyContribution !== null && !p.estimatedDate && <li>Piensas aportar {formatMoney(g.monthlyContribution)} al mes.</li>}
        {p.deviation !== null && n(p.deviation) !== 0 && (
          <li>
            Vas {formatMoney(Math.abs(n(p.deviation)))} {n(p.deviation) > 0 ? "adelante" : "atrás"} de lo que deberías llevar hoy ({formatMoney(p.expectedNow)}).
          </li>
        )}
        {p.texts.map((t) => (
          <li key={t}>{t}</li>
        ))}
        {g.notes.map((t) => (
          <li key={t}>{t}</li>
        ))}
        {uncovered && <li className="ff-goal__warn">Su aporte no cabe en lo que te sobra al mes.</li>}
      </ul>
      {g.note && <p className="ff-hint">{g.note}</p>}
      <span className="ff-actions">
        {g.archivedAt ? (
          <Button size="small" loading={busy} onClick={() => void act(() => restoreGoal(g.id), "Meta restaurada")}>
            Restaurar
          </Button>
        ) : (
          <>
            <Button size="small" onClick={onEdit}>
              Cambiar
            </Button>
            <Button size="small" loading={busy} onClick={() => void act(() => archiveGoal(g.id), "Meta archivada")}>
              Archivar
            </Button>
          </>
        )}
        <Popconfirm
          title="¿Borrar esta meta?"
          description="Solo se borra la meta: tus cuentas y movimientos no cambian."
          okText="Borrar"
          cancelText="Cancelar"
          onConfirm={() => void act(() => deleteGoal(g.id), "Meta borrada")}
        >
          <Button size="small" danger disabled={busy}>
            Borrar
          </Button>
        </Popconfirm>
      </span>
    </li>
  );
}

/**
 * Tus metas: ahorro, fondo de emergencia, una compra, salir de deudas o bajar la carga. Con su avance, lo que falta,
 * el aporte que necesitan y los conflictos entre ellas (la misma plata para dos cosas). Nunca crean movimientos.
 */
export function GoalsView() {
  const { dataVersion } = useFinanceContext();
  const [data, setData] = useState<GoalsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ open: boolean; goal: Goal | null }>({ open: false, goal: null });
  const [showArchived, setShowArchived] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await fetchGoals());
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudieron cargar tus metas."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  if (error)
    return (
      <EmptyState title="No se pudieron cargar tus metas" action={<Button onClick={() => void load()}>Reintentar</Button>}>
        {error}
      </EmptyState>
    );
  if (!data) return <Skeleton active paragraph={{ rows: 5 }} />;

  const uncovered = new Set(data.uncovered);

  return (
    <div className="ff-goals">
      <section className="ff-card" aria-labelledby="ff-goals-title">
        <div className="ff-card__head">
          <h2 id="ff-goals-title" className="ff-section-title">
            Tus metas
          </h2>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ open: true, goal: null })}>
            Nueva meta
          </Button>
        </div>
        <p className="ff-hint">
          {data.available !== null && data.availableMonth ? (
            <>
              En {monthTitle(data.availableMonth)} te sobran <b className={n(data.available) < 0 ? "ff-amount--out" : undefined}>{formatMoney(data.available)}</b> después
              de responsabilidades, día a día, pagos de créditos y ahorro (sin contar lo extraordinario): de ahí salen los aportes de tus metas.
            </>
          ) : (
            "Anota tus ingresos fijos para saber cuánto te sobra al mes para tus metas."
          )}
        </p>
        {data.conflicts.map((c) => (
          <p key={c.text} className="ff-note ff-note--warning">
            {c.text}
          </p>
        ))}
        {data.goals.length === 0 ? (
          <EmptyState title="Aún no tienes metas">Ponte una: un fondo de emergencia, una compra, salir de una deuda o bajar tu carga.</EmptyState>
        ) : (
          <ul className="ff-goals__list">
            {data.goals.map((g) => (
              <GoalCard key={g.id} g={g} uncovered={uncovered.has(g.id)} onEdit={() => setForm({ open: true, goal: g })} onChanged={() => void load()} />
            ))}
          </ul>
        )}
        {data.archived.length > 0 && (
          <>
            <button type="button" className="ff-linkbtn" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)}>
              {showArchived ? "Ocultar las archivadas" : `Ver las archivadas (${data.archived.length})`}
            </button>
            {showArchived && (
              <ul className="ff-goals__list">
                {data.archived.map((g) => (
                  <GoalCard key={g.id} g={g} uncovered={false} onEdit={() => undefined} onChanged={() => void load()} />
                ))}
              </ul>
            )}
          </>
        )}
        <p className="ff-hint">Las metas son para planear: no mueven plata ni crean movimientos.</p>
      </section>
      <GoalFormModal
        open={form.open}
        goal={form.goal}
        debts={data.debts}
        load={data.load}
        onClose={() => setForm({ open: false, goal: null })}
        onDone={() => void load()}
      />
    </div>
  );
}
