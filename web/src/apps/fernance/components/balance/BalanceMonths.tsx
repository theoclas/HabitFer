import { Tooltip } from "antd";
import { GROUP_LABELS, GROUP_ORDER, capitalize, monthName, monthShort, moneyText, niceStep, pctText, shortMoneyText, signedMoneyText, signedShortMoneyText, splitShortUnit } from "../../balance";
import type { BalanceMonth, FinanceBalance } from "../../types";
import { Swatch, TableToggle } from "./parts";

/** «Mes a mes»: lo que entró y lo que salió (por grupos) en los últimos seis meses, y cuánto te quedó cada mes. */
export function BalanceMonths({ data, compact }: { data: FinanceBalance; compact: boolean }) {
  const cur = data.currency;
  const fm = (v: number) => moneyText(v, cur);
  const months = data.months;
  const today = data.today;
  const year = Number(today.slice(0, 4));
  if (!months.length || months.every((m) => m.count === 0)) return null;

  const hasUnsplit = months.some((m) => m.groups.unsplit > 0);
  const max = Math.max(0, ...months.map((m) => Math.max(m.income, m.outflow)));
  const step = niceStep(max, 3);
  const topValue = Math.ceil(max / step - 1e-9) * step || step;
  const H = compact ? 130 : 170;
  const px = (v: number) => (v / topValue) * H;
  const ticks: number[] = [];
  for (let v = 0; v <= topValue + step / 1000; v += step) ticks.push(v);

  const label = (m: BalanceMonth) => `${capitalize(monthName(m.month, year))}${m.partial ? ` (al ${Number(today.slice(8, 10))})` : ""}`;

  return (
    <section className="ff-card ff-bal-section" aria-labelledby="ff-bal-months">
      <div className="ff-bal-head ff-bal-head--wrap">
        <div>
          <h2 id="ff-bal-months" className="ff-section-title">
            Mes a mes
          </h2>
          <p>Lo que entró y lo que salió en los últimos seis meses</p>
        </div>
        <ul className="ff-legend" aria-label="Colores">
          <li>
            <Swatch color="in" />
            Entró
          </li>
          {GROUP_ORDER.filter((g) => g !== "unsplit" || hasUnsplit).map((g) => (
            <li key={g}>
              <Swatch color={g} />
              {GROUP_LABELS[g]}
            </li>
          ))}
        </ul>
      </div>
      <div className="ff-bal-chart ff-bal-chart--months">
        <div className="ff-bal-yaxis" style={{ height: H }} aria-hidden="true">
          {ticks.map((v) => (
            <span key={v} style={{ top: H - px(v) }}>
              {shortMoneyText(v, cur)}
            </span>
          ))}
        </div>
        <div className="ff-bal-plot">
          {ticks
            .filter((v) => v > 0)
            .map((v) => (
              <span key={v} className="ff-bal-gridline" style={{ top: H - px(v) }} aria-hidden="true" />
            ))}
          <span className="ff-bal-gridline is-base" style={{ top: H }} aria-hidden="true" />
          <div className="ff-bal-months" role="list" aria-label="Seis meses">
            {months.map((m) => (
              <Tooltip key={m.month} title={<MonthTip m={m} title={label(m)} fm={fm} />} placement="top" mouseEnterDelay={0.1}>
                <div
                  className="ff-bal-month"
                  role="listitem"
                  tabIndex={0}
                  aria-label={`${label(m)}: entró ${fm(m.income)}, salió ${fm(m.outflow)}, te quedó ${signedMoneyText(m.left, cur)}`}
                >
                  <div className="ff-bal-month__bars" style={{ height: H }}>
                    <span className="ff-bal-month__bar ff-bal-fill is-in" style={{ height: m.income > 0 ? Math.max(3, px(m.income)) : 0 }} />
                    <span className="ff-bal-month__bar ff-bal-month__stack">
                      {GROUP_ORDER.filter((g) => m.groups[g] > 0).map((g, k) => (
                        <span key={g} className={`ff-bal-seg ff-bal-fill is-${g}`} style={{ height: Math.max(k === 0 ? 3 : 5, px(m.groups[g])) }} />
                      ))}
                    </span>
                  </div>
                  <span className="ff-bal-month__label">
                    {monthShort(m.month)}
                    {m.partial ? "*" : ""}
                  </span>
                  <span className={`ff-bal-month__left${m.left < 0 ? " is-bad" : ""}`}>{compact ? <CompactLeft value={m.left} cur={cur} /> : signedMoneyText(m.left, cur)}</span>
                  <span className="ff-bal-month__pct">{m.leftPct !== null && m.left >= 0 ? `te quedó ${pctText(m.leftPct)}` : m.left < 0 ? "salió de más" : "—"}</span>
                </div>
              </Tooltip>
            ))}
          </div>
        </div>
      </div>
      {months.some((m) => m.partial) && <p className="ff-hint">* El mes en curso va hasta hoy.</p>}
      <TableToggle>
        <table className="ff-mini__table">
          <thead>
            <tr>
              <th scope="col">Mes</th>
              <th scope="col" className="is-num">
                Entró
              </th>
              {GROUP_ORDER.filter((g) => g !== "unsplit" || hasUnsplit).map((g) => (
                <th key={g} scope="col" className="is-num">
                  {GROUP_LABELS[g]}
                </th>
              ))}
              <th scope="col" className="is-num">
                Te quedó
              </th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <th scope="row">{label(m)}</th>
                <td className="is-num">{fm(m.income)}</td>
                {GROUP_ORDER.filter((g) => g !== "unsplit" || hasUnsplit).map((g) => (
                  <td key={g} className="is-num">
                    {fm(m.groups[g])}
                  </td>
                ))}
                <td className={`is-num ff-bal-leftcell${m.left < 0 ? " is-bad" : ""}`}>{signedMoneyText(m.left, cur)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableToggle>
    </section>
  );
}

/** En el teléfono el monto va corto y, si no cabe, la unidad baja de renglón: «−$ 200» y debajo «mil». */
function CompactLeft({ value, cur }: { value: number; cur: string }) {
  const [head, unit] = splitShortUnit(signedShortMoneyText(value, cur));
  return (
    <>
      {head}
      {unit && <span className="ff-bal-month__unit"> {unit}</span>}
    </>
  );
}

function MonthTip({ m, title, fm }: { m: BalanceMonth; title: string; fm: (v: number) => string }) {
  return (
    <div className="ff-bal-tipbox">
      <b>{title}</b>
      <span>Entró: {fm(m.income)}</span>
      {GROUP_ORDER.filter((g) => m.groups[g] > 0).map((g) => (
        <span key={g}>
          {GROUP_LABELS[g]}: {fm(m.groups[g])}
        </span>
      ))}
      <span>Salió: {fm(m.outflow)}</span>
    </div>
  );
}
