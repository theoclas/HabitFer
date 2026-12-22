import { useState } from "react";
import { Link } from "react-router-dom";
import { formatMoney, formatMoneyIn, fullDate, monthLong, monthYear } from "../../money";
import type { CommitmentSummary, CreditsOverview, FreedKind } from "../../types";
import { Billete } from "../Billete";
import { CommitmentSheet } from "./CommitmentSheet";

const BASE = "/app/fernance";

type Freed = { freedMonthly: number; freedKind?: FreedKind | null; redirectedTo?: string | null };

/**
 * Lo que se libera al terminar una deuda, según de dónde sale: su cuota del contrato, tu pago planeado o un pago
 * único (que no es plata de cada mes). Si un paso del plan se lo lleva a otra deuda, no queda libre.
 */
function freedText(t: Freed): string {
  if (t.redirectedTo) return `pasa a «${t.redirectedTo}»`;
  if (t.freedKind === "ONE_TIME") return "pago único";
  const monthly = `+${formatMoney(t.freedMonthly)}/mes`;
  return t.freedKind === "BUDGET" ? `${monthly}, tu pago planeado` : monthly;
}

/** Las deudas a las que no les alcanza lo planeado, este mes y el siguiente (sin repetir la misma deuda). */
function shortfallsOf(c: { current: CommitmentSummary; next: CommitmentSummary }) {
  const out: { key: string; name: string; text: string }[] = [];
  for (const m of [c.current, c.next])
    for (const s of m.shortfalls)
      if (!out.some((o) => o.key === s.key))
        out.push({
          key: s.key,
          name: s.name,
          text: `faltan ${formatMoneyIn(s.amount, s.currency)} en ${monthLong(m.month)}`,
        });
  return out;
}

/**
 * «Tu camino hacia una vida sin deudas»: lo que debes hoy, lo que pagas este mes (mínimo y planeado) y desde el próximo,
 * el día sin deudas y cómo se van terminando, con lo que libera cada una. Las cifras las calcula la API; «¿De dónde
 * sale?» abre el detalle de cada mes. Si falta información, la fecha dice «Pendiente» y explica qué falta.
 */
export function DebtFreePath({ overview }: { overview: CreditsOverview }) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const p = overview.path;
  if (overview.counts.active === 0) return null;
  const next = p.nextToFinish;
  const upcoming = p.timeline.slice(0, 4);
  const c = p.commitment ?? null;
  const short = c ? shortfallsOf(c) : [];
  const linkOf = (kind: "credit" | "card" | undefined, id: string) => (kind === "card" ? `${BASE}/cards/${id}` : `${BASE}/credits/${id}`);

  return (
    <>
      <Billete label="Tu camino hacia una vida sin deudas" amount={formatMoney(p.currentDebt)}>
        <p className="ff-billete__sub">
          Lo que debes hoy{overview.othersPending > 0 ? " (tu parte; sin lo que ayudas a pagar)" : ""}: el capital, los intereses causados hasta hoy y los
          seguros. Es lo que pagarías para quedar en cero hoy, sin intereses futuros (estimado).
          {p.projectedTotal ? (
            <>
              {" "}
              Con las cuotas tal como están, faltan <b>{formatMoney(p.projectedTotal)}</b>.
            </>
          ) : null}
          {p.withPlans && (
            <>
              {" "}
              Cuenta tus planes de pago: <Link to={`${BASE}/plan?tab=planes`}>ver o cambiar los planes</Link>.
            </>
          )}
        </p>
        <dl className="ff-path">
          {c && (
            <div>
              <dt>Este mes</dt>
              <dd>
                Mínimo {formatMoney(c.current.minimum)}
                {c.current.planned !== c.current.minimum ? <span className="ff-path__also">Planeado {formatMoney(c.current.planned)}</span> : null}
                {c.current.alreadyPaid > 0 ? <span className="ff-path__also">Ya pagaste {formatMoney(c.current.alreadyPaid)}</span> : null}
              </dd>
            </div>
          )}
          <div>
            <dt>Desde el próximo mes, cada mes</dt>
            <dd>
              {formatMoney(p.monthlyCommitted)}
              {c && c.next.singlePayments + c.next.oneTime > 0 ? <span className="ff-path__also">Sin pagos únicos</span> : null}
            </dd>
          </div>
          <div>
            <dt>Sin deudas el</dt>
            <dd>{p.debtFreeDate ? fullDate(p.debtFreeDate) : "Pendiente"}</dd>
          </div>
          {next && (
            <div>
              <dt>Próxima en terminar</dt>
              <dd>
                <Link to={linkOf(next.kind, next.creditId)}>
                  {next.kind === "card" ? "💳 " : ""}
                  {next.name}
                </Link>
                {next.endDate ? ` · ${monthYear(next.endDate)}` : ""}
                <span className="ff-path__also">{freedText(next)}</span>
              </dd>
            </div>
          )}
        </dl>
        {c && (
          <button type="button" className="ff-path__why" onClick={() => setSheetOpen(true)}>
            ¿De dónde sale? Ver el detalle de cada mes
          </button>
        )}
        {short.length > 0 && (
          <ul className="ff-path__alerts" aria-label="Pagos planeados que no alcanzan">
            {short.map((s) => (
              <li key={s.key}>
                «{s.name}»: tu pago planeado es menor que la cuota; {s.text}. El banco cobra la cuota completa, así que se cuenta completa.
              </li>
            ))}
          </ul>
        )}
        {p.pendingReasons.length > 0 && (
          <ul className="ff-path__reasons">
            {p.pendingReasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
            {p.scheduledEndDate && <li>Con lo que está anotado, la última cuota es el {fullDate(p.scheduledEndDate)}.</li>}
          </ul>
        )}
        {upcoming.length > 1 && (
          <ol className="ff-path__timeline" aria-label="Así se van terminando">
            {upcoming.map((t) => (
              <li key={t.creditId}>
                <span>{t.endDate ? monthYear(t.endDate) : "—"}</span>
                <span className="ff-path__name">
                  {t.kind === "card" ? "💳 " : ""}
                  {t.name}
                  {t.hasPlan ? " · con plan" : ""}
                </span>
                <span>{freedText(t)}</span>
              </li>
            ))}
          </ol>
        )}
      </Billete>
      {c && <CommitmentSheet open={sheetOpen} firstMonth={c.current.month} onClose={() => setSheetOpen(false)} />}
    </>
  );
}
