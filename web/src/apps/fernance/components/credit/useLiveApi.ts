import axios from "axios";
import { useEffect, useRef, useState } from "react";
import { apiErrorMessage } from "../../../habitfer/format";

export type LiveState<R> = {
  data: R | null;
  /** El texto del error de la API (un 400 del motor trae su `code` y el `field` a revisar). */
  error: string | null;
  code: string | null;
  field: string | null;
  loading: boolean;
};

const IDLE = { data: null, error: null, code: null, field: null, loading: false };

/**
 * Pide un cálculo a la API un rato después de que se deja de escribir y cancela el anterior si llega otro. Mientras
 * recalcula deja el resultado anterior (la pantalla no salta). `payload` en null = no hay nada que calcular.
 */
export function useLiveApi<P, R>(payload: P | null, fetcher: (p: P, signal: AbortSignal) => Promise<R>, delay = 400): LiveState<R> {
  const key = payload === null ? null : JSON.stringify(payload);
  const [state, setState] = useState<LiveState<R>>(IDLE);
  const fetcherRef = useRef(fetcher);

  useEffect(() => {
    fetcherRef.current = fetcher;
  }, [fetcher]);

  useEffect(() => {
    if (key === null) {
      setState(IDLE);
      return undefined;
    }
    setState((s) => ({ ...s, loading: true }));
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      fetcherRef
        .current(JSON.parse(key) as P, ctrl.signal)
        .then((data) => setState({ data, error: null, code: null, field: null, loading: false }))
        .catch((err: unknown) => {
          if (axios.isCancel(err) || ctrl.signal.aborted) return;
          const body = (err as { response?: { data?: { code?: unknown; field?: unknown } } })?.response?.data;
          setState((s) => ({
            data: s.data,
            error: apiErrorMessage(err, "No se pudo calcular. Revisa los datos o la conexión."),
            code: typeof body?.code === "string" ? body.code : null,
            field: typeof body?.field === "string" ? body.field : null,
            loading: false,
          }));
        });
    }, delay);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [key, delay]);

  return state;
}
