import { IMPLIED_RATE_TEXT, missingText } from "../../credit-form";
import { useMoneyFormat } from "../../context/CurrencyContext";
import { fullDate, shortDate, toAmount } from "../../money";
import type { DebtCheck, EngineMessage, ScheduleRow, SolveResponse } from "../../types";
import { FfHelp } from "../FfHelp";

const SOLVED_TEXT: Record<string, string> = {
  INSTALLMENT: "Calculé la cuota",
  PERIODS: "Calculé el número de cuotas",
  PRINCIPAL: "Calculé el capital",
  RATE: "Calculé la tasa",
};

/** Un aviso del motor con su tono (error, cuidado o dato). */
export function EngineNote({ m }: { m: EngineMessage }) {
  const tone = m.level === "error" ? "ff-note--error" : m.level === "warning" ? "ff-note--warning" : "ff-note--info";
  return (
    <p className={`ff-note ${tone}`} role={m.level === "error" ? "alert" : undefined}>
      {m.text}
    </p>
  );
}

/** La lista de supuestos: siempre a la vista (la especificación pide no esconderlos). */
export function Assumptions({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="ff-assume">
      <h4 className="ff-assume__title">Supuestos</h4>
      <ul>
        {items.map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ul>
    </div>
  );
}

/** Las columnas de una cuota, con su color de referencia en el encabezado (el número va en tinta normal). */
export function PartHead({ part, children }: { part: "capital" | "interest" | "insurance" | "late"; children: string }) {
  return (
    <span className="ff-parthead">
      <i className={`ff-swatch ff-swatch--${part}`} aria-hidden="true" />
      {children}
    </span>
  );
}

function chargesOf(r: ScheduleRow): number {
  return (toAmount(r.insurance) ?? 0) + (toAmount(r.fees) ?? 0);
}

/** Las primeras cuotas y la última, para ver la forma de la tabla sin abrirla entera. */
export function MiniSchedule({ rows, total }: { rows: ScheduleRow[]; total: number }) {
  const list = rows.filter((r) => r.kind === "INSTALLMENT");
  if (!list.length) return null;
  const withCharges = list.some((r) => chargesOf(r) > 0);
  return (
    <div className="ff-mini" role="region" aria-label="Primeras cuotas y la última">
      <table className="ff-mini__table">
        <thead>
          <tr>
            <th scope="col">N.º</th>
            <th scope="col">Fecha</th>
            <th scope="col" className="is-num">
              Cuota
            </th>
            <th scope="col" className="is-num ff-mini__part">
              <PartHead part="capital">Capital</PartHead>
            </th>
            <th scope="col" className="is-num ff-mini__part">
              <PartHead part="interest">Intereses</PartHead>
            </th>
            {withCharges && (
              <th scope="col" className="is-num ff-mini__part">
                <PartHead part="insurance">Seguros</PartHead>
              </th>
            )}
            <th scope="col" className="is-num">
              Saldo
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((r, k) => (
            <MiniRow key={`${r.seq}-${r.date}`} r={r} gap={k === list.length - 1 && total > list.length} withCharges={withCharges} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MiniRow({ r, gap, withCharges }: { r: ScheduleRow; gap: boolean; withCharges: boolean }) {
  const formatMoney = useMoneyFormat();
  return (
    <>
      {gap && (
        <tr className="ff-mini__gap" aria-hidden="true">
          <td colSpan={withCharges ? 7 : 6}>⋯</td>
        </tr>
      )}
      <tr>
        <td>{r.seq}</td>
        <td className="ff-nowrap">{shortDate(r.date)}</td>
        <td className="is-num">{formatMoney(r.payment)}</td>
        <td className="is-num ff-mini__part">{formatMoney(r.principal)}</td>
        <td className="is-num ff-mini__part">{formatMoney(r.interest)}</td>
        {withCharges && <td className="is-num ff-mini__part">{formatMoney(chargesOf(r))}</td>}
        <td className="is-num">{formatMoney(r.closingBalance)}</td>
      </tr>
    </>
  );
}

export function DebtCheckNote({ debt }: { debt: DebtCheck | null }) {
  if (!debt?.message) return null;
  return <EngineNote m={debt.message} />;
}

type Props = {
  result: SolveResponse | null;
  loading: boolean;
  error: string | null;
  /** Para un crédito nuevo, el texto cuando aún no hay nada escrito. */
  emptyText?: string;
};

/** Lo que el motor resolvió con lo que sabes: la cuota o lo que faltaba, la tasa, los totales y los supuestos. */
export function SolvePreview({ result, loading, error, emptyText }: Props) {
  const formatMoney = useMoneyFormat();
  if (error) {
    return (
      <div className="ff-solve" aria-busy={loading}>
        <p className="ff-note ff-note--error" role="alert">
          {error}
        </p>
      </div>
    );
  }
  if (!result) {
    return (
      <div className="ff-solve" aria-busy={loading}>
        <p className="ff-hint">{loading ? "Calculando…" : (emptyText ?? "Escribe lo que sabes y aquí verás la cuota, el plazo y los intereses.")}</p>
      </div>
    );
  }
  const v = result.values;
  const s = result.schedule?.summary ?? null;
  const ok = result.status === "OK" && s;
  const charges = s ? (toAmount(s.totalInsurance) ?? 0) + (toAmount(s.totalFees) ?? 0) : 0;
  const installment = v.installment ?? v.typicalPayment;
  const lastDiffers = v.lastPayment && installment && toAmount(v.lastPayment) !== toAmount(installment);

  return (
    <div className={`ff-solve${loading ? " is-loading" : ""}`} aria-busy={loading} aria-live="polite">
      {result.status === "MISSING" && (
        <p className="ff-note ff-note--info">{result.messages[0]?.text ?? missingText(result.missing)}</p>
      )}
      {result.status === "INCONSISTENT" && <p className="ff-note ff-note--warning">Los datos no cuadran entre sí. Revisa lo que se marca abajo.</p>}

      {ok && (
        <>
          <div className="ff-solve__hero">
            <div>
              <span className="ff-solve__label">{s.levelInstallment ? "Cuota" : "Cuota típica"}</span>
              <strong className="ff-solve__big">{formatMoney(installment)}</strong>
              {result.solvedFor && SOLVED_TEXT[result.solvedFor] && <span className="ff-chip ff-chip--gold">{SOLVED_TEXT[result.solvedFor]}</span>}
            </div>
            <dl className="ff-kv ff-solve__kv">
              <div>
                <dt>Cuotas</dt>
                <dd>{s.periods}</dd>
              </div>
              {s.endDate && (
                <div>
                  <dt>Última cuota</dt>
                  <dd>{fullDate(s.endDate)}</dd>
                </div>
              )}
              <div>
                <dt>Tasa</dt>
                <dd>{v.noInterest ? "Sin intereses" : v.rate ? `${v.rate.labels.ea} · ${v.rate.labels.emPrecise}` : "—"}</dd>
              </div>
            </dl>
          </div>
          {lastDiffers && <p className="ff-hint">La última cuota es de {formatMoney(v.lastPayment)}.</p>}
          {result.rateSource === "IMPLIED" && (
            <p className="ff-note ff-note--info">
              <span className="ff-chip ff-chip--gold">Tasa estimada</span> {IMPLIED_RATE_TEXT}. <FfHelp term="implied" />
            </p>
          )}
          {result.rateSource === "USER_ESTIMATE" && (
            <p className="ff-note ff-note--info">
              <span className="ff-chip ff-chip--gold">Tasa estimada por ti</span> Los resultados son una simulación, no las condiciones del contrato.
            </p>
          )}
          <dl className="ff-sums">
            <div>
              <dt>
                <span className="ff-parthead">
                  <i className="ff-swatch ff-swatch--capital" aria-hidden="true" />
                  Capital
                </span>
              </dt>
              <dd>{formatMoney(s.totalPrincipal)}</dd>
            </div>
            <div>
              <dt>
                <span className="ff-parthead">
                  <i className="ff-swatch ff-swatch--interest" aria-hidden="true" />
                  Intereses
                </span>
              </dt>
              <dd>{formatMoney(s.totalInterest)}</dd>
            </div>
            {charges > 0 && (
              <div>
                <dt>
                  <span className="ff-parthead">
                    <i className="ff-swatch ff-swatch--insurance" aria-hidden="true" />
                    Seguros y cargos
                  </span>
                </dt>
                <dd>{formatMoney(charges)}</dd>
              </div>
            )}
            <div className="ff-sums__total">
              <dt>Total a pagar</dt>
              <dd>{formatMoney(s.totalPaid)}</dd>
            </div>
            <div>
              <dt className="ff-help-label">
                Costo del crédito <FfHelp term="costoTotal" />
              </dt>
              <dd>{formatMoney(s.totalCost)}</dd>
            </div>
          </dl>
          {result.schedule && <MiniSchedule rows={result.schedule.rows} total={result.schedule.rowsTotal} />}
        </>
      )}

      <DebtCheckNote debt={result.debt} />
      {[...result.notices, ...result.messages.filter((m) => !(result.status === "MISSING" && m === result.messages[0]))]
        .filter((m) => m.code !== "IMPLIED_RATE")
        .map((m, k) => (
          <EngineNote key={`${m.code}-${k}`} m={m} />
        ))}
      {result.alternatives.length > 0 && (
        <div className="ff-assume">
          <h4 className="ff-assume__title">Opciones</h4>
          <ul>
            {result.alternatives.map((a) => (
              <li key={a.label}>
                <strong>{a.label}:</strong> {a.text}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Assumptions items={result.assumptions} />
    </div>
  );
}
