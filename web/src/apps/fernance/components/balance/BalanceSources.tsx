import { PlusOutlined } from "@ant-design/icons";
import { Button } from "antd";
import { useState } from "react";
import { datesText, moneyText } from "../../balance";
import type { BalanceRow, FinanceBalance } from "../../types";
import { HBar, ProjectedBadge } from "./parts";

const SHOWN = 6;

/** «De dónde entra»: los ingresos del periodo por categoría (o por ingreso fijo), cuándo llegaron y lo que falta. */
export function BalanceSources({ data, onAddIncome }: { data: FinanceBalance; onAddIncome: () => void }) {
  const fm = (v: number) => moneyText(v, data.currency);
  const [all, setAll] = useState(false);
  const rows = data.incomes;
  const max = Math.max(0, ...rows.map((r) => r.amount + r.projected));
  const shown = all ? rows : rows.slice(0, SHOWN);
  const projected = data.totals.projected?.income ?? 0;

  const subOf = (r: BalanceRow) => {
    const real = r.count > 0 ? `Llegó ${datesText(r.dates)}` : "";
    const coming = r.projected > 0 ? `${real ? "faltan" : "Llegan"} ${fm(r.projected)} ${datesText(r.projectedDates)} (proyectado)` : "";
    return [real, coming].filter(Boolean).join(" · ");
  };

  return (
    <section className="ff-card ff-bal-section" aria-labelledby="ff-bal-sources">
      <div className="ff-bal-head">
        <div>
          <h2 id="ff-bal-sources" className="ff-section-title">
            De dónde entra
          </h2>
          <p>Tus ingresos y cuándo llegaron</p>
        </div>
      </div>
      {rows.length === 0 ? (
        <div className="ff-bal-empty">
          <p className="ff-hint">Todavía no hay ingresos en este periodo.</p>
          <Button icon={<PlusOutlined />} onClick={onAddIncome}>
            Anotar un ingreso
          </Button>
        </div>
      ) : (
        <>
          <ul className="ff-bal-srclist">
            {shown.map((r) => (
              <li key={r.key} className="ff-bal-src">
                <span className="ff-bal-src__top">
                  <span className="ff-bal-src__name">
                    {r.icon ? `${r.icon} ` : ""}
                    {r.label}
                    {r.extra && (
                      <>
                        {" "}
                        <span className="ff-chip" title="No es un ingreso de cada mes">
                          Extraordinario
                        </span>
                      </>
                    )}
                  </span>
                  {/* Si todavía no llega nada, el valor que se espera (atenuado: es proyectado). */}
                  {r.count === 0 && r.projected > 0 ? (
                    <span className="ff-bal-num is-proj" title="Proyectado: todavía no llega">
                      {fm(r.projected)}
                      <span className="ff-sr-only"> (proyectado)</span>
                    </span>
                  ) : (
                    <span className="ff-bal-num">{fm(r.amount)}</span>
                  )}
                </span>
                <HBar
                  parts={[
                    { color: "in", value: r.amount, title: `Llegó: ${fm(r.amount)}` },
                    { color: "in", value: r.projected, projected: true, title: `Falta (proyectado): ${fm(r.projected)}` },
                  ]}
                  max={max}
                />
                <span className="ff-bal-src__sub">{subOf(r)}</span>
              </li>
            ))}
          </ul>
          {rows.length > SHOWN && (
            <button type="button" className="ff-linkbtn ff-bal-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
              {all ? "Ver menos" : `Ver los ${rows.length}`}
            </button>
          )}
          <div className="ff-bal-total">
            <span>{data.hasFuture ? "Entró hasta hoy" : "Entró"}</span>
            <strong>{fm(data.totals.income)}</strong>
          </div>
          {data.totals.extraIncome > 0 && (
            <p className="ff-hint">
              De eso, {fm(data.totals.extraIncome)} es extraordinario: no llega todos los meses.
            </p>
          )}
          {projected > 0 && (
            <div className="ff-bal-total ff-bal-total--proj">
              <span>
                Falta por entrar <ProjectedBadge />
              </span>
              <strong>{fm(projected)}</strong>
            </div>
          )}
        </>
      )}
    </section>
  );
}
