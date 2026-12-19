import { PlusOutlined } from "@ant-design/icons";
import { Button, Segmented, Skeleton } from "antd";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { todayKey } from "../../../utils/dates";
import { apiErrorMessage } from "../../habitfer/format";
import { fetchCredits, fetchCreditsOverview } from "../api";
import { CardsSection } from "../components/card/CardsSection";
import { ScopeSelector } from "../components/ScopeSelector";
import { CreditStatusChip, EmptyState, longDate } from "../components/bits";
import { CreditWizard } from "../components/credit/CreditWizard";
import { DebtFreePath } from "../components/credit/DebtFreePath";
import { FfHelp } from "../components/FfHelp";
import { Money } from "../components/Money";
import { useFinanceContext } from "../context/FinanceContext";
import { CREDIT_KIND_ICONS, capitalProgressSince, creditTags } from "../credit-form";
import { dueLabel, formatMoney, fullDate, monthYear } from "../money";
import type { Credit, CreditsOverview } from "../types";

const BASE = "/app/fernance";
type Tab = "active" | "done";

function CreditCard({ credit, today, onOpen }: { credit: Credit; today: string; onOpen: () => void }) {
  const count = credit.installments.length;
  const capitalPct = credit.capitalProgress?.percent ? Number(credit.capitalProgress.percent) : null;
  const pct = capitalPct ?? (count ? Math.round((credit.paidCount / count) * 100) : 0);
  const next = credit.nextDue;
  const late = Boolean(next && next.dueDate < today);
  const tags = creditTags(credit);
  const since = capitalProgressSince(credit);
  const capitalLabel = `Capital pagado${since ? ` desde ${monthYear(since)}` : ""}`;
  const progressLabel = capitalPct !== null ? `${capitalLabel}: ${String(capitalPct).replace(".", ",")} %` : `${credit.paidCount} de ${count} cuotas pagadas`;
  return (
    <button type="button" className="ff-credit" onClick={onOpen} aria-label={`${credit.name}. Abrir el detalle`}>
      <span className="ff-credit__top">
        <span style={{ display: "grid", gap: 4, minWidth: 0 }}>
          <span className="ff-credit__name">
            {credit.kind ? (
              <span className="ff-credit__icon" aria-hidden="true">
                {CREDIT_KIND_ICONS[credit.kind]}
              </span>
            ) : null}
            {credit.name}
          </span>
          <span className="ff-row__meta">
            <span className="ff-dot" style={{ background: credit.account.color ?? undefined }} />
            {credit.account.name}
            {credit.institution ? ` · ${credit.institution}` : ""}
          </span>
        </span>
        <CreditStatusChip status={credit.status} />
      </span>
      {tags.length > 0 && (
        <span className="ff-tags">
          {tags.map((t) => (
            <span key={t} className={`ff-chip${t === "Falta información" ? " ff-chip--late" : t === "Tasa estimada" ? " ff-chip--gold" : ""}`}>
              {t}
            </span>
          ))}
        </span>
      )}
      <span className="ff-progress" role="img" aria-label={progressLabel}>
        <i style={{ width: `${pct}%` }} />
      </span>
      <span className="ff-credit__nums">
        <span>
          {capitalPct !== null ? (
            <>
              {capitalLabel} <b>{String(capitalPct).replace(".", ",")} %</b>
            </>
          ) : (
            <>
              {credit.paidCount} de {count} cuotas · pagado <b>{formatMoney(credit.paidTotal)}</b>
            </>
          )}
        </span>
        <span>
          Falta <b>{formatMoney(credit.pendingTotal)}</b>
        </span>
      </span>
      {credit.mode === "FINANCIAL" && credit.principalOutstanding !== null && (
        <span className="ff-credit__nums">
          <span>
            Capital pendiente <b>{formatMoney(credit.principalOutstanding)}</b>
          </span>
          {credit.terms?.rateLabels && <span>{credit.terms.rateLabels.ea}</span>}
        </span>
      )}
      {credit.status === "ACTIVE" && next && (
        <p className={`ff-credit__next${late ? " is-late" : ""}`}>
          {late
            ? `${credit.overdueCount > 1 ? `${credit.overdueCount} cuotas vencidas` : "Cuota vencida"}: ${formatMoney(credit.overdueTotal)} · ${dueLabel(next.dueDate, today)}`
            : `Próxima: ${longDate(next.dueDate, today)} · ${formatMoney(next.amount)} · ${dueLabel(next.dueDate, today)}`}
        </p>
      )}
      {credit.status === "PAID_OFF" && <p className="ff-credit__next">Pagado del todo. ¡Bien!</p>}
      {credit.status === "CANCELLED" && <p className="ff-credit__next">Cancelado: sus cuotas pendientes ya no cuentan.</p>}
    </button>
  );
}

/** Los indicadores de todos tus créditos (no dependen de la cuenta escogida). */
function CreditKpis({ o, today }: { o: CreditsOverview; today: string }) {
  const next = o.nextDue;
  return (
    <div className="ff-tiles ff-tiles--kpi">
      <div className="ff-tile">
        <span className="ff-tile__label">Deuda hoy</span>
        <span className="ff-tile__value">{formatMoney(o.pendingTotal)}</span>
        <span className="ff-tile__sub">{o.othersPending > 0 ? (
            <>
              Tuya: <span className="ff-nowrap">{formatMoney(o.ownPending)}</span>
            </>
          ) : (
            "Cuotas por pagar"
          )}</span>
      </div>
      <div className="ff-tile">
        <span className="ff-tile__label ff-help-label">
          Capital pendiente <FfHelp term="capital" />
        </span>
        <span className="ff-tile__value">{o.counts.financial ? formatMoney(o.principalOutstanding) : "Sin dato"}</span>
        <span className="ff-tile__sub">
          {o.counts.withoutInfo ? `Sin contar ${o.counts.withoutInfo === 1 ? "1 crédito" : `${o.counts.withoutInfo} créditos`} sin tasa` : "De los créditos con tasa"}
        </span>
      </div>
      <div className="ff-tile">
        <span className="ff-tile__label">Cuotas del mes</span>
        <span className="ff-tile__value">{formatMoney(o.month.total)}</span>
        <span className="ff-tile__sub">
          Pagado <span className="ff-nowrap">{formatMoney(o.month.paid)}</span> · falta <span className="ff-nowrap">{formatMoney(o.month.pending)}</span>
        </span>
      </div>
      <div className="ff-tile">
        <span className="ff-tile__label ff-help-label">
          Intereses del mes <FfHelp term="intereses" />
        </span>
        <span className="ff-tile__value">{formatMoney(o.month.interest)}</span>
        <span className="ff-tile__sub">{o.counts.financial ? "De los créditos con tasa" : "Completa la información para verlos"}</span>
      </div>
      <div className={`ff-tile${o.overdue.count ? " ff-tile--late" : ""}`}>
        <span className="ff-tile__label">{o.overdue.count ? "Vencido" : "Próximo vencimiento"}</span>
        <span className="ff-tile__value">{o.overdue.count ? formatMoney(o.overdue.total) : next ? formatMoney(next.amount) : "—"}</span>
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
        <span className="ff-tile__sub">{o.counts.withoutInfo ? `${o.counts.withoutInfo} sin información financiera` : "Todos con su información"}</span>
      </div>
      <div className="ff-tile">
        <span className="ff-tile__label">Terminados</span>
        <span className="ff-tile__value">{o.counts.finished}</span>
        <span className="ff-tile__sub">Pagados o cancelados</span>
      </div>
    </div>
  );
}

export function CreditsPage() {
  const navigate = useNavigate();
  const { scopeParams, accounts, dataVersion } = useFinanceContext();
  const [credits, setCredits] = useState<Credit[] | null>(null);
  const [overview, setOverview] = useState<CreditsOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("active");
  const [createOpen, setCreateOpen] = useState(false);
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
      setOverview(await fetchCreditsOverview());
    } catch {
      // Sin indicadores no pasa nada: la lista sigue funcionando.
      setOverview(null);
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

  const active = (credits ?? []).filter((c) => c.status === "ACTIVE");
  const done = (credits ?? []).filter((c) => c.status !== "ACTIVE");
  const shown = tab === "active" ? active : done;
  const owed = active.reduce((s, c) => s + c.pendingTotal, 0);

  return (
    <div className="ff-page">
      <div className="ff-pagehead">
        <div>
          <h1 className="ff-title">Créditos</h1>
          <p className="ff-subtitle">
            {credits ? (
              active.length ? (
                <>
                  Debes <Money value={owed} tone="out" cents /> en {active.length === 1 ? "1 crédito activo" : `${active.length} créditos activos`}
                  {scoped ? " de lo que escogiste" : ""}.
                </>
              ) : (
                "No tienes créditos activos."
              )
            ) : (
              "Tus préstamos, compras a cuotas y tarjetas."
            )}
          </p>
        </div>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)} disabled={!accounts.length}>
          Nuevo crédito
        </Button>
      </div>

      {overview && overview.counts.active + overview.counts.finished > 0 && (
        <section className="ff-credits-top" aria-label="Todos tus créditos">
          <DebtFreePath overview={overview} />
          <CreditKpis o={overview} today={today} />
          {scoped && <p className="ff-hint">Estas cifras son de todos tus créditos; la lista de abajo, de lo que escogiste.</p>}
        </section>
      )}

      <div className="ff-toolbar">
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
            <CreditCard key={c.id} credit={c} today={today} onOpen={() => navigate(`${BASE}/credits/${c.id}`)} />
          ))}
        </div>
      )}

      {tab === "active" && !scopeParams.accountId && <CardsSection />}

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
