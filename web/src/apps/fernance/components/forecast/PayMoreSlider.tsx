import { Slider } from "antd";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchDebtPath } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { pathMessage } from "../../forecast";
import { formatMoney, formatMoneyShort, fullDate, monthYear } from "../../money";
import type { DebtPath } from "../../types";

const BASE = "/app/fernance";

/**
 * «¿Qué pasa si aumentas tus pagos mensuales?»: la API ya calculó cada punto (avalancha encima de tus planes), así el
 * deslizador responde al instante. Es una simulación: no cambia nada.
 */
/**
 * En Planear va bajo «Tus planes» y sobre las estrategias (`inPlanner`): sin el enlace a las estrategias ni los avisos
 * de tus planes, que ya salen arriba.
 */
export function PayMoreSlider({ inPlanner = false }: { inPlanner?: boolean }) {
  const { dataVersion } = useFinanceContext();
  const [data, setData] = useState<DebtPath | null>(null);
  const [i, setI] = useState(0);

  useEffect(() => {
    let alive = true;
    fetchDebtPath()
      .then((d) => {
        if (!alive) return;
        setData(d);
        setI((cur) => Math.min(cur, Math.max(0, d.points.length - 1)));
      })
      .catch(() => {
        if (alive) setData(null);
      });
    return () => {
      alive = false;
    };
  }, [dataVersion]);

  if (!data || data.points.length < 2) return null;
  const points = data.points;
  const p = points[Math.min(i, points.length - 1)];
  const base = points[0];
  const max = points.length - 1;

  return (
    <section className="ff-card ff-paymore" aria-labelledby="ff-paymore-title">
      <h3 id="ff-paymore-title" className="ff-section-title">
        ¿Qué pasa si aumentas tus pagos mensuales?
      </h3>
      <div className="ff-paymore__slider">
        <Slider
          min={0}
          max={max}
          step={1}
          value={i}
          onChange={(v) => setI(v)}
          marks={{
            // Los extremos no se salen de la tarjeta: el primero arranca en su punto y el último termina en el suyo.
            0: { label: "$ 0", style: { transform: "translateX(0)" } },
            [max]: { label: formatMoneyShort(Number(points[max].extra)), style: { transform: "translateX(-100%)" } },
          }}
          tooltip={{ formatter: (v) => `+${formatMoney(points[v ?? 0].extra)} al mes` }}
          ariaLabelForHandle="Cuánto más pagar al mes"
          ariaValueTextFormatterForHandle={(v) => `${formatMoney(points[v ?? 0].extra)} más al mes`}
        />
      </div>
      <div aria-live="polite" className="ff-paymore__out">
        <p className="ff-paymore__lead">
          {Number(p.extra) > 0 && (
            <>
              Pagando <b>{formatMoney(p.extra)}</b> más al mes:{" "}
            </>
          )}
          {pathMessage(p, (v) => formatMoney(v))}
        </p>
        <dl className="ff-path ff-path--light">
          <div>
            <dt>Sin deudas el</dt>
            <dd>
              {p.debtFreeDate ? fullDate(p.debtFreeDate) : "Pendiente"}
              {Number(p.extra) > 0 && base.debtFreeDate && p.debtFreeDate && p.debtFreeDate !== base.debtFreeDate ? (
                <small> (hoy: {monthYear(base.debtFreeDate)})</small>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>Sin tarjetas el</dt>
            <dd>{p.cardsFreeDate ? fullDate(p.cardsFreeDate) : "—"}</dd>
          </div>
          {p.firstFreed && (
            <div>
              <dt>Primera en terminar</dt>
              <dd>
                {p.firstFreed.name} · {monthYear(p.firstFreed.date)} ·{" "}
                {p.firstFreed.oneTime ? "pago único" : `+${formatMoney(p.firstFreed.monthly)}/mes libres`}
              </dd>
            </div>
          )}
          <div>
            <dt>Intereses que pagarías</dt>
            <dd>{formatMoney(p.totalInterest)} (estimado)</dd>
          </div>
        </dl>
      </div>
      <p className="ff-hint">
        Simulación: la plata de más va primero a la deuda con la tasa más alta (avalancha), encima de tus planes. No cambia nada
        {!inPlanner ? (
          <>
            ; <Link to={`${BASE}/plan?tab=planes`}>compara las estrategias</Link>.
          </>
        ) : (
          "."
        )}
      </p>
      {[...(inPlanner ? [] : data.planNotes), ...data.notes].map((t) => (
        <p key={t} className="ff-note">
          {t}
        </p>
      ))}
    </section>
  );
}
