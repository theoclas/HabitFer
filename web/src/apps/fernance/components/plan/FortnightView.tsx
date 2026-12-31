import { CheckOutlined, LeftOutlined, RightOutlined } from "@ant-design/icons";
import { Button, Modal, Segmented, Skeleton } from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { fetchFortnights } from "../../api";
import { cellText } from "../../balance";
import { useFinanceContext } from "../../context/FinanceContext";
import { formatMoneyIn, formatMoneyInSigned, fullDate } from "../../money";
import { barPercent, confirmableEvent, FORTNIGHT_GROUP_LABELS, FORTNIGHT_STATUS_LABELS, fortnightDays, fortnightTitle, monthTitle, refOf, shiftMonth } from "../../planning";
import type { FortnightCell, FortnightColumn, FortnightEvent, FortnightGroup, Fortnights, FortnightRow, Recurring } from "../../types";
import { FfHelp } from "../FfHelp";
import type { ConfirmTarget } from "./ConfirmOccurrenceModal";

const BASE = "/app/fernance";
const GROUPS: FortnightGroup[] = ["INCOME", "DEBT", "FIXED", "OTHER"];
const n = (v: string | number) => Number(v);
const capital = (s: string) => s.replace(/^./, (c) => c.toUpperCase());

type Props = {
  recurrings: Recurring[] | null;
  onConfirm: (t: ConfirmTarget) => void;
};

/**
 * El mes por quincenas, como en una hoja: una fila por cada cosa, la primera y la segunda quincena al lado, lo pagado en
 * verde y, arriba, cuánto entra, cuánto pagas y cuánto te queda. Las cifras las da la API: son las del calendario.
 */
export function FortnightView({ recurrings, onConfirm }: Props) {
  const { scopeParams, accounts, dataVersion } = useFinanceContext();
  const [month, setMonth] = useState(() => todayKey().slice(0, 7));
  const [months, setMonths] = useState<1 | 3>(1);
  const [data, setData] = useState<Fortnights | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ row: string; col: number } | null>(null);

  const scoped = scopeParams.accountId ? accounts.find((a) => a.id === scopeParams.accountId) : undefined;
  const accountId = scoped?.kind === "CREDIT_CARD" ? undefined : scopeParams.accountId;

  const load = useCallback(
    async (live: () => boolean = () => true) => {
      try {
        setError(null);
        const d = await fetchFortnights({ month, months, ...(scopeParams.book ? { book: scopeParams.book } : {}), ...(accountId ? { accountId } : {}) });
        if (live()) setData(d);
      } catch (err) {
        if (live()) setError(apiErrorMessage(err, "No se pudieron armar tus quincenas."));
      }
    },
    [month, months, scopeParams.book, accountId],
  );

  useEffect(() => {
    let alive = true;
    void load(() => alive);
    return () => {
      alive = false;
    };
  }, [load, dataVersion]);

  const go = (m: string) => {
    setData(null);
    setOpen(null);
    setMonth(m);
  };

  const recurringById = useMemo(() => new Map((recurrings ?? []).map((r) => [r.id, r])), [recurrings]);
  const cur = data?.currency ?? "COP";
  const fm = (v: string | number) => formatMoneyIn(v, cur);
  const max = Math.max(1, ...(data?.columns ?? []).flatMap((c) => [n(c.income), n(c.expense)]));
  const row = open ? data?.rows.find((r) => r.key === open.row) : undefined;
  const cell = open && row ? row.cells[open.col] : null;
  const many = (data?.columns.length ?? 0) > 2;

  const confirmTarget = (e: FortnightEvent): ConfirmTarget | null => {
    if (!data || !confirmableEvent(e, data.today)) return null;
    const r = recurringById.get(refOf(e.ref)?.id ?? "");
    return r ? { recurring: r, dueDate: e.dueDate ?? e.date, date: e.overdue ? (e.dueDate ?? e.date) : e.date } : null;
  };

  return (
    <section className="ff-card ff-quin" aria-labelledby="ff-quin-title">
      <div className="ff-card__head">
        <h2 id="ff-quin-title" className="ff-section-title">
          {months === 1 ? capital(monthTitle(month)) : `${capital(monthTitle(month))} a ${monthTitle(shiftMonth(month, 2))}`}
        </h2>
        <span className="ff-actions">
          <Button size="small" icon={<LeftOutlined />} aria-label="Mes anterior" onClick={() => go(shiftMonth(month, -1))} />
          <Button size="small" onClick={() => go(todayKey().slice(0, 7))}>
            Hoy
          </Button>
          <Button size="small" icon={<RightOutlined />} aria-label="Mes siguiente" onClick={() => go(shiftMonth(month, 1))} />
        </span>
      </div>
      <Segmented
        aria-label="Cuántos meses ver"
        value={months}
        onChange={(v) => {
          setData(null);
          setOpen(null);
          setMonths(v as 1 | 3);
        }}
        options={[
          { value: 1, label: "Un mes" },
          { value: 3, label: "Tres meses" },
        ]}
      />
      {error && (
        <p className="ff-note ff-note--error">
          {error}{" "}
          <Button size="small" onClick={() => void load()}>
            Reintentar
          </Button>
        </p>
      )}
      {!data && !error && <Skeleton active paragraph={{ rows: 8 }} />}
      {data && (
        <>
          <div className="ff-quin__cards">
            {data.columns.map((c) => (
              <ColumnCard key={c.key} c={c} max={max} fm={fm} many={many} />
            ))}
          </div>

          <ul className="ff-quin__legend" aria-label="Qué significan los colores">
            <li>
              <i className="is-paid" aria-hidden="true">
                <CheckOutlined />
              </i>
              Ya pasó
            </li>
            <li>
              <i className="is-pending" aria-hidden="true" />
              Falta <FfHelp term="proyectado" />
            </li>
            <li>
              <i className="is-late" aria-hidden="true" />
              Le tocaba antes
            </li>
          </ul>

          {data.rows.length === 0 ? (
            <p className="ff-hint">No hay nada anotado ni programado en estas quincenas.</p>
          ) : (
            <div className="ff-quin__scroll" role="region" aria-label="Tus quincenas, cosa por cosa" tabIndex={0}>
              <table className={many ? "is-many" : undefined}>
                <caption className="ff-sr-only">Lo que entra y lo que pagas en cada quincena</caption>
                <thead>
                  <tr>
                    <th scope="col" className="ff-quin__name">
                      Concepto
                    </th>
                    {data.columns.map((c) => (
                      <th key={c.key} scope="col" className={c.current ? "is-current" : undefined}>
                        <strong>{fortnightDays(c)}</strong>
                        <small>{capital(monthTitle(c.key.slice(0, 7))).slice(0, 3)}</small>
                      </th>
                    ))}
                    <th scope="col" className="ff-quin__total">
                      Total
                    </th>
                  </tr>
                </thead>
                {GROUPS.map((g) => (
                  <GroupRows key={g} group={g} rows={data.rows.filter((r) => r.group === g)} cur={cur} columns={data.columns} onOpen={(r, col) => setOpen({ row: r, col })} />
                ))}
                <tfoot>
                  <FootRow label="Empiezas con" values={data.columns.map((c) => c.opening)} total={data.opening} cur={cur} />
                  <FootRow label="Entra" sign="+" values={data.columns.map((c) => c.income)} total={data.income} cur={cur} tone="in" />
                  <FootRow label="Pagas" sign="−" values={data.columns.map((c) => c.expense)} total={data.expense} cur={cur} />
                  <FootRow label="Te queda" values={data.columns.map((c) => c.closing)} total={data.closing} cur={cur} strong />
                </tfoot>
              </table>
            </div>
          )}
          <p className="ff-hint">
            Toca un valor para ver qué día es, confirmarlo o abrir la deuda. Lo que falta es un plan: no cambia tu saldo real hasta que lo confirmas o lo pagas.
          </p>
          {[...data.notes, ...(data.missingRates.length ? [`Falta la tasa de cambio de ${data.missingRates.join(" y ")}: esas cuentas no se suman. Agrégala en Cuentas.`] : [])].map((t) => (
            <p key={t} className="ff-note">
              {t}
            </p>
          ))}
        </>
      )}

      <Modal open={!!cell} onCancel={() => setOpen(null)} footer={null} title={row?.name} width={460}>
        {data && cell && open && (
          <CellDetail
            cell={cell}
            column={data.columns[open.col]}
            cur={cur}
            confirmTarget={confirmTarget}
            onConfirm={(t) => {
              setOpen(null);
              onConfirm(t);
            }}
          />
        )}
      </Modal>
    </section>
  );
}

/** Una quincena de un vistazo: lo que te queda, y dos barras con la misma escala (lo que entra y lo que pagas). */
function ColumnCard({ c, max, fm, many }: { c: FortnightColumn; max: number; fm: (v: string | number) => string; many: boolean }) {
  const left = n(c.closing);
  const low = n(c.lowest.balance);
  const paid = n(c.expenseDone);
  const got = n(c.incomeDone);
  return (
    <article className={`ff-quin__card${c.current ? " is-current" : ""}`} aria-label={fortnightTitle(c, many)}>
      <header>
        <h3>{fortnightTitle(c, many)}</h3>
        {c.current && <span className="ff-chip ff-chip--gold">Ahora</span>}
        {c.past && <span className="ff-chip">Ya pasó</span>}
      </header>
      <p className="ff-quin__left">
        <span>{c.past ? "Te quedó" : "Te queda"}</span>
        <strong className={left < 0 ? "ff-amount--out" : undefined}>{fm(c.closing)}</strong>
      </p>
      <Bar label={c.past ? "Entró" : "Entra"} value={c.income} done={got} max={max} fm={fm} tone="in" note={got > 0 && got < n(c.income) ? `Ya recibiste ${fm(got)}` : null} />
      <Bar
        label={c.past ? "Pagaste" : "Pagas"}
        value={c.expense}
        done={paid}
        max={max}
        fm={fm}
        tone="out"
        note={n(c.expense) <= 0 ? null : n(c.expensePending) <= 0 ? "Ya está todo pagado" : paid > 0 ? `Ya pagaste ${fm(paid)}, te faltan ${fm(c.expensePending)}` : "Falta todo por pagar"}
      />
      {low < 0 && !c.past ? (
        <p className="ff-quin__low is-red" role="status">
          El {fullDate(c.lowest.date)} quedas en {fm(low)}: no te alcanza.
        </p>
      ) : (
        <p className="ff-quin__low">{c.past ? "Empezaste" : "Empiezas"} con {fm(c.opening)}</p>
      )}
    </article>
  );
}

function Bar({ label, value, done, max, fm, tone, note }: { label: string; value: string; done: number; max: number; fm: (v: string | number) => string; tone: "in" | "out"; note: string | null }) {
  const total = n(value);
  return (
    <div className={`ff-quin__bar is-${tone}`}>
      <span className="ff-quin__barhead">
        <span>{label}</span>
        <b>{fm(value)}</b>
      </span>
      <span className="ff-quin__track" aria-hidden="true">
        <span style={{ width: `${barPercent(total, max)}%` }}>
          <i style={{ width: `${barPercent(done, total)}%` }} />
        </span>
      </span>
      {note && <small>{note}</small>}
    </div>
  );
}

function GroupRows({ group, rows, cur, columns, onOpen }: { group: FortnightGroup; rows: FortnightRow[]; cur: string; columns: FortnightColumn[]; onOpen: (row: string, col: number) => void }) {
  if (!rows.length) return null;
  return (
    <tbody>
      <tr className="ff-quin__group">
        <th scope="rowgroup" colSpan={columns.length + 2}>
          <span>{FORTNIGHT_GROUP_LABELS[group]}</span>
        </th>
      </tr>
      {rows.map((r) => (
        <tr key={r.key}>
          <th scope="row" className="ff-quin__name">
            <span>
              {r.icon ? <span aria-hidden="true">{r.icon} </span> : null}
              {r.name}
            </span>
          </th>
          {r.cells.map((c, i) => (
            <td key={columns[i].key} className={columns[i].current ? "is-current" : undefined}>
              {c && <CellButton cell={c} cur={cur} name={r.name} column={columns[i]} onClick={() => onOpen(r.key, i)} />}
            </td>
          ))}
          <td className="ff-quin__total">{cellText(n(r.total), cur)}</td>
        </tr>
      ))}
    </tbody>
  );
}

function CellButton({ cell, cur, name, column, onClick }: { cell: FortnightCell; cur: string; name: string; column: FortnightColumn; onClick: () => void }) {
  const waiting = cell.status === "UNCONFIRMED";
  const value = waiting ? cell.expected : cell.amount;
  const cls = cell.status === "PAID" ? "is-paid" : cell.overdue || waiting ? "is-late" : cell.status === "PARTIAL" ? "is-partial" : "is-pending";
  const status = cell.overdue && !waiting ? "le tocaba antes" : FORTNIGHT_STATUS_LABELS[cell.status].toLowerCase();
  return (
    <button type="button" className={`ff-quin__cell ${cls}`} onClick={onClick} aria-label={`${name}, ${fortnightTitle(column, true)}: ${formatMoneyIn(value, cur)}, ${status}`}>
      {cell.status === "PAID" && <CheckOutlined aria-hidden="true" />}
      <span>{cellText(n(value), cur)}</span>
    </button>
  );
}

function FootRow({ label, sign, values, total, cur, tone, strong }: { label: string; sign?: string; values: string[]; total: string; cur: string; tone?: "in"; strong?: boolean }) {
  const cls = (v: string) => (n(v) < 0 ? "ff-amount--out" : tone === "in" ? "ff-amount--in" : undefined);
  const text = (v: string) => `${sign && n(v) !== 0 ? sign : ""}${cellText(n(v), cur)}`;
  return (
    <tr className={strong ? "is-strong" : undefined}>
      <th scope="row" className="ff-quin__name">
        {label}
      </th>
      {values.map((v, i) => (
        <td key={i} className={cls(v)}>
          {text(v)}
        </td>
      ))}
      <td className={`ff-quin__total ${cls(total) ?? ""}`}>{text(total)}</td>
    </tr>
  );
}

function CellDetail({
  cell,
  column,
  cur,
  confirmTarget,
  onConfirm,
}: {
  cell: FortnightCell;
  column: FortnightColumn;
  cur: string;
  confirmTarget: (e: FortnightEvent) => ConfirmTarget | null;
  onConfirm: (t: ConfirmTarget) => void;
}) {
  return (
    <div className="ff-quin__detail">
      <p className="ff-hint">{fortnightTitle(column, true)}</p>
      <ul className="ff-calday__list">
        {cell.events.map((e, i) => {
          const target = confirmTarget(e);
          const ref = refOf(e.ref);
          const amount = n(e.amount);
          return (
            <li key={`${e.ref ?? e.label}-${i}`} className="ff-calday__item ff-quin__event">
              <span className="ff-calday__main">
                <span className="ff-calday__label">{e.label}</span>
                <span className="ff-tags">
                  <span className="ff-chip">{fullDate(e.date)}</span>
                  {e.projected ? <span className="ff-chip">Falta</span> : <span className="ff-chip ff-chip--ok">Ya pasó</span>}
                  {e.estimated && <span className="ff-chip ff-chip--gold">Estimado</span>}
                  {e.overdue && <span className="ff-chip ff-chip--late">Le tocaba el {fullDate(e.dueDate ?? e.date)}</span>}
                </span>
              </span>
              <span className="ff-calday__end">
                {e.expected && amount === 0 ? (
                  <span className="ff-hint">Esperabas {formatMoneyIn(e.expected, cur)}: no suma hasta que confirmes</span>
                ) : (
                  <b className={amount > 0 ? "ff-amount--in" : "ff-amount--out"}>{formatMoneyInSigned(amount, cur)}</b>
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
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
