import { Tooltip } from "antd";
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  axisLabel,
  bucketTitle,
  dayShort,
  flowScale,
  GROUP_LABELS,
  GROUP_ORDER,
  labelEvery,
  lineScale,
  moneyText,
  shortMoneyText,
  showsLabel,
  signedMoneyText,
  type BalanceColor,
} from "../../balance";
import type { BalanceBucket, BalanceGroup, BalanceMovement, FinanceBalance } from "../../types";
import { ProjectedBadge, Swatch, TableToggle, useWidth } from "./parts";

const UNIT: Record<FinanceBalance["granularity"], { the: string; one: string; of: string }> = {
  day: { the: "el día", one: "un día", of: "del día" },
  week: { the: "la semana", one: "una semana", of: "de la semana" },
  month: { the: "el mes", one: "un mes", of: "del mes" },
};

/**
 * «Cuándo entra y cuándo sale»: barras por día (o semana o mes), lo que entró hacia arriba y lo que salió hacia abajo por
 * grupos, con lo proyectado rayado; debajo, la plata en tus cuentas al final de cada día. Tocar un día (o moverse con las
 * flechas) muestra qué pasó y con cuánto quedaste.
 */
export function BalanceFlows({ data, compact }: { data: FinanceBalance; compact: boolean }) {
  const { buckets, granularity } = data;
  const cur = data.currency;
  const fm = (v: number) => moneyText(v, cur);
  const year = Number(data.today.slice(0, 4));
  const n = buckets.length;
  const unit = UNIT[granularity];

  const todayIdx = buckets.findIndex((b) => b.from <= data.today && data.today <= b.to);
  const lastActive = buckets.reduce((acc, b, i) => (b.count + b.projectedCount > 0 ? i : acc), -1);
  const defaultIdx = todayIdx >= 0 ? todayIdx : lastActive >= 0 ? lastActive : n - 1;
  // El día elegido vuelve a hoy solo al cambiar de periodo (al recargar los mismos días, se queda el que escogiste).
  const periodKey = `${data.from}|${data.to}|${granularity}`;
  const [picked, setPicked] = useState({ key: periodKey, idx: defaultIdx });
  const sel = picked.key === periodKey ? picked.idx : defaultIdx;
  const setSel = (idx: number) => setPicked({ key: periodKey, idx });
  const selIdx = Math.min(Math.max(sel, 0), n - 1);

  const colRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const plotRef = useRef<HTMLDivElement>(null);
  const width = useWidth(plotRef);
  const step = labelEvery(n, width, compact ? 24 : 30);

  const hasUnsplit = buckets.some((b) => b.groups.unsplit + b.projectedGroups.unsplit > 0);
  const hasProjected = buckets.some((b) => b.projectedCount > 0);
  const maxUp = Math.max(0, ...buckets.map((b) => b.income + b.projectedIncome));
  const maxDown = Math.max(0, ...buckets.map((b) => b.outflow + b.projectedOutflow));
  const empty = maxUp === 0 && maxDown === 0;
  const scale = flowScale(maxUp, maxDown, compact ? 3 : 4);
  const H = compact ? 136 : 184;
  const pxPer = H / (scale.top + scale.bottom || 1);
  const upH = scale.top * pxPer;
  const downH = scale.bottom * pxPer;
  const yOf = (v: number) => (v >= 0 ? (scale.top - v) * pxPer : upH + 2 + -v * pxPer);
  const segH = (v: number, first: boolean) => Math.max(first ? 3 : 5, v * pxPer);

  // «Hoy»: al final del día de hoy (lo que sigue es proyectado).
  const showToday = data.hasFuture && todayIdx >= 0 && todayIdx < n - 1;
  const todayPct = ((todayIdx + 1) / n) * 100;
  // La etiqueta va a la derecha de la línea si cabe; si no, a la izquierda.
  const labelRight = ((100 - todayPct) / 100) * width > (compact ? 44 : 280);

  const move = (to: number) => {
    const next = Math.min(Math.max(to, 0), n - 1);
    setSel(next);
    colRefs.current[next]?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const keys: Record<string, number> = { ArrowRight: selIdx + 1, ArrowDown: selIdx + 1, ArrowLeft: selIdx - 1, ArrowUp: selIdx - 1, Home: 0, End: n - 1 };
    if (!(e.key in keys)) return;
    e.preventDefault();
    move(keys[e.key]);
  };

  const describe = (b: BalanceBucket) => {
    const parts = [`entró ${fm(b.income)}`, `salió ${fm(b.outflow)}`];
    if (b.projectedIncome > 0 || b.projectedOutflow > 0)
      parts.push(`proyectado: ${b.projectedIncome > 0 ? `entra ${fm(b.projectedIncome)}` : ""}${b.projectedIncome > 0 && b.projectedOutflow > 0 ? " y " : ""}${b.projectedOutflow > 0 ? `sale ${fm(b.projectedOutflow)}` : ""}`);
    return `${bucketTitle(b, granularity, year)}: ${parts.join(", ")}`;
  };

  return (
    <section className="ff-card ff-bal-section" aria-labelledby="ff-bal-flows">
      <div className="ff-bal-head ff-bal-head--wrap">
        <div>
          <h2 id="ff-bal-flows" className="ff-section-title">
            Cuándo entra y cuándo sale
          </h2>
          <p>
            Arriba lo que entró; abajo lo que salió y en qué. Toca {unit.one} para ver qué pasó.
          </p>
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
          {hasProjected && (
            <li>
              <Swatch color="move" projected className="is-projkey" />
              Proyectado
            </li>
          )}
        </ul>
      </div>

      {empty ? (
        <p className="ff-hint">En este periodo no entró ni salió plata (ni hay nada programado).</p>
      ) : (
        <div className="ff-bal-chart ff-bal-chart--flows">
          <div className="ff-bal-yaxis" style={{ height: H + 2 }} aria-hidden="true">
            {scale.ticks.map((v) => (
              <span key={v} style={{ top: yOf(v) + (v === 0 ? 1 : 0) }}>
                {shortMoneyText(v, data.currency)}
              </span>
            ))}
          </div>
          <div className="ff-bal-plot" ref={plotRef}>
            {scale.ticks
              .filter((v) => v !== 0)
              .map((v) => (
                <span key={v} className="ff-bal-gridline" style={{ top: yOf(v) }} aria-hidden="true" />
              ))}
            {showToday && (
              <>
                <span className="ff-bal-future" style={{ left: `${todayPct}%`, height: H + 2 }} aria-hidden="true" />
                <span className="ff-bal-today" style={{ left: `${todayPct}%`, height: H + 8 }} aria-hidden="true" />
                <span
                  className="ff-bal-today__label"
                  style={labelRight ? { left: `calc(${todayPct}% + 8px)` } : { right: `calc(${100 - todayPct}% + 8px)` }}
                >
                  <strong>Hoy{compact ? "" : `, ${dayShort(data.today)}`}</strong>
                  {compact ? "" : " · lo que sigue es proyectado"}
                </span>
              </>
            )}
            <div className="ff-bal-cols" role="group" aria-label={`${capitalizeFirst(unit.the)} de cada barra: usa las flechas para cambiar`} onKeyDown={onKey}>
              {buckets.map((b, i) => {
                const col = (
                  <button
                    key={b.key}
                    ref={(el) => {
                      colRefs.current[i] = el;
                    }}
                    type="button"
                    className="ff-bal-col"
                    aria-pressed={i === selIdx}
                    tabIndex={i === selIdx ? 0 : -1}
                    aria-label={describe(b)}
                    onClick={() => setSel(i)}
                  >
                    <span className="ff-bal-col__up" style={{ height: upH }}>
                      {b.income > 0 && <span className="ff-bal-seg ff-bal-fill is-in" style={{ height: segH(b.income, true) }} />}
                      {b.projectedIncome > 0 && (
                        <span className="ff-bal-seg ff-bal-fill is-in ff-bal-proj" style={{ height: segH(b.projectedIncome, b.income <= 0) }} />
                      )}
                    </span>
                    <span className="ff-bal-col__axis" />
                    <span className="ff-bal-col__down" style={{ height: downH }}>
                      {stackOf(b).map((s, k) => (
                        <span key={k} className={`ff-bal-seg ff-bal-fill is-${s.group}${s.projected ? " ff-bal-proj" : ""}`} style={{ height: segH(s.value, k === 0) }} />
                      ))}
                    </span>
                    <span className={`ff-bal-col__label${i === todayIdx ? " is-today" : ""}${i === selIdx ? " is-sel" : ""}`}>
                      {showsLabel(i, step, granularity, b) ? axisLabel(b, granularity) : ""}
                    </span>
                  </button>
                );
                return compact ? (
                  col
                ) : (
                  <Tooltip key={b.key} title={<BucketTip b={b} title={bucketTitle(b, granularity, year)} fm={fm} />} mouseEnterDelay={0.15} placement="top">
                    {col}
                  </Tooltip>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <BalanceLine data={data} compact={compact} sel={selIdx} onSelect={setSel} />

      <Detail data={data} b={buckets[selIdx]} />

      <TableToggle label="Ver tabla">
        <table className="ff-mini__table">
          <caption className="ff-sr-only">Lo que entró, lo que salió y la plata al final de cada {granularity === "day" ? "día" : granularity === "week" ? "semana" : "mes"}</caption>
          <thead>
            <tr>
              <th scope="col">{granularity === "day" ? "Día" : granularity === "week" ? "Semana" : "Mes"}</th>
              <th scope="col" className="is-num">
                Entró
              </th>
              <th scope="col" className="is-num">
                Salió
              </th>
              <th scope="col" className="is-num">
                Al final
              </th>
            </tr>
          </thead>
          <tbody>
            {buckets.map((b) => (
              <tr key={b.key}>
                <th scope="row">{bucketTitle(b, granularity, year)}</th>
                <td className="is-num">
                  {fm(b.income)}
                  {b.projectedIncome > 0 && <small className="ff-bal-projcell">+ {fm(b.projectedIncome)} proyectado</small>}
                </td>
                <td className="is-num">
                  {fm(b.outflow)}
                  {b.projectedOutflow > 0 && <small className="ff-bal-projcell">+ {fm(b.projectedOutflow)} proyectado</small>}
                </td>
                <td className="is-num">
                  {b.balance !== null ? fm(b.balance) : b.projectedBalance !== null ? <span className="ff-bal-projcell">{fm(b.projectedBalance)} proyectado</span> : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableToggle>
    </section>
  );
}

function capitalizeFirst(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Lo que salió en un tramo, de arriba abajo: primero lo real por grupos, después lo proyectado. */
function stackOf(b: BalanceBucket): { group: BalanceGroup; value: number; projected: boolean }[] {
  return [
    ...GROUP_ORDER.filter((g) => b.groups[g] > 0).map((g) => ({ group: g, value: b.groups[g], projected: false })),
    ...GROUP_ORDER.filter((g) => b.projectedGroups[g] > 0).map((g) => ({ group: g, value: b.projectedGroups[g], projected: true })),
  ];
}

function BucketTip({ b, title, fm }: { b: BalanceBucket; title: string; fm: (v: number) => string }) {
  return (
    <div className="ff-bal-tipbox">
      <b>{title}</b>
      <span>Entró: {fm(b.income)}</span>
      {b.projectedIncome > 0 && <span>Entra (proyectado): {fm(b.projectedIncome)}</span>}
      <span>Salió: {fm(b.outflow)}</span>
      {b.projectedOutflow > 0 && <span>Sale (proyectado): {fm(b.projectedOutflow)}</span>}
      {b.balance !== null ? <span>Al final: {fm(b.balance)}</span> : b.projectedBalance !== null ? <span>Al final (proyectado): {fm(b.projectedBalance)}</span> : null}
    </div>
  );
}

/* ---------------------------------------------------------------- la plata en tus cuentas */

function BalanceLine({ data, compact, sel, onSelect }: { data: FinanceBalance; compact: boolean; sel: number; onSelect: (i: number) => void }) {
  const { buckets, granularity } = data;
  const fm = (v: number) => moneyText(v, data.currency);
  const n = buckets.length;
  const H = compact ? 96 : 120;
  const todayIdx = buckets.findIndex((b) => b.from <= data.today && data.today <= b.to);
  const [hover, setHover] = useState<number | null>(null);
  const plotRef = useRef<HTMLDivElement>(null);

  const real = buckets.map((b, i) => (b.balance === null ? null : { i, v: b.balance })).filter((p): p is { i: number; v: number } => p !== null);
  const projected = useMemo(() => {
    if (!data.hasFuture || todayIdx < 0) return [];
    const pts: { i: number; v: number }[] = [];
    const t = buckets[todayIdx];
    if (t.balance !== null) pts.push({ i: todayIdx, v: t.balance });
    buckets.forEach((b, i) => {
      if (i >= todayIdx && b.projectedBalance !== null) pts.push({ i, v: b.projectedBalance });
    });
    return pts;
  }, [buckets, data.hasFuture, todayIdx]);
  if (real.length + projected.length === 0) return null;

  const scale = lineScale([...real, ...projected].map((p) => p.v), compact ? 2 : 3);
  const xOf = (i: number) => ((i + 0.5) / n) * 1000;
  const yOf = (v: number) => ((scale.hi - v) / (scale.hi - scale.lo)) * H;
  const pts = (list: { i: number; v: number }[]) => list.map((p) => `${xOf(p.i).toFixed(1)},${yOf(p.v).toFixed(1)}`).join(" ");
  const pct = (i: number) => ((i + 0.5) / n) * 100;

  const where = data.accountId ? "esta cuenta" : data.book ? "este libro" : "tus cuentas";
  const title = `La plata en ${where}, ${granularity === "day" ? "día a día" : granularity === "week" ? "semana a semana" : "mes a mes"}`;
  const idxOf = (date: string) => buckets.findIndex((b) => b.from <= date && date <= b.to);
  const lowIdx = data.lowest ? idxOf(data.lowest.date) : -1;
  const last = buckets[n - 1];
  const endValue = data.hasFuture ? last.projectedBalance : last.balance;
  const lowProj = data.lowestProjected;
  const todayBal = data.totals.today;

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const rect = plotRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    setHover(Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * n))));
  };
  const hb = hover !== null ? buckets[hover] : null;
  const hoverVal = hb ? (hb.balance ?? hb.projectedBalance) : null;

  const aria = [
    data.totals.opening !== null ? `Empezó en ${fm(data.totals.opening)}` : "",
    data.lowest ? `lo más bajo fue ${fm(data.lowest.balance)} el ${dayShort(data.lowest.date)}` : "",
    todayBal !== null ? `hoy hay ${fm(todayBal)}` : "",
    endValue !== null ? `${data.hasFuture ? "si todo sale como está planeado, al final habría" : "terminó en"} ${fm(endValue)}` : "",
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <div className="ff-bal-linewrap">
      <div className="ff-bal-head">
        <h3 className="ff-bal-h3">{title}</h3>
        <ul className="ff-legend" aria-label="Líneas">
          <li>
            <i className="ff-legend__line is-ink" aria-hidden="true" />
            Real
          </li>
          {projected.length > 1 && (
            <li>
              <i className="ff-legend__line is-ink is-dash" aria-hidden="true" />
              Proyectado
            </li>
          )}
        </ul>
      </div>
      <div className="ff-bal-chart">
        <div className="ff-bal-yaxis" style={{ height: H }} aria-hidden="true">
          {scale.ticks.map((v) => (
            <span key={v} style={{ top: yOf(v) }}>
              {shortMoneyText(v, data.currency)}
            </span>
          ))}
        </div>
        <div
          className="ff-bal-plot ff-bal-line"
          style={{ height: H }}
          ref={plotRef}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          onClick={() => hover !== null && onSelect(hover)}
        >
          <svg viewBox={`0 0 1000 ${H}`} preserveAspectRatio="none" role="img" aria-label={`${title}: ${aria}.`}>
            {scale.ticks.map((v) => (
              <line key={v} x1="0" x2="1000" y1={yOf(v)} y2={yOf(v)} className={v === 0 && scale.lo < 0 ? "ff-bal-line__zero" : "ff-bal-line__grid"} vectorEffect="non-scaling-stroke" />
            ))}
            {real.length > 1 && <polygon className="ff-bal-line__area" points={`${pts(real)} ${xOf(real[real.length - 1].i).toFixed(1)},${H} ${xOf(real[0].i).toFixed(1)},${H}`} />}
            {real.length > 1 && <polyline className="ff-bal-line__real" points={pts(real)} vectorEffect="non-scaling-stroke" />}
            {projected.length > 1 && <polyline className="ff-bal-line__proj" points={pts(projected)} vectorEffect="non-scaling-stroke" />}
            <line x1={xOf(sel)} x2={xOf(sel)} y1="0" y2={H} className="ff-bal-line__sel" vectorEffect="non-scaling-stroke" />
          </svg>
          {lowIdx >= 0 && data.lowest && <span className="ff-bal-dot is-low" style={{ left: `${pct(lowIdx)}%`, top: yOf(data.lowest.balance) }} aria-hidden="true" />}
          {todayIdx >= 0 && todayBal !== null && <span className="ff-bal-dot is-today" style={{ left: `${pct(todayIdx)}%`, top: yOf(todayBal) }} aria-hidden="true" />}
          {data.hasFuture && endValue !== null && todayIdx < n - 1 && (
            <span className="ff-bal-dot is-end" style={{ left: `${pct(n - 1)}%`, top: yOf(endValue) }} aria-hidden="true" />
          )}
          {hb && hover !== null && hoverVal !== null && (
            <>
              <span className="ff-bal-hover" style={{ left: `${pct(hover)}%` }} aria-hidden="true" />
              <span className="ff-bal-dot is-hover" style={{ left: `${pct(hover)}%`, top: yOf(hoverVal) }} aria-hidden="true" />
              <span className="ff-tip ff-bal-linetip" style={{ left: `clamp(70px, ${pct(hover)}%, calc(100% - 70px))` }} aria-hidden="true">
                <b>{bucketTitle(hb, granularity, Number(data.today.slice(0, 4)))}</b>
                {hb.balance !== null && <span>{fm(hb.balance)}</span>}
                {hb.projectedBalance !== null && hb.projectedBalance !== hb.balance && <span>{fm(hb.projectedBalance)} · proyectado</span>}
              </span>
            </>
          )}
        </div>
      </div>
      <ul className="ff-bal-facts">
        {data.lowest && (
          <li>
            <span className="ff-bal-dot is-low" aria-hidden="true" />
            Lo más bajo: <strong>{fm(data.lowest.balance)}</strong> el {dayShort(data.lowest.date)}
          </li>
        )}
        {todayBal !== null && (
          <li>
            <span className="ff-bal-dot is-today" aria-hidden="true" />
            Hoy: <strong>{fm(todayBal)}</strong>
          </li>
        )}
        {data.hasFuture && lowProj && todayBal !== null && lowProj.balance < todayBal && lowProj.date > data.today && (
          <li>
            <span className="ff-bal-dot is-low is-hollow" aria-hidden="true" />
            Lo más bajo que se espera: <strong>{fm(lowProj.balance)}</strong> el {dayShort(lowProj.date)} · proyectado
          </li>
        )}
        {endValue !== null && (data.hasFuture ? todayIdx < n - 1 : true) && (
          <li>
            <span className="ff-bal-dot is-end" aria-hidden="true" />
            {data.hasFuture ? (
              <>
                El {dayShort(data.to)}: <strong>{fm(endValue)}</strong> · proyectado
              </>
            ) : (
              <>
                Al final: <strong>{fm(endValue)}</strong>
              </>
            )}
          </li>
        )}
      </ul>
    </div>
  );
}

/* ---------------------------------------------------------------- qué pasó en el día elegido */

function colorOfMove(m: BalanceMovement): BalanceColor | "debt" | "move" {
  if (m.section === "income") return "in";
  if (m.section === "fixed") return "fixed";
  if (m.section === "daily") return "daily";
  if (m.section === "debts") {
    if (m.groups.capital > 0 && m.groups.costs > 0) return "debt";
    if (m.groups.capital > 0) return "capital";
    if (m.groups.costs > 0) return "costs";
    return "unsplit";
  }
  return "move";
}

function Detail({ data, b }: { data: FinanceBalance; b: BalanceBucket }) {
  const cur = data.currency;
  const fm = (v: number) => moneyText(v, cur);
  const g = data.granularity;
  const unit = UNIT[g];
  const year = Number(data.today.slice(0, 4));
  const isFuture = b.from > data.today;
  const isToday = b.from <= data.today && data.today <= b.to;
  const moves = g === "day" ? data.movements.filter((m) => m.date === b.from) : [];

  const subOf = (m: BalanceMovement) => {
    const bits: string[] = [];
    if (m.accountName) bits.push(m.accountName);
    if (m.section === "fixed") bits.push("fijo");
    else if (m.section === "daily") bits.push("día a día");
    else if (m.section === "debts") {
      if (m.groups.capital > 0 && m.groups.costs > 0) bits.push(`capital ${fm(m.groups.capital)} · intereses y seguros ${fm(m.groups.costs)}`);
      else if (m.groups.capital > 0) bits.push("capital");
      else if (m.groups.costs > 0) bits.push("intereses y seguros");
      else bits.push("sin desglose de intereses");
    } else if (m.section === "transfer") bits.push(m.effect === 0 ? "entre tus cuentas" : m.effect > 0 ? "llegó de otro libro u otra cuenta" : "salió a otro libro u otra cuenta");
    else if (m.section === "adjustment") bits.push("cuadre con el banco");
    if (m.projected) bits.push(m.late ? "ya pasó su fecha y no se ha pagado" : "proyectado");
    if (m.estimated) bits.push("valor aproximado");
    return bits.join(" · ");
  };

  // Por semanas o meses: lo del tramo por grupos.
  const groupRows: { key: string; color: BalanceColor | "move"; label: string; value: number; projected: number; sign: 1 | -1 }[] =
    g === "day"
      ? []
      : [
          { key: "in", color: "in" as const, label: "Entró", value: b.income, projected: b.projectedIncome, sign: 1 as const },
          ...GROUP_ORDER.map((k) => ({ key: k, color: k, label: GROUP_LABELS[k], value: b.groups[k], projected: b.projectedGroups[k], sign: -1 as const })),
          { key: "tr", color: "move" as const, label: "Con otro libro u otra cuenta", value: b.transfers, projected: 0, sign: 1 as const },
          { key: "adj", color: "move" as const, label: "Cuadres con el banco", value: b.adjustments, projected: 0, sign: 1 as const },
        ].filter((r) => Math.round(r.value) !== 0 || r.projected > 0);

  const empty = moves.length === 0 && groupRows.length === 0;
  const projectedBal = b.projectedBalance;

  return (
    <div className="ff-bal-detail" aria-live="polite">
      <div className="ff-bal-detail__main">
        <div className="ff-bal-detail__title">
          <h3 className="ff-bal-h3">{bucketTitle(b, g, year)}</h3>
          {isFuture ? <ProjectedBadge /> : isToday && b.projectedCount > 0 ? <ProjectedBadge>Con lo pendiente</ProjectedBadge> : null}
        </div>
        {empty ? (
          <p className="ff-hint">{g === "day" ? "Este día" : g === "week" ? "Esta semana" : "Este mes"} no entró ni salió plata.</p>
        ) : (
          <ul className="ff-bal-moves">
            {moves.map((m) => (
              <li key={`${m.source}-${m.id}-${m.date}`} className="ff-bal-move">
                <Swatch color={colorOfMove(m)} projected={m.projected} />
                <span className="ff-bal-move__main">
                  <span className="ff-bal-move__title">
                    {m.icon ? `${m.icon} ` : ""}
                    {m.title}
                  </span>
                  <span className="ff-bal-move__sub">{subOf(m)}</span>
                </span>
                <span className={`ff-bal-move__amt${m.effect > 0 ? " is-in" : m.effect === 0 ? " is-neutral" : ""}`}>
                  {m.effect === 0 ? fm(m.amount) : signedMoneyText(m.effect, cur)}
                </span>
              </li>
            ))}
            {groupRows.map((r) => {
              // Si todavía no pasa nada de ese grupo, se ve lo que se espera (atenuado: es proyectado).
              const onlyProjected = Math.round(r.value) === 0 && r.projected > 0;
              const verb = r.sign > 0 ? "entra" : "sale";
              return (
                <li key={r.key} className="ff-bal-move">
                  <Swatch color={r.color} projected={onlyProjected} />
                  <span className="ff-bal-move__main">
                    <span className="ff-bal-move__title">{r.label}</span>
                    {r.projected > 0 && (
                      <span className="ff-bal-move__sub">{onlyProjected ? `todavía no ${verb} · proyectado` : `${verb} ${fm(r.projected)} más · proyectado`}</span>
                    )}
                  </span>
                  {onlyProjected ? (
                    <span className="ff-bal-move__amt is-proj">
                      {signedMoneyText(r.sign * r.projected, cur)}
                      <span className="ff-sr-only"> (proyectado)</span>
                    </span>
                  ) : (
                    <span className={`ff-bal-move__amt${r.sign > 0 && r.value > 0 ? " is-in" : ""}`}>{signedMoneyText(r.sign * r.value, cur)}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="ff-bal-detail__bal">
        {isFuture ? (
          <>
            <span>Al final {unit.of} tendrías</span>
            <strong>{projectedBal !== null ? fm(projectedBal) : "—"}</strong>
            <span className="ff-bal-detail__note">proyectado</span>
          </>
        ) : isToday ? (
          <>
            <span>Hoy tienes</span>
            <strong>{b.balance !== null ? fm(b.balance) : "—"}</strong>
            {projectedBal !== null && b.balance !== null && Math.round(projectedBal) !== Math.round(b.balance) && (
              <span className="ff-bal-detail__note">
                {g === "day" ? "Con lo pendiente de hoy" : `Al final ${unit.of}, proyectado`}: {fm(projectedBal)}
              </span>
            )}
          </>
        ) : (
          <>
            <span>Al final {unit.of} tenías</span>
            <strong>{b.balance !== null ? fm(b.balance) : "—"}</strong>
          </>
        )}
      </div>
    </div>
  );
}
