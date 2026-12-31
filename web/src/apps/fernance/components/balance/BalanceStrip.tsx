import { moneyText, signedMoneyText } from "../../balance";
import type { FinanceBalance } from "../../types";

/** Los totales del periodo en un renglón, arriba de «Día a día» y de la «Hoja». Lo que se espera va aparte. */
export function BalanceStrip({ data }: { data: FinanceBalance }) {
  const cur = data.currency;
  const fm = (v: number) => moneyText(v, cur);
  const t = data.totals;
  const p = t.projected;
  const now = t.today ?? t.closing ?? 0;
  return (
    <dl className="ff-bal-strip">
      <div>
        <dt>Entró</dt>
        <dd>{fm(t.income)}</dd>
        {p && p.income > 0 && <small>faltan {fm(p.income)} por entrar</small>}
      </div>
      <div>
        <dt>Salió</dt>
        <dd>{fm(t.outflow)}</dd>
        {p && p.outflow > 0 && <small>faltan {fm(p.outflow)} por salir</small>}
      </div>
      <div>
        <dt>{t.left < 0 ? "Te faltó" : "Te quedó"}</dt>
        <dd className={t.left < 0 ? "is-bad" : "is-good"}>{signedMoneyText(t.left, cur)}</dd>
        <small>lo que entró menos lo que salió</small>
      </div>
      <div>
        <dt>{t.today !== null ? "Hoy tienes" : "Terminaste con"}</dt>
        <dd>{fm(now)}</dd>
        {p && p.closing !== now ? <small>al final, proyectado: {fm(p.closing)}</small> : <small>empezaste con {fm(t.opening)}</small>}
      </div>
    </dl>
  );
}
