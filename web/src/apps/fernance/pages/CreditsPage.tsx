import { DownloadOutlined, EllipsisOutlined, PlusOutlined, PrinterOutlined } from "@ant-design/icons";
import { App, Button, Dropdown, Segmented, Skeleton, type MenuProps } from "antd";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { todayKey } from "../../../utils/dates";
import { apiErrorMessage } from "../../habitfer/format";
import { downloadXlsx, fetchCredits, fetchCreditsDashboard, fetchCreditsOverview } from "../api";
import { CardsSection } from "../components/card/CardsSection";
import { DollarRate } from "../components/DollarRate";
import { ScopeSelector } from "../components/ScopeSelector";
import { EmptyState, longDate } from "../components/bits";
import { CashflowCard, CommitmentCard } from "../components/dashboard/CashflowCard";
import { DebtDonut } from "../components/dashboard/DebtDonut";
import { DebtEvolutionCard } from "../components/dashboard/DebtEvolutionCard";
import { CreditWizard } from "../components/credit/CreditWizard";
import { DebtFreePath } from "../components/credit/DebtFreePath";
import { PayMoreSlider } from "../components/forecast/PayMoreSlider";
import { FfHelp } from "../components/FfHelp";
import { Money } from "../components/Money";
import { useFinanceContext } from "../context/FinanceContext";
import { CREDIT_KIND_ICONS, capitalProgressSince, creditTags } from "../credit-form";
import { creditFacts, creditStateText, kindText, requiredPayment } from "../credit-facts";
import { openPercent, reminderText } from "../open-credit";
import { dueLabel, formatMoney, formatMoneyIn, fullDate, monthYear, keepMoneyTogether } from "../money";
import type { Credit, CreditsDashboard, CreditsOverview } from "../types";

const BASE = "/app/fernance";
type Tab = "active" | "done";

function CreditCard({ credit, today }: { credit: Credit; today: string }) {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [exporting, setExporting] = useState(false);
  const count = credit.installments.length;
  const capitalPct = credit.capitalProgress?.percent ? Number(credit.capitalProgress.percent) : null;
  // Sin fecha fija: no hay cuotas; se ve lo que debes y lo abonado.
  const open = credit.open ?? null;
  const pct = open ? openPercent(open) : (capitalPct ?? (count ? Math.round((credit.paidCount / count) * 100) : 0));
  const next = credit.nextDue;
  const late = Boolean(next && next.dueDate < today);
  const tags = creditTags(credit);
  const since = capitalProgressSince(credit);
  const capitalLabel = `Capital pagado${since ? ` desde ${monthYear(since)}` : ""}`;
  const progressLabel = open ? `Abonado: ${pct} %` : capitalPct !== null ? `${capitalLabel}: ${String(capitalPct).replace(".", ",")} %` : `${credit.paidCount} de ${count} cuotas pagadas`;
  const financial = credit.mode === "FINANCIAL";
  const active = credit.status === "ACTIVE";
  const changeable = active && (open ? open.owed > 0 : credit.pendingCount > 0);
  const reminder = open && changeable ? reminderText(open) : null;
  const fm = (v: number | null) => (v === null ? "—" : formatMoneyIn(v, credit.currency));
  const required = requiredPayment(credit);
  const owedLabel = open ? "Lo que debes" : financial ? "Capital pendiente" : "Falta";
  const owed = financial ? credit.principalOutstanding : credit.pendingTotal;
  const shown = new Set([owedLabel, "Cuota obligatoria", "Próximo vencimiento"]);
  const more = creditFacts(credit).filter((f) => !shown.has(f.label));
  const state = creditStateText(credit);
  const stateTone = credit.status === "CANCELLED" ? "" : credit.overdueCount > 0 && active ? " ff-chip--late" : " ff-chip--ok";
  const detail = `${BASE}/credits/${credit.id}`;
  const go = (query: string) => navigate(`${detail}${query}`);

  const exportXlsx = async () => {
    setExporting(true);
    try {
      message.success(`Listo: ${await downloadXlsx({ kind: "credit", id: credit.id })}`);
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo armar el Excel."));
    } finally {
      setExporting(false);
    }
  };

  // Solo acciones que funcionan para este crédito: sin tasa no hay abono a capital, simulación ni refinanciación.
  const items: NonNullable<MenuProps["items"]> = [
    ...(open && active ? [{ key: "?accion=debo", label: "Cambiar lo que debo" }] : []),
    ...(financial && changeable
      ? [
          { key: "?pagar=abono", label: "Abonar a capital" },
          { key: "?tab=abono", label: "Simular un abono" },
        ]
      : []),
    ...(financial
      ? [
          { key: "?tab=amortizacion", label: "Ver amortización" },
          { key: "?tab=pagos", label: "Ver historial de pagos" },
        ]
      : []),
    { key: "?accion=editar", label: "Editar" },
    ...(financial && changeable ? [{ key: "?accion=refinanciar", label: "Refinanciar o cambiar condiciones" }] : []),
    ...(!financial && !open && changeable ? [{ key: "?accion=completar", label: "Completar información financiera" }] : []),
    { type: "divider" as const },
    { key: "xlsx", label: "Descargar en Excel" },
    { key: "/imprimir", label: "Imprimir o guardar en PDF" },
  ];

  return (
    <article className="ff-credit" aria-labelledby={`ff-cr-${credit.id}`}>
      <div className="ff-credit__top">
        <div style={{ display: "grid", gap: 4, minWidth: 0 }}>
          <h3 id={`ff-cr-${credit.id}`} className="ff-credit__name">
            <Link to={detail} className="ff-credit__link">
              {credit.kind ? (
                <span className="ff-credit__icon" aria-hidden="true">
                  {CREDIT_KIND_ICONS[credit.kind]}
                </span>
              ) : null}
              {credit.name}
            </Link>
          </h3>
          <span className="ff-row__meta">
            <span className="ff-dot" style={{ background: credit.account.color ?? undefined }} />
            {[credit.account.name, kindText(credit)].filter(Boolean).join(" · ")}
          </span>
        </div>
        <span className={`ff-chip${stateTone}`}>{state}</span>
      </div>
      {tags.length > 0 && (
        <div className="ff-tags">
          {tags.map((t) => (
            <span key={t} className={`ff-chip${t === "Falta información" ? " ff-chip--late" : t === "Tasa estimada" ? " ff-chip--gold" : ""}`}>
              {t}
            </span>
          ))}
        </div>
      )}
      {active && (
        <dl className="ff-credit__key">
          <div>
            <dt>{owedLabel}</dt>
            <dd>{fm(owed)}</dd>
          </div>
          <div>
            <dt>{open ? "Pago sugerido" : "Cuota"}</dt>
            <dd>{open ? (credit.plannedPayment ? fm(credit.plannedPayment) : "Lo que puedas") : fm(required)}</dd>
          </div>
        </dl>
      )}
      <span className="ff-progress" role="img" aria-label={progressLabel}>
        <i style={{ width: `${pct}%` }} />
      </span>
      <span className="ff-credit__nums">
        <span>
          {open ? (
            <>
              Abonado <b>{fm(open.paid)}</b> de {fm(open.base)}
            </>
          ) : capitalPct !== null ? (
            <>
              {capitalLabel} <b>{String(capitalPct).replace(".", ",")} %</b>
            </>
          ) : (
            <>
              {credit.paidCount} de {count} cuotas · pagado <b>{formatMoneyIn(credit.paidTotal, credit.currency)}</b>
            </>
          )}
        </span>
        {!active && !open && (
          <span>
            Pagado <b>{formatMoneyIn(credit.paidTotal, credit.currency)}</b>
          </span>
        )}
      </span>
      {active && next && (
        <p className={`ff-credit__next${late ? " is-late" : ""}`}>
          {late
            ? `${credit.overdueCount > 1 ? `${credit.overdueCount} cuotas vencidas` : "Cuota vencida"}: ${formatMoneyIn(credit.overdueTotal, credit.currency)} · ${dueLabel(next.dueDate, today)}`
            : `Próxima: ${longDate(next.dueDate, today)} · ${formatMoneyIn(next.remaining ?? next.amount, credit.currency)} · ${dueLabel(next.dueDate, today)}`}
        </p>
      )}
      {reminder && <p className={`ff-credit__next${open?.reminder?.due ? " is-due" : ""}`}>{reminder}</p>}
      {credit.status === "PAID_OFF" && <p className="ff-credit__next">Pagado del todo. ¡Bien!</p>}
      {credit.status === "CANCELLED" && <p className="ff-credit__next">{open ? "Cancelada: ya no cuenta en lo que debes." : "Cancelado: sus cuotas pendientes ya no cuentan."}</p>}

      <details className="ff-credit__more">
        <summary>Más datos</summary>
        <dl className="ff-credit__facts">
          {more.map((f) => (
            <div key={f.label}>
              <dt>
                {f.label}
                {f.estimated ? <span className="ff-credit__est"> (estimado)</span> : null}
              </dt>
              <dd>{keepMoneyTogether(f.value)}</dd>
            </div>
          ))}
        </dl>
      </details>

      <div className="ff-credit__actions">
        {changeable && (
          <Button size="small" type={late || open?.reminder?.due ? "primary" : "default"} onClick={() => go(open ? "?pagar=abono" : "?pagar=cuota")}>
            {open ? "Abonar" : "Pagar cuota"}
          </Button>
        )}
        <Button size="small" onClick={() => navigate(detail)}>
          Ver detalle
        </Button>
        <Dropdown
          trigger={["click"]}
          menu={{
            items,
            onClick: ({ key }) => {
              if (key === "xlsx") void exportXlsx();
              else go(key);
            },
          }}
        >
          <Button size="small" icon={<EllipsisOutlined />} loading={exporting} aria-label={`Más acciones de ${credit.name}`} />
        </Dropdown>
      </div>
    </article>
  );
}

/**
 * Los indicadores de todos tus créditos (no dependen de la cuenta escogida). Las cifras vienen de la API: la deuda de
 * hoy y sus partes salen de la posición de cada crédito (lo que pide «Cancelar todo»).
 */
function CreditKpis({ o, today }: { o: CreditsOverview; today: string }) {
  const next = o.nextDue;
  const d = o.debt?.all ?? null;
  const own = o.debt?.own ?? null;
  const shared = Boolean(d && own && Math.round(own.currentDebt) !== Math.round(d.currentDebt));
  const converted = o.converted ? " · lo de otra moneda, en pesos con la tasa" : "";
  return (
    <div className="ff-tiles ff-tiles--kpi">
      <div className="ff-tile">
        <span className="ff-tile__label ff-help-label">
          Deuda hoy <FfHelp term="deudaHoy" />
        </span>
        <span className="ff-tile__value">{formatMoney(d ? d.currentDebt : o.pendingTotal)}</span>
        <span className="ff-tile__sub">
          {d ? (
            shared ? (
              <>
                Tuya: <span className="ff-nowrap">{formatMoney(own!.currentDebt)}</span> · estimado
              </>
            ) : (
              "Estimado, sin intereses futuros"
            )
          ) : (
            "Cuotas por pagar"
          )}
          {converted}
        </span>
      </div>
      <div className="ff-tile">
        <span className="ff-tile__label ff-help-label">
          Capital pendiente <FfHelp term="capital" />
        </span>
        <span className="ff-tile__value">{o.counts.financial ? formatMoney(o.principalOutstanding) : "Sin dato"}</span>
        <span className="ff-tile__sub">
          {o.counts.withoutInfo ? `Sin contar ${o.counts.withoutInfo === 1 ? "1 crédito" : `${o.counts.withoutInfo} créditos`} sin tasa de interés` : "De los créditos con tasa de interés"}
        </span>
      </div>
      {d && (
        <div className="ff-tile">
          <span className="ff-tile__label ff-help-label">
            Intereses causados <FfHelp term="interesesCausados" />
          </span>
          <span className="ff-tile__value">{formatMoney(d.accruedInterest)}</span>
          <span className="ff-tile__sub">
            {d.lateInterest > 0 ? (
              <>
                Mora: <span className="ff-nowrap">{formatMoney(d.lateInterest)}</span>
              </>
            ) : (
              "Hasta hoy (estimado)"
            )}
            {d.accruedCharges > 0 ? (
              <>
                {" · seguros "}
                <span className="ff-nowrap">{formatMoney(d.accruedCharges)}</span>
              </>
            ) : null}
          </span>
        </div>
      )}
      {d && (
        <div className="ff-tile">
          <span className="ff-tile__label ff-help-label">
            Intereses futuros <FfHelp term="interesesFuturos" />
          </span>
          <span className="ff-tile__value">{formatMoney(d.futureInterest)}</span>
          <span className="ff-tile__sub">
            {d.futureCharges > 0 ? (
              <>
                Más seguros y cargos: <span className="ff-nowrap">{formatMoney(d.futureCharges)}</span>
              </>
            ) : (
              "De las cuotas que faltan"
            )}
          </span>
        </div>
      )}
      {d && (
        <div className="ff-tile">
          <span className="ff-tile__label ff-help-label">
            Total proyectado <FfHelp term="totalProyectado" />
          </span>
          <span className="ff-tile__value">{formatMoney(d.projectedTotal)}</span>
          <span className="ff-tile__sub">Lo que falta de las cuotas{converted}</span>
        </div>
      )}
      <div className="ff-tile">
        <span className="ff-tile__label">Cuotas del mes</span>
        <span className="ff-tile__value">{formatMoney(o.month.total)}</span>
        <span className="ff-tile__sub">
          Pagado <span className="ff-nowrap">{formatMoney(o.month.paid)}</span> · falta <span className="ff-nowrap">{formatMoney(o.month.pending)}</span>
          {o.month.interest > 0 ? (
            <>
              {" · intereses "}
              <span className="ff-nowrap">{formatMoney(o.month.interest)}</span>
            </>
          ) : null}
        </span>
      </div>
      <div className={`ff-tile${o.overdue.count ? " ff-tile--late" : ""}`}>
        <span className="ff-tile__label">{o.overdue.count ? "Vencido" : "Próximo vencimiento"}</span>
        <span className="ff-tile__value">{o.overdue.count ? formatMoney(o.overdue.total) : next ? formatMoneyIn(next.amount, next.currency) : "—"}</span>
        <span className="ff-tile__sub">
          {o.overdue.count
            ? `${o.overdue.count === 1 ? "1 cuota vencida" : `${o.overdue.count} cuotas vencidas`}`
            : next
              ? `${next.name} · ${next.dueDate.slice(0, 4) === today.slice(0, 4) ? longDate(next.dueDate, today) : fullDate(next.dueDate)}`
              : "Nada por pagar"}
        </span>
      </div>
      <div className="ff-tile">
        <span className="ff-tile__label">Activos</span>
        <span className="ff-tile__value">{o.counts.active}</span>
        <span className="ff-tile__sub">
          {o.counts.finished === 1 ? "1 terminado" : `${o.counts.finished} terminados`}
          {o.counts.withoutInfo ? ` · ${o.counts.withoutInfo} sin información financiera` : ""}
        </span>
      </div>
    </div>
  );
}

/** Los bloques de la página, para llegar a cada uno sin bajar toda la pantalla. */
const JUMPS = [
  { id: "ff-dash-mes", label: "Este mes" },
  { id: "ff-dash-evolucion", label: "Evolución" },
  { id: "ff-dash-reparto", label: "Reparto" },
  { id: "ff-dash-caja", label: "Flujo de caja" },
  { id: "ff-dash-lista", label: "Mis créditos" },
];
function JumpNav() {
  const go = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    el.focus({ preventScroll: true });
  };
  return (
    <nav className="ff-jump" aria-label="Ir a una parte de Créditos">
      {JUMPS.map((j) => (
        <button key={j.id} type="button" onClick={() => go(j.id)}>
          {j.label}
        </button>
      ))}
    </nav>
  );
}

export function CreditsPage() {
  const navigate = useNavigate();
  const { scopeParams, accounts, dataVersion } = useFinanceContext();
  const [credits, setCredits] = useState<Credit[] | null>(null);
  const [overview, setOverview] = useState<CreditsOverview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [dash, setDash] = useState<CreditsDashboard | null>(null);
  const [dashError, setDashError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("active");
  const [createOpen, setCreateOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const { message } = App.useApp();
  const today = todayKey();
  const scoped = Boolean(scopeParams.accountId || scopeParams.book);

  const load = useCallback(async () => {
    try {
      setError(null);
      setCredits(await fetchCredits(scopeParams));
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudieron cargar los créditos."));
    }
  }, [scopeParams]);

  const loadOverview = useCallback(async () => {
    try {
      setOverviewError(null);
      setOverview(await fetchCreditsOverview());
    } catch (err) {
      // La lista sigue funcionando, pero se dice que faltan los indicadores (no desaparecen sin explicación).
      setOverview(null);
      setOverviewError(apiErrorMessage(err, "No se pudieron calcular los indicadores de tus créditos."));
    }
  }, []);

  const loadDash = useCallback(async () => {
    try {
      setDashError(null);
      setDash(await fetchCreditsDashboard());
    } catch (err) {
      setDash(null);
      setDashError(apiErrorMessage(err, "No se pudo calcular tu mes ni tu flujo de caja."));
    }
  }, []);

  useEffect(() => {
    setCredits(null);
  }, [scopeParams]);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, dataVersion]);

  useEffect(() => {
    void loadDash();
  }, [loadDash, dataVersion]);

  const exportAll = async () => {
    setExporting(true);
    try {
      message.success(`Listo: ${await downloadXlsx({ kind: "credits" })}`);
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo armar el Excel."));
    } finally {
      setExporting(false);
    }
  };

  const active = (credits ?? []).filter((c) => c.status === "ACTIVE");
  const done = (credits ?? []).filter((c) => c.status !== "ACTIVE");
  const shown = tab === "active" ? active : done;
  // Lo que debes hoy (lo que pide «Cancelar todo»), de la API: el total de todos o, con una cuenta escogida, la suma de
  // los créditos que se ven (cada uno ya en pesos). Sin los indicadores no se muestra un valor.
  const positionOf = new Map((overview?.debt?.credits ?? []).map((d) => [d.creditId, d]));
  const counted = active.filter((c) => positionOf.get(c.id)?.position);
  const notCounted = overview?.debt ? active.filter((c) => !positionOf.get(c.id)?.position) : [];
  const owedToday = !overview?.debt
    ? null
    : !scoped
      ? overview.debt.all.currentDebt
      : counted.reduce((cents, c) => {
          const d = positionOf.get(c.id)!;
          return cents + Math.round(d.position!.currentDebt * d.factor * 100);
        }, 0) / 100;
  const noRate = new Set((overview?.withoutRate ?? []).map((w) => w.id));

  return (
    <div className="ff-page">
      <div className="ff-pagehead">
        <div>
          <h1 className="ff-title">Créditos</h1>
          <p className="ff-subtitle">
            {credits ? (
              active.length ? (
                owedToday !== null ? (
                  <>
                    Hoy debes <Money value={owedToday} tone="out" cents /> en {active.length === 1 ? "1 crédito activo" : `${active.length} créditos activos`}
                    {scoped ? " de lo que escogiste" : ""} (estimado, sin intereses futuros).
                    {notCounted.length > 0 &&
                      ` Sin contar ${notCounted.map((c) => `«${c.name}»`).join(", ")}${notCounted.every((c) => noRate.has(c.id)) ? ": falta su tasa de cambio" : ""}.`}
                  </>
                ) : (
                  <>
                    Tienes {active.length === 1 ? "1 crédito activo" : `${active.length} créditos activos`}
                    {scoped ? " en lo que escogiste" : ""}.
                  </>
                )
              ) : (
                "No tienes créditos activos."
              )
            ) : (
              "Tus préstamos, compras a cuotas y tarjetas."
            )}
          </p>
        </div>
        <div className="ff-actions">
          {credits && credits.length > 0 && (
            <Dropdown
              trigger={["click"]}
              menu={{
                items: [
                  { key: "xlsx", icon: <DownloadOutlined />, label: "Descargar en Excel" },
                  { key: "print", icon: <PrinterOutlined />, label: "Imprimir o guardar en PDF" },
                ],
                onClick: ({ key }) => {
                  if (key === "xlsx") void exportAll();
                  else navigate(`${BASE}/credits/imprimir`);
                },
              }}
            >
              <Button icon={<DownloadOutlined />} loading={exporting}>
                Exportar
              </Button>
            </Dropdown>
          )}
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)} disabled={!accounts.length}>
            Nuevo crédito
          </Button>
        </div>
      </div>

      <DollarRate />

      {overviewError && (
        <div className="ff-note ff-note--error" role="alert">
          {overviewError}{" "}
          <Button size="small" onClick={() => void loadOverview()}>
            Reintentar
          </Button>
        </div>
      )}
      {overview && overview.counts.active + overview.counts.finished > 0 && (
        <section className="ff-credits-top" aria-label="Todos tus créditos">
          {overview.counts.active > 0 && <JumpNav />}
          <DebtFreePath overview={overview} />
          <CreditKpis o={overview} today={today} />
          {overview.counts.active > 0 && (
            <>
              {dashError && (
                <div className="ff-note ff-note--error" role="alert">
                  {dashError}{" "}
                  <Button size="small" onClick={() => void loadDash()}>
                    Reintentar
                  </Button>
                </div>
              )}
              {!dash && !dashError && <Skeleton active paragraph={{ rows: 3 }} />}
              {dash && <CommitmentCard d={dash} />}
              <DebtEvolutionCard />
              <PayMoreSlider />
              {overview.distribution && <DebtDonut d={overview.distribution} />}
              {dash && <CashflowCard d={dash} />}
            </>
          )}
          {scoped && <p className="ff-hint">Estas cifras son de todos tus créditos; la lista de abajo, de lo que escogiste.</p>}
        </section>
      )}

      <div className="ff-toolbar" id="ff-dash-lista" tabIndex={-1}>
        <ScopeSelector />
        <Segmented
          aria-label="Qué créditos ver"
          value={tab}
          onChange={(v) => setTab(v as Tab)}
          options={[
            { value: "active", label: `Activos${credits ? ` (${active.length})` : ""}` },
            { value: "done", label: `Terminados${credits ? ` (${done.length})` : ""}` },
          ]}
        />
      </div>

      {error && (
        <EmptyState title="No se pudieron cargar los créditos" action={<Button onClick={() => void load()}>Reintentar</Button>}>
          {error}
        </EmptyState>
      )}
      {!credits && !error && <Skeleton active paragraph={{ rows: 5 }} />}

      {credits && shown.length === 0 && (
        <EmptyState
          title={tab === "active" ? "Sin créditos activos" : "Todavía no terminas ninguno"}
          action={
            tab === "active" ? (
              <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)} disabled={!accounts.length}>
                Agregar un crédito
              </Button>
            ) : undefined
          }
        >
          {tab === "active"
            ? "Agrega un préstamo, una compra a cuotas o la tarjeta, y FerFinance te muestra cada cuota, sus intereses y cuándo vence."
            : "Aquí quedan los créditos pagados del todo y los cancelados, con su historia."}
        </EmptyState>
      )}

      {credits && shown.length > 0 && (
        <div className="ff-credit-grid">
          {shown.map((c) => (
            <CreditCard key={c.id} credit={c} today={today} />
          ))}
        </div>
      )}

      {tab === "active" && <CardsSection accountId={scopeParams.accountId} />}

      <CreditWizard
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onDone={(c) => {
          void load();
          navigate(`${BASE}/credits/${c.id}`);
        }}
      />
    </div>
  );
}
