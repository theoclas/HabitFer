import { Button, Skeleton } from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { fetchResponsibilities } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { dueLabel, formatMoneyIn, keepMoneyTogether } from "../../money";
import { paidShare } from "../../responsibilities";
import type { ResponsibilitiesView } from "../../types";
import { DateBlock } from "../bits";
import { ConfirmOccurrenceModal, type ConfirmTarget } from "../plan/ConfirmOccurrenceModal";

const BASE = "/app/fernance/responsibilities";
const SHOWN = 4;

/**
 * En el Resumen: lo que va pagado de las responsabilidades del mes y lo que falta, con «Pagar» a la mano. Las sumas
 * vienen de la API (la misma pantalla de Responsabilidades), aquí no se calcula nada.
 */
export function ResponsibilitiesCard() {
  const navigate = useNavigate();
  const { scopeParams, accounts, dataVersion, bumpData } = useFinanceContext();
  const [view, setView] = useState<ResponsibilitiesView | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmTarget | null>(null);
  const book = scopeParams.book ?? (scopeParams.accountId ? accounts.find((a) => a.id === scopeParams.accountId)?.type : undefined);

  const load = useCallback(async () => {
    try {
      setView(await fetchResponsibilities({ book, brief: true }));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [book]);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const items = useMemo(() => (view ? view.groups.flatMap((g) => g.items) : []), [view]);
  const next = useMemo(() => {
    // Si ya se pagó todo, la próxima fecha (de cualquiera).
    const dates = items.flatMap((i) => (i.next ? [{ name: i.name, date: i.next.date }] : [])).sort((a, b) => a.date.localeCompare(b.date));
    return dates[0] ?? null;
  }, [items]);

  if (failed)
    return (
      <section className="ff-card" aria-labelledby="ff-resp-card-title">
        <h2 id="ff-resp-card-title" className="ff-section-title">
          Responsabilidades del mes
        </h2>
        <p className="ff-hint">No se pudieron cargar.</p>
        <Button size="small" onClick={() => void load()}>
          Reintentar
        </Button>
      </section>
    );
  if (!view)
    return (
      <section className="ff-card" aria-label="Responsabilidades del mes">
        <Skeleton active paragraph={{ rows: 2 }} title={false} />
      </section>
    );

  const t = view.totals;
  const money = (v: number) => keepMoneyTogether(formatMoneyIn(v, view.currency));
  const empty = view.groups.length === 0;
  const late = t.overdue > 0;

  return (
    <section className={`ff-card${late ? " ff-card--late" : ""}`} aria-labelledby="ff-resp-card-title">
      <div className="ff-card__head">
        <h2 id="ff-resp-card-title" className="ff-section-title">
          Responsabilidades del mes
        </h2>
        <Button type="link" size="small" onClick={() => navigate(BASE)}>
          {empty ? "Abrir" : "Ver todas"}
        </Button>
      </div>

      {empty ? (
        <>
          <p className="ff-hint">Arriendo, servicios, suscripciones, pasajes: anótalos y aquí verás lo que falta pagar cada mes.</p>
          <Button size="small" onClick={() => navigate(`${BASE}?nueva=1`)}>
            Agregar una
          </Button>
        </>
      ) : (
        <>
          <div className="ff-resp-sum">
            <span>
              Pagado <strong>{money(t.paid)}</strong> de {money(t.month)}
            </span>
            <span className={late ? "ff-resp-sum__late" : undefined}>{late ? `Se pasó la fecha: ${money(t.overdue)}` : `Falta ${money(t.pending)}`}</span>
          </div>
          <div className="ff-progress" role="img" aria-label={`Pagado ${paidShare(t.paid, t.month)} %`}>
            <i style={{ width: `${paidShare(t.paid, t.month)}%` }} />
          </div>
          {view.due.length === 0 ? (
            <p className="ff-hint">
              Ya pagaste todo lo de este mes.
              {next ? ` Lo próximo: ${next.name}, ${dueLabel(next.date, view.today)}.` : ""}
            </p>
          ) : (
            <div className="ff-list" role="list">
              {view.due.slice(0, SHOWN).map((d) => {
                const item = items.find((i) => i.id === d.id);
                const overdue = d.status === "OVERDUE";
                return (
                  <div key={`${d.id}:${d.dueDate}`} className="ff-row" role="listitem">
                    <DateBlock dateKey={d.date} />
                    <span className="ff-row__main">
                      <span className="ff-row__title">{d.name}</span>
                      <span className="ff-row__meta">
                        <span className={overdue ? "ff-chip ff-chip--late" : d.status === "TODAY" ? "ff-chip ff-chip--gold" : "ff-chip"}>
                          {overdue ? "se pasó la fecha" : dueLabel(d.date, view.today)}
                        </span>{" "}
                        <span className="ff-amount">
                          {d.estimated ? "≈ " : ""}
                          {formatMoneyIn(d.amount, d.currency)}
                        </span>
                      </span>
                    </span>
                    {item && (
                      <Button
                        size="small"
                        type={overdue ? "primary" : "default"}
                        onClick={() => setConfirm({ recurring: item, dueDate: d.dueDate, date: d.date })}
                        aria-label={`Pagar ${d.name}`}
                      >
                        Pagar
                      </Button>
                    )}
                  </div>
                );
              })}
              {view.due.length > SHOWN && (
                <Button type="link" size="small" className="ff-more" onClick={() => navigate(BASE)}>
                  Ver las otras {view.due.length - SHOWN}
                </Button>
              )}
            </div>
          )}
        </>
      )}
      <ConfirmOccurrenceModal target={confirm} onClose={() => setConfirm(null)} onDone={bumpData} />
    </section>
  );
}
