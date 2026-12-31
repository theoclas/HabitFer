import { capitalize, cellText, moneyText, sheetColumnLabel } from "../../balance";
import type { BalanceSheetCell, FinanceBalance } from "../../types";
import { SectionLegend } from "./BalanceDays";

/**
 * «Hoja»: como una hoja de cálculo. Cada concepto es una fila, cada fecha con movimientos una columna y arriba de cada
 * grupo va su total. Lo proyectado va punteado y nunca se junta con lo que ya pasó.
 */
export function BalanceSheet({ data, onDay }: { data: FinanceBalance; onDay: (date: string) => void }) {
  const { columns, sections } = data.sheet;
  const cur = data.currency;
  const cols = columns.map((key) => data.buckets.find((b) => b.key === key)).filter((b) => b !== undefined);
  const byDay = data.granularity === "day";
  const projected = data.totals.projected;
  const outs = cols.map((b): BalanceSheetCell => ({ amount: b.outflow, projected: b.projectedOutflow }));

  return (
    <section className="ff-card ff-bal-section" aria-labelledby="ff-bal-sheet">
      <div className="ff-bal-head">
        <div>
          <h2 id="ff-bal-sheet" className="ff-section-title">
            Hoja
          </h2>
          <p>
            Cada concepto en su fila y cada {byDay ? "día" : data.granularity === "week" ? "semana" : "mes"} en su columna
            {byDay ? ". Toca un día para verlo completo." : "."}
          </p>
        </div>
        <SectionLegend data={data} />
      </div>
      {sections.length === 0 ? (
        <p className="ff-hint">En este periodo no entró ni salió plata (ni hay nada programado).</p>
      ) : (
        <div className="ff-hoja" role="region" aria-label="Hoja del periodo: se puede mover hacia los lados" tabIndex={0}>
          <table>
            <caption className="ff-sr-only">Lo que entró y lo que salió, por concepto y por fecha</caption>
            <thead>
              <tr>
                <th scope="col" className="ff-hoja__name">
                  Concepto
                </th>
                <th scope="col" className="ff-hoja__total">
                  Total
                </th>
                {cols.map((b) => {
                  const { top, sub } = sheetColumnLabel(b, data.granularity);
                  const cls = b.from > data.today ? "is-future" : b.from <= data.today && data.today <= b.to ? "is-today" : undefined;
                  const text = (
                    <>
                      <strong>{top}</strong>
                      <small>{sub}</small>
                    </>
                  );
                  return (
                    <th key={b.key} scope="col" className={cls}>
                      {byDay ? (
                        <button type="button" onClick={() => onDay(b.from)}>
                          {text}
                        </button>
                      ) : (
                        text
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            {sections.map((s) => (
              <tbody key={s.key} className={`is-${s.key}`}>
                <tr className="ff-hoja__section">
                  <th scope="rowgroup" className="ff-hoja__name">
                    {s.label}
                  </th>
                  <Cell cell={{ amount: s.total, projected: s.projected }} cur={cur} className="ff-hoja__total" />
                  {s.cells.map((c, i) => (
                    <Cell key={columns[i]} cell={c} cur={cur} />
                  ))}
                </tr>
                {s.rows.map((r) => (
                  <tr key={r.key}>
                    <th scope="row" className="ff-hoja__name" title={r.label}>
                      {r.icon ? `${r.icon} ` : ""}
                      {capitalize(r.label)}
                      {r.extra && <small> · extraordinario</small>}
                    </th>
                    <Cell cell={{ amount: r.total, projected: r.projected }} cur={cur} className="ff-hoja__total" />
                    {r.cells.map((c, i) => (
                      <Cell key={columns[i]} cell={c} cur={cur} filled />
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
            <tfoot>
              <tr>
                <th scope="row" className="ff-hoja__name">
                  Salió en total
                </th>
                <Cell cell={{ amount: data.totals.outflow, projected: projected?.outflow ?? 0 }} cur={cur} className="ff-hoja__total" />
                {outs.map((c, i) => (
                  <Cell key={columns[i]} cell={c} cur={cur} />
                ))}
              </tr>
              <tr>
                <th scope="row" className="ff-hoja__name">
                  Quedaste con
                </th>
                <td className="ff-hoja__total">
                  {cellText(data.totals.today ?? data.totals.closing ?? 0, cur)}
                  {projected && <Projected value={projected.closing} cur={cur} />}
                </td>
                {cols.map((b) => (
                  <td key={b.key}>
                    {b.balance !== null && cellText(b.balance, cur)}
                    {b.projectedBalance !== null && b.projectedBalance !== b.balance && <Projected value={b.projectedBalance} cur={cur} />}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="ff-hint">
        {cur === "COP" ? "En pesos." : `En ${cur}.`} Empezaste el periodo con {moneyText(data.totals.opening, cur)}.
      </p>
    </section>
  );
}

function Projected({ value, cur }: { value: number; cur: string }) {
  return (
    <span className="ff-hoja__proj">
      {cellText(value, cur)}
      <span className="ff-sr-only"> proyectado</span>
    </span>
  );
}

function Cell({ cell, cur, className = "", filled }: { cell: BalanceSheetCell; cur: string; className?: string; filled?: boolean }) {
  const has = cell.amount !== 0 || cell.projected !== 0;
  return (
    <td className={`${className}${filled && has ? " is-filled" : ""}`.trim() || undefined}>
      {cell.amount !== 0 && cellText(cell.amount, cur)}
      {cell.projected !== 0 && <Projected value={cell.projected} cur={cur} />}
    </td>
  );
}
