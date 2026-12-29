import { useEffect, useState } from "react";
import { fetchFxRates } from "../api";
import { useFinanceContext } from "../context/FinanceContext";
import { referenceOn } from "../fx-rates";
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

/** Las tasas de cambio guardadas (null mientras llegan, si no hacen falta o si no se pudieron pedir). */
export function useFxRates(needed: boolean): FxRatesResponse | null {
  const { dataVersion } = useFinanceContext();
  const [data, setData] = useState<FxRatesResponse | null>(null);
  useEffect(() => {
    if (!needed) return undefined;
    let alive = true;
    loadRates(dataVersion)
      .then((d) => alive && setData(d))
      .catch(() => alive && setData(null));
    return () => {
      alive = false;
    };
  }, [needed, dataVersion]);
  return needed ? data : null;
}

/** La tasa de referencia de una moneda en un día (null en pesos o si no hay ninguna). */
export function useReferenceRate(currency: string | null | undefined, on: string): { rate: number; date: string } | null {
  const foreign = Boolean(currency && currency !== "COP");
  const data = useFxRates(foreign);
  const pick = data && currency ? referenceOn(data.rates, currency, on) : null;
  return pick ? { rate: Number(pick.rate), date: pick.date } : null;
}
