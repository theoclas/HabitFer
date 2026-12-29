import { PlusOutlined } from "@ant-design/icons";
import { Button } from "antd";
import { useState, type ReactNode } from "react";
import { datesText, moneyText, pctText } from "../../balance";
import type { BalanceDebtRow, BalanceRow, FinanceBalance } from "../../types";
import { HBar, ProjectedBadge, Swatch } from "./parts";

const BASE = "/app/fernance";
const SHOWN = 6;

/**
 * «En qué se va»: lo que salió por grupos. Fijos (tus responsabilidades), deudas (lo que bajó la deuda aparte de los
 * intereses y seguros) y el día a día por categoría. Cada grupo lleva a sus movimientos.
 */
export function BalanceSpending({ data, go, onAddExpense }: { data: FinanceBalance; go: (path: string) => void; onAddExpense: () => void }) {
  const fm = (v: number) => moneyText(v, data.currency);
  const { fixed, debts, daily } = data.outflows;
  const base = data.share?.base ?? "income";
  const baseTotal = base === "income" ? data.totals.income : data.totals.outflow;
  const pctOf = (v: number) => (baseTotal > 0 && v > 0 ? ` · ${pctText((v / baseTotal) * 100)} de lo que ${base === "income" ? "entró" : "salió"}` : "");

  return (
    <section className="ff-card ff-bal-section" aria-labelledby="ff-bal-spending">
      <div className="ff-bal-head">
        <div>
          <h2 id="ff-bal-spending" className="ff-section-title">
            En qué se va
          </h2>
          <p>Lo que salió, por grupos. Cada grupo lleva a sus movimientos.</p>
        </div>
      </div>

      <Group
        swatch={<Swatch color="fixed" />}
        name="Fijos"
        hint="tus responsabilidades"
        total={fm(fixed.total)}
        pct={pctOf(fixed.total)}
        projected={fixed.projected > 0 ? fm(fixed.projected) : null}
      >
        {fixed.items.length === 0 ? (
          <p className="ff-hint">No hay fijos en este periodo. Anota el arriendo, los servicios o las suscripciones en Responsabilidades.</p>
        ) : (
          <Rows
            items={fixed.items}
            render={(r, max) => (
              <Row
                key={r.key}
                label={labelOf(r)}
                sub={fixedSub(r, fm)}
                bar={
                  <HBar
                    parts={[
                      { color: "fixed", value: r.amount },
                      { color: "fixed", value: r.projected, projected: true },
                    ]}
                    max={max}
                  />
                }
                amount={amountOf(r, fm)}
              />
            )}
            maxOf={(r) => r.amount + r.projected}
          />
        )}
        <button type="button" className="ff-linkbtn ff-bal-more" onClick={() => go(`${BASE}/responsibilities`)}>
          Ver tus responsabilidades ›
        </button>
      </Group>

      <Group
        swatch={<Swatch color="debt" />}
        name="Deudas"
        hint="cuotas y pagos a créditos"
        total={fm(debts.total)}
        pct={pctOf(debts.total)}
        projected={debts.projected > 0 ? fm(debts.projected) : null}
      >
        {debts.items.length === 0 ? (
          <p className="ff-hint">No pagaste cuotas en este periodo.</p>
        ) : (
          <Rows
            items={debts.items}
            render={(r, max) => (
              <Row
                key={r.key}
                label={
                  r.creditId ? (
                    <button type="button" className="ff-bal-link" onClick={() => go(`${BASE}/credits/${r.creditId}`)}>
                      {labelOf(r)}
                    </button>
                  ) : r.categoryId ? (
                    <button type="button" className="ff-bal-link" onClick={() => go(`${BASE}/movements?tipo=EXPENSE&categoria=${r.categoryId}`)}>
                      {labelOf(r)}
                    </button>
                  ) : (
                    labelOf(r)
                  )
                }
                sub={debtSub(r, fm)}
                bar={
                  <HBar
                    parts={[
                      { color: "capital", value: r.capital, title: `Capital: ${fm(r.capital)}` },
                      { color: "costs", value: r.costs, title: `Intereses y seguros: ${fm(r.costs)}` },
                      { color: "unsplit", value: r.unsplit, title: `Sin desglose: ${fm(r.unsplit)}` },
                      { color: "capital", value: r.projectedCapital, projected: true },
                      { color: "costs", value: r.projectedCosts, projected: true },
                      { color: "unsplit", value: r.projectedUnsplit, projected: true },
                    ]}
                    max={max}
                  />
                }
                amount={amountOf(r, fm)}
              />
            )}
            maxOf={(r) => r.amount + r.projected}
          />
        )}
        {debts.total > 0 && (
          <p className="ff-bal-note">
            De lo que pagaste, <strong>{fm(debts.capital)}</strong> bajaron tus deudas y <strong>{fm(debts.costs)}</strong> fueron intereses y seguros
            {debts.unsplit > 0 ? (
              <>
                ; de <strong>{fm(debts.unsplit)}</strong> no se sabe cuánto fue de intereses (al crédito le falta la tasa).
              </>
            ) : (
              "."
            )}
            {debts.fxDiff ? (
              <>
                {" "}
                Del capital, <strong>{fm(Math.abs(debts.fxDiff))}</strong> {debts.fxDiff > 0 ? "son de más porque la tasa subió" : "son de menos porque la tasa bajó"} desde que anotaste la deuda (diferencia en
                cambio).
              </>
            ) : null}
          </p>
        )}
        <span className="ff-bal-links">
          <button type="button" className="ff-linkbtn ff-bal-more" onClick={() => go(`${BASE}/movements?tipo=INSTALLMENT`)}>
            Ver las cuotas pagadas ›
          </button>
          {debts.costs > 0 && (
            <button type="button" className="ff-linkbtn ff-bal-more" onClick={() => go(`${BASE}/movements?categoria=credit-costs`)}>
              Ver los intereses y cargos ›
            </button>
          )}
        </span>
      </Group>

      <Group swatch={<Swatch color="daily" />} name="Día a día" hint="gastos que varían" total={fm(daily.total)} pct={pctOf(daily.total)} projected={null}>
        {daily.items.length === 0 ? (
          <div className="ff-bal-empty">
            <p className="ff-hint">No hay gastos del día a día anotados en este periodo.</p>
            <Button icon={<PlusOutlined />} onClick={onAddExpense}>
              Anotar un gasto
            </Button>
          </div>
        ) : (
          <Rows
            items={daily.items}
            render={(r, max) => (
              <Row
                key={r.key}
                label={
                  r.categoryId ? (
                    <button type="button" className="ff-bal-link" onClick={() => go(`${BASE}/movements?tipo=EXPENSE&categoria=${r.categoryId}`)}>
                      {labelOf(r)}
                    </button>
                  ) : (
                    labelOf(r)
                  )
                }
                sub={`${r.count} ${r.count === 1 ? "movimiento" : "movimientos"}${r.pct !== null ? ` · ${pctText(r.pct)} del día a día` : ""}`}
                bar={<HBar parts={[{ color: "daily", value: r.amount }]} max={max} />}
                amount={fm(r.amount)}
              />
            )}
            maxOf={(r) => r.amount}
          />
        )}
        {daily.items.length > 0 && (
          <button type="button" className="ff-linkbtn ff-bal-more" onClick={() => go(`${BASE}/movements?tipo=EXPENSE`)}>
            Ver todos los gastos ›
          </button>
        )}
      </Group>
    </section>
  );
}

function labelOf(r: BalanceRow) {
  return `${r.icon ? `${r.icon} ` : ""}${r.label}`;
}

/** Lo pagado; si todavía no se paga nada, lo que se espera (atenuado: es proyectado). */
function amountOf(r: BalanceRow, fm: (v: number) => string): ReactNode {
  if (r.count > 0 || r.projected <= 0) return fm(r.amount);
  return (
    <span className="is-proj" title="Proyectado: todavía no se paga">
      {fm(r.projected)}
      <span className="ff-sr-only"> (proyectado)</span>
    </span>
  );
}

function fixedSub(r: BalanceRow, fm: (v: number) => string) {
  const paid = r.count > 0 ? `Pagado ${datesText(r.dates)}` : "";
  const coming = r.projected > 0 ? `${paid ? `falta ${fm(r.projected)}` : "Se paga"} ${datesText(r.projectedDates)} · proyectado` : "";
  return [paid, coming].filter(Boolean).join(" · ");
}

function debtSub(r: BalanceDebtRow, fm: (v: number) => string) {
  const bits: string[] = [];
  if (r.capital > 0) bits.push(`capital ${fm(r.capital)}`);
  if (r.costs > 0) bits.push(`intereses y seguros ${fm(r.costs)}`);
  if (r.unsplit > 0) bits.push(`${fm(r.unsplit)} sin desglose`);
  if (r.projected > 0) bits.push(`${r.count > 0 ? `falta ${fm(r.projected)}` : "Se paga"} ${datesText(r.projectedDates)} · proyectado`);
  return bits.join(" · ");
}

function Group({
  swatch,
  name,
  hint,
  total,
  pct,
  projected,
  children,
}: {
  swatch: ReactNode;
  name: string;
  hint: string;
  total: string;
  pct: string;
  projected: string | null;
  children: ReactNode;
}) {
  return (
    <div className="ff-bal-group">
      <div className="ff-bal-group__head">
        <span className="ff-bal-group__name">
          {swatch}
          {name} <small>{hint}</small>
        </span>
        <span className="ff-bal-group__total">
          {total}
          {pct && <small>{pct}</small>}
        </span>
      </div>
      {projected && (
        <p className="ff-bal-group__proj">
          Faltan {projected} en este periodo <ProjectedBadge />
        </p>
      )}
      {children}
    </div>
  );
}

/** Las filas de un grupo (las primeras seis y «Ver las N» si hay más). */
function Rows<T extends BalanceRow>({ items, render, maxOf }: { items: T[]; render: (r: T, max: number) => ReactNode; maxOf: (r: T) => number }) {
  const [all, setAll] = useState(false);
  const max = Math.max(0, ...items.map(maxOf));
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <>
      <ul className="ff-bal-rows">{shown.map((r) => render(r, max))}</ul>
      {items.length > SHOWN && (
        <button type="button" className="ff-linkbtn ff-bal-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? "Ver menos" : `Ver los ${items.length}`}
        </button>
      )}
    </>
  );
}

function Row({ label, sub, bar, amount }: { label: ReactNode; sub: string; bar: ReactNode; amount: ReactNode }) {
  return (
    <li className="ff-bal-row">
      <span className="ff-bal-row__label">
        <span className="ff-bal-row__name">{label}</span>
        {sub && <span className="ff-bal-row__sub">{sub}</span>}
      </span>
      <span className="ff-bal-row__bar">{bar}</span>
      <span className="ff-bal-row__amt">{amount}</span>
    </li>
  );
}
