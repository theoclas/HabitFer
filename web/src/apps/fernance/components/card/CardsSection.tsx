import { Button, Skeleton } from "antd";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiErrorMessage } from "../../../habitfer/format";
import { fetchCards } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { currencyTitle } from "../../card-currencies";
import { formatMoneyIn, fullDate } from "../../money";
import { EmptyState } from "../bits";
import { InPesos } from "../InPesos";
import { STATEMENT_STATUS_LABELS, type CardSummary } from "../../types";

const BASE = "/app/fernance";
const SOURCE_TEXT = { STATEMENT: "del extracto", ESTIMATE: "estimado", PLANNED: "lo que planeas" } as const;

/** «Pagar $ 300.000 el 4 de febrero de 2027 (lo que planeas)». */
function nextText(c: CardSummary): string {
  const n = c.next;
  if (!n) return c.debt > 0 ? "Anota el extracto para saber cuánto pagar" : "Al día";
  const amount = n.source === "STATEMENT" ? (c.latestStatement?.remaining ?? n.total) : n.source === "ESTIMATE" ? n.total : n.planned;
  if (n.source === "PLANNED" && (n.paid ?? 0) > 0 && amount !== null && amount <= 0) return `Ya pagaste lo del ${fullDate(n.date)}`;
  if (n.source === "PLANNED" && n.payOn) return `Pagar ${amount !== null ? formatMoneyIn(amount, c.currency) : ""} el ${fullDate(n.payOn)} (${SOURCE_TEXT[n.source]})`;
  return `${n.overdue ? "Venció" : "Pagar"} ${amount !== null ? formatMoneyIn(amount, c.currency) : ""} el ${fullDate(n.date)} (${SOURCE_TEXT[n.source]})`;
}

function CardTile({ c, onOpen }: { c: CardSummary; onOpen: () => void }) {
  const fm = (v: number | null | undefined) => formatMoneyIn(v ?? 0, c.currency);
  const util = c.utilization !== null ? Math.round(c.utilization * 100) : null;
  // En pesos y en dólares es una sola tarjeta: un cupo, dos deudas.
  const balances = [c, ...(c.parts ?? [])];
  const both = balances.length > 1;
  const late = balances.find((b) => b.next?.overdue);
  const chip = (balances.find((b) => b.latestStatement?.status === "OVERDUE") ?? c).latestStatement;
  // Lo que toca pagar en cada moneda; lo que está al día no se repite.
  const pays = balances.filter((b) => b.next || b.debt > 0);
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
            {both ? ` · ${balances.map((b) => currencyTitle(b.currency).toLowerCase()).join(" y ")}` : c.currency !== "COP" ? ` · ${c.currency}` : ""}
          </span>
        </span>
        {chip && chip.status !== "NOTHING_DUE" && (
          <span className={`ff-chip${chip.status === "OVERDUE" ? " ff-chip--late" : chip.status === "PAID" ? " ff-chip--ok" : ""}`}>
            {STATEMENT_STATUS_LABELS[chip.status]}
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
          {(c.parts ?? []).map((p) => (
            <span key={p.id}>
              {" "}
              y <b>{formatMoneyIn(p.debt, p.currency)}</b>
            </span>
          ))}
        </span>
        {util !== null && <span>{util} % del cupo</span>}
      </span>
      {balances.map((b) => (b.debt > 0 ? <InPesos key={b.id} amount={b.debt} currency={b.currency} /> : null))}
      <span className={`ff-credit__next${late ? " is-late" : ""}`}>
        {!c.profile ? (
          "Completa el día de corte y el de pago"
        ) : !both ? (
          nextText(c)
        ) : pays.length === 0 ? (
          "Al día"
        ) : (
          pays.map((b) => (
            <span key={b.id} style={{ display: "block" }}>
              {currencyTitle(b.currency)}: {nextText(b)}
            </span>
          ))
        )}
      </span>
    </button>
  );
}

/** Tus tarjetas de crédito en Créditos: lo que debes en cada una y su próximo pago. */
export function CardsSection({ accountId }: { accountId?: string | null }) {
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

  const active = (cards ?? []).filter((c) => !c.archived);
  // Mirando una sola cuenta: esa tarjeta, o las que se pagan desde esa cuenta.
  const shown = accountId ? active.filter((c) => c.profile?.payFromAccountId === accountId || [c, ...(c.parts ?? [])].some((b) => b.id === accountId)) : active;
  if (cards && active.length > 0 && shown.length === 0) return null;
  if (cards && shown.length === 0)
    return (
      <section className="ff-cards-section" aria-labelledby="ff-cards-title">
        <h2 id="ff-cards-title" className="ff-section-title">
          Tarjetas de crédito
        </h2>
        <EmptyState title="Lleva aquí tus tarjetas" action={<Button onClick={() => navigate(`${BASE}/accounts?nueva=tarjeta`)}>Crear tarjeta</Button>}>
          Con lo que debes, el día de corte y el de pago. Luego anotas compras, avances y pagos. Una misma tarjeta puede llevar pesos y dólares.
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
