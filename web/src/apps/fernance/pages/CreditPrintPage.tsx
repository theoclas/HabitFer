import { ArrowLeftOutlined, PrinterOutlined } from "@ant-design/icons";
import { Button, Skeleton } from "antd";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { todayKey } from "../../../utils/dates";
import { apiErrorMessage } from "../../habitfer/format";
import { fetchCredit, fetchCreditCharts, fetchCreditPayments, fetchCredits, fetchCreditsOverview } from "../api";
import { EmptyState } from "../components/bits";
import { BalanceChart, PaidVsExpectedChart, YearsChart } from "../components/credit/CreditCharts";
import { creditEndDate, creditFacts, creditStateText, kindText, rateText, requiredPayment } from "../credit-facts";
import { formatMoney, formatMoneyIn, fullDate, shortDate, keepMoneyTogether } from "../money";
import type { Credit, CreditCharts, CreditPaymentHistory, CreditsOverview } from "../types";

const BASE = "/app/fernance";

/**
 * Vistas para imprimir o guardar en PDF (el diálogo de impresión del navegador lo hace: no se manda nada a ningún
 * servicio). Al imprimir se esconden la barra de arriba, la de abajo y los botones, y salen siempre en colores claros.
 */
function PrintShell({ back, backLabel, children }: { back: string; backLabel: string; children: ReactNode }) {
  return (
    <div className="ff-print">
      <div className="ff-print__bar ff-noprint">
        <Link to={back}>
          <Button icon={<ArrowLeftOutlined />}>{backLabel}</Button>
        </Link>
        <Button type="primary" icon={<PrinterOutlined />} onClick={() => window.print()}>
          Imprimir o guardar en PDF
        </Button>
      </div>
      <p className="ff-hint ff-noprint">Para tener el archivo, en el diálogo de impresión escoge «Guardar como PDF».</p>
      <article className="ff-print__sheet">{children}</article>
    </div>
  );
}

function PrintHead({ title, subtitle, today }: { title: string; subtitle?: string; today: string }) {
  return (
    <header className="ff-print__head">
      <span className="ff-print__brand">FerFinance</span>
      <h1>{title}</h1>
      {subtitle ? <p className="ff-print__sub">{subtitle}</p> : null}
      <p className="ff-hint">Generado el {fullDate(today)}. Lo que viene después de hoy es estimado: sale de las condiciones que registraste.</p>
    </header>
  );
}

const installmentState = (i: Credit["installments"][number], today: string) =>
  i.status === "PAID" ? `Pagada${i.paidDate ? ` el ${shortDate(i.paidDate)}` : ""}` : i.dueDate < today ? "Vencida" : "Por pagar";

function OpenPayments({ payments, currency }: { payments: CreditPaymentHistory["payments"]; currency: string }) {
  return (
    <section className="ff-print__section ff-print__tablewrap" aria-labelledby="pr-open">
      <h2 id="pr-open">Tus abonos</h2>
      {payments.length === 0 ? (
        <p className="ff-hint">Todavía no has abonado.</p>
      ) : (
        <table className="ff-mini__table ff-print__table">
          <thead>
            <tr>
              <th scope="col">Día</th>
              <th scope="col" className="is-num">
                Abono
              </th>
              <th scope="col">Nota</th>
            </tr>
          </thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p.id}>
                <td className="ff-nowrap">{shortDate(p.date)}</td>
                <td className="is-num">{formatMoneyIn(p.amount, currency)}</td>
                <td>{p.note ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Un crédito: sus datos, tres gráficas y la tabla de cuotas completa. */
export function CreditPrintPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<{ credit: Credit; charts: CreditCharts | null; payments: CreditPaymentHistory["payments"] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const today = todayKey();

  useEffect(() => {
    if (!id) return undefined;
    let alive = true;
    setError(null);
    Promise.all([fetchCredit(id), fetchCreditCharts(id).catch(() => null)])
      .then(async ([credit, charts]) => {
        // Sin cuotas, lo que se imprime es la lista de abonos.
        const payments = credit.open ? (await fetchCreditPayments(id)).payments.filter((p) => p.status === "ACTIVE") : [];
        if (alive) setData({ credit, charts, payments });
      })
      .catch((err: unknown) => alive && setError(apiErrorMessage(err, "No encontré ese crédito.")));
    return () => {
      alive = false;
    };
  }, [id]);

  useEffect(() => {
    if (!data) return undefined;
    const previous = document.title;
    document.title = `${data.credit.name} · FerFinance`;
    return () => {
      document.title = previous;
    };
  }, [data]);

  if (error)
    return (
      <div className="ff-page">
        <EmptyState title="No se pudo abrir el crédito">{error}</EmptyState>
      </div>
    );
  if (!data) return <Skeleton active paragraph={{ rows: 10 }} />;

  const { credit, charts, payments } = data;
  const financial = credit.mode === "FINANCIAL";
  const fm = (v: number | null | undefined) => (v === null || v === undefined ? "—" : formatMoneyIn(v, credit.currency));
  const facts = creditFacts(credit);
  const rows = credit.installments;
  const sum = (pick: (i: Credit["installments"][number]) => number | null) => rows.reduce((s, i) => s + (pick(i) ?? 0), 0);
  const subtitle = [kindText(credit), `Cuenta ${credit.account.name}`, creditStateText(credit)].filter(Boolean).join(" · ");

  return (
    <PrintShell back={`${BASE}/credits/${credit.id}`} backLabel="Volver al crédito">
      <PrintHead title={credit.name} subtitle={subtitle} today={today} />

      <section className="ff-print__section" aria-labelledby="pr-facts">
        <h2 id="pr-facts">Resumen</h2>
        <dl className="ff-print__facts">
          {facts.map((f) => (
            <div key={f.label}>
              <dt>
                {f.label}
                {f.estimated ? " (estimado)" : ""}
              </dt>
              <dd>{keepMoneyTogether(f.value)}</dd>
            </div>
          ))}
        </dl>
      </section>

      {charts ? (
        <section className="ff-print__section ff-print__charts" aria-label="Gráficas">
          <BalanceChart data={charts} />
          {financial && <YearsChart data={charts} />}
          {!credit.open && <PaidVsExpectedChart data={charts} />}
        </section>
      ) : (
        <p className="ff-hint">No se pudieron armar las gráficas; la tabla de abajo tiene todos los valores.</p>
      )}

      {credit.open && <OpenPayments payments={payments} currency={credit.currency} />}

      {(!credit.open || rows.length > 0) && <section className="ff-print__section ff-print__tablewrap" aria-labelledby="pr-table">
        <h2 id="pr-table">{financial ? "Tabla de amortización" : credit.open ? "Cuotas que pagaste antes" : "Cuotas"}</h2>
        <table className="ff-mini__table ff-print__table">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Vence</th>
              <th scope="col" className="is-num">
                Cuota
              </th>
              {financial && (
                <>
                  <th scope="col" className="is-num">
                    Capital
                  </th>
                  <th scope="col" className="is-num">
                    Intereses
                  </th>
                  <th scope="col" className="is-num">
                    Seguros y cargos
                  </th>
                  <th scope="col" className="is-num">
                    Saldo después
                  </th>
                </>
              )}
              <th scope="col">Estado</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((i, k) => (
              <tr key={i.id} className={i.status === "PAID" ? "is-done" : undefined}>
                <td>{i.seq ?? k + 1}</td>
                <td className="ff-nowrap">{shortDate(i.dueDate)}</td>
                <td className="is-num">{fm(i.amount)}</td>
                {financial && (
                  <>
                    <td className="is-num">{fm(i.principalPart)}</td>
                    <td className="is-num">{fm(i.interestPart)}</td>
                    <td className="is-num">{fm((i.insurancePart ?? 0) + (i.feesPart ?? 0) + (i.lateInterestPart ?? 0))}</td>
                    <td className="is-num">{fm(i.closingBalance)}</td>
                  </>
                )}
                <td>{installmentState(i, today)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={2}>
                Total
              </th>
              <td className="is-num">{fm(sum((i) => i.amount))}</td>
              {financial && (
                <>
                  <td className="is-num">{fm(sum((i) => i.principalPart))}</td>
                  <td className="is-num">{fm(sum((i) => i.interestPart))}</td>
                  <td className="is-num">{fm(sum((i) => (i.insurancePart ?? 0) + (i.feesPart ?? 0) + (i.lateInterestPart ?? 0)))}</td>
                  <td />
                </>
              )}
              <td />
            </tr>
          </tfoot>
        </table>
        {credit.replacedInstallments.length > 0 && (
          <p className="ff-hint">
            {credit.replacedInstallments.length === 1 ? "Hay 1 cuota reemplazada" : `Hay ${credit.replacedInstallments.length} cuotas reemplazadas`} por condiciones nuevas: ya no
            se pagan y no salen en la tabla.
          </p>
        )}
      </section>}

      {charts && charts.assumptions.length > 0 && (
        <section className="ff-print__section" aria-labelledby="pr-notes">
          <h2 id="pr-notes">Cómo se calcula</h2>
          <ul className="ff-print__notes">
            {charts.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </section>
      )}
    </PrintShell>
  );
}

/** Todos tus créditos en una hoja: los totales y una fila por crédito. */
export function CreditsPrintPage() {
  const [data, setData] = useState<{ credits: Credit[]; overview: CreditsOverview | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const today = todayKey();

  useEffect(() => {
    let alive = true;
    Promise.all([fetchCredits(), fetchCreditsOverview().catch(() => null)])
      .then(([credits, overview]) => alive && setData({ credits, overview }))
      .catch((err: unknown) => alive && setError(apiErrorMessage(err, "No se pudieron cargar tus créditos.")));
    const previous = document.title;
    document.title = "Tus créditos · FerFinance";
    return () => {
      alive = false;
      document.title = previous;
    };
  }, []);

  if (error)
    return (
      <div className="ff-page">
        <EmptyState title="No se pudo armar la hoja">{error}</EmptyState>
      </div>
    );
  if (!data) return <Skeleton active paragraph={{ rows: 10 }} />;

  const order = { ACTIVE: 0, PAID_OFF: 1, CANCELLED: 2 } as const;
  const credits = [...data.credits].sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name, "es"));
  const o = data.overview;

  return (
    <PrintShell back={`${BASE}/credits`} backLabel="Volver a créditos">
      <PrintHead title="Tus créditos" subtitle={`${credits.length === 1 ? "1 crédito" : `${credits.length} créditos`}`} today={today} />

      {o && (
        <section className="ff-print__section" aria-labelledby="pr-totals">
          <h2 id="pr-totals">Totales</h2>
          <dl className="ff-print__facts">
            <div>
              <dt>Debes hoy (con intereses, estimado)</dt>
              <dd>{formatMoney(o.pendingTotal)}</dd>
            </div>
            <div>
              <dt>Capital pendiente</dt>
              <dd>{formatMoney(o.principalOutstanding)}</dd>
            </div>
            <div>
              <dt>Cuotas de este mes</dt>
              <dd>{formatMoney(o.month.total)}</dd>
            </div>
            <div>
              <dt>Vencidas</dt>
              <dd>{o.overdue.count ? `${o.overdue.count} por ${formatMoney(o.overdue.total)}` : "Ninguna"}</dd>
            </div>
            <div>
              <dt>Activos</dt>
              <dd>{o.counts.active}</dd>
            </div>
            <div>
              <dt>Terminados</dt>
              <dd>{o.counts.finished}</dd>
            </div>
          </dl>
          {o.converted && <p className="ff-hint">Los créditos en otra moneda se suman en pesos con la tasa de referencia (estimado).</p>}
        </section>
      )}

      <section className="ff-print__section ff-print__tablewrap" aria-labelledby="pr-list">
        <h2 id="pr-list">Cada crédito</h2>
        <table className="ff-mini__table ff-print__table">
          <thead>
            <tr>
              <th scope="col">Crédito</th>
              <th scope="col">Estado</th>
              <th scope="col" className="is-num">
                Debes
              </th>
              <th scope="col" className="is-num">
                Cuota
              </th>
              <th scope="col">Tasa</th>
              <th scope="col">Próxima</th>
              <th scope="col" className="is-num">
                Pagadas
              </th>
              <th scope="col">Termina (est.)</th>
            </tr>
          </thead>
          <tbody>
            {credits.map((c) => {
              const fm = (v: number | null) => (v === null ? "—" : formatMoneyIn(v, c.currency));
              const owed = c.mode === "FINANCIAL" ? c.principalOutstanding : c.pendingTotal;
              const end = c.status === "ACTIVE" ? creditEndDate(c) : null;
              const total = c.paidCount + c.pendingCount;
              return (
                <tr key={c.id} className={c.status !== "ACTIVE" ? "is-done" : undefined}>
                  <th scope="row">
                    {c.name}
                    {kindText(c) ? <span className="ff-print__cell-sub">{kindText(c)}</span> : null}
                  </th>
                  <td>{creditStateText(c)}</td>
                  <td className="is-num">
                    {c.status === "ACTIVE" ? fm(owed) : "—"}
                    {c.mode === "FINANCIAL" && c.status === "ACTIVE" ? <span className="ff-print__cell-sub">capital</span> : null}
                  </td>
                  <td className="is-num">{c.status === "ACTIVE" ? fm(requiredPayment(c)) : "—"}</td>
                  <td>{rateText(c)}</td>
                  <td className="ff-nowrap">{c.status === "ACTIVE" && c.nextDue ? shortDate(c.nextDue.dueDate) : "—"}</td>
                  <td className="is-num">
                    {c.open ? "—" : `${c.paidCount}/${total}`}
                  </td>
                  <td className="ff-nowrap">{end ? shortDate(end) : c.status === "PAID_OFF" ? "Pagado" : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </PrintShell>
  );
}
