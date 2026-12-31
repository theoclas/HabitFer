import { LeftOutlined, RightOutlined } from "@ant-design/icons";
import { Button, Drawer, Skeleton } from "antd";
import { useEffect, useState } from "react";
import { useIsMobile } from "../../../../hooks/useIsMobile";
import { apiErrorMessage } from "../../../habitfer/format";
import { fetchCommitment } from "../../api";
import { formatMoney, formatMoneyIn, fullDate, monthLong, shiftMonthKey } from "../../money";
import type { CommitmentFrequency, CommitmentLine, MonthlyCommitment } from "../../types";
import { FfHelp } from "../FfHelp";

const FREQUENCY: Record<CommitmentFrequency, string> = {
  MONTHLY: "Mensual",
  VARIABLE: "Variable",
  ONE_TIME: "Pago único",
  LAST: "Último pago",
  OPTIONAL: "Opcional",
};

/** Hasta cuántos meses adelante se puede mirar (cinco años). */
const MAX_AHEAD = 60;

const amount = (v: string) => Number(v);
const capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * «¿De dónde sale?»: el compromiso de un mes con tus deudas. Por deuda: el mínimo que piden sus cuotas, lo que
 * planeas pagar, lo adicional y la frecuencia, y de qué cuotas y pagos de la proyección sale cada valor. Todo lo
 * calcula la API (GET /credits/commitment): aquí solo se muestra.
 */
export function CommitmentSheet({ open, firstMonth, onClose }: { open: boolean; firstMonth: string; onClose: () => void }) {
  const isMobile = useIsMobile();
  return (
    <Drawer
      title="Tu compromiso del mes"
      open={open}
      onClose={onClose}
      placement={isMobile ? "bottom" : "right"}
      size={isMobile ? "92dvh" : 720}
      rootClassName="ff-drawer"
      destroyOnHidden
      styles={{ wrapper: isMobile ? { maxWidth: "100vw" } : undefined }}
    >
      {open && <Body firstMonth={firstMonth} isMobile={isMobile} />}
    </Drawer>
  );
}

function Body({ firstMonth, isMobile }: { firstMonth: string; isMobile: boolean }) {
  const [month, setMonth] = useState(firstMonth);
  const [data, setData] = useState<MonthlyCommitment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const last = shiftMonthKey(firstMonth, MAX_AHEAD);

  useEffect(() => {
    let alive = true;
    setError(null);
    fetchCommitment(month)
      .then((d) => alive && setData(d))
      .catch((err: unknown) => alive && setError(apiErrorMessage(err, "No se pudo calcular el compromiso de ese mes.")));
    return () => {
      alive = false;
    };
  }, [month, attempt]);

  const shown = data && data.month === month ? data : null;

  return (
    <div className="ff-commit">
      <div className="ff-commit__nav" role="group" aria-label="Escoger el mes">
        <Button icon={<LeftOutlined />} aria-label="Mes anterior" disabled={month <= firstMonth} onClick={() => setMonth(shiftMonthKey(month, -1))} />
        <h3 className="ff-commit__month" aria-live="polite">
          {capitalize(monthLong(month))}
        </h3>
        <Button icon={<RightOutlined />} aria-label="Mes siguiente" disabled={month >= last} onClick={() => setMonth(shiftMonthKey(month, 1))} />
      </div>

      {error && (
        <div className="ff-note ff-note--error" role="alert">
          {error}{" "}
          <Button size="small" onClick={() => setAttempt((n) => n + 1)}>
            Reintentar
          </Button>
        </div>
      )}
      {!shown && !error && <Skeleton active paragraph={{ rows: 6 }} />}
      {shown && <Content data={shown} isMobile={isMobile} />}
    </div>
  );
}

function Content({ data, isMobile }: { data: MonthlyCommitment; isMobile: boolean }) {
  const t = data.totals;
  const lines = data.lines;
  const current = data.today.slice(0, 7) === data.month;
  if (!lines.length)
    return <p className="ff-hint">{current ? "Este mes no vence ninguna cuota de tus deudas." : "Ese mes no vence ninguna cuota de tus deudas."}</p>;

  const optional = [
    { label: "Ya pagado", value: amount(t.alreadyPaid) },
    { label: "Falta pagar", value: amount(t.pending) },
    { label: "Vencido de antes", value: amount(t.overdue) },
    { label: "Abonos únicos", value: amount(t.oneTime) },
    { label: "Pagos únicos", value: amount(t.singlePayments) },
  ].filter((x) => x.value > 0);

  return (
    <>
      <dl className="ff-sums ff-commit__sums">
        <div>
          <dt className="ff-help-label">
            Mínimo <FfHelp term="compromiso" />
          </dt>
          <dd>{formatMoney(t.minimum)}</dd>
        </div>
        <div>
          <dt>Planeado</dt>
          <dd>{formatMoney(t.planned)}</dd>
        </div>
        <div>
          <dt>Adicional</dt>
          <dd>{formatMoney(t.additional)}</dd>
        </div>
        {optional.map((x) => (
          <div key={x.label}>
            <dt>{x.label}</dt>
            <dd>{formatMoney(x.value)}</dd>
          </div>
        ))}
        <div className="ff-sums__total">
          <dt>Cada mes, sin pagos únicos</dt>
          <dd>{formatMoney(t.recurring)}</dd>
        </div>
      </dl>
      {amount(t.shortfall) > 0 && (
        <p className="ff-note ff-note--warning">
          Lo que planeas no alcanza para lo que piden las cuotas: faltan {formatMoney(t.shortfall)}. El banco cobra la cuota completa, así que se cuenta completa.
        </p>
      )}
      <p className="ff-hint">
        Los totales van en pesos y con tu parte de cada deuda
        {data.converted ? "; lo de otra moneda, con la tasa de referencia (estimado)" : ""}. Cada deuda, en su moneda y completa.
      </p>
      {data.withoutRate.length > 0 && (
        <p className="ff-note ff-note--info">
          Sin sumar porque falta su tasa de cambio: {data.withoutRate.map((n) => `«${n}»`).join(", ")}.
        </p>
      )}

      {isMobile ? (
        <div className="ff-commit__cards">
          {lines.map((l) => (
            <details key={l.key} className="ff-commit__card">
              <summary>
                <span className="ff-commit__name">{l.name}</span>
                <span className="ff-chip">{FREQUENCY[l.frequency]}</span>
                <dl className="ff-commit__kv">
                  <div>
                    <dt>Mínimo</dt>
                    <dd>{formatMoneyIn(l.minimum, l.currency)}</dd>
                  </div>
                  <div>
                    <dt>Planificado</dt>
                    <dd>{formatMoneyIn(l.planned, l.currency)}</dd>
                  </div>
                  <div>
                    <dt>Adicional</dt>
                    <dd>{formatMoneyIn(l.additional, l.currency)}</dd>
                  </div>
                </dl>
                <span className="ff-commit__more">De dónde sale</span>
              </summary>
              <LineDetail l={l} />
            </details>
          ))}
        </div>
      ) : (
        <LinesTable lines={lines} />
      )}
      {data.notes.length > 0 && (
        <ul className="ff-commit__notes">
          {data.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </>
  );
}

function LinesTable({ lines }: { lines: CommitmentLine[] }) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  return (
    <table className="ff-commit__table">
      <caption className="ff-sr-only">Cada deuda: mínimo, planificado, adicional y frecuencia</caption>
      <thead>
        <tr>
          <th scope="col">Obligación</th>
          <th scope="col">Mínimo</th>
          <th scope="col">Planificado</th>
          <th scope="col">Adicional</th>
          <th scope="col">Frecuencia</th>
        </tr>
      </thead>
      {lines.map((l) => {
        const isOpen = openKey === l.key;
        return (
          <tbody key={l.key}>
            <tr className={amount(l.shortfall) > 0 ? "is-short" : undefined}>
              <th scope="row">
                <button
                  type="button"
                  className="ff-commit__toggle"
                  aria-expanded={isOpen}
                  aria-controls={isOpen ? `ff-commit-${l.key}` : undefined}
                  onClick={() => setOpenKey(isOpen ? null : l.key)}
                >
                  <RightOutlined aria-hidden="true" className={`ff-commit__caret${isOpen ? " is-open" : ""}`} />
                  <span>{l.name}</span>
                </button>
                {amount(l.share) !== 1 && <span className="ff-hint"> · tu parte {Math.round(amount(l.share) * 100)} %</span>}
              </th>
              <td>{formatMoneyIn(l.minimum, l.currency)}</td>
              <td>{formatMoneyIn(l.planned, l.currency)}</td>
              <td>{formatMoneyIn(l.additional, l.currency)}</td>
              <td>{FREQUENCY[l.frequency]}</td>
            </tr>
            {isOpen && (
              <tr className="ff-commit__detail" id={`ff-commit-${l.key}`}>
                <td colSpan={5}>
                  <LineDetail l={l} />
                </td>
              </tr>
            )}
          </tbody>
        );
      })}
    </table>
  );
}

/** De dónde sale cada valor de una deuda: sus cuotas del mes y los pagos de la proyección de ese mes. */
function LineDetail({ l }: { l: CommitmentLine }) {
  const fm = (v: string) => formatMoneyIn(v, l.currency);
  const facts: string[] = [];
  if (amount(l.alreadyPaid) > 0) facts.push(l.frequency === "OPTIONAL" ? `Ya abonaste ${fm(l.alreadyPaid)} este mes.` : `Ya pagaste ${fm(l.alreadyPaid)} de las cuotas de este mes.`);
  if (l.frequency === "OPTIONAL") facts.push("No tiene fecha fija: lo que ves es el pago que sugeriste, no una obligación.");
  if (amount(l.overdue) > 0) facts.push(`Hay ${fm(l.overdue)} vencidos de meses anteriores: se suman a lo de este mes.`);
  if (amount(l.oneTime) > 0) facts.push(`Incluye un abono único de ${fm(l.oneTime)} (va aparte del adicional).`);
  if (amount(l.share) !== 1) facts.push(`En los totales cuenta tu parte: ${Math.round(amount(l.share) * 100)} %.`);
  if (!l.counted) facts.push("No se suma en los totales: falta su tasa de cambio.");
  return (
    <div className="ff-commit__from">
      {amount(l.shortfall) > 0 && (
        <p className="ff-note ff-note--warning">
          Tu pago planeado no alcanza: faltan {fm(l.shortfall)}. El banco cobra la cuota completa.
        </p>
      )}
      {facts.length > 0 && (
        <ul className="ff-commit__facts">
          {facts.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}
      {l.installments.length > 0 && (
        <>
          <h4 className="ff-commit__subtitle">Cuotas de este mes</h4>
          <ul className="ff-commit__list">
            {l.installments.map((i) => (
              <li key={`${i.seq ?? "x"}-${i.dueDate}`}>
                {i.seq ? `Cuota ${i.seq}` : "Cuota"} · {fullDate(i.dueDate)} · <b>{fm(i.amount)}</b>
                {amount(i.covered) > 0 ? ` · pagado ${fm(i.covered)}` : ""}
              </li>
            ))}
          </ul>
        </>
      )}
      {l.payments.length > 0 && (
        <>
          <h4 className="ff-commit__subtitle">Pagos de la proyección</h4>
          <ul className="ff-commit__list">
            {l.payments.map((p) => (
              <li key={p.date}>
                {fullDate(p.date)}: {l.frequency !== "OPTIONAL" && <>pide <b>{fm(p.required)}</b> · </>}planeado {fm(p.planned)} · se paga <b>{fm(p.payment)}</b>
                {amount(p.oneTime) > 0 ? ` · abono único ${fm(p.oneTime)}` : ""}
                {p.notes.length > 0 && <span className="ff-hint"> ({p.notes.join(" · ")})</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {!l.installments.length && !l.payments.length && <p className="ff-hint">Ese mes esta deuda no tiene cuotas ni pagos.</p>}
    </div>
  );
}
