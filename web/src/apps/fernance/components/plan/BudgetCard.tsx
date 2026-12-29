import { LeftOutlined, RightOutlined } from "@ant-design/icons";
import { Button, Skeleton } from "antd";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiErrorMessage } from "../../../habitfer/format";
import { fetchBudget } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { formatMoneyIn } from "../../money";
import { monthTitle, shiftMonth } from "../../planning";
import type { BudgetKind, MonthBudget } from "../../types";

const KIND_TITLE: Record<BudgetKind, string> = { INCOME: "Entra", EXPENSE: "Gastos fijos", SAVINGS: "Ahorro", DEBT: "Deudas" };

/**
 * El mes en un vistazo: lo que entra, lo fijo que sale, lo que ahorras y lo de las deudas, y lo que te queda para el
 * día a día (el dinero libre, ya con el día a día, está en Salud). Sale de tus fijos y de la proyección de tus créditos y tarjetas (lo ya pagado este mes cuenta como pagado).
 */
export function BudgetCard({ month, onMonth }: { month: string; onMonth: (m: string) => void }) {
  const { scopeParams, dataVersion } = useFinanceContext();
  const [data, setData] = useState<MonthBudget | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await fetchBudget({ month, ...(scopeParams.book ? { book: scopeParams.book } : {}) }));
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudo calcular el mes."));
    }
  }, [month, scopeParams.book]);

  useEffect(() => {
    setData(null);
    void load();
  }, [load, dataVersion]);

  const fm = (v: string | number) => formatMoneyIn(v, data?.currency ?? "COP");
  const available = data ? Number(data.available) : 0;
  const withoutCards = data ? Number(data.availableWithoutCards) : 0;

  return (
    <section className="ff-card" aria-labelledby="ff-budget-title">
      <div className="ff-card__head">
        <h2 id="ff-budget-title" className="ff-section-title">
          Tu mes: {monthTitle(month)}
        </h2>
        <span className="ff-actions">
          <Button size="small" icon={<LeftOutlined />} aria-label="Mes anterior" onClick={() => onMonth(shiftMonth(month, -1))} />
          <Button size="small" icon={<RightOutlined />} aria-label="Mes siguiente" onClick={() => onMonth(shiftMonth(month, 1))} />
        </span>
      </div>
      {error && (
        <p className="ff-note ff-note--error">
          {error} <Button size="small" onClick={() => void load()}>Reintentar</Button>
        </p>
      )}
      {!data && !error && <Skeleton active paragraph={{ rows: 3 }} />}
      {data && (
        <>
          <dl className="ff-sums ff-sums--row">
            <div>
              <dt>Entra</dt>
              <dd className="ff-amount--in">{fm(data.income)}</dd>
            </div>
            <div>
              <dt>Gastos fijos</dt>
              <dd>{fm(data.expense)}</dd>
            </div>
            <div>
              <dt>Ahorro</dt>
              <dd>{fm(data.savings)}</dd>
            </div>
            <div>
              <dt>Deudas</dt>
              <dd>{fm(data.debt)}</dd>
            </div>
            <div className="ff-sums__total">
              <dt>Queda para el día a día</dt>
              <dd className={available < 0 ? "ff-amount--out" : "ff-amount--in"}>{fm(data.available)}</dd>
            </div>
          </dl>
          {Number(data.extraIncome) > 0 && (
            <p className="ff-hint">De lo que entra, {fm(data.extraIncome)} es extraordinario: no llega todos los meses.</p>
          )}
          <p className="ff-hint">
            Todavía no descuenta mercado, transporte y demás gastos del día a día. Tu dinero libre, con todo, está en{" "}
            <Link to="/app/fernance/plan?tab=salud">Salud</Link>.
          </p>
          {Number(data.debtCards) > 0 && (
            <p className="ff-hint">
              De las deudas, {fm(data.debtCards)} son de tarjetas. Sin ellas te quedarían {fm(withoutCards)}.
            </p>
          )}
          {available < 0 && <p className="ff-note ff-note--warning">Este mes sale más de lo que entra con lo planeado. Revisa los fijos o el plan de tus deudas.</p>}
          {data.lines.length === 0 ? (
            <p className="ff-hint">Agrega tus fijos (la quincena, el arriendo, los servicios) para ver tu mes.</p>
          ) : (
            (["INCOME", "EXPENSE", "SAVINGS", "DEBT"] as BudgetKind[]).map((k) => {
              const lines = data.lines.filter((l) => l.kind === k);
              if (!lines.length) return null;
              return (
                <div key={k} className="ff-budget__group">
                  <h3 className="ff-budget__title">{KIND_TITLE[k]}</h3>
                  <ul className="ff-budget__lines">
                    {lines.map((l) => (
                      <li key={`${l.ref ?? l.name}-${l.dates[0] ?? ""}`}>
                        <span>
                          {l.card ? "💳 " : ""}
                          {l.name}
                          {l.times > 1 ? ` · ${l.times} veces` : ""}
                          {l.extra && <span className="ff-chip">extraordinario</span>}
                          {l.estimated && <span className="ff-chip ff-chip--gold">estimado</span>}
                        </span>
                        <b>{fm(l.total)}</b>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })
          )}
          {data.cardCharges.length > 0 && (
            <p className="ff-hint">
              Cargos fijos a tarjetas: {data.cardCharges.map((c) => `${c.name} (${c.card}, ${fm(c.total)})`).join(" · ")}. Se cobran en la tarjeta: van
              dentro de lo que pagas de ella (no se cuentan dos veces).
            </p>
          )}
          {[...data.notes, ...(data.missingRates.length ? [`Falta la tasa de cambio de ${data.missingRates.join(" y ")}.`] : [])].map((n) => (
            <p key={n} className="ff-note">
              {n}
            </p>
          ))}
        </>
      )}
    </section>
  );
}
