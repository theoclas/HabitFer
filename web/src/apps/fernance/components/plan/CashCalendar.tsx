import { LeftOutlined, RightOutlined } from "@ant-design/icons";
import { Button, Segmented, Skeleton } from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { fetchCalendar } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { formatMoneyIn, formatMoneyInSigned, formatMoneyShort, fullDate } from "../../money";
import { confirmableEvent, monthBounds, monthGrid, monthTitle, refOf, shiftMonth } from "../../planning";
import type { CashDay, CashEvent, CashEventKind, Cashflow, Recurring } from "../../types";
import { FfHelp } from "../FfHelp";
import type { ConfirmTarget } from "./ConfirmOccurrenceModal";

const BASE = "/app/fernance";
const WEEK = ["L", "M", "M", "J", "V", "S", "D"];
const WEEK_LONG = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];

const KIND_ICON: Record<CashEventKind, string> = {
  INCOME: "💵",
  EXPENSE: "🧾",
  TRANSFER: "🔁",
  INSTALLMENT: "🏦",
  CARD_PAYMENT: "💳",
  PLAN_PAYMENT: "🎯",
  CARD_CUTOFF: "✂️",
  CARD_DUE: "📅",
  GOAL: "🏁",
};

/** Marcas sin plata: el corte y el pago de una tarjeta, y la fecha de una meta. */
const isMarker = (kind: CashEventKind) => kind === "CARD_CUTOFF" || kind === "CARD_DUE" || kind === "GOAL";

const n = (v: string | number) => Number(v);
const cellMoney = (v: number) => formatMoneyShort(v).replace("$ ", "");

function weekdayOf(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  return WEEK_LONG[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7];
}

type Props = {
  recurrings: Recurring[] | null;
  onConfirm: (t: ConfirmTarget) => void;
};

/**
 * El calendario de la plata: día por día, con lo real hasta ayer y lo proyectado desde hoy (fijos, cuotas, pagos de
 * tarjetas y planes). Lo proyectado no toca el saldo real hasta que lo confirmas.
 */
export function CashCalendar({ recurrings, onConfirm }: Props) {
  const { scopeParams, accounts, dataVersion } = useFinanceContext();
  const [month, setMonth] = useState(() => todayKey().slice(0, 7));
  const [view, setView] = useState<"mes" | "quincena">("mes");
  const [data, setData] = useState<Cashflow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const scopedAccount = scopeParams.accountId ? accounts.find((a) => a.id === scopeParams.accountId) : undefined;
  const scopedCard = scopedAccount?.kind === "CREDIT_CARD";

  const load = useCallback(async () => {
    const { from, to } = monthBounds(month);
    try {
      setError(null);
      setData(
        await fetchCalendar({
          from,
          to,
          ...(scopeParams.book ? { book: scopeParams.book } : {}),
          ...(scopeParams.accountId && !scopedCard ? { accountId: scopeParams.accountId } : {}),
        }),
      );
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudo armar el calendario."));
    }
  }, [month, scopeParams.book, scopeParams.accountId, scopedCard]);

  useEffect(() => {
    setData(null);
    void load();
  }, [load, dataVersion]);

  // El día elegido: hoy si cae en el mes; si no, el primero con movimientos.
  useEffect(() => {
    if (!data) return;
    setSelected((cur) => {
      if (cur && cur.startsWith(month)) return cur;
      if (data.today.startsWith(month)) return data.today;
      return data.days.find((d) => d.events.length)?.date ?? data.days[0]?.date ?? null;
    });
  }, [data, month]);

  const byDate = useMemo(() => new Map((data?.days ?? []).map((d) => [d.date, d])), [data]);
  const recurringById = useMemo(() => new Map((recurrings ?? []).map((r) => [r.id, r])), [recurrings]);
  const cur = data?.currency ?? "COP";
  const fm = (v: string | number) => formatMoneyIn(v, cur);
  const negatives = new Set(data?.negativeDays ?? []);
  const day = selected ? byDate.get(selected) : undefined;

  const confirmTarget = (e: CashEvent): ConfirmTarget | null => {
    if (!data || !confirmableEvent(e, data.today)) return null;
    const r = recurringById.get(refOf(e.ref)?.id ?? "");
    // Lo que le tocaba antes se anota, por defecto, el día que le tocaba (se puede cambiar).
    return r ? { recurring: r, dueDate: e.dueDate ?? e.date, date: e.overdue ? (e.dueDate ?? e.date) : e.date } : null;
  };

  return (
    <section className="ff-card" aria-labelledby="ff-cal-title">
      <div className="ff-card__head">
        <h2 id="ff-cal-title" className="ff-section-title">
          {monthTitle(month).replace(/^./, (c) => c.toUpperCase())}
        </h2>
        <span className="ff-actions">
          <Button size="small" icon={<LeftOutlined />} aria-label="Mes anterior" onClick={() => setMonth((m) => shiftMonth(m, -1))} />
          <Button size="small" onClick={() => setMonth(todayKey().slice(0, 7))}>
            Hoy
          </Button>
          <Button size="small" icon={<RightOutlined />} aria-label="Mes siguiente" onClick={() => setMonth((m) => shiftMonth(m, 1))} />
        </span>
      </div>
      <Segmented
        aria-label="Cómo ver el calendario"
        value={view}
        onChange={(v) => setView(v as "mes" | "quincena")}
        options={[
          { value: "mes", label: "Mes" },
          { value: "quincena", label: "Por quincena" },
        ]}
      />
      <p className="ff-hint">
        Hasta ayer, lo que pasó; desde hoy, lo proyectado <FfHelp term="proyectado" /> con tus fijos, cuotas y planes. Lo proyectado no cambia tu saldo
        real hasta que lo confirmas.
      </p>
      {scopedCard && (
        <p className="ff-note ff-note--info">
          Una tarjeta no tiene saldo propio para el calendario: sus pagos salen de la cuenta con que la pagas. Te muestro todas tus cuentas;{" "}
          <Link to={`${BASE}/cards/${scopedAccount?.id}`}>ver la tarjeta</Link>.
        </p>
      )}
      {error && (
        <p className="ff-note ff-note--error">
          {error}{" "}
          <Button size="small" onClick={() => void load()}>
            Reintentar
          </Button>
        </p>
      )}
      {!data && !error && <Skeleton active paragraph={{ rows: 6 }} />}
      {data && (
        <>
          <dl className="ff-sums ff-sums--row">
            <div>
              <dt>Empiezas con</dt>
              <dd>{fm(data.opening)}</dd>
            </div>
            <div>
              <dt>Entra</dt>
              <dd className="ff-amount--in">{fm(data.income)}</dd>
            </div>
            <div>
              <dt>Sale</dt>
              <dd>{fm(data.expense)}</dd>
            </div>
            <div className="ff-sums__total">
              <dt>Terminas con</dt>
              <dd className={n(data.closing) < 0 ? "ff-amount--out" : undefined}>{fm(data.closing)}</dd>
            </div>
            <div>
              <dt>Lo más bajo</dt>
              <dd className={n(data.lowest.balance) < 0 ? "ff-amount--out" : undefined}>
                {fm(data.lowest.balance)}
                <small className="ff-cal__when"> el {Number(data.lowest.date.slice(8, 10))}</small>
              </dd>
            </div>
          </dl>
          {data.negativeDays.length > 0 && (
            <p className="ff-note ff-note--warning" role="status">
              Tu saldo queda en rojo {data.negativeDays.length === 1 ? "1 día" : `${data.negativeDays.length} días`}, desde el {fullDate(data.negativeDays[0])}.
              Mueve un pago, confirma un ingreso o pasa plata a esa cuenta.
            </p>
          )}

          {view === "mes" ? (
            <div className="ff-cal" aria-label={`Días de ${monthTitle(month)}`}>
              {WEEK.map((w, i) => (
                <span key={`h${i}`} className="ff-cal__wd" aria-hidden="true">
                  {w}
                </span>
              ))}
              {monthGrid(month)
                .flat()
                .map((key, i) =>
                  key ? (
                    <DayCell
                      key={key}
                      day={byDate.get(key)}
                      dateKey={key}
                      today={data.today}
                      negative={negatives.has(key)}
                      selected={selected === key}
                      onSelect={() => setSelected(key)}
                      fm={fm}
                    />
                  ) : (
                    <span key={`e${i}`} className="ff-cal__empty" aria-hidden="true" />
                  ),
                )}
            </div>
          ) : (
            <div className="ff-qlist">
              {data.quincenas.map((q) => {
                const days = data.days.filter((d) => d.date >= q.from && d.date <= q.to && d.events.length);
                return (
                  <section key={q.key} className="ff-quincena" aria-label={`Del ${Number(q.from.slice(8, 10))} al ${Number(q.to.slice(8, 10))}`}>
                    <h3 className="ff-quincena__title">
                      Del {Number(q.from.slice(8, 10))} al {fullDate(q.to)}
                    </h3>
                    <dl className="ff-sums ff-sums--row">
                      <div>
                        <dt>Entra</dt>
                        <dd className="ff-amount--in">{fm(q.income)}</dd>
                      </div>
                      <div>
                        <dt>Sale</dt>
                        <dd>{fm(q.expense)}</dd>
                      </div>
                      <div>
                        <dt>Queda</dt>
                        <dd className={n(q.net) < 0 ? "ff-amount--out" : "ff-amount--in"}>{formatMoneyInSigned(n(q.net), cur)}</dd>
                      </div>
                      <div className="ff-sums__total">
                        <dt>Terminas con</dt>
                        <dd className={n(q.closing) < 0 ? "ff-amount--out" : undefined}>{fm(q.closing)}</dd>
                      </div>
                      <div>
                        <dt>Lo más bajo</dt>
                        <dd className={n(q.lowest) < 0 ? "ff-amount--out" : undefined}>{fm(q.lowest)}</dd>
                      </div>
                    </dl>
                    {days.length === 0 ? (
                      <p className="ff-hint">Sin movimientos en esta quincena.</p>
                    ) : (
                      days.map((d) => <DayEvents key={d.date} day={d} cur={cur} today={data.today} confirmTarget={confirmTarget} onConfirm={onConfirm} compact />)
                    )}
                  </section>
                );
              })}
            </div>
          )}

          {view === "mes" && (
            <ul className="ff-cal__legend" aria-label="Qué significan los puntos">
              <li>
                <i className="is-in" aria-hidden="true" />
                Entra plata
              </li>
              <li>
                <i className="is-out" aria-hidden="true" />
                Sale plata
              </li>
              <li>
                <i className="is-card" aria-hidden="true" />
                Corte o pago de tarjeta
              </li>
              <li>
                <i className="is-pending" aria-hidden="true" />
                Por confirmar
              </li>
              <li>
                <i className="is-goal" aria-hidden="true" />
                Fecha de una meta
              </li>
            </ul>
          )}

          {view === "mes" && day && <DayEvents day={day} cur={cur} today={data.today} confirmTarget={confirmTarget} onConfirm={onConfirm} />}

          {[...data.notes, ...(data.missingRates.length ? [`Falta la tasa de cambio de ${data.missingRates.join(" y ")}: esas cuentas no se suman. Agrégala en Cuentas.`] : [])].map((t) => (
            <p key={t} className="ff-note">
              {t}
            </p>
          ))}
        </>
      )}
    </section>
  );
}

function DayCell({
  day,
  dateKey,
  today,
  negative,
  selected,
  onSelect,
  fm,
}: {
  day: CashDay | undefined;
  dateKey: string;
  today: string;
  negative: boolean;
  selected: boolean;
  onSelect: () => void;
  fm: (v: string | number) => string;
}) {
  const d = Number(dateKey.slice(8, 10));
  const events = day?.events ?? [];
  const inc = events.some((e) => n(e.amount) > 0);
  const out = events.some((e) => n(e.amount) < 0);
  const card = events.some((e) => e.kind === "CARD_CUTOFF" || e.kind === "CARD_DUE");
  const goal = events.some((e) => e.kind === "GOAL");
  const pending = events.some((e) => e.overdue);
  const closing = day ? n(day.closing) : null;
  const cls = [
    "ff-cal__day",
    dateKey === today ? "is-today" : "",
    dateKey < today ? "is-past" : "",
    negative ? "is-neg" : "",
    selected ? "is-selected" : "",
  ]
    .filter(Boolean)
    .join(" ");
  // Las fechas de metas son marcas, no plata: se cuentan aparte.
  const goals = events.filter((e) => e.kind === "GOAL").length;
  const moves = events.length - goals;
  const label = `${weekdayOf(dateKey)} ${d}${dateKey === today ? " (hoy)" : ""}: ${
    moves ? `${moves === 1 ? "1 movimiento" : `${moves} movimientos`}, ` : "sin movimientos, "
  }${goals ? `${goals === 1 ? "fecha de 1 meta" : `fecha de ${goals} metas`}, ` : ""}terminas con ${closing === null ? "sin dato" : fm(closing)}${negative ? ", en rojo" : ""}`;
  return (
    <button type="button" className={cls} aria-pressed={selected} aria-label={label} onClick={onSelect}>
      <span className="ff-cal__n">{d}</span>
      <span className="ff-cal__marks" aria-hidden="true">
        {inc && <i className="is-in" />}
        {out && <i className="is-out" />}
        {card && <i className="is-card" />}
        {goal && <i className="is-goal" />}
        {pending && <i className="is-pending" />}
      </span>
      {closing !== null && (events.length > 0 || dateKey === today) && (
        <span className="ff-cal__bal" aria-hidden="true">
          {cellMoney(closing)}
        </span>
      )}
    </button>
  );
}

function DayEvents({
  day,
  cur,
  today,
  confirmTarget,
  onConfirm,
  compact = false,
}: {
  day: CashDay;
  cur: string;
  today: string;
  confirmTarget: (e: CashEvent) => ConfirmTarget | null;
  onConfirm: (t: ConfirmTarget) => void;
  compact?: boolean;
}) {
  const title = `${weekdayOf(day.date).replace(/^./, (c) => c.toUpperCase())} ${fullDate(day.date)}${day.date === today ? " (hoy)" : ""}`;
  return (
    <div className={`ff-calday${compact ? " ff-calday--compact" : ""}`} aria-live={compact ? undefined : "polite"}>
      <div className="ff-calday__head">
        <h3 className="ff-calday__title">{title}</h3>
        <span className="ff-hint">
          {formatMoneyIn(day.opening, cur)} → <b className={n(day.closing) < 0 ? "ff-amount--out" : undefined}>{formatMoneyIn(day.closing, cur)}</b>
        </span>
      </div>
      {day.events.length === 0 ? (
        <p className="ff-hint">Sin movimientos este día.</p>
      ) : (
        <ul className="ff-calday__list">
          {day.events.map((e, i) => {
            const target = confirmTarget(e);
            const ref = refOf(e.ref);
            const amount = n(e.amount);
            const marker = isMarker(e.kind);
            return (
              <li key={`${e.ref ?? e.label}-${i}`} className="ff-calday__item">
                <span className="ff-calday__icon" aria-hidden="true">
                  {KIND_ICON[e.kind]}
                </span>
                <span className="ff-calday__main">
                  <span className="ff-calday__label">{e.label}</span>
                  <span className="ff-tags">
                    {e.kind === "GOAL" && <span className="ff-chip ff-chip--ok">Meta</span>}
                    {e.projected && !marker && <span className="ff-chip">Proyectado</span>}
                    {!e.projected && !marker && <span className="ff-chip ff-chip--ok">Real</span>}
                    {e.estimated && <span className="ff-chip ff-chip--gold">Estimado</span>}
                    {e.overdue && <span className="ff-chip ff-chip--late">{amount === 0 ? "Sin confirmar" : "Le tocaba antes"}</span>}
                    {e.originalAmount && e.currency && e.currency !== cur && <span className="ff-chip">{formatMoneyIn(e.originalAmount, e.currency)}</span>}
                  </span>
                </span>
                <span className="ff-calday__end">
                  {!marker && e.expected && amount === 0 ? (
                    <span className="ff-hint">Esperabas {formatMoneyIn(Number(e.expected), cur)}: no suma hasta que confirmes</span>
                  ) : (
                    !marker && <b className={amount > 0 ? "ff-amount--in" : amount < 0 ? "ff-amount--out" : "ff-amount--muted"}>{formatMoneyInSigned(amount, cur)}</b>
                  )}
                  {target && (
                    <Button size="small" type="primary" onClick={() => onConfirm(target)}>
                      Confirmar
                    </Button>
                  )}
                  {ref?.kind === "credit" && (
                    <Link to={`${BASE}/credits/${ref.id}`} className="ff-linkbtn">
                      Ver crédito
                    </Link>
                  )}
                  {ref?.kind === "card" && (
                    <Link to={`${BASE}/cards/${ref.id}`} className="ff-linkbtn">
                      Ver tarjeta
                    </Link>
                  )}
                  {ref?.kind === "goal" && (
                    <Link to={`${BASE}/plan?tab=metas`} className="ff-linkbtn">
                      Ver metas
                    </Link>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
