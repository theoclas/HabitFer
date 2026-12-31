import { Button, Skeleton } from "antd";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiErrorMessage } from "../../../habitfer/format";
import { fetchCards } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { formatMoneyIn, fullDate } from "../../money";
import { EmptyState } from "../bits";
import { InPesos } from "../InPesos";
import { STATEMENT_STATUS_LABELS, type CardSummary } from "../../types";

const BASE = "/app/fernance";
const SOURCE_TEXT = { STATEMENT: "del extracto", ESTIMATE: "estimado", PLANNED: "lo que planeas" } as const;

function CardTile({ c, onOpen }: { c: CardSummary; onOpen: () => void }) {
  const fm = (v: number | null | undefined) => formatMoneyIn(v ?? 0, c.currency);
  const util = c.utilization !== null ? Math.round(c.utilization * 100) : null;
  const n = c.next;
  const amount = n ? (n.source === "STATEMENT" ? (c.latestStatement?.remaining ?? n.total) : n.source === "ESTIMATE" ? n.total : n.planned) : null;
  return (
    <button type="button" className="ff-credit" onClick={onOpen} aria-label={`${c.name}. Abrir la tarjeta`}>
      <span className="ff-credit__top">
        <span style={{ display: "grid", gap: 4, minWidth: 0 }}>
          <span className="ff-credit__name">
            <span className="ff-credit__icon" aria-hidden="true">
              💳
            </span>
            {c.name}
          </span>
          <span className="ff-row__meta">
            <span className="ff-dot" style={{ background: c.color ?? undefined }} />
            {c.detailed ? `Con compras a cuotas${c.purchaseCount ? ` (${c.purchaseCount})` : ""}` : "Solo el saldo"}
            {c.currency !== "COP" ? ` · ${c.currency}` : ""}
          </span>
        </span>
        {c.latestStatement && c.latestStatement.status !== "NOTHING_DUE" && (
          <span className={`ff-chip${c.latestStatement.status === "OVERDUE" ? " ff-chip--late" : c.latestStatement.status === "PAID" ? " ff-chip--ok" : ""}`}>
            {STATEMENT_STATUS_LABELS[c.latestStatement.status]}
          </span>
        )}
      </span>
      {util !== null && (
        <span className={`ff-progress${util > 50 ? " ff-progress--warn" : ""}`} role="img" aria-label={`Usas el ${util} % del cupo`}>
          <i style={{ width: `${Math.min(100, util)}%` }} />
        </span>
      )}
      <span className="ff-credit__nums">
        <span>
          Debes <b>{fm(c.debt)}</b>
        </span>
        {util !== null && <span>{util} % del cupo</span>}
      </span>
      {c.debt > 0 && <InPesos amount={c.debt} currency={c.currency} />}
      <span className={`ff-credit__next${n?.overdue ? " is-late" : ""}`}>
        {!c.profile
          ? "Completa el día de corte y el de pago"
          : n
            ? `${n.overdue ? "Venció" : "Pagar"} ${amount !== null ? fm(amount) : ""} el ${fullDate(n.date)} (${SOURCE_TEXT[n.source]})`
            : c.debt > 0
              ? "Anota el extracto para saber cuánto pagar"
              : "Al día"}
      </span>
    </button>
  );
}

/** Tus tarjetas de crédito en Créditos: lo que debes en cada una y su próximo pago. */
export function CardsSection() {
  const navigate = useNavigate();
  const { dataVersion } = useFinanceContext();
  const [cards, setCards] = useState<CardSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setCards(await fetchCards());
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudieron cargar las tarjetas."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const shown = (cards ?? []).filter((c) => !c.archived);
  if (cards && shown.length === 0)
    return (
      <section className="ff-cards-section" aria-labelledby="ff-cards-title">
        <h2 id="ff-cards-title" className="ff-section-title">
          Tarjetas de crédito
        </h2>
        <EmptyState title="Lleva aquí tus tarjetas" action={<Button onClick={() => navigate(`${BASE}/accounts?nueva=tarjeta`)}>Crear tarjeta</Button>}>
          Con lo que debes, el día de corte y el de pago. Luego anotas compras, avances y pagos. Puede ser en pesos o en dólares.
        </EmptyState>
      </section>
    );

  return (
    <section className="ff-cards-section" aria-labelledby="ff-cards-title">
      <div className="ff-book__head">
        <h2 id="ff-cards-title" className="ff-section-title">
          Tarjetas de crédito
        </h2>
        {cards && <span className="ff-hint">{shown.length === 1 ? "1 tarjeta" : `${shown.length} tarjetas`}</span>}
      </div>
      {error && (
        <p className="ff-note ff-note--error">
          {error}{" "}
          <Button size="small" onClick={() => void load()}>
            Reintentar
          </Button>
        </p>
      )}
      {!cards && !error && <Skeleton active paragraph={{ rows: 2 }} />}
      {shown.length > 0 && (
        <div className="ff-credit-grid">
          {shown.map((c) => (
            <CardTile key={c.id} c={c} onOpen={() => navigate(`${BASE}/cards/${c.id}`)} />
          ))}
        </div>
      )}
    </section>
  );
}
