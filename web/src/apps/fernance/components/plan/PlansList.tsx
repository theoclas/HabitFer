import { Button, Skeleton } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { apiErrorMessage } from "../../../habitfer/format";
import { fetchPlans } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { formatMoneyIn, fullDate, monthYear } from "../../money";
import type { PlanDebt, PlansOverview } from "../../types";
import { EmptyState } from "../bits";
import { FfHelp } from "../FfHelp";
import { PlanEditor } from "./PlanEditor";

const BASE = "/app/fernance";

function DebtRow({ d, open, onOpen }: { d: PlanDebt; open: boolean; onOpen: () => void }) {
  const p = d.projection;
  const fm = (v: string | number) => formatMoneyIn(v, d.currency);
  return (
    <li className={`ff-plandebt${open ? " is-open" : ""}`}>
      <div className="ff-plandebt__main">
        <span className="ff-fijo__name">
          <span aria-hidden="true">{d.kind === "card" ? "💳 " : "🏦 "}</span>
          {d.name}
          {d.plan ? <span className="ff-chip ff-chip--gold">Con plan</span> : <span className="ff-chip">{d.open ? (d.plannedPayment ? "Pago sugerido" : "Sin fecha fija") : "Va con la cuota"}</span>}
          {p.rateEstimated && <span className="ff-chip ff-chip--gold">Tasa estimada</span>}
          {p.rateUnknown && <span className="ff-chip ff-chip--late">Sin tasa</span>}
        </span>
        <span className="ff-row__meta">
          Debes {fm(d.balance)}
          {d.rateLabel ? ` · ${d.rateLabel}` : ""}
          {d.ownership && d.ownership !== "OWN" ? " · no es solo tuya" : ""}
        </span>
        <span className="ff-row__meta">
          {p.payoffDate ? `Terminas en ${monthYear(p.payoffDate)}` : d.open ? "Sin fecha de fin: abonas cuando puedas" : "Con lo planeado no termina"}
          {!d.open && <> · intereses que faltan: {fm(p.totalInterest)}</>}
        </span>
      </div>
      <div className="ff-fijo__end">
        <Button size="small" type={open ? "default" : "primary"} onClick={onOpen} aria-expanded={open}>
          {open ? "Cerrar" : d.plan ? "Ver el plan" : "Hacer un plan"}
        </Button>
        <Link className="ff-linkbtn" to={d.kind === "card" ? `${BASE}/cards/${d.accountId}` : `${BASE}/credits/${d.id}`}>
          {d.kind === "card" ? "Ver tarjeta" : "Ver crédito"}
        </Link>
      </div>
    </li>
  );
}

/**
 * Tus planes para salir de deudas: cuándo terminas cada una con lo que piensas pagar, y qué pasa si cambias el plan.
 * Todo es proyección: nada mueve plata.
 */
export function PlansList() {
  const { dataVersion } = useFinanceContext();
  const [data, setData] = useState<PlansOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [allSteps, setAllSteps] = useState(false);
  const editorRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await fetchPlans());
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudieron cargar tus deudas."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  useEffect(() => {
    if (openKey) editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [openKey]);

  if (error)
    return (
      <EmptyState title="No se pudieron cargar tus deudas" action={<Button onClick={() => void load()}>Reintentar</Button>}>
        {error}
      </EmptyState>
    );
  if (!data) return <Skeleton active paragraph={{ rows: 5 }} />;
  if (data.debts.length === 0)
    return (
      <EmptyState title="No tienes deudas que planear">
        Cuando tengas un crédito con saldo o una tarjeta con deuda, aquí planeas cuánto pagar y ves cuándo terminas.
      </EmptyState>
    );

  const open = data.debts.find((d) => d.key === openKey) ?? null;

  return (
    <>
      <section className="ff-card" aria-labelledby="ff-plans-title">
        <div className="ff-card__head">
          <h2 id="ff-plans-title" className="ff-section-title">
            Tu plan para salir de deudas
          </h2>
          <FfHelp term="proyectado" />
        </div>
        <div className="ff-cta">
          <p>
            {data.debtFreeDate ? (
              <>
                Con lo que tienes planeado quedas <b>sin deudas el {fullDate(data.debtFreeDate)}</b>.
              </>
            ) : (
              "Con lo planeado alguna deuda no termina: revisa su plan o súbele el pago."
            )}
          </p>
        </div>
        {data.timeline.length > 0 && (
          <ol className="ff-plantimeline">
            {(allSteps ? data.timeline : data.timeline.slice(0, 6)).map((t) => (
              <li key={t.key}>
                <b>{monthYear(t.payoffDate)}</b>: terminas {t.name}
                {Number(t.freedMonthly) > 0 ? ` y te quedan ${formatMoneyIn(t.freedMonthly, t.currency)} libres al mes` : ""}.
              </li>
            ))}
          </ol>
        )}
        {data.timeline.length > 6 && (
          <button type="button" className="ff-linkbtn" onClick={() => setAllSteps((v) => !v)} aria-expanded={allSteps}>
            {allSteps ? "Ver menos" : `Ver las ${data.timeline.length} deudas en orden`}
          </button>
        )}
        <ul className="ff-plandebts">
          {data.debts.map((d) => (
            <DebtRow key={d.key} d={d} open={openKey === d.key} onOpen={() => setOpenKey((k) => (k === d.key ? null : d.key))} />
          ))}
        </ul>
        {data.notes.map((t) => (
          <p key={t} className="ff-note">
            {t}
          </p>
        ))}
      </section>
      {open && (
        <div ref={editorRef} className="ff-scrollanchor">
          <PlanEditor key={open.key} {...(open.kind === "credit" ? { creditId: open.id } : { cardAccountId: open.accountId })} onChanged={() => void load()} />
        </div>
      )}
    </>
  );
}
