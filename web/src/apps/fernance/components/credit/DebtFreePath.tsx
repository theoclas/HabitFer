import { Link } from "react-router-dom";
import { formatMoney, fullDate, monthYear } from "../../money";
import type { CreditsOverview } from "../../types";
import { Billete } from "../Billete";

const BASE = "/app/fernance";

/**
 * «Tu camino hacia una vida sin deudas» (versión inicial): lo que te falta pagar, la próxima deuda en terminar y la
 * plata que recuperas, y el día sin deudas. Si falta información, la fecha dice «Pendiente» y explica qué falta.
 */
export function DebtFreePath({ overview }: { overview: CreditsOverview }) {
  const p = overview.path;
  if (overview.counts.active === 0) return null;
  const next = p.nextToFinish;
  const upcoming = p.timeline.slice(0, 4);
  const linkOf = (kind: "credit" | "card" | undefined, id: string) => (kind === "card" ? `${BASE}/cards/${id}` : `${BASE}/credits/${id}`);

  return (
    <Billete label="Tu camino hacia una vida sin deudas" amount={formatMoney(p.currentDebt)}>
      <p className="ff-billete__sub">
        Lo que te falta pagar de tus deudas{overview.othersPending > 0 ? " (tu parte; sin lo que ayudas a pagar)" : ""}. Cada mes se van{" "}
        <b>{formatMoney(p.monthlyCommitted)}</b> en cuotas{p.cards.some((c) => c.counted) ? " y pagos de tarjetas" : ""}.
        {p.withPlans && (
          <>
            {" "}
            Cuenta tus planes de pago: <Link to={`${BASE}/plan?tab=planes`}>ver o cambiar los planes</Link>.
          </>
        )}
      </p>
      <dl className="ff-path">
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
            </dd>
          </div>
        )}
        {next && (
          <div>
            <dt>Plata que recuperas</dt>
            <dd>{formatMoney(next.freedMonthly)} al mes</dd>
          </div>
        )}
      </dl>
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
              <span>+{formatMoney(t.freedMonthly)}/mes</span>
            </li>
          ))}
        </ol>
      )}
    </Billete>
  );
}
