import { ArrowLeftOutlined, CheckOutlined, DeleteOutlined, DollarOutlined, EditOutlined, PlusOutlined, SettingOutlined, StopOutlined, SwapOutlined, UnorderedListOutlined } from "@ant-design/icons";
import { App, Button, Segmented, Select, Skeleton } from "antd";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { apiErrorMessage } from "../../habitfer/format";
import { cancelCardPurchase, deleteCardPurchase, deleteCardStatement, fetchCard, saveCardProfile } from "../api";
import { currencyTitle, currencyWord } from "../card-currencies";
import { EmptyState } from "../components/bits";
import { CardPayModal } from "../components/card/CardPayModal";
import { CardProfileModal } from "../components/card/CardProfileModal";
import { PurchaseModal, type PurchaseIntent } from "../components/card/PurchaseModal";
import { RedeferModal } from "../components/card/RedeferModal";
import { StatementModal } from "../components/card/StatementModal";
import { FfHelp } from "../components/FfHelp";
import { InPesos } from "../components/InPesos";
import { PlanEditor } from "../components/plan/PlanEditor";
import { ReconcileModal } from "../components/ReconcileModal";
import { useFinanceContext } from "../context/FinanceContext";
import { formatMoneyIn, fullDate } from "../money";
import { PURCHASE_KIND_LABELS, PURCHASE_STATUS_LABELS, STATEMENT_STATUS_LABELS, type CardDetail, type CardExtraEffect, type CardNextPayment, type CardPurchase, type CardStatement, type StatementStatus } from "../types";

const BASE = "/app/fernance";
type Tab = "resumen" | "compras" | "extractos" | "plan";
const TABS: Tab[] = ["resumen", "compras", "extractos", "plan"];

const STATUS_CHIP: Record<StatementStatus, string> = {
  NOTHING_DUE: "ff-chip",
  PAID: "ff-chip ff-chip--ok",
  MINIMUM_PAID: "ff-chip ff-chip--gold",
  PENDING: "ff-chip",
  OVERDUE: "ff-chip ff-chip--late",
};

const SOURCE_TEXT = { STATEMENT: "Del extracto", ESTIMATE: "Estimado", PLANNED: "Lo que planeas" } as const;

/** Lo que toca pagar: el extracto, el estimado o lo que planeas. */
const nextAmount = (n: CardNextPayment) => (n.source === "PLANNED" ? n.planned : n.total);

/**
 * Una tarjeta de crédito: lo que debes, el próximo pago, sus compras a cuotas, sus extractos y su plan. Si se usa en pesos
 * y en dólares, arriba va todo junto y abajo se escoge la moneda.
 */
export function CardDetailPage() {
  const { accountId } = useParams<{ accountId: string }>();
  const [params, setParams] = useSearchParams();
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const { accounts, openQuickAdd, bumpData, dataVersion, setScope } = useFinanceContext();
  const [main, setMain] = useState<CardDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [statement, setStatement] = useState<{ open: boolean; item: CardStatement | null }>({ open: false, item: null });
  const [purchase, setPurchase] = useState<PurchaseIntent | null>(null);
  const [redeferOpen, setRedeferOpen] = useState(false);
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [openPurchase, setOpenPurchase] = useState<string | null>(null);
  const [savingExtra, setSavingExtra] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    try {
      setError(null);
      const c = await fetchCard(accountId);
      // El saldo en dólares se ve en su tarjeta, con esa moneda ya escogida.
      if (c.partOfId) navigate(`${BASE}/cards/${c.partOfId}?moneda=${c.currency}`, { replace: true });
      else setMain(c);
    } catch (err) {
      setError(apiErrorMessage(err, "No encontré esa tarjeta."));
    }
  }, [accountId, navigate]);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const asked = params.get("tab") as Tab | null;
  const tab: Tab = asked && TABS.includes(asked) ? asked : "resumen";
  const setParam = (key: string, value: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === null) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );
  const setTab = (t: Tab) => setParam("tab", t === "resumen" ? null : t);

  const changed = (c?: CardDetail) => {
    if (c && !c.partOfId) setMain(c);
    else void load();
    bumpData();
  };

  if (error)
    return (
      <div className="ff-page">
        <EmptyState title="No se pudo abrir la tarjeta" action={<Link to={`${BASE}/credits`}>Volver a Créditos</Link>}>
          {error}
        </EmptyState>
      </div>
    );
  if (!main)
    return (
      <div className="ff-page">
        <Skeleton active paragraph={{ rows: 8 }} />
      </div>
    );

  // Lo que se ve abajo es de la moneda escogida; arriba va la tarjeta completa.
  const parts = main.parts ?? [];
  const balances = [main, ...parts];
  const card = balances.find((c) => c.currency === params.get("moneda")) ?? main;
  const both = parts.length > 0;
  const shared = main.shared ?? null;
  const fm = (v: number | string | null | undefined) => formatMoneyIn(v ?? 0, card.currency);
  const account = accounts.find((a) => a.id === card.id) ?? null;
  const next = card.next;
  const st = card.latestStatement;
  // Las fechas que ya cubre el extracto salen en cero: no se muestran.
  // La cuota que viene, con lo que ya le pagaste descontado.
  const upcomingDues = card.dues
    .map((d) => (next?.source === "ESTIMATE" && next.paid && d.date === next.date ? { ...d, amount: next.total ?? d.amount } : d))
    .filter((d) => d.amount > 0);
  const payFromId = main.payFrom && !main.payFrom.archived ? main.payFrom.id : null;
  const pay = () => (both ? setPayOpen(true) : openQuickAdd({ type: "TRANSFER", toAccountId: card.id, ...(payFromId ? { accountId: payFromId } : {}) }));
  const chooseCurrency = (c: CardDetail) => setParam("moneda", c.id === main.id ? null : c.currency);
  const seeMovements = () => {
    setScope({ accountId: card.id });
    navigate(`${BASE}/movements`);
  };

  const removeStatement = (s: CardStatement) =>
    modal.confirm({
      title: "¿Borrar este extracto?",
      content: "Solo se borra lo que anotaste del extracto: los pagos y las compras siguen igual.",
      okText: "Borrar",
      okType: "danger",
      cancelText: "Cancelar",
      onOk: async () => {
        try {
          changed(await deleteCardStatement(s.id));
          message.success("Extracto borrado");
        } catch (err) {
          message.error(apiErrorMessage(err, "No se pudo borrar"));
        }
      },
    });

  const chooseExtra = async (extraEffect: CardExtraEffect | null) => {
    setSavingExtra(true);
    try {
      changed(await saveCardProfile(main.id, { extraEffect }));
      message.success("Guardado: ya se recalcularon las cuotas");
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar"));
    } finally {
      setSavingExtra(false);
    }
  };

  const cancelPurchase = (p: CardPurchase) =>
    modal.confirm({
      title: `¿Anular «${p.description}»?`,
      content: "Deja de seguir sus cuotas aquí (por ejemplo, si la pagaste completa o el banco la anuló). La plata ya gastada sigue en el saldo de la tarjeta.",
      okText: "Anular",
      cancelText: "Cancelar",
      onOk: async () => {
        try {
          await cancelCardPurchase(p.id);
          message.success("Compra anulada");
          changed();
        } catch (err) {
          message.error(apiErrorMessage(err, "No se pudo anular"));
        }
      },
    });

  const removePurchase = (p: CardPurchase) =>
    modal.confirm({
      title: `¿Borrar «${p.description}»?`,
      content:
        p.ledger === "NEW_MOVEMENT"
          ? "Se borra la compra y también el gasto que se anotó con ella (baja lo que debes)."
          : "Se borra solo el detalle de las cuotas: el gasto (o el saldo) sigue igual.",
      okText: "Borrar",
      okType: "danger",
      cancelText: "Cancelar",
      onOk: async () => {
        try {
          await deleteCardPurchase(p.id);
          message.success("Compra borrada");
          changed();
        } catch (err) {
          message.error(apiErrorMessage(err, "No se pudo borrar"));
        }
      },
    });

  const util = main.utilization !== null ? Math.round(main.utilization * 100) : null;
  const active = card.purchaseList.filter((p) => p.status === "ACTIVE");
  const closed = card.purchaseList.filter((p) => p.status !== "ACTIVE");

  return (
    <div className="ff-page" style={{ maxWidth: 1200 }}>
      <Link to={`${BASE}/credits`} style={{ justifySelf: "start" }}>
        <Button icon={<ArrowLeftOutlined />}>Créditos</Button>
      </Link>

      <section className="ff-card" aria-labelledby="ff-card-title">
        <div className="ff-card__head">
          <div style={{ display: "grid", gap: 4, minWidth: 0 }}>
            <h1 id="ff-card-title" className="ff-title" style={{ fontSize: "1.6rem" }}>
              <span className="ff-credit__icon" aria-hidden="true">
                💳
              </span>
              {main.name}
            </h1>
            <span className="ff-row__meta">
              <span className="ff-dot" style={{ background: card.color ?? undefined }} />
              {[main.institution, main.profile?.franchise, main.last4 ? `termina en ${main.last4}` : null, both ? balances.map((c) => currencyTitle(c.currency).toLowerCase()).join(" y ") : main.currency !== "COP" ? main.currency : null]
                .filter(Boolean)
                .join(" · ") || "Tarjeta de crédito"}
              {card.archived ? " (archivada)" : ""}
            </span>
          </div>
          <span className={card.detailed ? "ff-chip ff-chip--gold" : "ff-chip"}>{card.detailed ? "Con compras a cuotas" : "Solo el saldo"}</span>
        </div>

        <div className="ff-kv">
          {balances.map((c) => (
            <div key={c.id}>
              <span>
                {c.inFavor > 0 ? "A tu favor" : "Debes"}
                {both ? ` en ${currencyWord(c.currency)}` : ""}
              </span>
              <b className={c.debt > 0 ? "ff-amount--out" : c.inFavor > 0 ? "ff-amount--in" : undefined}>{formatMoneyIn(c.inFavor > 0 ? c.inFavor : c.debt, c.currency)}</b>
              {c.debt > 0 && <InPesos amount={c.debt} currency={c.currency} className="ff-kv__sub" />}
            </div>
          ))}
          <div>
            <span className="ff-help-label">
              Disponible{shared?.estimated ? " (estimado)" : ""} <FfHelp term="cupo" />
            </span>
            <b>
              {main.availableEstimated !== null
                ? formatMoneyIn(main.availableEstimated, main.currency)
                : main.limit !== null && shared?.missingRates.length
                  ? `Falta la tasa de ${shared.missingRates.map(currencyWord).join(" y ")}`
                  : "Sin cupo anotado"}
            </b>
          </div>
          <div>
            <span className="ff-help-label">
              Próximo corte <FfHelp term="corte" />
            </span>
            <b>{main.cycles ? fullDate(main.cycles.next.cutoff) : "Sin fechas"}</b>
          </div>
        </div>
        {util !== null && (
          <>
            <span className={`ff-progress${util > 50 ? " ff-progress--warn" : ""}`} role="img" aria-label={`Usas el ${util} % del cupo`}>
              <i style={{ width: `${Math.min(100, util)}%` }} />
            </span>
            <p className="ff-hint">
              Usas el {util} % del cupo de {formatMoneyIn(main.limit ?? 0, main.currency)}
              {shared?.estimated ? ", con los dólares pasados a pesos" : ""}
              {util > 50 ? ": más de la mitad suele salir caro." : "."}
              {main.availableReported !== null && main.availableReportedAt
                ? ` El banco dijo ${formatMoneyIn(main.availableReported, main.currency)} disponibles el ${fullDate(main.availableReportedAt)}.`
                : ""}
            </p>
          </>
        )}

        {both && balances.some((c) => c.next) && (
          <ul className="ff-budget__lines" aria-label="Próximos pagos">
            {balances.map((c) => {
              const amount = c.next ? nextAmount(c.next) : null;
              return c.next ? (
                <li key={c.id}>
                  <span>
                    {c.next.overdue ? "Venció" : "Pagar"} en {currencyWord(c.currency)}, {c.next.overdue || c.next.payOn ? "el" : "hasta el"} {fullDate(c.next.payOn ?? c.next.date)}
                    <span className={c.next.estimated ? "ff-chip ff-chip--gold" : "ff-chip"}>{SOURCE_TEXT[c.next.source]}</span>
                  </span>
                  <b className={c.next.overdue ? "ff-amount--out" : undefined}>{amount === null ? "Sin valor" : amount <= 0 && c.next.paid ? "Ya pagaste" : formatMoneyIn(amount, c.currency)}</b>
                </li>
              ) : null;
            })}
          </ul>
        )}

        {!main.profile && (
          <div className="ff-cta">
            <p>
              <strong>Completa los datos de la tarjeta:</strong> con el día de corte y el de pago, FerFinance te avisa cuándo pagar y la pone en el calendario.
            </p>
            <Button
              type="primary"
              icon={<SettingOutlined />}
              onClick={() => {
                chooseCurrency(main);
                setProfileOpen(true);
              }}
            >
              Completar datos
            </Button>
          </div>
        )}

        {both && (
          <Segmented
            block
            aria-label="Moneda"
            value={card.id}
            onChange={(v) => chooseCurrency(balances.find((c) => c.id === v) ?? main)}
            options={balances.map((c) => ({ value: c.id, label: `En ${currencyWord(c.currency)}` }))}
          />
        )}
        <div className="ff-actions ff-cardactions">
          <Button type="primary" icon={<SwapOutlined />} onClick={pay} disabled={card.archived}>
            Pagar la tarjeta
          </Button>
          <Button icon={<PlusOutlined />} onClick={() => openQuickAdd({ type: "EXPENSE", accountId: card.id })} disabled={card.archived}>
            Compra{both ? ` en ${currencyWord(card.currency)}` : ""}
          </Button>
          <Button
            icon={<DollarOutlined />}
            onClick={() => openQuickAdd({ type: "TRANSFER", accountId: card.id, ...(payFromId ? { toAccountId: payFromId } : {}) })}
            disabled={card.archived}
            title="Plata que sacas con la tarjeta y te entra a una cuenta"
          >
            Avance
          </Button>
          <Button icon={<PlusOutlined />} onClick={() => setPurchase({})} disabled={card.archived}>
            Compra a cuotas
          </Button>
          <Button icon={<PlusOutlined />} onClick={() => setStatement({ open: true, item: null })}>
            Anotar extracto
          </Button>
          <Button icon={<CheckOutlined />} onClick={() => setReconcileOpen(true)} disabled={!account}>
            Cuadrar con el banco
          </Button>
          <Button icon={<UnorderedListOutlined />} onClick={seeMovements} disabled={card.archived}>
            Movimientos
          </Button>
          <Button icon={<SettingOutlined />} onClick={() => setProfileOpen(true)}>
            {card.partOfId ? `Datos en ${currencyWord(card.currency)}` : "Datos de la tarjeta"}
          </Button>
        </div>
      </section>

      <Segmented
        aria-label="Secciones de la tarjeta"
        className="ff-tabs"
        block
        value={tab}
        onChange={(v) => setTab(v as Tab)}
        options={[
          { value: "resumen", label: "Próximo pago" },
          { value: "compras", label: `Compras${card.purchaseList.length ? ` (${active.length})` : ""}` },
          { value: "extractos", label: "Extractos" },
          { value: "plan", label: "Plan" },
        ]}
      />

      {tab === "resumen" && (
        <div className="ff-plan-grid">
          <section className="ff-card" aria-labelledby="ff-next-title">
            <div className="ff-card__head">
              <h2 id="ff-next-title" className="ff-section-title">
                Próximo pago
              </h2>
              {next && <span className={next.estimated ? "ff-chip ff-chip--gold" : "ff-chip ff-chip--ok"}>{SOURCE_TEXT[next.source]}</span>}
            </div>
            {!next ? (
              <p className="ff-hint">
                {card.debt <= 0
                  ? `No debes nada en esta tarjeta${both ? `, en ${currencyWord(card.currency)}` : ""}.`
                  : card.profile?.statementDay
                    ? "Anota el extracto (o tus compras a cuotas) para saber cuánto pagar."
                    : "Completa el día de corte y el de pago, y anota el extracto, para saber cuánto y cuándo pagar."}
              </p>
            ) : (
              <>
                <p className={`ff-cardpay${next.overdue ? " is-late" : ""}`}>
                  <span>
                    {next.overdue ? "Venció el" : "Hasta el"} <b>{fullDate(next.date)}</b>
                  </span>
                  {next.source === "STATEMENT" && st ? (
                    <>
                      <span>
                        Total: <b>{fm(st.remaining)}</b>
                        {st.paid > 0 ? ` (ya pagaste ${fm(st.paid)})` : ""}
                      </span>
                      {st.minimumDue !== null && (
                        <span className="ff-help-label">
                          Mínimo: <b>{fm(st.minimumDue)}</b>
                          {st.remainingMinimum !== null && st.remainingMinimum <= 0
                            ? " (ya lo cubriste)"
                            : st.remainingMinimum !== null && st.remainingMinimum < st.minimumDue
                              ? ` (te falta ${fm(st.remainingMinimum)})`
                              : ""}{" "}
                          <FfHelp term="minimoTarjeta" />
                        </span>
                      )}
                    </>
                  ) : next.source === "ESTIMATE" && card.estimate ? (
                    <span>
                      {next.paid && !next.total ? (
                        <>
                          Ya pagaste <b>{fm(next.paid)}</b>: este pago está listo
                        </>
                      ) : (
                        <>
                          Cerca de <b>{fm(next.total)}</b>
                          {next.paid ? ` (ya pagaste ${fm(next.paid)})` : ` (cuotas de tus compras${card.estimate.handlingFee ? " y cuota de manejo" : ""})`}
                        </>
                      )}
                      {next.planned !== null && next.planned > (next.total ?? 0) ? (
                        <>
                          . Planeas pagar <b>{fm(next.planned)}</b>
                          {next.payOn ? <> el <b>{fullDate(next.payOn)}</b></> : null}
                        </>
                      ) : null}
                    </span>
                  ) : next.planned !== null ? (
                    <span>
                      {next.planned > 0 || !next.paid ? (
                        <>
                          Planeas pagar <b>{fm(next.planned)}</b>
                          {next.payOn ? <> el <b>{fullDate(next.payOn)}</b></> : null}
                          {next.paid ? ` (ya pagaste ${fm(next.paid)})` : ""}
                        </>
                      ) : (
                        <>
                          Ya pagaste <b>{fm(next.paid)}</b>: este pago está listo
                        </>
                      )}
                    </span>
                  ) : null}
                </p>
                {st && next.source === "STATEMENT" && <span className={STATUS_CHIP[st.status]}>{STATEMENT_STATUS_LABELS[st.status]}</span>}
                {st?.status === "MINIMUM_PAID" && (
                  <p className="ff-note ff-note--info">Pagaste el mínimo: no estás en mora. Lo que falta del total genera intereses.</p>
                )}
                {next.source === "ESTIMATE" && card.estimate && card.estimate.lines.length > 0 && (
                  <ul className="ff-budget__lines">
                    {card.estimate.lines.map((l) => (
                      <li key={l.purchaseId}>
                        <span>
                          {l.description} · cuota {l.seq} de {l.installments}
                        </span>
                        <b>{fm(l.payment)}</b>
                      </li>
                    ))}
                    {card.estimate.handlingFee > 0 && (
                      <li>
                        <span>Cuota de manejo</span>
                        <b>{fm(card.estimate.handlingFee)}</b>
                      </li>
                    )}
                  </ul>
                )}
                {next.estimated && <p className="ff-hint">Es un estimado: cuando llegue el extracto, anótalo y el pago sale de ahí.</p>}
              </>
            )}
            {[...card.messages.map((m) => m.text), ...card.assumptions].map((t) => (
              <p key={t} className="ff-note">
                {t}
              </p>
            ))}
          </section>

          <section className="ff-card" aria-labelledby="ff-pays-title">
            <h2 id="ff-pays-title" className="ff-section-title">
              Pagos recientes
            </h2>
            {card.recentPayments.length === 0 ? (
              <p className="ff-hint">Todavía no hay pagos a esta tarjeta. Usa «Pagar la tarjeta»: se anota como una transferencia desde tu cuenta.</p>
            ) : (
              <ul className="ff-budget__lines">
                {card.recentPayments.map((p) => (
                  <li key={p.id}>
                    <span>
                      {fullDate(p.date)}
                      {p.fromName ? ` · desde ${p.fromName}` : ""}
                      {p.sent !== null && p.fromCurrency && p.fromCurrency !== card.currency ? ` (salieron ${formatMoneyIn(p.sent, p.fromCurrency)})` : ""}
                    </span>
                    <b className="ff-amount--in">{fm(p.amount)}</b>
                  </li>
                ))}
              </ul>
            )}
            {upcomingDues.length > 0 && (
              <>
                <h3 className="ff-budget__title">Lo que viene (estimado)</h3>
                <ul className="ff-budget__lines">
                  {upcomingDues.slice(0, 6).map((d) => (
                    <li key={d.date}>
                      <span>{fullDate(d.date)}</span>
                      <b>{fm(d.amount)}</b>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      )}

      {tab === "compras" && (
        <section className="ff-card" aria-labelledby="ff-purch-title">
          <div className="ff-card__head">
            <h2 id="ff-purch-title" className="ff-section-title">
              Compras a cuotas
            </h2>
            <span className="ff-actions">
              <Button size="small" icon={<PlusOutlined />} onClick={() => setPurchase({})} disabled={card.archived}>
                Nueva
              </Button>
              <Button size="small" onClick={() => setRedeferOpen(true)} disabled={card.archived || (card.debt <= 0 && !active.length)}>
                Rediferir
              </Button>
            </span>
          </div>
          {card.purchases.undetailed !== null && card.purchases.undetailed > 0 && (
            <p className="ff-hint">
              De lo que debes, {fm(card.purchases.undetailed)} no está en ninguna compra a cuotas (pagos de contado, intereses o compras sin detallar).
            </p>
          )}
          {card.unlinkedExpenses.length > 0 && (
            <div className="ff-note ff-note--info">
              <p style={{ margin: 0 }}>Tienes gastos en esta tarjeta sin cuotas. Si alguno fue a cuotas, detállalo (no se cuenta dos veces):</p>
              <ul className="ff-budget__lines">
                {card.unlinkedExpenses.slice(0, 5).map((e) => (
                  <li key={e.id}>
                    <span>
                      {fullDate(e.date)} · {e.merchant ?? e.note ?? e.categoryName ?? "Gasto"}
                    </span>
                    <span className="ff-actions">
                      <b>{fm(e.amount)}</b>
                      <Button size="small" onClick={() => setPurchase({ linkExpenseId: e.id })} disabled={card.archived}>
                        Detallar
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {active.some((p) => p.installments > 1) && (
            <div className="ff-field">
              <label className="ff-field__label" htmlFor="ff-card-extra">
                Si pagas más que la cuota, el banco…
              </label>
              <Select
                id="ff-card-extra"
                value={main.profile?.extraEffect ?? "UNKNOWN"}
                loading={savingExtra}
                disabled={savingExtra || main.archived}
                onChange={(v: CardExtraEffect | "UNKNOWN") => void chooseExtra(v === "UNKNOWN" ? null : v)}
                options={[
                  { value: "UNKNOWN", label: "No sé todavía" },
                  { value: "REDUCE_INSTALLMENT", label: "Baja la cuota (terminas en la misma fecha)" },
                  { value: "REDUCE_TERM", label: "Deja la cuota (terminas antes)" },
                ]}
                style={{ width: "100%", maxWidth: 420 }}
              />
              <p className="ff-field__extra">Cambia las cuotas que faltan y lo que se proyecta (estimado). Si no sabes, pregúntale al banco.</p>
            </div>
          )}
          {card.purchaseList.length === 0 ? (
            <EmptyState title="Sin compras a cuotas">
              Anota tus compras diferidas y FerFinance te dice cuánto pagas de cada una cada mes, cuántos intereses y cuándo terminas.
            </EmptyState>
          ) : (
            <ul className="ff-purchases">
              {[...active, ...closed].map((p) => {
                const s = p.state;
                const isOpen = openPurchase === p.id;
                const extra = (p.schedule?.rows ?? []).reduce((t, r) => t + (r.extra ?? 0), 0);
                return (
                  <li key={p.id} className={`ff-purchase${p.status !== "ACTIVE" ? " is-closed" : ""}`}>
                    <div className="ff-purchase__top">
                      <span className="ff-fijo__name">
                        {p.description}
                        {p.kind !== "PURCHASE" && <span className="ff-chip">{PURCHASE_KIND_LABELS[p.kind]}</span>}
                        {p.status !== "ACTIVE" && <span className="ff-chip">{PURCHASE_STATUS_LABELS[p.status]}</span>}
                        {p.schedule?.rateUnknown && p.hasInterest && <span className="ff-chip ff-chip--gold">Sin tasa</span>}
                      </span>
                      <b>{fm(p.amount)}</b>
                    </div>
                    <span className="ff-row__meta">
                      {fullDate(p.date)} · {p.installments === 1 ? "1 cuota" : `${p.installments} cuotas`}
                      {p.hasInterest ? (p.rate ? ` · ${p.rate.labels.em}` : "") : " · sin intereses"}
                      {p.originalAmount && p.originalCurrency ? ` · ${formatMoneyIn(p.originalAmount, p.originalCurrency)}` : ""}
                    </span>
                    {s && p.status === "ACTIVE" && (
                      <>
                        <span className="ff-progress" role="img" aria-label={`${s.paidCount} de ${p.installments} cuotas pagadas`}>
                          <i style={{ width: `${Math.round((s.paidCount / p.installments) * 100)}%` }} />
                        </span>
                        <span className="ff-row__meta">
                          {s.done
                            ? "Ya no le falta nada."
                            : `Pagadas ${s.paidCount} de ${p.installments} · falta ${fm(s.outstanding)}${s.next ? ` · próxima ${fm(s.next.payment)} el ${fullDate(s.next.due)}` : ""}`}
                        </span>
                      </>
                    )}
                    {p.status === "ACTIVE" && extra > 0 && <span className="ff-row__meta">Abonaste {fm(extra)} de más: ya se descontó de las cuotas que faltan (estimado).</span>}
                    {p.planError && <p className="ff-note ff-note--warning">{p.planError}</p>}
                    <div className="ff-actions">
                      {p.schedule && p.schedule.rows.length > 1 && (
                        <Button size="small" onClick={() => setOpenPurchase(isOpen ? null : p.id)} aria-expanded={isOpen}>
                          {isOpen ? "Ocultar cuotas" : "Ver cuotas"}
                        </Button>
                      )}
                      <Button size="small" icon={<EditOutlined />} onClick={() => setPurchase({ purchase: p })}>
                        Editar
                      </Button>
                      {p.status === "ACTIVE" && (
                        <Button size="small" icon={<StopOutlined />} onClick={() => cancelPurchase(p)}>
                          Anular
                        </Button>
                      )}
                      <Button size="small" danger icon={<DeleteOutlined />} onClick={() => removePurchase(p)} aria-label={`Borrar «${p.description}»`} />
                    </div>
                    {isOpen && p.schedule && (
                      <div className="ff-mini">
                        <table className="ff-mini__table">
                          <caption className="ff-sr">Cuotas de {p.description}</caption>
                          <thead>
                            <tr>
                              <th>#</th>
                              <th>Se paga</th>
                              <th className="is-num">Capital</th>
                              <th className="is-num">Intereses</th>
                              <th className="is-num">Cuota</th>
                              <th className="is-num">Queda</th>
                            </tr>
                          </thead>
                          <tbody>
                            {p.schedule.rows.map((r) => (
                              <tr key={r.seq} className={s && r.seq <= s.paidCount ? "is-done" : undefined}>
                                <td>{r.seq}</td>
                                <td>{fullDate(r.due)}</td>
                                <td className="is-num">{fm(r.principal)}</td>
                                <td className="is-num">{fm(r.interest)}</td>
                                <td className="is-num">{fm(r.payment)}</td>
                                <td className="is-num">
                                  {fm(r.closingBalance)}
                                  {r.extra ? <small className="ff-hint"> (abonaste {fm(r.extra)} más)</small> : null}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {tab === "extractos" && (
        <section className="ff-card" aria-labelledby="ff-st-title">
          <div className="ff-card__head">
            <h2 id="ff-st-title" className="ff-section-title">
              Extractos
            </h2>
            <Button size="small" icon={<PlusOutlined />} onClick={() => setStatement({ open: true, item: null })}>
              Anotar extracto
            </Button>
          </div>
          {card.statements.length === 0 ? (
            <EmptyState title="Sin extractos anotados">
              Anota el total y el mínimo de cada extracto: así el pago sale de lo que dice el banco y no de un estimado.
            </EmptyState>
          ) : (
            <ul className="ff-purchases">
              {card.statements.map((s) => (
                <li key={s.id} className="ff-purchase">
                  <div className="ff-purchase__top">
                    <span className="ff-fijo__name">
                      Corte del {fullDate(s.statementDate)} <span className={STATUS_CHIP[s.status]}>{STATEMENT_STATUS_LABELS[s.status]}</span>
                    </span>
                    <b>{fm(s.totalDue)}</b>
                  </div>
                  <span className="ff-row__meta">
                    Pagar hasta el {fullDate(s.dueDate)}
                    {s.minimumDue !== null ? ` · mínimo ${fm(s.minimumDue)}` : ""}
                    {s.paid > 0 ? ` · pagado ${fm(s.paid)}` : ""}
                    {s.remaining > 0 ? ` · falta ${fm(s.remaining)}` : ""}
                  </span>
                  {(s.interestCharged !== null || s.feesCharged !== null) && (
                    <span className="ff-row__meta">
                      {s.interestCharged !== null ? `Intereses ${fm(s.interestCharged)}` : ""}
                      {s.interestCharged !== null && s.feesCharged !== null ? " · " : ""}
                      {s.feesCharged !== null ? `Cuota de manejo y comisiones ${fm(s.feesCharged)}` : ""}
                    </span>
                  )}
                  {s.note && <span className="ff-row__meta">{s.note}</span>}
                  <div className="ff-actions">
                    <Button size="small" icon={<EditOutlined />} onClick={() => setStatement({ open: true, item: s })}>
                      Editar
                    </Button>
                    <Button size="small" danger icon={<DeleteOutlined />} onClick={() => removeStatement(s)} aria-label={`Borrar el extracto del ${fullDate(s.statementDate)}`} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === "plan" && <PlanEditor key={card.id} cardAccountId={card.id} onChanged={() => void load()} />}

      {both && <CardPayModal card={main} currency={card.currency} open={payOpen} onClose={() => setPayOpen(false)} onDone={() => changed()} />}
      <CardProfileModal card={card} open={profileOpen} onClose={() => setProfileOpen(false)} onSaved={(c) => changed(c)} />
      <StatementModal card={card} statement={statement.item} open={statement.open} onClose={() => setStatement({ open: false, item: null })} onSaved={(c) => changed(c)} />
      <PurchaseModal card={card} intent={purchase} onClose={() => setPurchase(null)} onSaved={() => changed()} />
      <RedeferModal card={card} open={redeferOpen} onClose={() => setRedeferOpen(false)} onSaved={() => changed()} />
      <ReconcileModal account={reconcileOpen ? account : null} onClose={() => setReconcileOpen(false)} onDone={() => changed()} />
    </div>
  );
}
