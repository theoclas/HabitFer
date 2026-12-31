import { useEffect, useMemo, useState } from "react";
import { capitalize, dayLong, daySharesText, dayShort, dayTimeline, moneyText, moveColor, movePctText, moveSub, SECTION_LABELS, sortTiles, spanLabel, weekdayOf } from "../../balance";
import type { BalanceDay, BalanceMovement, FinanceBalance } from "../../types";
import { HBar, ProjectedBadge, Swatch } from "./parts";

const BASE = "/app/fernance";

const moveKey = (m: BalanceMovement) => `${m.source}-${m.id}-${m.date}`;
export const dayAnchor = (date: string) => `ff-dia-${date}`;

/**
 * «Por días»: cada día con sus movimientos a la vista (nombre, valor y color de lo que es), con cuánto quedaste y en qué
 * se fue. Tocar un movimiento dice de qué cuenta salió, su categoría y cuánto pesó ese día. Lo proyectado va punteado.
 */
export function BalanceDays({ data, focusDay, go }: { data: FinanceBalance; focusDay: string | null; go: (path: string) => void }) {
  const timeline = useMemo(() => dayTimeline(data.days, data.from, data.to, data.today), [data.days, data.from, data.to, data.today]);
  const byDay = useMemo(() => {
    const map = new Map<string, BalanceMovement[]>();
    for (const m of data.movements) map.set(m.date, [...(map.get(m.date) ?? []), m]);
    return map;
  }, [data.movements]);
  // La barrita de cada movimiento se compara con el más grande del periodo.
  const max = Math.max(1, ...data.movements.map((m) => m.amount));

  useEffect(() => {
    if (!focusDay) return;
    const el = document.getElementById(dayAnchor(focusDay));
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
  }, [focusDay]);

  return (
    <section className="ff-card ff-bal-section" aria-labelledby="ff-bal-days">
      <div className="ff-bal-head">
        <div>
          <h2 id="ff-bal-days" className="ff-section-title">
            Día a día
          </h2>
          <p>Todo lo que entró y salió, y en qué. Toca un movimiento para ver el porqué.</p>
        </div>
        <SectionLegend data={data} />
      </div>
      {data.days.length === 0 ? (
        <p className="ff-hint">En este periodo no entró ni salió plata (ni hay nada programado).</p>
      ) : (
        <ol className="ff-dias">
          {timeline.map((t) =>
            t.kind === "quiet" ? (
              <li key={`q-${t.from}`} className="ff-dias__quiet">
                {spanLabel(t.from, t.to)}: {t.future ? "nada programado" : "no se movió nada"}
              </li>
            ) : (
              <Day key={t.day.date} data={data} day={t.day} moves={byDay.get(t.day.date) ?? []} max={max} focused={focusDay === t.day.date} go={go} />
            ),
          )}
        </ol>
      )}
    </section>
  );
}

/** Los colores de lo que hay en el periodo (y qué quiere decir el borde punteado). */
export function SectionLegend({ data }: { data: FinanceBalance }) {
  const has = (key: string) => data.sheet.sections.some((s) => s.key === key);
  return (
    <ul className="ff-legend" aria-label="Colores">
      {has("income") && (
        <li>
          <Swatch color="in" />
          Entró
        </li>
      )}
      {has("fixed") && (
        <li>
          <Swatch color="fixed" />
          Fijos
        </li>
      )}
      {has("debts") && (
        <li>
          <Swatch color="capital" />
          Deudas
        </li>
      )}
      {has("daily") && (
        <li>
          <Swatch color="daily" />
          Día a día
        </li>
      )}
      {data.sheet.sections.some((s) => s.projected !== 0) && (
        <li>
          <span className="ff-dias__key" aria-hidden="true" />
          Proyectado
        </li>
      )}
    </ul>
  );
}

function Day({ data, day, moves, max, focused, go }: { data: FinanceBalance; day: BalanceDay; moves: BalanceMovement[]; max: number; focused: boolean; go: (path: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const fm = (v: number) => moneyText(v, data.currency);
  const isToday = day.date === data.today;
  const isFuture = day.date > data.today;
  const tiles = sortTiles(moves);
  const groups = [
    { key: "in", title: "Entró", soon: "Entra", total: day.income, projected: day.projectedIncome, shares: "", list: tiles.filter((m) => m.section === "income") },
    { key: "out", title: "Salió", soon: "Sale", total: day.outflow, projected: day.projectedOutflow, shares: daySharesText(day), list: tiles.filter((m) => ["fixed", "debts", "daily"].includes(m.section)) },
    { key: "other", title: "Otros movimientos", soon: "Otros movimientos", total: 0, projected: 0, shares: "", list: tiles.filter((m) => m.section === "transfer" || m.section === "adjustment") },
  ].filter((g) => g.list.length > 0);
  const picked = moves.find((m) => moveKey(m) === open) ?? null;
  const dayNum = Number(day.date.slice(8));
  // En un rango de varios meses, el número solo no dice de qué mes es.
  const month = data.from.slice(0, 7) === data.to.slice(0, 7) ? "" : `${dayShort(day.date).split(" ")[1]} · `;

  return (
    <li className={`ff-dia${isFuture ? " is-future" : ""}${focused ? " is-focused" : ""}`} id={dayAnchor(day.date)} tabIndex={-1}>
      <div className="ff-dia__side">
        <h3 className="ff-dia__date" aria-label={`${weekdayOf(day.date)} ${dayLong(day.date)}`}>
          <strong aria-hidden="true">{dayNum}</strong>
          <span aria-hidden="true">
            {month}
            {weekdayOf(day.date)}
          </span>
        </h3>
        {isToday && <span className="ff-dia__today">Hoy</span>}
        {isFuture && <ProjectedBadge />}
        <p className="ff-dia__bal">
          <span>{isFuture ? "Quedarías con" : isToday ? "Tienes" : "Quedaste con"}</span>
          <strong>{fm((isFuture ? day.projectedClosing : day.closing) ?? 0)}</strong>
          {isToday && day.projectedClosing !== null && day.projectedClosing !== day.closing && <small>con lo pendiente: {fm(day.projectedClosing)}</small>}
        </p>
      </div>
      <div className="ff-dia__main">
        {groups.map((g) => (
          <div key={g.key} className="ff-dia__group">
            <p className="ff-dia__sum">
              {g.key === "other" ? (
                g.title
              ) : (
                <>
                  {g.total > 0 && (
                    <span>
                      {g.title} <strong>{fm(g.total)}</strong>
                    </span>
                  )}
                  {g.projected > 0 && (
                    <span>
                      {g.soon} <strong>{fm(g.projected)}</strong> <em>proyectado</em>
                    </span>
                  )}
                  {g.shares && <span className="ff-dia__shares">{g.shares}</span>}
                </>
              )}
            </p>
            <ul className="ff-dia__tiles">
              {g.list.map((m) => {
                const color = moveColor(m);
                const tone = m.section === "debts" ? "debts" : color;
                return (
                  <li key={moveKey(m)}>
                    <button
                      type="button"
                      className={`ff-tilemov is-${tone}${m.projected ? " is-projected" : ""}`}
                      aria-pressed={open === moveKey(m)}
                      onClick={() => setOpen(open === moveKey(m) ? null : moveKey(m))}
                    >
                      <span className="ff-tilemov__name">
                        {m.icon ? `${m.icon} ` : ""}
                        {capitalize(m.name)}
                      </span>
                      <span className="ff-tilemov__amt">
                        {m.estimated ? "≈ " : ""}
                        {fm(m.amount)}
                      </span>
                      {m.late && <span className="ff-tilemov__late">Vencido</span>}
                      <HBar
                        max={max}
                        parts={
                          m.section === "debts"
                            ? (["capital", "costs", "unsplit"] as const).map((k) => ({ color: k, value: m.groups[k], projected: m.projected }))
                            : [{ color: color === "move" || color === "debt" ? "unsplit" : color, value: m.amount, projected: m.projected }]
                        }
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        <div className="ff-dia__why" aria-live="polite">
          {picked && <Why data={data} m={picked} go={go} />}
        </div>
      </div>
    </li>
  );
}

/** El porqué de un movimiento: qué fue, de dónde salió y cuánto pesó ese día. */
function Why({ data, m, go }: { data: FinanceBalance; m: BalanceMovement; go: (path: string) => void }) {
  const pct = movePctText(m);
  return (
    <div className="ff-dia__whybox">
      <p>
        <strong>{m.title}</strong> · {moneyText(m.amount, data.currency)}
        {pct ? ` · ${pct}` : ""}
      </p>
      <p className="ff-hint">
        {m.section in SECTION_LABELS ? `${SECTION_LABELS[m.section]} · ` : ""}
        {moveSub(m, data.currency)}
      </p>
      {m.creditId ? (
        <button type="button" className="ff-linkbtn" onClick={() => go(`${BASE}/credits/${m.creditId}`)}>
          Ver la deuda ›
        </button>
      ) : m.section === "fixed" ? (
        <button type="button" className="ff-linkbtn" onClick={() => go(`${BASE}/responsibilities`)}>
          Ver tus responsabilidades ›
        </button>
      ) : null}
    </div>
  );
}
