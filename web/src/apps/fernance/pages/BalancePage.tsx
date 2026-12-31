import { Button, Segmented, Skeleton } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { todayKey } from "../../../utils/dates";
import { apiErrorMessage } from "../../habitfer/format";
import { fetchFinanceBalance } from "../api";
import { BALANCE_VIEWS, glueMoney, readView, type BalanceView } from "../balance";
import { BalanceDays } from "../components/balance/BalanceDays";
import { BalanceFlows } from "../components/balance/BalanceFlows";
import { BalanceHero } from "../components/balance/BalanceHero";
import { BalanceInsights } from "../components/balance/BalanceInsights";
import { BalanceMap } from "../components/balance/BalanceMap";
import { BalanceMonths } from "../components/balance/BalanceMonths";
import { BalanceSheet } from "../components/balance/BalanceSheet";
import { BalanceSources } from "../components/balance/BalanceSources";
import { BalanceSpending } from "../components/balance/BalanceSpending";
import { BalanceStrip } from "../components/balance/BalanceStrip";
import { BalanceTabs } from "../components/balance/BalanceTabs";
import { EmptyState } from "../components/bits";
import { PeriodPicker } from "../components/PeriodPicker";
import { ScopeSelector } from "../components/ScopeSelector";
import { useFinanceContext } from "../context/FinanceContext";
import type { FinanceBalance } from "../types";

const BASE = "/app/fernance";

/**
 * Balance: qué entró, qué salió, cuándo y en qué, con lo que se espera hasta el final del periodo. Todo lo calcula la
 * API (la pantalla solo dibuja); lo proyectado va rayado y nunca se suma al saldo real. Tres formas de verlo: gráficas,
 * «Día a día» (cada movimiento con su nombre) y «Hoja» (concepto por fecha, como una hoja de cálculo).
 */
export function BalancePage() {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { scopeParams, accountId, bounds, accounts, accountsLoaded, openQuickAdd, dataVersion } = useFinanceContext();
  const [params, setParams] = useSearchParams();
  const view = readView(params.get("vista"));
  // El día al que se llegó desde la gráfica o la hoja.
  const [focusDay, setFocusDay] = useState<string | null>(null);
  const [data, setData] = useState<FinanceBalance | null>(null);
  const [error, setError] = useState<{ text: string; retry: boolean } | null>(null);
  // Si cambias de mes rápido, solo cuenta la última respuesta.
  const seq = useRef(0);
  const future = bounds.from > todayKey();

  const load = useCallback(async () => {
    const id = ++seq.current;
    if (future) return;
    try {
      setError(null);
      const next = await fetchFinanceBalance({ ...scopeParams, from: bounds.from, to: bounds.to });
      if (id === seq.current) setData(next);
    } catch (err) {
      if (id !== seq.current) return;
      const status = (err as { response?: { status?: number } })?.response?.status;
      // Un periodo que la API no acepta (más de un año, por ejemplo) no se arregla reintentando.
      setError({ text: apiErrorMessage(err, "No se pudo cargar el balance."), retry: status !== 400 });
    }
  }, [scopeParams, bounds.from, bounds.to, future]);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  useEffect(() => {
    setData(null);
    setError(null);
  }, [scopeParams, bounds.from, bounds.to]);

  const setView = (next: BalanceView, day: string | null = null) => {
    setFocusDay(day);
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (next === "graficas") p.delete("vista");
        else p.set("vista", next);
        return p;
      },
      { replace: true },
    );
  };
  const openDay = (day: string) => setView("dias", day);
  const go = (path: string) => navigate(path);
  const addExpense = () => openQuickAdd({ type: "EXPENSE", ...(accountId ? { accountId } : {}) });
  const addIncome = () => openQuickAdd({ type: "INCOME", ...(accountId ? { accountId } : {}) });

  const head = (
    <>
      {isMobile && <BalanceTabs current="balance" />}
      <div className="ff-pagehead">
        <div>
          <h1 className="ff-title">Balance</h1>
          <p className="ff-subtitle">Qué entró, qué salió, cuándo y en qué.</p>
        </div>
      </div>
    </>
  );

  if (accountsLoaded && accounts.length === 0) {
    return (
      <div className="ff-page">
        {head}
        <EmptyState
          title="Empieza por tus cuentas"
          action={
            <Button type="primary" onClick={() => navigate(`${BASE}/accounts`)}>
              Crear mi primera cuenta
            </Button>
          }
        >
          Con tus cuentas y lo que anotas, aquí ves qué entra, qué sale, cuándo y en qué.
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="ff-page ff-bal">
      {head}
      <div className="ff-toolbar">
        <ScopeSelector />
        <PeriodPicker />
      </div>
      <Segmented
        className="ff-tabs ff-bal-views"
        aria-label="Cómo ver el balance"
        value={view}
        onChange={(v) => setView(v as BalanceView)}
        options={BALANCE_VIEWS}
        block={isMobile}
      />

      {future ? (
        <EmptyState
          title="Ese periodo todavía no empieza"
          action={
            <Button type="primary" onClick={() => navigate(`${BASE}/plan`)}>
              Ver Planear
            </Button>
          }
        >
          El balance cuenta lo que ya pasó y lo que se espera hasta el final del periodo. Para mirar meses que vienen, usa
          Planear.
        </EmptyState>
      ) : error ? (
        <EmptyState title="No se pudo cargar el balance" action={error.retry ? <Button onClick={() => void load()}>Reintentar</Button> : undefined}>
          {error.text}
        </EmptyState>
      ) : !data ? (
        <div className="ff-card" aria-busy="true" aria-label="Cargando el balance">
          <Skeleton active paragraph={{ rows: 8 }} />
        </div>
      ) : (
        <>
          {data.missingRates.length > 0 && (
            <p className="ff-hint" role="note">
              Falta la tasa de cambio de {data.missingRates.join(" y ")}: esas cuentas no se suman en pesos. Escríbela en Cuentas › Dólares y euros.
            </p>
          )}
          {view === "graficas" ? (
            <>
              <BalanceHero data={data} />
              <BalanceFlows data={data} compact={isMobile} onDay={openDay} />
              <div className="ff-bal-cols2">
                <BalanceSources data={data} onAddIncome={addIncome} />
                <BalanceSpending data={data} go={go} onAddExpense={addExpense} />
              </div>
              <BalanceMap data={data} />
              <BalanceMonths data={data} compact={isMobile} />
              <BalanceInsights data={data} go={go} onAddExpense={addExpense} />
            </>
          ) : (
            <>
              <BalanceStrip data={data} />
              {view === "hoja" ? (
                <BalanceSheet data={data} onDay={openDay} />
              ) : data.granularity === "day" ? (
                <BalanceDays data={data} focusDay={focusDay} go={go} />
              ) : (
                <EmptyState
                  title="«Día a día» llega hasta dos meses"
                  action={
                    <Button type="primary" onClick={() => setView("hoja")}>
                      Ver la hoja
                    </Button>
                  }
                >
                  Escoge un mes o un rango más corto. La hoja sí muestra periodos largos, por semanas o por meses.
                </EmptyState>
              )}
            </>
          )}
          {data.notes.length > 0 && (
            <ul className="ff-bal-notes" aria-label="Cómo se cuenta">
              {data.notes.map((n) => (
                <li key={n}>{glueMoney(n)}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
