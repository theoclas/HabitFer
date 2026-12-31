import {
  ArrowLeftOutlined,
  AuditOutlined,
  CalendarOutlined,
  CheckOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  FileDoneOutlined,
  PlusOutlined,
  PrinterOutlined,
  RedoOutlined,
  StopOutlined,
  SwapOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { App, Button, Dropdown, Segmented, Skeleton } from "antd";
import axios from "axios";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { todayKey } from "../../../utils/dates";
import { apiErrorMessage } from "../../habitfer/format";
import { deleteCredit, deleteInstallment, downloadXlsx, fetchCredit, fetchCreditCharts, fetchCreditSchedule, undoOpenCredit, unpayInstallment, updateCredit } from "../api";
import { CreditStatusChip, EmptyState, longDate } from "../components/bits";
import { AmortizationTable } from "../components/credit/AmortizationTable";
import { CompleteFinancialInfo } from "../components/credit/CompleteFinancialInfo";
import { BankReconcileSheet } from "../components/credit/BankReconcileSheet";
import { BalanceChart, ChartAssumptions, ExtrasChart, InstallmentsChart, PaidVsExpectedChart, PlansChart, YearsChart } from "../components/credit/CreditCharts";
import { CreditFxCard } from "../components/credit/CreditFxCard";
import { CreditWizard } from "../components/credit/CreditWizard";
import { CreditConditions } from "../components/credit/CreditConditions";
import { CreditPaymentsPanel } from "../components/credit/CreditPaymentsPanel";
import { ExtraPaymentSimulator } from "../components/credit/ExtraPaymentSimulator";
import { ConvertOpenModal, UpdateOwedModal } from "../components/credit/OpenDebtModals";
import { RegisterPaymentSheet, type PaymentIntent } from "../components/credit/RegisterPaymentSheet";
import { CreditFormModal } from "../components/CreditFormModal";
import { FfHelp } from "../components/FfHelp";
import { InPesos } from "../components/InPesos";
import { InstallmentEditModal } from "../components/InstallmentEditModal";
import { Money } from "../components/Money";
import { PayInstallmentModal, type PayTarget } from "../components/PayInstallmentModal";
import { PlanEditor } from "../components/plan/PlanEditor";
import { ReplanModal } from "../components/ReplanModal";
import { CurrencyProvider } from "../context/CurrencyContext";
import { useFinanceContext } from "../context/FinanceContext";
import { CREDIT_KIND_ICONS, capitalProgressSince, creditTags } from "../credit-form";
import { dueLabel, formatMoneyIn, shortDate } from "../money";
import { openPercent, REMINDER_LABELS } from "../open-credit";
import type { Credit, CreditCharts, CreditInstallment, CreditScheduleResponse, CreditTermsReason } from "../types";

const BASE = "/app/fernance";

type Tab = "resumen" | "pagos" | "amortizacion" | "condiciones" | "abono" | "plan";

const REPLACED_LABELS = {
  REPLACED_BY_TERMS: "Reemplazada por condiciones nuevas",
  INCLUDED_IN_BALANCE: "Incluida en el saldo de ese día",
} as const;

export function CreditDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { message, modal } = App.useApp();
  const { accounts, bumpData, dataVersion } = useFinanceContext();
  const [credit, setCredit] = useState<Credit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [payTarget, setPayTarget] = useState<PayTarget | null>(null);
  const [payIntent, setPayIntent] = useState<PaymentIntent | null>(null);
  const [editInst, setEditInst] = useState<CreditInstallment | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [replanOpen, setReplanOpen] = useState(false);
  const [financialOpen, setFinancialOpen] = useState(false);
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const [owedOpen, setOwedOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [schedule, setSchedule] = useState<CreditScheduleResponse | null>(null);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  // Las gráficas se piden una vez por versión del crédito (después de un pago llega otro objeto y se vuelven a pedir).
  const [charts, setCharts] = useState<{ credit: Credit; data: CreditCharts } | null>(null);
  const [chartsError, setChartsError] = useState<string | null>(null);
  const [summaryChart, setSummaryChart] = useState<"saldo" | "anios" | "pagado">("saldo");
  const [financialReason, setFinancialReason] = useState<CreditTermsReason | null>(null);
  const [exporting, setExporting] = useState(false);
  const today = todayKey();

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setError(null);
      setCredit(await fetchCredit(id));
    } catch (err) {
      setError(apiErrorMessage(err, "No encontré ese crédito."));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // Si otra parte cambia los datos (guardar un plan, un movimiento), el crédito se vuelve a pedir. Lo que guarda esta
  // pantalla ya llega con la respuesta: esa versión no se pide otra vez.
  const shownVersion = useRef(dataVersion);
  const ownVersion = useRef<number | null>(null);
  useEffect(() => {
    if (shownVersion.current === dataVersion) return;
    shownVersion.current = dataVersion;
    if (ownVersion.current === dataVersion) return;
    void load();
  }, [dataVersion, load]);

  const financial = credit?.mode === "FINANCIAL";
  /** Sin fecha fija: sin cuotas; solo lo que se debe y sus abonos. */
  const open = credit?.open ?? null;
  const changeable = Boolean(credit && credit.status === "ACTIVE" && (open ? open.owed > 0 : credit.pendingCount > 0));
  const tabs: { value: Tab; label: ReactNode }[] = financial
    ? [
        { value: "resumen", label: "Resumen" },
        {
          value: "pagos",
          label: (
            <>
              <span className="ff-tab-long">Historial de pagos</span>
              <span className="ff-tab-short">Pagos</span>
            </>
          ),
        },
        {
          value: "amortizacion",
          // Con cinco pestañas, en un teléfono angosto «Amortización» no cabe: ahí se lee «Tabla».
          label: (
            <>
              <span className="ff-tab-long">Amortización</span>
              <span className="ff-tab-short">Tabla</span>
            </>
          ),
        },
        {
          value: "condiciones",
          label: (
            <>
              <span className="ff-tab-long">Condiciones</span>
              <span className="ff-tab-short">Datos</span>
            </>
          ),
        },
        ...(changeable
          ? [
              {
                value: "abono" as const,
                label: (
                  <>
                    <span className="ff-tab-long">Simular abono</span>
                    <span className="ff-tab-short">Abono</span>
                  </>
                ),
              },
            ]
          : []),
        {
          value: "plan",
          label: (
            <>
              <span className="ff-tab-long">Proyección</span>
              <span className="ff-tab-short">Plan</span>
            </>
          ),
        },
      ]
    : [
        { value: "resumen", label: "Resumen" },
        { value: "condiciones", label: open ? "Datos" : "Condiciones" },
        ...(changeable ? [{ value: "plan" as const, label: "Plan" }] : []),
      ];
  const asked = params.get("tab") as Tab | null;
  const tab: Tab = asked && tabs.some((t) => t.value === asked) ? asked : "resumen";
  const setTab = (t: Tab) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (t === "resumen") next.delete("tab");
        else next.set("tab", t);
        return next;
      },
      { replace: true },
    );

  // Los atajos de la tarjeta del crédito y del Resumen llegan como ?pagar=cuota|abono o ?accion=editar|refinanciar|completar:
  // abren lo suyo una vez y se quita la marca (así volver atrás no lo abre otra vez).
  const askedPay = params.get("pagar");
  const askedAction = params.get("accion");
  useEffect(() => {
    if ((!askedPay && !askedAction) || !credit) return;
    if (askedPay && changeable) {
      if (credit.open) setPayIntent({ kind: "EXTRA" });
      else if (credit.mode === "FINANCIAL") setPayIntent({ kind: askedPay === "abono" ? "EXTRA" : "INSTALLMENT" });
      else if (askedPay === "cuota") {
        const first = credit.installments.find((i) => i.status === "PENDING");
        if (first)
          setPayTarget({
            id: first.id,
            creditName: credit.name,
            dueDate: first.dueDate,
            amount: first.amount,
            accountId: credit.accountId,
            paidDate: first.paidDate,
            paidAmount: first.paidAmount,
            paidAccountId: first.paidAccountId,
            cents: false,
            currency: credit.currency,
            paidAccountAmount: first.paidAccountAmount,
          });
      }
    }
    if (askedAction === "editar") setEditOpen(true);
    else if (askedAction === "debo") setOwedOpen(Boolean(credit.open) && credit.status === "ACTIVE");
    else if (!credit.open && (askedAction === "refinanciar" || askedAction === "completar") && changeable) {
      setFinancialReason(askedAction === "refinanciar" && credit.mode === "FINANCIAL" ? "REFINANCE" : null);
      setFinancialOpen(true);
    }
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("pagar");
        next.delete("accion");
        return next;
      },
      { replace: true },
    );
  }, [askedPay, askedAction, credit, changeable, setParams]);

  const wantsCharts = tab === "resumen" || tab === "amortizacion" || tab === "pagos" || tab === "plan";
  useEffect(() => {
    if (!credit || !wantsCharts || charts?.credit === credit) return undefined;
    let alive = true;
    setChartsError(null);
    fetchCreditCharts(credit.id)
      .then((data) => alive && setCharts({ credit, data }))
      .catch((err: unknown) => alive && setChartsError(apiErrorMessage(err, "No se pudieron armar las gráficas.")));
    return () => {
      alive = false;
    };
  }, [credit, wantsCharts, charts]);

  // La tabla se pide al abrir su pestaña y otra vez cuando el crédito cambia (un pago, condiciones nuevas…).
  useEffect(() => {
    if (!credit || credit.mode !== "FINANCIAL" || tab !== "amortizacion") return undefined;
    let alive = true;
    setScheduleError(null);
    fetchCreditSchedule(credit.id)
      .then((s) => alive && setSchedule(s))
      .catch((err: unknown) => alive && setScheduleError(apiErrorMessage(err, "No se pudo armar la tabla.")));
    return () => {
      alive = false;
    };
  }, [credit, tab]);

  const accountName = (accId: string | null) => (accId ? (accounts.find((a) => a.id === accId)?.name ?? "otra cuenta") : (credit?.account.name ?? ""));

  /** Lo que guardó esta pantalla: se muestra el crédito que devolvió la API y se avisa a las demás (una sola vez). */
  const updated = (c: Credit) => {
    setCredit(c);
    ownVersion.current = dataVersion + 1;
    bumpData();
  };

  const run = async (key: string, action: () => Promise<Credit | void>, ok: string) => {
    setBusy(key);
    try {
      const result = await action();
      if (result) updated(result);
      message.success(ok);
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo hacer el cambio"));
    } finally {
      setBusy(null);
    }
  };

  if (error) {
    return (
      <div className="ff-page">
        <Link to={`${BASE}/credits`}>
          <Button icon={<ArrowLeftOutlined />}>Créditos</Button>
        </Link>
        <EmptyState title="No se pudo abrir el crédito">{error}</EmptyState>
      </div>
    );
  }
  if (!credit) return <Skeleton active paragraph={{ rows: 8 }} />;

  const count = credit.installments.length;
  const capitalPct = credit.capitalProgress?.percent ? Number(credit.capitalProgress.percent) : null;
  const pct = open ? openPercent(open) : (capitalPct ?? (count ? Math.round((credit.paidCount / count) * 100) : 0));
  const since = capitalProgressSince(credit);
  const capitalText = open ? `Abonado: ${pct} %` : capitalPct !== null ? `Capital pagado${since ? ` desde el ${shortDate(since)}` : ""}: ${String(capitalPct).replace(".", ",")} %` : null;
  const cancelled = credit.status === "CANCELLED";
  const tags = creditTags(credit);
  const openFinancial = changeable && !open ? () => setFinancialOpen(true) : null;
  // En un crédito con tasa se paga con «Registrar pago»: el botón va en la cuota más vieja por pagar.
  const firstPendingId = credit.installments.find((i) => i.status === "PENDING")?.id ?? null;
  // Las cifras del crédito van en su moneda (USD 1.250,00); en pesos se ven como siempre.
  const fmc = (v: string | number | null | undefined) => formatMoneyIn(v, credit.currency);

  const chartData = charts && charts.data.creditId === credit.id ? charts.data : null;
  const chartsBlock = (render: (d: CreditCharts) => ReactNode) =>
    chartsError ? (
      <p className="ff-note ff-note--error" role="alert">
        {chartsError}
      </p>
    ) : chartData ? (
      render(chartData)
    ) : (
      <Skeleton active paragraph={{ rows: 5 }} />
    );

  const exportXlsx = async () => {
    setExporting(true);
    try {
      const name = await downloadXlsx({ kind: "credit", id: credit.id });
      message.success(`Listo: ${name}`);
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo armar el Excel."));
    } finally {
      setExporting(false);
    }
  };

  const toggleCancel = () => {
    if (cancelled) {
      void run("status", () => updateCredit(credit.id, { status: "ACTIVE" }), "Crédito reactivado");
      return;
    }
    modal.confirm({
      title: open ? "¿Cancelar esta deuda?" : "¿Cancelar este crédito?",
      content: open
        ? "Deja de contar en lo que debes y no te la recuerdo más. Tus abonos se quedan en la historia. La puedes reactivar."
        : "Sus cuotas pendientes dejan de contar como deuda y dejan de salir en el resumen. Las pagadas se quedan en la historia. Lo puedes reactivar.",
      okText: open ? "Cancelar deuda" : "Cancelar crédito",
      cancelText: "Volver",
      onOk: () => run("status", () => updateCredit(credit.id, { status: "CANCELLED" }), open ? "Deuda cancelada" : "Crédito cancelado"),
    });
  };

  const undoOpen = () =>
    modal.confirm({
      title: "¿Volver a las cuotas de antes?",
      content: "Esta deuda vuelve a tener sus cuotas y sus fechas, tal como estaban. Se quita el recordatorio.",
      okText: "Volver a las cuotas",
      cancelText: "Dejar así",
      onOk: () => run("undo-open", () => undoOpenCredit(credit.id), "Listo: sus cuotas volvieron"),
    });

  const remove = () => {
    modal.confirm({
      title: `¿Borrar «${credit.name}» para siempre?`,
      content: open
        ? "Se borra la deuda y sale de tus resúmenes. No se puede deshacer. Si ya no aplica pero quieres conservar la historia, mejor cancélala."
        : `Se borran sus ${count} cuotas, también las pagadas, y salen de tus resúmenes. No se puede deshacer. Si ya no aplica pero quieres conservar la historia, mejor cancélalo.`,
      okText: "Borrar para siempre",
      okType: "danger",
      cancelText: "Volver",
      onOk: async () => {
        try {
          await deleteCredit(credit.id);
          message.success("Crédito borrado");
          bumpData();
          navigate(`${BASE}/credits`);
        } catch (err) {
          // Si tiene pagos, la API no deja borrarlo: se explica completo y se ofrece cancelarlo, que guarda la historia.
          const text = apiErrorMessage(err, "No se pudo borrar el crédito.");
          if (axios.isAxiosError(err) && err.response?.status === 400 && credit.status === "ACTIVE")
            modal.confirm({
              title: "Este crédito no se puede borrar",
              content: text,
              okText: "Cancelar crédito",
              cancelText: "Volver",
              onOk: () => run("status", () => updateCredit(credit.id, { status: "CANCELLED" }), "Crédito cancelado"),
            });
          else modal.warning({ title: "No se pudo borrar el crédito", content: text, okText: "Entendido" });
        }
      },
    });
  };

  const removeInstallment = (inst: CreditInstallment, k: number) => {
    modal.confirm({
      title: `¿Borrar la cuota ${k} de ${count}?`,
      content: `Vence el ${longDate(inst.dueDate)} por ${fmc(inst.amount)}. El total del crédito baja en ese valor.`,
      okText: "Borrar cuota",
      okType: "danger",
      cancelText: "Volver",
      onOk: () => run(`del-${inst.id}`, () => deleteInstallment(inst.id), "Cuota borrada"),
    });
  };

  const payTargetOf = (inst: CreditInstallment): PayTarget => ({
    id: inst.id,
    creditName: credit.name,
    dueDate: inst.dueDate,
    amount: inst.amount,
    accountId: credit.accountId,
    paidDate: inst.paidDate,
    paidAmount: inst.paidAmount,
    paidAccountId: inst.paidAccountId,
    cents: financial,
    currency: credit.currency,
    paidAccountAmount: inst.paidAccountAmount,
  });

  const accountCurrencyOf = (accId: string | null) => (accId ? accounts.find((a) => a.id === accId)?.currency : credit.account.currency) ?? "COP";

  return (
    <CurrencyProvider value={credit.currency}>
    <div className="ff-page" style={{ maxWidth: 1200 }}>
      <Link to={`${BASE}/credits`} style={{ justifySelf: "start" }}>
        <Button icon={<ArrowLeftOutlined />}>Créditos</Button>
      </Link>

      <section className="ff-card" aria-labelledby="ff-credit-title">
        <div className="ff-card__head">
          <div style={{ display: "grid", gap: 4, minWidth: 0 }}>
            <h1 id="ff-credit-title" className="ff-title" style={{ fontSize: "1.6rem" }}>
              {credit.kind ? (
                <span className="ff-credit__icon" aria-hidden="true">
                  {CREDIT_KIND_ICONS[credit.kind]}
                </span>
              ) : null}
              {credit.name}
            </h1>
            <span className="ff-row__meta">
              <span className="ff-dot" style={{ background: credit.account.color ?? undefined }} />
              {credit.account.name}
              {credit.account.archived ? " (archivada)" : ""}
              {credit.institution ? ` · ${credit.institution}` : ""}
            </span>
          </div>
          {open && credit.status === "ACTIVE" ? <span className="ff-chip ff-chip--ok">Sin fecha fija</span> : <CreditStatusChip status={credit.status} />}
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

        <div className="ff-kv">
          {open ? (
            <>
              <div>
                <span>Lo que debes</span>
                <b>{fmc(open.owed)}</b>
                <InPesos amount={open.owed} currency={credit.currency} className="ff-kv__sub" />
              </div>
              <div>
                <span>Abonado</span>
                <b>{fmc(open.paid)}</b>
              </div>
              <div>
                <span>Pago sugerido</span>
                <b>{credit.plannedPayment ? fmc(credit.plannedPayment) : "Lo que puedas"}</b>
                <span className="ff-kv__sub">{credit.plannedPayment ? "Al mes, opcional" : "Sin cuota"}</span>
              </div>
            </>
          ) : financial ? (
            <>
              <div>
                <span className="ff-help-label">
                  Capital pendiente <FfHelp term="capital" />
                </span>
                <b>{credit.principalOutstanding !== null ? fmc(credit.principalOutstanding) : "—"}</b>
                {credit.principalOutstanding !== null && <InPesos amount={credit.principalOutstanding} currency={credit.currency} className="ff-kv__sub" />}
              </div>
              <div>
                <span>Falta con intereses</span>
                <b>{fmc(credit.pendingTotal)}</b>
              </div>
              <div>
                <span>Tasa</span>
                <b>{credit.terms?.hasInterest === false ? "Sin intereses" : (credit.terms?.rateLabels?.ea ?? "—")}</b>
              </div>
            </>
          ) : (
            <>
              <div>
                <span>Total</span>
                <b>{fmc(credit.totalAmount)}</b>
              </div>
              <div>
                <span>Pagado</span>
                <b>{fmc(credit.paidTotal)}</b>
              </div>
              <div>
                <span>Falta</span>
                <b>{fmc(credit.pendingTotal)}</b>
                <InPesos amount={credit.pendingTotal} currency={credit.currency} className="ff-kv__sub" />
              </div>
            </>
          )}
          {open ? (
            <div>
              <span>Recordatorio</span>
              <b>{open.reminder?.due ? "Ya toca abonar" : open.reminder?.next ? longDate(open.reminder.next, today) : "Ninguno"}</b>
              {open.reminder && <span className="ff-kv__sub">{REMINDER_LABELS[open.reminder.every]}</span>}
            </div>
          ) : (
            <div>
              <span>{credit.nextDue && credit.nextDue.dueDate < today ? "Vencida" : "Próxima cuota"}</span>
              <b>{credit.nextDue && !cancelled ? `${longDate(credit.nextDue.dueDate, today)}` : "—"}</b>
            </div>
          )}
        </div>
        <span className="ff-progress" role="img" aria-label={capitalText ?? `${credit.paidCount} de ${count} cuotas pagadas`}>
          <i style={{ width: `${pct}%` }} />
        </span>
        <p className="ff-hint">
          {open ? (
            <>
              {capitalText} de los {fmc(open.base)} que debías{open.since ? ` el ${longDate(open.since, today)}` : ""}. No tiene cuotas ni se vence: abonas lo que quieras, cuando quieras.
            </>
          ) : (
            <>
              {capitalText ? `${capitalText} · ` : ""}
              {credit.paidCount} de {count} cuotas pagadas{credit.overdueCount ? ` · ${credit.overdueCount} vencidas por ${fmc(credit.overdueTotal)}` : ""}.
            </>
          )}
        </p>

        {!financial && !open && changeable && (
          <div className="ff-cta">
            <p>
              <strong>¿Sabes la tasa?</strong> Con la tasa y el saldo de hoy verás los intereses, la tabla de amortización y cuánto ahorras con un abono.
            </p>
            <Button type="primary" icon={<FileDoneOutlined />} onClick={() => setFinancialOpen(true)}>
              Completar información financiera
            </Button>
          </div>
        )}

        <div className="ff-actions">
          {financial && changeable && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setPayIntent({ kind: "INSTALLMENT" })}>
              Registrar pago
            </Button>
          )}
          {open && changeable && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setPayIntent({ kind: "EXTRA" })}>
              Abonar
            </Button>
          )}
          {open && credit.status !== "CANCELLED" && (
            <Button icon={<SwapOutlined />} onClick={() => setOwedOpen(true)}>
              Cambiar lo que debo
            </Button>
          )}
          <Button icon={<EditOutlined />} onClick={() => setEditOpen(true)}>
            Editar
          </Button>
          {open?.canUndo && credit.status !== "CANCELLED" && (
            <Button icon={<UndoOutlined />} loading={busy === "undo-open"} onClick={undoOpen}>
              Volver a las cuotas
            </Button>
          )}
          {credit.canBeOpen && (
            <Button icon={<CalendarOutlined />} onClick={() => setConvertOpen(true)}>
              Quitar fecha fija
            </Button>
          )}
          {financial && changeable && (
            <Button icon={<SwapOutlined />} onClick={() => setFinancialOpen(true)}>
              Cambiar condiciones
            </Button>
          )}
          {financial && !cancelled && (
            <Button icon={<AuditOutlined />} onClick={() => setReconcileOpen(true)}>
              Conciliar con el banco
            </Button>
          )}
          {!financial && !open && (
            <Button icon={<RedoOutlined />} onClick={() => setReplanOpen(true)}>
              Rehacer cuotas
            </Button>
          )}
          <Button icon={cancelled ? <UndoOutlined /> : <StopOutlined />} loading={busy === "status"} onClick={toggleCancel}>
            {cancelled ? "Reactivar" : open ? "Cancelar deuda" : "Cancelar crédito"}
          </Button>
          <Dropdown
            trigger={["click"]}
            menu={{
              items: [
                { key: "xlsx", icon: <DownloadOutlined />, label: "Descargar en Excel" },
                { key: "print", icon: <PrinterOutlined />, label: "Imprimir o guardar en PDF" },
              ],
              onClick: ({ key }) => {
                if (key === "xlsx") void exportXlsx();
                else navigate(`${BASE}/credits/${credit.id}/imprimir`);
              },
            }}
          >
            <Button icon={<DownloadOutlined />} loading={exporting}>
              Exportar
            </Button>
          </Dropdown>
          <Button danger icon={<DeleteOutlined />} onClick={remove}>
            Borrar
          </Button>
        </div>
      </section>

      <Segmented aria-label="Secciones del crédito" className="ff-tabs" value={tab} onChange={(v) => setTab(v as Tab)} options={tabs} block />

      {tab === "resumen" && (
        <CreditFxCard
          credit={credit}
          onEdit={() => setEditOpen(true)}
          onUndone={(previous) => navigate(`${BASE}/credits/${previous.id}`)}
        />
      )}

      {tab === "resumen" && (
        <section className="ff-card" aria-labelledby="ff-charts-title">
          <div className="ff-card__head">
            <h2 id="ff-charts-title" className="ff-section-title">
              Cómo va
            </h2>
            {!open && (
              <Segmented
                size="small"
                aria-label="Qué gráfica ver"
                value={summaryChart}
                onChange={(v) => setSummaryChart(v as typeof summaryChart)}
                options={[
                  { value: "saldo", label: "Saldo" },
                  financial ? { value: "anios", label: "Por año" } : { value: "pagado", label: "Pagado" },
                ]}
              />
            )}
          </div>
          {chartsBlock((d) =>
            open ? <BalanceChart data={d} /> : summaryChart === "anios" && financial ? <YearsChart data={d} /> : summaryChart === "pagado" && !financial ? <PaidVsExpectedChart data={d} /> : <BalanceChart data={d} />,
          )}
          {!financial && !open && changeable && <p className="ff-hint">Con la tasa (Completar información financiera) verás también cuánto va a capital y cuánto a intereses.</p>}
        </section>
      )}

      {tab === "resumen" && open && (
        <section className="ff-card" aria-labelledby="ff-open-title">
          <h2 id="ff-open-title" className="ff-section-title">
            Tus abonos
          </h2>
          <CreditPaymentsPanel credit={credit} canPay={changeable} onPay={() => setPayIntent({ kind: "EXTRA" })} onChanged={updated} />
        </section>
      )}

      {tab === "resumen" && !open && (
        <section className="ff-card" aria-labelledby="ff-inst-title">
          <h2 id="ff-inst-title" className="ff-section-title">
            Cuotas
          </h2>
          <div>
            {credit.installments.map((inst, idx) => {
              const k = idx + 1;
              const paid = inst.status === "PAID";
              const byPayments = paid && inst.paidByPayments === true;
              const covered = paid ? 0 : (inst.coveredAmount ?? 0);
              const late = !paid && !cancelled && inst.dueDate < today;
              const parts = inst.principalPart !== null || inst.interestPart !== null;
              return (
                <div key={inst.id} className={`ff-inst${paid ? " ff-inst--paid" : late ? " ff-inst--late" : ""}`}>
                  <span className="ff-inst__n" aria-hidden="true">
                    {paid ? <CheckOutlined /> : k}
                  </span>
                  <span className="ff-inst__main">
                    <span className="ff-row__title">
                      Cuota {k} de {count} · <Money value={inst.amount} cents={financial} currency={credit.currency} />
                    </span>
                    <span className="ff-row__meta">
                      {paid ? (
                        <>
                          <span className="ff-chip ff-chip--ok">Pagada</span>
                          el {longDate(inst.paidDate ?? inst.dueDate, today)}
                          {!byPayments && inst.paidAmount !== null && inst.paidAmount !== inst.amount ? <> · pagaste {fmc(inst.paidAmount)}</> : null}
                          {inst.paidAccountId ? <> · desde {accountName(inst.paidAccountId)}</> : null}
                          {!byPayments && inst.paidAccountAmount ? <> · salieron {formatMoneyIn(inst.paidAccountAmount, accountCurrencyOf(inst.paidAccountId))}</> : null}
                          {inst.notCharged ? <> · el banco no te cobró los {fmc(inst.notCharged)} que faltaban</> : null}
                        </>
                      ) : (
                        <>
                          <span className={`ff-chip ${late ? "ff-chip--late" : cancelled ? "" : "ff-chip--gold"}`}>{cancelled ? "No cuenta" : dueLabel(inst.dueDate, today)}</span>
                          vence el {longDate(inst.dueDate, today)}
                          {covered > 0 && (
                            <>
                              {" "}
                              · <span className="ff-chip">Pagada en parte</span> faltan {fmc(inst.remaining ?? inst.amount - covered)}
                            </>
                          )}
                        </>
                      )}
                    </span>
                    {parts && (
                      <span className="ff-row__meta ff-inst__parts">
                        <span>
                          <i className="ff-swatch ff-swatch--capital" aria-hidden="true" /> Capital {fmc(inst.principalPart)}
                        </span>
                        <span>
                          <i className="ff-swatch ff-swatch--interest" aria-hidden="true" /> Intereses {fmc(inst.interestPart)}
                        </span>
                        {(inst.insurancePart ?? 0) + (inst.feesPart ?? 0) > 0 && (
                          <span>
                            <i className="ff-swatch ff-swatch--insurance" aria-hidden="true" /> Seguros {fmc((inst.insurancePart ?? 0) + (inst.feesPart ?? 0))}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                  <span className="ff-inst__end">
                    {byPayments ? (
                      <Button size="small" onClick={() => setTab("pagos")}>
                        Ver pagos
                      </Button>
                    ) : paid ? (
                      <>
                        <Button size="small" onClick={() => setPayTarget(payTargetOf(inst))}>
                          Cambiar pago
                        </Button>
                        <Button
                          size="small"
                          icon={<UndoOutlined />}
                          loading={busy === `unpay-${inst.id}`}
                          onClick={() => void run(`unpay-${inst.id}`, () => unpayInstallment(inst.id), "Pago revertido")}
                        >
                          Revertir
                        </Button>
                      </>
                    ) : financial ? (
                      inst.id === firstPendingId && changeable ? (
                        <Button size="small" type={late ? "primary" : "default"} onClick={() => setPayIntent({ kind: "INSTALLMENT" })}>
                          Pagar
                        </Button>
                      ) : null
                    ) : (
                      <>
                        <Button size="small" type={late ? "primary" : "default"} onClick={() => setPayTarget(payTargetOf(inst))}>
                          Pagar
                        </Button>
                        {!financial && (
                          <>
                            <Button size="small" type="text" icon={<EditOutlined />} aria-label={`Cambiar la cuota ${k}`} onClick={() => setEditInst(inst)} />
                            <Button
                              size="small"
                              type="text"
                              danger
                              icon={<DeleteOutlined />}
                              aria-label={`Borrar la cuota ${k}`}
                              loading={busy === `del-${inst.id}`}
                              onClick={() => removeInstallment(inst, k)}
                            />
                          </>
                        )}
                      </>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
          {credit.replacedInstallments.length > 0 && (
            <details className="ff-replaced">
              <summary>
                {credit.replacedInstallments.length === 1 ? "1 cuota reemplazada" : `${credit.replacedInstallments.length} cuotas reemplazadas`} (historial)
              </summary>
              <p className="ff-hint">Ya no se pagan ni cuentan como deuda: se guardan para que la historia no se pierda.</p>
              <ul>
                {credit.replacedInstallments.map((i) => (
                  <li key={i.id}>
                    {longDate(i.dueDate, today)} · {fmc(i.amount)} · {i.supersededReason ? REPLACED_LABELS[i.supersededReason] : "Reemplazada"}
                    {i.coveredAmount ? ` · ya habías pagado ${fmc(i.coveredAmount)} de ella` : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {tab === "pagos" && financial && (
        <section className="ff-card" aria-labelledby="ff-pay-title">
          <h2 id="ff-pay-title" className="ff-section-title">
            Historial de pagos
          </h2>
          <CreditPaymentsPanel credit={credit} canPay={changeable} onPay={() => setPayIntent({ kind: "INSTALLMENT" })} onChanged={updated} />
        </section>
      )}

      {tab === "pagos" && financial && (
        <section className="ff-card ff-charts" aria-label="Gráficas de tus pagos">
          {chartsBlock((d) => (
            <>
              <PaidVsExpectedChart data={d} />
              <ExtrasChart data={d} />
              <ChartAssumptions data={d} />
            </>
          ))}
        </section>
      )}

      {tab === "amortizacion" && financial && (
        <section className="ff-card" aria-labelledby="ff-amort-title">
          <h2 id="ff-amort-title" className="ff-section-title">
            Tabla de amortización
          </h2>
          {scheduleError ? (
            <p className="ff-note ff-note--error" role="alert">
              {scheduleError}
            </p>
          ) : schedule && schedule.creditId === credit.id ? (
            <>
              {chartsBlock((d) => (
                <InstallmentsChart data={d} />
              ))}
              <AmortizationTable data={schedule} today={today} />
            </>
          ) : (
            <Skeleton active paragraph={{ rows: 6 }} />
          )}
        </section>
      )}

      {tab === "condiciones" && (
        <CreditConditions
          credit={credit}
          onFinancial={openFinancial}
          onEdit={() => setEditOpen(true)}
          onCurrency={changeable && !open ? () => setCurrencyOpen(true) : null}
          onReconcile={cancelled ? null : () => setReconcileOpen(true)}
          onChanged={updated}
        />
      )}

      {tab === "abono" && financial && changeable && (
        <section className="ff-card" aria-labelledby="ff-sim-title">
          <h2 id="ff-sim-title" className="ff-section-title ff-help-label">
            Simular un abono <FfHelp term="abono" />
          </h2>
          <ExtraPaymentSimulator
            creditId={credit.id}
            today={today}
            from={credit.terms?.effectiveFrom ?? null}
            onRegister={(amount, date) => setPayIntent({ kind: "EXTRA", amount, date })}
          />
        </section>
      )}

      {tab === "plan" && financial && (
        <section className="ff-card ff-charts" aria-labelledby="ff-proj-title">
          <h2 id="ff-proj-title" className="ff-section-title">
            Proyección
          </h2>
          {chartsBlock((d) => (
            <>
              <PlansChart data={d} />
              <ChartAssumptions data={d} />
            </>
          ))}
        </section>
      )}

      {tab === "plan" && changeable && <PlanEditor creditId={credit.id} />}

      <PayInstallmentModal target={payTarget} onClose={() => setPayTarget(null)} onDone={updated} />
      {(financial || open) && <RegisterPaymentSheet intent={payIntent} credit={credit} onClose={() => setPayIntent(null)} onDone={updated} onStale={load} />}
      {financial && (
        <BankReconcileSheet
          open={reconcileOpen}
          credit={credit}
          changeable={changeable}
          onClose={() => setReconcileOpen(false)}
          onDone={(c, applied) => {
            updated(c);
            if (applied) setTab("condiciones");
          }}
          onStale={load}
          onPay={() => {
            setReconcileOpen(false);
            setPayIntent({ kind: "INSTALLMENT" });
          }}
          onChangeTerms={() => {
            setReconcileOpen(false);
            setFinancialOpen(true);
          }}
        />
      )}
      <UpdateOwedModal open={owedOpen} credit={credit} onClose={() => setOwedOpen(false)} onDone={updated} onStale={load} />
      <ConvertOpenModal open={convertOpen} credit={credit} onClose={() => setConvertOpen(false)} onDone={updated} />
      <InstallmentEditModal installment={editInst} onClose={() => setEditInst(null)} onDone={updated} />
      <CreditFormModal open={editOpen} credit={credit} onClose={() => setEditOpen(false)} onDone={updated} />
      <ReplanModal open={replanOpen} credit={credit} onClose={() => setReplanOpen(false)} onDone={updated} />
      <CompleteFinancialInfo
        open={financialOpen}
        credit={credit}
        mode={financial ? "change" : "complete"}
        initialReason={financialReason}
        onClose={() => {
          setFinancialOpen(false);
          setFinancialReason(null);
        }}
        onDone={(c) => {
          // La hoja ya avisó que cambiaron los datos: no hace falta pedir el crédito otra vez.
          ownVersion.current = dataVersion + 1;
          setCredit(c);
          setTab(c.mode === "FINANCIAL" && !financial ? "amortizacion" : tab);
        }}
        onStale={load}
      />
      <CreditWizard
        open={currencyOpen}
        replaces={credit}
        onClose={() => setCurrencyOpen(false)}
        onDone={(c) => navigate(`${BASE}/credits/${c.id}`)}
      />
    </div>
    </CurrencyProvider>
  );
}
