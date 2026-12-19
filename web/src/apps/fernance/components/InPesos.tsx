import { useEffect, useState } from "react";
import { fetchFxRates } from "../api";
import { useFinanceContext } from "../context/FinanceContext";
import { formatCop, fullDate } from "../money";
import type { FxRatesResponse } from "../types";

/** Una sola petición por versión de los datos: varias tarjetas y cuentas en pantalla comparten las tasas. */
let cache: { version: number; promise: Promise<FxRatesResponse> } | null = null;

function loadRates(version: number): Promise<FxRatesResponse> {
  if (!cache || cache.version !== version) {
    const promise = fetchFxRates();
    cache = { version, promise };
    promise.catch(() => {
      if (cache?.promise === promise) cache = null;
    });
  }
  return cache.promise;
}

/**
 * El equivalente en pesos de un valor en dólares o euros, con la tasa de referencia más reciente: «≈ $ 3.024.120 en
 * pesos (tasa del 19 de diciembre de 2026)». Así se ven siempre los dos valores. En pesos, o sin tasa, no muestra
 * nada: el aviso de la tasa que falta va en Cuentas › Dólares y euros.
 */
export function InPesos({
  amount,
  currency,
  className = "ff-hint",
  short = false,
}: {
  amount: number;
  currency?: string | null;
  className?: string;
  /** Solo «≈ $ 3.024.120», para los lugares pequeños. */
  short?: boolean;
}) {
  const { dataVersion } = useFinanceContext();
  const foreign = !!currency && currency !== "COP";
  const [rate, setRate] = useState<{ rate: number; date: string } | null>(null);

  useEffect(() => {
    if (!foreign) return;
    let alive = true;
    loadRates(dataVersion)
      .then((d) => {
        const ref = d.summary.find((s) => s.currency === currency)?.reference;
        if (alive) setRate(ref ? { rate: Number(ref.rate), date: ref.date } : null);
      })
      .catch(() => {
        if (alive) setRate(null);
      });
    return () => {
      alive = false;
    };
  }, [foreign, currency, dataVersion]);

  if (!foreign || !rate || !Number.isFinite(rate.rate)) return null;
  return (
    <span className={className}>
      ≈ {formatCop(amount * rate.rate)}
      {short ? "" : ` en pesos (tasa del ${fullDate(rate.date)})`}
    </span>
  );
}
