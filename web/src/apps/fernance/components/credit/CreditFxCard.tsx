import { SwapOutlined, UndoOutlined } from "@ant-design/icons";
import { App, Button, Skeleton } from "antd";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiErrorMessage } from "../../../habitfer/format";
import { fetchCreditFx, undoCreditCurrency } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { CURRENCY_WORDS, formatMoneyIn, formatMoneyInSigned, fullDate, shortDate, toAmount, unitWord } from "../../money";
import type { Credit, CreditFx } from "../../types";
import { UpdateDollarButton } from "../DollarRate";
import { FfHelp } from "../FfHelp";

const BASE = "/app/fernance";

type Props = {
  credit: Credit;
  /** Abre «Editar», donde se escribe la tasa con que se anotó la deuda. */
  onEdit: () => void;
  /** Se deshizo el paso a otra moneda: devuelve el crédito de antes. */
  onUndone: (previous: Credit) => void;
};

/**
 * Un crédito en otra moneda visto en pesos: cuánto es hoy, cuánto era cuando se anotó y la diferencia en cambio, aparte
 * de intereses y capital, con las tasas usadas en cada pago. En un crédito en pesos sin pagos desde otra moneda no sale.
 */
export function CreditFxCard({ credit, onEdit, onUndone }: Props) {
  const { accounts, dataVersion } = useFinanceContext();
  const { message, modal } = App.useApp();
  const [data, setData] = useState<CreditFx | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const foreign = credit.currency !== "COP";
  // Sin la tasa de interés no se sabe qué parte es capital y qué parte costo: no se dice.
  const split = Boolean(credit.terms);
  const needed = foreign || accounts.some((a) => a.currency !== "COP");

  useEffect(() => {
    if (!needed) return undefined;
    let alive = true;
    setError(null);
    fetchCreditFx(credit.id)
      .then((d) => alive && setData(d))
      .catch((err: unknown) => alive && setError(apiErrorMessage(err, "No se pudo calcular el equivalente en pesos.")));
    return () => {
      alive = false;
    };
  }, [credit, needed, dataVersion]);

  if (!needed || (!foreign && !error && !data?.history.length)) return null;

  const undo = () =>
    modal.confirm({
      title: "¿Volver al crédito de antes?",
      content: "El crédito de antes vuelve a quedar activo, como estaba, y este se quita. Solo se puede mientras no tenga pagos.",
      okText: "Volver al de antes",
      cancelText: "Dejar así",
      onOk: async () => {
        setBusy(true);
        try {
          const previous = await undoCreditCurrency(credit.id);
          message.success("Listo: volviste al crédito de antes");
          onUndone(previous);
        } catch (err) {
          message.error(apiErrorMessage(err, "No se pudo deshacer"));
        } finally {
          setBusy(false);
        }
      },
    });

  const fm = (v: string | number | null) => formatMoneyIn(v, credit.currency);
  const unit = unitWord(credit.currency);
  const p = data?.position ?? null;
  const unrealized = toAmount(p?.unrealized);
  const realized = toAmount(p?.realized);
  const costs = toAmount(p?.costsBase);

  return (
    <section className="ff-card" aria-labelledby="ff-fx-title">
      <div className="ff-card__head">
        <h2 id="ff-fx-title" className="ff-section-title">
          {foreign ? "Tu deuda en pesos" : "Pagos desde otra moneda"}
        </h2>
        {foreign && (
          <span className="ff-actions">
            <span className="ff-chip">Está en {CURRENCY_WORDS[credit.currency] ?? credit.currency}</span>
            {credit.currency === "USD" && <UpdateDollarButton />}
          </span>
        )}
      </div>
      {error ? (
        <p className="ff-note ff-note--error" role="alert">
          {error}
        </p>
      ) : !data ? (
        <Skeleton active paragraph={{ rows: 3 }} />
      ) : (
        <>
          {foreign && (
            <p className="ff-hint">
              Debes {CURRENCY_WORDS[credit.currency]}: si la tasa cambia, lo que debes es lo mismo y solo cambia su valor en pesos. Nunca se suman los dos.
            </p>
          )}
          {p && (
            <dl className="ff-kv">
              <div>
                <dt>{split ? "Falta de capital" : "Falta por pagar"}</dt>
                <dd>{fm(p.outstanding)}</dd>
              </div>
              <div>
                <dt className="ff-help-label">
                  Hoy en pesos <FfHelp term="trm" />
                </dt>
                <dd>{p.outstandingBase === null ? "Falta la tasa" : formatMoneyIn(p.outstandingBase)}</dd>
                {data.reference && (
                  <span className="ff-kv__sub">
                    Estimado: {formatMoneyIn(data.reference.rate)} por {unit}, del {shortDate(data.reference.date)}
                  </span>
                )}
              </div>
              <div>
                <dt>Cuando la anotaste</dt>
                <dd>{p.outstandingAtStart === null ? "Falta la tasa" : formatMoneyIn(p.outstandingAtStart)}</dd>
                {data.base && (
                  <span className="ff-kv__sub">
                    {formatMoneyIn(data.base.rate)} por {unit}
                    {data.base.date ? `, del ${shortDate(data.base.date)}` : ""}
                  </span>
                )}
              </div>
              {unrealized !== null && (
                <div>
                  <dt className="ff-help-label">
                    Diferencia en cambio <FfHelp term="diferenciaCambio" />
                  </dt>
                  <dd>{formatMoneyInSigned(unrealized)}</dd>
                  <span className="ff-kv__sub">Estimado, de lo que falta. {unrealized > 0 ? "Hoy te cuesta más." : unrealized < 0 ? "Hoy te cuesta menos." : ""}</span>
                </div>
              )}
            </dl>
          )}
          {foreign && !data.reference && (
            <p className="ff-note ff-note--warning">
              No hay tasa de cambio guardada. {credit.currency === "USD" ? "Toca «Actualizar dólar» o escríbela en" : "Escríbela en"} <Link to={`${BASE}/accounts`}>Cuentas › Dólares y euros</Link>.
            </p>
          )}
          {foreign && !data.base && (
            <div className="ff-note ff-note--info ff-fxnote">
              <p>Falta la tasa con que anotaste la deuda: sin ella no se sabe la diferencia en cambio.</p>
              <Button size="small" onClick={onEdit}>
                Escribir la tasa
              </Button>
            </div>
          )}

          {data.history.length > 0 && (
            <>
              {p && p.paidBase !== null && (
                <ul className="ff-pay__parts" aria-label="Lo que has pagado, en pesos">
                  <li>
                    <span>Has pagado {fm(p.paid)}</span>
                    <b>{formatMoneyIn(p.paidBase)}</b>
                  </li>
                  {p.principalBase !== null && (
                    <li>
                      <span>
                        {split && <i className="ff-swatch ff-swatch--capital" aria-hidden="true" />} {split ? `A capital (${fm(p.principal)}), a la tasa` : "Eso mismo, a la tasa"} de cuando la anotaste
                      </span>
                      <b>{formatMoneyIn(p.principalBase)}</b>
                    </li>
                  )}
                  {split && costs !== null && (
                    <li>
                      <span>
                        <i className="ff-swatch ff-swatch--interest" aria-hidden="true" /> Intereses, seguros y cargos
                      </span>
                      <b>{formatMoneyIn(costs)}</b>
                    </li>
                  )}
                  {realized !== null && (
                    <li>
                      <span>Diferencia en cambio de lo pagado</span>
                      <b>{formatMoneyInSigned(realized)}</b>
                    </li>
                  )}
                </ul>
              )}
              {p?.averageRate && (
                <p className="ff-hint">
                  En promedio pagaste a {formatMoneyIn(p.averageRate)} por {unit}.{p.withoutRate > 0 ? ` ${p.withoutRate === 1 ? "1 pago no tiene" : `${p.withoutRate} pagos no tienen`} tasa y no se cuentan en pesos.` : ""}
                </p>
              )}
              <details className="ff-replaced">
                <summary>Tasas usadas en cada pago ({data.history.length})</summary>
                <ul className="ff-fxhist">
                  {data.history.map((h) => (
                    <li key={h.id}>
                      <strong>{fullDate(h.date)}</strong> · {formatMoneyIn(h.creditAmount, h.creditCurrency)}
                      {h.rate !== null ? (
                        <>
                          {" "}
                          a {formatMoneyIn(h.rate)} por {unitWord(h.creditCurrency !== "COP" ? h.creditCurrency : h.accountCurrency)}
                          {h.real ? "" : ` (la de referencia${h.rateDate ? ` del ${shortDate(h.rateDate)}` : ""}, estimada)`}
                        </>
                      ) : (
                        " · sin tasa"
                      )}{" "}
                      · salieron {formatMoneyIn(h.accountAmount, h.accountCurrency)} de {h.accountName}
                      {h.diff ? ` · diferencia en cambio ${formatMoneyInSigned(h.diff)}` : ""}
                    </li>
                  ))}
                </ul>
                <p className="ff-hint">Cada pago guarda su tasa: aunque la TRM cambie después, lo ya pagado no cambia.</p>
              </details>
            </>
          )}
          {data.replaces && (
            <div className="ff-actions">
              <Link to={`${BASE}/credits/${data.replaces.id}`}>
                <Button icon={<SwapOutlined />}>Ver el crédito de antes</Button>
              </Link>
              {data.replaces.canUndo && (
                <Button icon={<UndoOutlined />} loading={busy} onClick={undo}>
                  Deshacer el cambio de moneda
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
