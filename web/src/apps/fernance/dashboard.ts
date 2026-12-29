/** Tablero de créditos: lo que se dibuja, sin cálculos de plata (esos vienen de la API). */
import type { CashMonth, CashParts, DebtSlice, EvolutionPoint, EvolutionScenario, EvolutionScenarioKey } from "./types";

export const SCENARIO_LABELS: Record<EvolutionScenarioKey, string> = {
  CONTRACT: "Solo las cuotas",
  PLAN: "Tu plan",
  EXTRA: "Con abonos",
};

/** Qué se ve en la gráfica de la evolución. */
export const EVOLUTION_METRICS = [
  { key: "principal", label: "Pendiente", title: "Capital pendiente" },
  { key: "capital", label: "Pagado", title: "Capital pagado" },
  { key: "interest", label: "Intereses", title: "Intereses pagados" },
  { key: "voluntary", label: "Abonos", title: "Abonos aparte de las cuotas" },
] as const satisfies readonly { key: keyof EvolutionPoint; label: string; title: string }[];
export type EvolutionMetric = (typeof EVOLUTION_METRICS)[number]["key"];

export type EvolutionRow = { date: string } & Record<EvolutionScenarioKey, number>;

/** Los tres escenarios en una sola lista de fechas (la API ya los da con las mismas). */
export function evolutionRows(scenarios: EvolutionScenario[], metric: EvolutionMetric): EvolutionRow[] {
  const rows = new Map<string, EvolutionRow>();
  for (const s of scenarios)
    for (const p of s.points) {
      const row = rows.get(p.date) ?? { date: p.date, CONTRACT: 0, PLAN: 0, EXTRA: 0 };
      row[s.key] = Number(p[metric]);
      rows.set(p.date, row);
    }
  return [...rows.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** «3 meses antes», «1 año y 2 meses antes»; vacío si no termina antes. */
export function earlierText(months: number | null): string {
  if (!months || months <= 0) return "";
  const y = Math.floor(months / 12);
  const m = months % 12;
  const parts = [y ? `${y} ${y === 1 ? "año" : "años"}` : "", m ? `${m} ${m === 1 ? "mes" : "meses"}` : ""].filter(Boolean);
  return `${parts.join(" y ")} antes`;
}

/** Los ocho colores de la dona van en orden fijo; si hay más créditos, los más pequeños se juntan en «Otros». */
export const MAX_SLICES = 8;
export type DonutSlice = { id: string; name: string; principal: number; pct: number; color: number | null; one: DebtSlice | null; others: DebtSlice[] };

export function donutSlices(slices: DebtSlice[]): DonutSlice[] {
  const single = (s: DebtSlice, color: number): DonutSlice => ({ id: s.creditId, name: s.name, principal: s.principal, pct: s.pct, color, one: s, others: [] });
  if (slices.length <= MAX_SLICES) return slices.map(single);
  const big = new Set([...slices].sort((a, b) => b.principal - a.principal).slice(0, MAX_SLICES - 1).map((s) => s.creditId));
  const rest = slices.filter((s) => !big.has(s.creditId));
  const sum = (pick: (s: DebtSlice) => number, factor: number) => rest.reduce((t, s) => t + Math.round(pick(s) * factor), 0) / factor;
  return [
    ...slices.filter((s) => big.has(s.creditId)).map(single),
    { id: "otros", name: `Otros ${rest.length}`, principal: sum((s) => s.principal, 100), pct: sum((s) => s.pct, 10), color: null, one: null, others: rest },
  ];
}

/** Lo que sale, en el orden en que se apila (así los colores vecinos se distinguen). */
export const CASH_OUT = [
  { key: "responsibilities", label: "Responsabilidades", color: "var(--ff-bal-fixed)", className: "is-cash-fixed" },
  { key: "installments", label: "Cuotas y tarjetas", color: "var(--ff-bal-capital)", className: "is-cash-dues" },
  { key: "extraPayments", label: "Abonos", color: "var(--ff-cash-extra)", className: "is-cash-extra" },
  { key: "personal", label: "Gastos personales", color: "var(--ff-bal-daily)", className: "is-cash-daily" },
  { key: "savings", label: "Ahorro", color: "var(--ff-cash-save)", className: "is-cash-save" },
] as const satisfies readonly { key: keyof CashParts; label: string; color: string; className: string }[];

const cents = (n: number) => Math.round(n * 100) / 100;
/** Todo lo que entra: ingresos de cada mes, extraordinarios y lo que sacaste de tus ahorros. */
export const cashIn = (p: CashParts | null): number => (p ? cents(p.income + p.extraIncome + p.fromSavings) : 0);

export type CashRow = { month: string; inR: number; inP: number; freeR: number | null; freeP: number | null } & Record<`${(typeof CASH_OUT)[number]["key"]}${"R" | "P"}`, number>;

/** Una fila por mes: lo real (R) y lo proyectado (P) de cada parte. La línea proyectada arranca en el último mes real. */
export function cashRows(months: CashMonth[]): CashRow[] {
  const lastReal = months.reduce((last, m, i) => (m.kind === "REAL" ? i : last), -1);
  return months.map((m, i) => {
    const row = { month: m.month, inR: cashIn(m.real), inP: cashIn(m.projected), freeR: m.kind === "REAL" ? m.free : null, freeP: m.kind !== "REAL" || i === lastReal ? m.free : null } as CashRow;
    for (const c of CASH_OUT) {
      row[`${c.key}R`] = m.real?.[c.key] ?? 0;
      row[`${c.key}P`] = m.projected?.[c.key] ?? 0;
    }
    return row;
  });
}
