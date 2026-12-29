import { SearchOutlined } from "@ant-design/icons";
import { Button, Input, Segmented, Select, Table, type TableColumnsType } from "antd";
import { useMemo, useState } from "react";
import { useIsMobile } from "../../../../hooks/useIsMobile";
import { useMoneyFormat } from "../../context/CurrencyContext";
import { fullDate, toAmount } from "../../money";
import type { CreditInstallment, CreditScheduleResponse, ScheduleRow } from "../../types";
import { FfHelp } from "../FfHelp";
import { PartHead } from "./SolvePreview";

type RowStatus = "PAID" | "PARTIAL" | "OVERDUE" | "PENDING" | "PAST" | "EXTRA" | "PLAN";

type RowView = {
  key: string;
  seq: number | null;
  date: string;
  payment: number;
  principal: number;
  interest: number;
  /** Seguros y cargos (sin la mora). */
  charges: number;
  /** Intereses de mora. */
  late: number;
  balance: number;
  cumPrincipal: number;
  cumInterest: number;
  status: RowStatus;
  paidDate: string | null;
};

const STATUS_LABELS: Record<RowStatus, string> = {
  PAID: "Pagada",
  PARTIAL: "Pagada en parte",
  OVERDUE: "Vencida",
  PENDING: "Pendiente",
  PAST: "Tomada como pagada",
  EXTRA: "Abono",
  PLAN: "Proyectada",
};

const STATUS_TONE: Record<RowStatus, string> = {
  PAID: "ff-chip--ok",
  PARTIAL: "ff-chip--gold",
  OVERDUE: "ff-chip--late",
  PENDING: "ff-chip--gold",
  PAST: "",
  EXTRA: "ff-chip--ok",
  PLAN: "",
};

type StatusFilter = "ALL" | "PENDING" | "PAID" | "OVERDUE";

const n = (v: string | null | undefined) => toAmount(v) ?? 0;

function toView(rows: ScheduleRow[], statusOf: (r: ScheduleRow) => { status: RowStatus; paidDate: string | null }): RowView[] {
  return rows.map((r, k) => {
    const st = statusOf(r);
    return {
      key: `${k}-${r.seq ?? "x"}-${r.date}`,
      seq: r.seq,
      date: r.date,
      payment: n(r.payment),
      principal: n(r.principal),
      interest: n(r.interest),
      charges: n(r.insurance) + n(r.fees),
      late: n(r.lateInterest),
      balance: n(r.closingBalance),
      cumPrincipal: n(r.cumulativePrincipal),
      cumInterest: n(r.cumulativeInterest),
      status: st.status,
      paidDate: st.paidDate,
    };
  });
}

/** La barra de una cuota: cuánto va a capital, a intereses, a seguros y a mora (el color va en la barra, el número en tinta). */
function PartsBar({ r }: { r: RowView }) {
  const total = r.principal + r.interest + r.charges + r.late;
  if (total <= 0) return null;
  const pct = (v: number) => `${(v / total) * 100}%`;
  return (
    <span className="ff-parts" aria-hidden="true">
      <i className="ff-parts__capital" style={{ width: pct(r.principal) }} />
      <i className="ff-parts__interest" style={{ width: pct(r.interest) }} />
      {r.charges > 0 && <i className="ff-parts__insurance" style={{ width: pct(r.charges) }} />}
      {r.late > 0 && <i className="ff-parts__late" style={{ width: pct(r.late) }} />}
    </span>
  );
}

function StatusChip({ r }: { r: RowView }) {
  return <span className={`ff-chip ${STATUS_TONE[r.status]}`}>{STATUS_LABELS[r.status]}</span>;
}

type Props = { data: CreditScheduleResponse; today: string };

/** La tabla de amortización: el contrato (o tu plan de pago), con filtros, acumulados y el estado de cada cuota. */
export function AmortizationTable({ data, today }: Props) {
  const formatMoney = useMoneyFormat();
  const isMobile = useIsMobile();
  const planAvailable = data.plan?.available === true;
  const [view, setView] = useState<"contract" | "plan">("contract");
  const [year, setYear] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(12);

  // Cada fila del contrato con su cuota guardada (mismo número en las condiciones vigentes).
  const bySeq = useMemo(() => {
    const map = new Map<number, CreditInstallment>();
    for (const i of data.installments) if (i.termsId === data.terms.id && i.seq !== null) map.set(i.seq, i);
    return map;
  }, [data.installments, data.terms.id]);

  const contractRows = useMemo(
    () =>
      toView(data.contract.rows, (r) => {
        if (r.kind === "EXTRA") return { status: "EXTRA", paidDate: r.date };
        const inst = r.seq !== null ? bySeq.get(r.seq) : undefined;
        if (!inst) return { status: "PAST", paidDate: null };
        if (inst.status === "PAID") return { status: "PAID", paidDate: inst.paidDate };
        if (inst.dueDate < today) return { status: "OVERDUE", paidDate: null };
        return { status: (inst.coveredAmount ?? 0) > 0 ? "PARTIAL" : "PENDING", paidDate: null };
      }),
    [data.contract.rows, bySeq, today],
  );
  const planRows = useMemo(
    () => (data.plan?.available ? toView(data.plan.rows, (r) => ({ status: r.kind === "EXTRA" ? "EXTRA" : r.date < today ? "PAST" : "PLAN", paidDate: null })) : []),
    [data.plan, today],
  );

  const rows = view === "plan" && planAvailable ? planRows : contractRows;
  const summary = view === "plan" && data.plan?.available ? data.plan.summary : data.contract.summary;
  const years = useMemo(() => [...new Set(rows.map((r) => r.date.slice(0, 4)))], [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (year !== "ALL" && !r.date.startsWith(year)) return false;
      if (view === "contract" && statusFilter !== "ALL") {
        if (statusFilter === "PAID" && r.status !== "PAID" && r.status !== "PAST") return false;
        if (statusFilter === "PENDING" && r.status !== "PENDING" && r.status !== "PARTIAL" && r.status !== "OVERDUE") return false;
        if (statusFilter === "OVERDUE" && r.status !== "OVERDUE") return false;
      }
      if (q) {
        const text = `${r.seq ?? ""} ${fullDate(r.date)} ${STATUS_LABELS[r.status]}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });
  }, [rows, year, statusFilter, query, view]);

  // Con centavos en alguna cifra, todas los muestran: así las columnas quedan alineadas.
  const fixed = useMemo(
    () => rows.some((r) => [r.payment, r.principal, r.interest, r.charges, r.late, r.balance].some((v) => Math.round(Math.abs(v) * 100) % 100 !== 0)),
    [rows],
  );
  const fmt = (v: number) => formatMoney(v, fixed);

  const pastCount = data.stats.pastNotRecorded;
  const charges = n(summary.totalInsurance) + n(summary.totalFees);
  const lateTotal = n(summary.totalLateInterest);
  const lateShown = lateTotal > 0 || rows.some((r) => r.late > 0);

  const columns: TableColumnsType<RowView> = [
    { title: "N.º", dataIndex: "seq", width: 56, render: (v: number | null, r) => (r.status === "EXTRA" ? "—" : v) },
    { title: "Fecha", dataIndex: "date", width: 170, render: (v: string) => <span className="ff-nowrap">{fullDate(v)}</span> },
    {
      title: "Cuota",
      dataIndex: "payment",
      align: "right",
      render: (v: number, r) => (
        <span className="ff-cell-pay">
          {fmt(v)}
          <PartsBar r={r} />
        </span>
      ),
    },
    { title: <PartHead part="capital">Capital</PartHead>, dataIndex: "principal", align: "right", render: (v: number) => fmt(v) },
    { title: <PartHead part="interest">Intereses</PartHead>, dataIndex: "interest", align: "right", render: (v: number) => fmt(v) },
    ...(charges > 0
      ? [{ title: <PartHead part="insurance">Seguros y cargos</PartHead>, dataIndex: "charges", align: "right" as const, render: (v: number) => fmt(v) }]
      : []),
    ...(lateShown ? [{ title: <PartHead part="late">Mora</PartHead>, dataIndex: "late", align: "right" as const, render: (v: number) => fmt(v) }] : []),
    { title: "Saldo", dataIndex: "balance", align: "right", render: (v: number) => fmt(v) },
    { title: "Capital acumulado", dataIndex: "cumPrincipal", align: "right", render: (v: number) => <span className="ff-amount--muted">{fmt(v)}</span> },
    { title: "Intereses acumulados", dataIndex: "cumInterest", align: "right", render: (v: number) => <span className="ff-amount--muted">{fmt(v)}</span> },
    {
      title: "Estado",
      dataIndex: "status",
      render: (_: RowStatus, r) => (
        <span className="ff-cell-status">
          <StatusChip r={r} />
          {r.status === "PAID" && r.paidDate && r.paidDate !== r.date ? <span className="ff-hint">el {fullDate(r.paidDate)}</span> : null}
        </span>
      ),
    },
  ];

  return (
    <div className="ff-amort">
      <div className="ff-amort__head">
        {(planAvailable || data.plan) && (
          <Segmented
            aria-label="Qué tabla ver"
            value={view}
            onChange={(v) => {
              setView(v as "contract" | "plan");
              setShown(12);
            }}
            options={[
              { value: "contract", label: "Contrato" },
              { value: "plan", label: "Tu plan", disabled: !planAvailable },
            ]}
          />
        )}
        <p className="ff-hint ff-help-label">
          Cómo se reparte cada cuota entre capital, intereses y seguros. <FfHelp term="amortizacion" />
        </p>
      </div>

      {data.plan && !data.plan.available && <p className="ff-note ff-note--info">{data.plan.message}</p>}
      {view === "plan" && data.plan?.available && (
        <p className="ff-note ff-note--info">
          Pagando {formatMoney(data.plan.plannedPayment)} cada mes
          {data.plan.saved.endDate ? ` terminas el ${fullDate(data.plan.saved.endDate)}` : ""}, {data.plan.saved.installments}{" "}
          {data.plan.saved.installments === 1 ? "cuota" : "cuotas"} antes, y te ahorras {formatMoney(data.plan.saved.interest)} en intereses. Es una proyección: lo que
          pagas de más va a capital.
        </p>
      )}

      <dl className="ff-sums ff-sums--row">
        <div>
          <dt>
            <PartHead part="capital">Capital</PartHead>
          </dt>
          <dd>{formatMoney(summary.totalPrincipal)}</dd>
        </div>
        <div>
          <dt>
            <PartHead part="interest">Intereses</PartHead>
          </dt>
          <dd>{formatMoney(summary.totalInterest)}</dd>
        </div>
        {charges > 0 && (
          <div>
            <dt>
              <PartHead part="insurance">Seguros y cargos</PartHead>
            </dt>
            <dd>{formatMoney(charges)}</dd>
          </div>
        )}
        {lateTotal > 0 && (
          <div>
            <dt>
              <PartHead part="late">Mora</PartHead>
            </dt>
            <dd>{formatMoney(lateTotal)}</dd>
          </div>
        )}
        <div className="ff-sums__total">
          <dt>Total</dt>
          <dd>{formatMoney(summary.totalPaid)}</dd>
        </div>
        {summary.endDate && (
          <div>
            <dt>Última cuota</dt>
            <dd>{fullDate(summary.endDate)}</dd>
          </div>
        )}
      </dl>

      {view === "contract" && (data.stats.extraPrincipal ?? 0) > 0 && (
        <p className="ff-savings" role="note">
          Abonaste <strong>{formatMoney(data.stats.extraPrincipal ?? 0)}</strong> a capital por fuera de las cuotas
          {(data.stats.interestSaved ?? 0) > 0 ? (
            <>
              : te ahorras unos <strong>{formatMoney(data.stats.interestSaved ?? 0)}</strong> en {data.charges.length > 0 ? "intereses y seguros" : "intereses"}
              {(data.stats.installmentsSaved ?? 0) > 0 ? ` y ${data.stats.installmentsSaved === 1 ? "1 cuota" : `${data.stats.installmentsSaved} cuotas`}` : ""} frente a la tabla sin abonos.
            </>
          ) : (
            "."
          )}{" "}
          Los abonos salen en la tabla como filas «Abono».
        </p>
      )}

      {view === "contract" && pastCount > 0 && (
        <p className="ff-hint">
          {pastCount === 1 ? "La primera cuota de esta tabla se tomó como pagada" : `Las primeras ${pastCount} cuotas de esta tabla se tomaron como pagadas`} según las
          condiciones: no se anotaron como pagos.
        </p>
      )}

      <div className="ff-amort__filters">
        <Select
          aria-label="Año"
          value={year}
          onChange={(v: string) => {
            setYear(v);
            setShown(12);
          }}
          options={[{ value: "ALL", label: "Todos los años" }, ...years.map((y) => ({ value: y, label: y }))]}
        />
        {view === "contract" && (
          <Select
            aria-label="Estado"
            value={statusFilter}
            onChange={(v: StatusFilter) => {
              setStatusFilter(v);
              setShown(12);
            }}
            options={[
              { value: "ALL", label: "Todas" },
              { value: "PENDING", label: "Por pagar" },
              { value: "PAID", label: "Pagadas" },
              { value: "OVERDUE", label: "Vencidas" },
            ]}
          />
        )}
        <Input
          aria-label="Buscar cuota"
          allowClear
          prefix={<SearchOutlined aria-hidden="true" />}
          placeholder="N.º o mes"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setShown(12);
          }}
        />
      </div>

      <p className="ff-hint" role="status">
        {filtered.length === rows.length ? `${rows.length} filas` : `${filtered.length} de ${rows.length} filas`}
      </p>

      {isMobile ? (
        <>
          <ul className="ff-amort__cards">
            {filtered.slice(0, shown).map((r) => (
              <li key={r.key}>
                <details className="ff-amort__card">
                  <summary>
                    <span className="ff-amort__n">{r.status === "EXTRA" ? "Abono" : `N.º ${r.seq}`}</span>
                    <span className="ff-amort__date">{fullDate(r.date)}</span>
                    <strong className="ff-amort__pay">{fmt(r.payment)}</strong>
                    <StatusChip r={r} />
                    <PartsBar r={r} />
                  </summary>
                  <dl className="ff-kv">
                    <div>
                      <dt>
                        <PartHead part="capital">Capital</PartHead>
                      </dt>
                      <dd>{fmt(r.principal)}</dd>
                    </div>
                    <div>
                      <dt>
                        <PartHead part="interest">Intereses</PartHead>
                      </dt>
                      <dd>{fmt(r.interest)}</dd>
                    </div>
                    {r.charges > 0 && (
                      <div>
                        <dt>
                          <PartHead part="insurance">Seguros y cargos</PartHead>
                        </dt>
                        <dd>{fmt(r.charges)}</dd>
                      </div>
                    )}
                    {r.late > 0 && (
                      <div>
                        <dt>
                          <PartHead part="late">Mora</PartHead>
                        </dt>
                        <dd>{fmt(r.late)}</dd>
                      </div>
                    )}
                    <div>
                      <dt>Saldo después</dt>
                      <dd>{fmt(r.balance)}</dd>
                    </div>
                    <div>
                      <dt>Capital acumulado</dt>
                      <dd>{fmt(r.cumPrincipal)}</dd>
                    </div>
                    <div>
                      <dt>Intereses acumulados</dt>
                      <dd>{fmt(r.cumInterest)}</dd>
                    </div>
                    {r.status === "PAID" && r.paidDate && (
                      <div>
                        <dt>Pagada el</dt>
                        <dd>{fullDate(r.paidDate)}</dd>
                      </div>
                    )}
                  </dl>
                </details>
              </li>
            ))}
          </ul>
          {filtered.length > shown && (
            <Button block onClick={() => setShown((s) => s + 24)}>
              Ver más ({filtered.length - shown})
            </Button>
          )}
        </>
      ) : (
        <Table<RowView>
          className="ff-table"
          size="small"
          rowKey="key"
          columns={columns}
          dataSource={filtered}
          pagination={filtered.length > 24 ? { pageSize: 24, showSizeChanger: false, hideOnSinglePage: true } : false}
          scroll={{ x: 980 }}
          rowClassName={(r) => (r.status === "OVERDUE" ? "is-late" : r.status === "PAID" || r.status === "PAST" ? "is-done" : "")}
          locale={{ emptyText: "No hay cuotas con esos filtros." }}
        />
      )}
    </div>
  );
}
