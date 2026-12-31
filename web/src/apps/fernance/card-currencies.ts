// Una tarjeta en pesos y en dólares es una sola: cada moneda lleva su saldo y las demás apuntan a la tarjeta (`partOfId`).

type Part = { id: string; partOfId?: string | null; currency?: string };

const WORDS: Record<string, string> = { COP: "pesos", USD: "dólares", EUR: "euros" };

/** «pesos», «dólares», «euros». */
export const currencyWord = (currency?: string | null) => WORDS[currency ?? "COP"] ?? currency ?? "pesos";

/** «Pesos», «Dólares», «Euros». */
export const currencyTitle = (currency?: string | null) => {
  const w = currencyWord(currency);
  return w.charAt(0).toUpperCase() + w.slice(1);
};

/** Las cuentas como las ve la persona: cada tarjeta una vez, con sus otros saldos adentro. */
export function groupCards<T extends Part>(list: T[]): { main: T; parts: T[] }[] {
  const ids = new Set(list.map((a) => a.id));
  return list
    .filter((a) => !a.partOfId || !ids.has(a.partOfId))
    .map((main) => ({ main, parts: list.filter((p) => p.partOfId === main.id) }));
}

/** Todos los saldos de la tarjeta a la que pertenece una cuenta, primero el de la tarjeta. Una cuenta normal va sola. */
export function cardFamily<T extends Part>(list: T[], id: string | null | undefined): T[] {
  const own = list.find((a) => a.id === id);
  if (!own) return [];
  const main = own.partOfId ? list.find((a) => a.id === own.partOfId) : own;
  return main ? [main, ...list.filter((a) => a.partOfId === main.id)] : [own];
}
