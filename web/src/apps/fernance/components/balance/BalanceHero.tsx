import { capitalize, dayLong, datesText, isWholeMonth, monthName, moneyText, pctText, per100Text, signedMoneyText, spanLabel, type BalanceColor } from "../../balance";
import type { FinanceBalance } from "../../types";
import { ProjectedBadge, Swatch } from "./parts";

/** «Así va diciembre»: entró, salió y te quedó, lo que falta (proyectado) y de cada $ 100 a dónde se fue. */
export function BalanceHero({ data }: { data: FinanceBalance }) {
  const cur = data.currency;
  const fm = (v: number) => moneyText(v, cur);
  const year = Number(data.today.slice(0, 4));
  const whole = isWholeMonth(data.from, data.to);
  const periodName = whole ? monthName(data.from.slice(0, 7), year) : "el periodo";
  const t = data.totals;
  const p = t.projected;
  const where = data.accountId ? "en esta cuenta" : data.book ? "en este libro" : "en tus cuentas";

  const prev = data.previous;
  const prevWhen = prev
    ? prev.month
      ? `${prev.partial ? "a esta altura de" : "en"} ${monthName(prev.month, year)}`
      : prev.partial
        ? "a esta altura del periodo anterior"
        : "en el periodo anterior"
    : null;

  const projectedIncomeDates = [...new Set(data.incomes.flatMap((r) => r.projectedDates))].sort();
  const incomeSub =
    p && p.income > 0 ? (
      <>
        Faltan {fm(p.income)} por entrar{projectedIncomeDates.length === 1 ? ` ${datesText(projectedIncomeDates)}` : ""} · <ProjectedBadge />
      </>
    ) : prev && prevWhen ? (
      `${capitalize(prevWhen)}: ${fm(prev.income)}`
    ) : null;
  const outflowSub =
    p && p.outflow > 0 ? (
      <>
        Faltan {fm(p.outflow)} en fijos y cuotas
        {p.late > 0 ? ` (${p.late === 1 ? "uno ya pasó su fecha" : `${p.late} ya pasaron su fecha`})` : ""} · <ProjectedBadge />
      </>
    ) : prev && prevWhen ? (
      `${capitalize(prevWhen)}: ${fm(prev.outflow)}`
    ) : null;

  const moved = t.income > 0 || t.outflow > 0;
  const leftSub =
    t.left < 0
      ? `Salió más de lo que entró: ${fm(-t.left)} salieron de lo que ya tenías`
      : t.leftPct !== null
        ? `${pctText(t.leftPct)} de lo que entró${prev && prevWhen && prev.leftPct !== null && prev.leftPct >= 0 ? ` · ${prevWhen}, ${pctText(prev.leftPct)}` : ""}`
        : t.outflow > 0
          ? "Todavía no entra plata en este periodo"
          : "Sin movimientos todavía";

  const diff = p ? p.closing - t.opening : 0;
  const start = whole ? `al empezar ${periodName}` : "al empezar el periodo";

  // Cómo cuadra: el saldo de antes, más lo que entró, menos lo que salió, más lo que se movió con otro libro y los cuadres.
  const extras: string[] = [];
  if (t.transfersIn > 0) extras.push(`Llegaron ${fm(t.transfersIn)} de otro libro o de una cuenta que no estás mirando.`);
  if (t.transfersOut > 0) extras.push(`Pasaste ${fm(t.transfersOut)} a otro libro o a una cuenta que no estás mirando.`);
  if (Math.round(t.adjustments) !== 0) extras.push(`Los cuadres con el banco ${t.adjustments > 0 ? "sumaron" : "restaron"} ${fm(Math.abs(t.adjustments))}.`);

  return (
    <section className="ff-card ff-bal-section" aria-labelledby="ff-bal-hero">
      <div className="ff-bal-head">
        <h2 id="ff-bal-hero" className="ff-section-title">
          {data.hasFuture ? "Así va" : "Así fue"} {periodName}
        </h2>
        <p>{data.hasFuture ? `${spanLabel(data.from, data.today)} · lo que ya pasó` : spanLabel(data.from, data.to)}</p>
      </div>

      <div className="ff-bal-kpis">
        <div className="ff-bal-kpi">
          <span className="ff-bal-kpi__label">
            <Swatch color="in" />
            Entró
          </span>
          <span className="ff-bal-kpi__value">{fm(t.income)}</span>
          {incomeSub && <span className="ff-bal-kpi__sub">{incomeSub}</span>}
        </div>
        <div className="ff-bal-kpi">
          <span className="ff-bal-kpi__label">
            <Swatch color="mix" />
            Salió
          </span>
          <span className="ff-bal-kpi__value">{fm(t.outflow)}</span>
          {outflowSub && <span className="ff-bal-kpi__sub">{outflowSub}</span>}
        </div>
        <div className="ff-bal-kpi ff-bal-kpi--left">
          <span className="ff-bal-kpi__label">
            <Swatch color="ring" />
            Te quedó
          </span>
          <span className={`ff-bal-kpi__value${t.left > 0 ? " is-good" : t.left < 0 ? " is-bad" : ""}`}>{moved ? signedMoneyText(t.left, cur) : fm(0)}</span>
          <span className="ff-bal-kpi__sub">
            {leftSub}
            {t.extraIncome > 0 && <> · sin lo extraordinario, {signedMoneyText(t.leftRecurring, cur)}</>}
          </span>
        </div>
      </div>

      {data.hasFuture && p && p.count > 0 && (
        <div className="ff-bal-projnote">
          <ProjectedBadge />
          <p>
            Si todo sale como está planeado, el {dayLong(data.to, year)} tendrías <strong>{fm(p.closing)}</strong> {where}
            {Math.round(diff) === 0 ? (
              <>, lo mismo que {start}.</>
            ) : (
              <>
                : <strong>{fm(Math.abs(diff))} {diff > 0 ? "más" : "menos"}</strong> que {start}.
              </>
            )}{" "}
            No cuenta el día a día que aún no anotas.{p.estimated ? " Algunos fijos tienen un valor aproximado." : ""}
          </p>
        </div>
      )}

      <p className="ff-bal-cuadre">
        {data.hasFuture && t.today !== null ? (
          <>
            Empezaste {whole ? periodName : "el periodo"} con <strong>{fm(t.opening)}</strong> {where} y hoy tienes <strong>{fm(t.today)}</strong>.
          </>
        ) : t.closing !== null ? (
          <>
            Empezaste {whole ? periodName : "el periodo"} con <strong>{fm(t.opening)}</strong> {where} y terminaste con <strong>{fm(t.closing)}</strong>.
          </>
        ) : null}
        {extras.length > 0 && <> {extras.join(" ")}</>}
      </p>

      {data.share && <Share data={data} />}
    </section>
  );
}

function Share({ data }: { data: FinanceBalance }) {
  const share = data.share!;
  const fm = (v: number) => moneyText(v, data.currency);
  const colorOf = (key: string): BalanceColor => (key === "left" ? "in" : (key as BalanceColor));
  const word = share.base === "income" ? "entraron" : "salieron";
  const aria = `De cada 100 pesos que ${word}: ${share.parts.map((p) => `${p.label}, ${per100Text(p.pct).replace("$ ", "")}`).join("; ")}.`;
  return (
    <div className="ff-bal-share">
      <div className="ff-bal-head">
        <h3 className="ff-bal-h3">De cada $ 100 que {word}</h3>
        {share.base === "outflow" && share.shortfall > 0 && <p>Salió más de lo que entró: {fm(share.shortfall)} salieron de lo que ya tenías.</p>}
      </div>
      <div className="ff-bal-sharebar" role="img" aria-label={aria}>
        {share.parts.map((p) => (
          <span
            key={p.key}
            className={`ff-bal-fill is-${colorOf(p.key)}`}
            style={{ flex: `${Math.max(p.pct, 0.6)} 1 0` }}
            title={`${p.label}: ${per100Text(p.pct)} de cada $ 100 · ${fm(p.amount)}`}
          />
        ))}
      </div>
      <ul className="ff-bal-sharelegend">
        {share.parts.map((p) => (
          <li key={p.key}>
            <span className="ff-bal-sharelegend__name">
              <Swatch color={colorOf(p.key)} />
              {p.label}
            </span>
            <strong>{per100Text(p.pct)}</strong>
            <span>{fm(p.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
