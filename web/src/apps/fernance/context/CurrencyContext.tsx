import { createContext, useCallback, useContext } from "react";
import { formatCop, formatMoney, formatMoneyIn } from "../money";

/**
 * La moneda de lo que se está mirando (la de un crédito): los campos de plata y los valores que hay debajo la usan sin
 * que haya que pasarla de uno en uno. Por fuera de un crédito son pesos, como siempre.
 */
const CurrencyContext = createContext("COP");

export const CurrencyProvider = CurrencyContext.Provider;

export function useCurrency(): string {
  return useContext(CurrencyContext);
}

/** Un valor en la moneda del crédito: «$ 1.500.000» o «USD 1.250,00» (en pesos, los centavos salen si los hay o si se piden). */
export function useMoneyFormat(): (value: string | number | null | undefined, alwaysCents?: boolean) => string {
  const currency = useContext(CurrencyContext);
  return useCallback((value, alwaysCents) => (currency === "COP" ? formatMoney(value, alwaysCents) : formatMoneyIn(value, currency)), [currency]);
}

/** Igual, para los créditos sin tasa: en pesos van sin centavos. */
export function useWholeFormat(): (value: number) => string {
  const currency = useContext(CurrencyContext);
  return useCallback((value) => (currency === "COP" ? formatCop(value) : formatMoneyIn(value, currency)), [currency]);
}
