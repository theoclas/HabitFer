/** Ayudas de la fase 4 de «Planear» (proyección, salud, estrategias, escenarios y metas) sin React, para probarlas. */
import type {
  GoalKind,
  GoalPayload,
  GoalStatus,
  LoadLevel,
  PathPoint,
  ProjectionLine,
  ProjectionView,
  ScenarioChange,
  ScenarioChangeKind,
  StrategyMethod,
} from "./types";

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const WEEKDAYS_SHORT = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

/* ---------- Proyección ---------- */

export const HORIZONS = [1, 3, 6, 12, 24, 36] as const;

export const VIEW_LABELS: Record<ProjectionView, string> = {
  DAY: "Día",
  WEEK: "Semana",
  QUINCENA: "Quincena",
  MONTH: "Mes",
  YEAR: "Año",
};

/** Las vistas que tienen sentido para un horizonte: día a día solo hasta 3 meses; por año, desde 12. */
export function viewsFor(months: number): ProjectionView[] {
  const out: ProjectionView[] = [];
  if (months <= 3) out.push("DAY");
  out.push("WEEK", "QUINCENA", "MONTH");
  if (months >= 12) out.push("YEAR");
  return out;
}

/** La vista con que arranca cada horizonte. */
export function defaultView(months: number): ProjectionView {
  if (months <= 1) return "WEEK";
  if (months <= 3) return "QUINCENA";
  return "MONTH";
}

/** Si la vista elegida no sirve para el horizonte nuevo, la de siempre. */
export function fitView(view: ProjectionView, months: number): ProjectionView {
  return viewsFor(months).includes(view) ? view : defaultView(months);
}

/** Las filas de la proyección: primero lo que entra, luego lo que sale, como en la especificación. */
export const LINES_IN: ProjectionLine[] = ["INCOME", "EXTRA_INCOME", "OTHER_IN"];
export const LINES_OUT: ProjectionLine[] = ["FIXED", "VARIABLE", "MIN_PAYMENT", "EXTRA_PAYMENT", "SAVINGS", "FAMILY", "OTHER_OUT"];

export const LINE_LABELS: Record<ProjectionLine, string> = {
  INCOME: "Ingresos",
  EXTRA_INCOME: "Ingresos extraordinarios",
  OTHER_IN: "Otras entradas",
  FIXED: "Gastos fijos",
  VARIABLE: "Gastos variables (estimados)",
  MIN_PAYMENT: "Cuotas mínimas",
  EXTRA_PAYMENT: "Pagos adicionales",
  SAVINGS: "Ahorro",
  FAMILY: "Responsabilidades familiares",
  OTHER_OUT: "Otras salidas",
};

const dayParts = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return { y, m, d, wd: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
};

/** El nombre de un periodo: «lun 22 dic», «22 dic – 28 dic», «1.ª quincena de enero 2027», «enero 2027» o «2027». */
export function periodTitle(view: ProjectionView, p: { key: string; from: string; to: string }): string {
  if (view === "DAY") {
    const { m, d, wd } = dayParts(p.from);
    return `${WEEKDAYS_SHORT[wd]} ${d} ${MONTHS_SHORT[m - 1]}`;
  }
  if (view === "WEEK") {
    const a = dayParts(p.from);
    const b = dayParts(p.to);
    return `${a.d} ${MONTHS_SHORT[a.m - 1]} – ${b.d} ${MONTHS_SHORT[b.m - 1]}`;
  }
  if (view === "QUINCENA") {
    const { y, m } = dayParts(p.from);
    return `${p.key.endsWith("Q1") ? "1.ª" : "2.ª"} quincena de ${MONTHS[m - 1]} ${y}`;
  }
  if (view === "MONTH") {
    const { y, m } = dayParts(p.from);
    return `${MONTHS[m - 1]} ${y}`;
  }
  return p.key.slice(0, 4);
}

/** Un periodo que no se ve completo (el primero empieza hoy; el último termina con el horizonte). */
export function partialPeriod(view: ProjectionView, p: { key: string; from: string; to: string }): boolean {
  if (view === "DAY") return false;
  const { y, m, d } = dayParts(p.from);
  const end = dayParts(p.to);
  const last = new Date(Date.UTC(end.y, end.m, 0)).getUTCDate();
  if (view === "WEEK") {
    const days = Math.round((Date.parse(p.to + "T00:00:00Z") - Date.parse(p.from + "T00:00:00Z")) / 86_400_000) + 1;
    return days < 7;
  }
  if (view === "QUINCENA") {
    const startOk = d === 1 || d === 16;
    const endOk = end.d === 15 || end.d === last;
    return !startOk || !endOk;
  }
  if (view === "MONTH") return d !== 1 || end.d !== last;
  return !(m === 1 && d === 1 && end.m === 12 && end.d === 31) || y !== end.y;
}

/* ---------- Salud ---------- */

export const LEVEL_LABELS: Record<LoadLevel, string> = {
  LOW: "Baja",
  MODERATE: "Moderada",
  ELEVATED: "Elevada",
  HIGH: "Alta",
};

/** El tono del chip de cada nivel. */
export function levelTone(level: LoadLevel | null): string {
  if (level === "LOW") return "ff-chip--ok";
  if (level === "MODERATE") return "ff-chip--gold";
  if (level === "ELEVATED" || level === "HIGH") return "ff-chip--late";
  return "";
}

/** Revisa los rangos antes de guardarlos (la API lo vuelve a revisar). */
export function rangesProblem(r: { low: number | null; moderate: number | null; high: number | null }): string | null {
  if (r.low === null || r.moderate === null || r.high === null) return "Escribe los tres límites.";
  if ([r.low, r.moderate, r.high].some((v) => v < 1 || v > 100)) return "Cada límite va de 1 % a 100 %.";
  if (!(r.low < r.moderate && r.moderate < r.high)) return "Los límites van de menor a mayor: baja < moderada < elevada.";
  return null;
}

/** Lo que falta o está mal en los otros umbrales de Salud, o null. */
export function healthLimitsProblem(r: { effort: number | null; free: number | null; coverage: number | null }): string | null {
  if (r.effort === null || r.free === null || r.coverage === null) return "Escribe todos los límites (puedes poner 0 en el dinero libre y en los meses).";
  if (r.effort < 1 || r.effort > 100) return "El límite de los pagos planeados va de 1 % a 100 %.";
  if (r.free < 0 || r.free > 100) return "El dinero libre mínimo va de 0 % a 100 %.";
  if (r.coverage < 0 || r.coverage > 12) return "Los meses cubiertos van de 0 a 12.";
  return null;
}

/** «2,5 meses», «1 mes», «12 meses o más»; sin obligaciones anotadas, «—». */
export function coverageText(c: { months: string | null; atLeast: boolean }): string {
  if (c.months === null) return "—";
  const v = Number(c.months);
  return `${String(v).replace(".", ",")} ${v === 1 ? "mes" : "meses"}${c.atLeast ? " o más" : ""}`;
}

/* ---------- Estrategias y «Tu camino» ---------- */

export const STRATEGY_LABELS: Record<StrategyMethod, string> = {
  AVALANCHE: "Avalancha",
  SNOWBALL: "Bola de nieve",
  CASHFLOW: "Liberar flujo de caja",
  CUSTOM: "Personalizada",
  COMBINED: "Combinada",
};

export const STRATEGY_HINTS: Record<StrategyMethod, string> = {
  AVALANCHE: "Primero la de tasa más alta: es la que más intereses te cobra.",
  SNOWBALL: "Primero la de menor saldo: te quitas deudas de la lista más rápido.",
  CASHFLOW: "Primero la que más plata mensual te libera por cada peso que abonas.",
  CUSTOM: "En el orden que tú elijas.",
  COMBINED: "Un orden según lo que más te importa (intereses, liquidez, moneda, cuántas deudas y fecha).",
};

export const WEIGHT_LABELS: Record<"interest" | "liquidity" | "currency" | "count" | "endDate", string> = {
  interest: "Ahorrar intereses",
  liquidity: "Liberar plata mensual",
  currency: "Quitar deudas en otra moneda",
  count: "Tener menos deudas",
  endDate: "Terminar antes las más largas",
};

/** Meses entre dos fechas (AAAA-MM-DD), por calendario. */
export function monthsBetween(a: string, b: string): number {
  const [ya, ma] = a.split("-").map(Number);
  const [yb, mb] = b.split("-").map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

/**
 * Lo que dice el deslizador: «Terminarías 7 meses antes. Ahorrarías $ 840.000 en intereses.». `fm` da formato a la
 * plata (la pantalla le pasa el de pesos).
 */
export function pathMessage(p: PathPoint, fm: (v: string | number) => string): string {
  if (Number(p.extra) <= 0) return "Así vas con lo que pagas hoy.";
  if (!p.debtFreeDate) return "Alguna deuda sigue sin terminar: revisa los avisos.";
  const months = p.monthsEarlier ?? 0;
  const saved = Number(p.interestSaved);
  const parts: string[] = [];
  if (months > 0) parts.push(`Terminarías ${months === 1 ? "1 mes" : `${months} meses`} antes.`);
  else parts.push("Terminarías en el mismo mes.");
  if (saved > 0) parts.push(`Ahorrarías ${fm(saved)} en intereses.`);
  return parts.join(" ");
}

/** Mueve una deuda en el orden personalizado (arriba o abajo). */
export function moveKey(order: string[], key: string, delta: -1 | 1): string[] {
  const i = order.indexOf(key);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= order.length) return order;
  const next = [...order];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** El orden personalizado con las deudas de hoy: las que ya no están se quitan; las nuevas van al final. */
export function syncOrder(order: string[], keys: string[]): string[] {
  const kept = order.filter((k) => keys.includes(k));
  return [...kept, ...keys.filter((k) => !kept.includes(k))];
}

/* ---------- Escenarios ---------- */

export const CHANGE_LABELS: Record<ScenarioChangeKind, string> = {
  EXTRA_PAYMENT: "Abono a una deuda",
  MONTHLY_PAYMENT: "Pago mensual nuevo",
  PAYOFF: "Liquidar una deuda",
  RATE_CHANGE: "Cambio de tasa",
  REFINANCE: "Refinanciar",
  NEW_DEBT: "Deuda nueva",
  INCOME_ONCE: "Ingreso de una vez",
  EXPENSE_ONCE: "Gasto de una vez",
  INCOME_MONTHLY: "Ingreso mensual",
  EXPENSE_MONTHLY: "Gasto mensual",
};

type Need = "required" | "optional" | "none";
export type ChangeNeeds = { debt: boolean; amount: Need; endDate: boolean; eaRate: Need; term: Need; name: Need };

/** Qué pide cada cambio (igual que el motor). */
export function changeNeeds(kind: ScenarioChangeKind): ChangeNeeds {
  const debt = ["EXTRA_PAYMENT", "MONTHLY_PAYMENT", "PAYOFF", "RATE_CHANGE", "REFINANCE"].includes(kind);
  const amount: Need = ["PAYOFF", "RATE_CHANGE", "REFINANCE"].includes(kind) ? "none" : "required";
  const endDate = ["MONTHLY_PAYMENT", "INCOME_MONTHLY", "EXPENSE_MONTHLY"].includes(kind);
  const eaRate: Need = ["RATE_CHANGE", "REFINANCE", "NEW_DEBT"].includes(kind) ? "required" : "none";
  const term: Need = ["REFINANCE", "NEW_DEBT"].includes(kind) ? "required" : "none";
  const name: Need = kind === "NEW_DEBT" ? "required" : ["INCOME_ONCE", "EXPENSE_ONCE", "INCOME_MONTHLY", "EXPENSE_MONTHLY"].includes(kind) ? "optional" : "none";
  return { debt, amount, endDate, eaRate, term, name };
}

/** Un cambio limpio: sin los campos que su tipo no usa. */
export function cleanChange(c: ScenarioChange): ScenarioChange {
  const n = changeNeeds(c.kind);
  return {
    kind: c.kind,
    debtKey: n.debt ? c.debtKey : null,
    amount: n.amount === "none" ? null : c.amount,
    date: c.date,
    endDate: n.endDate ? c.endDate || null : null,
    eaRate: n.eaRate === "none" ? null : c.eaRate,
    termMonths: n.term === "none" ? null : c.termMonths,
    name: n.name === "none" ? null : c.name?.trim() || null,
  };
}

/** Lo que le falta a un cambio, o null. */
export function changeProblem(c: ScenarioChange, today: string): string | null {
  const n = changeNeeds(c.kind);
  if (n.debt && !c.debtKey) return "Elige la deuda.";
  if (n.amount === "required" && !(c.amount && c.amount > 0)) return "Escribe el valor.";
  if (!c.date) return "Elige la fecha.";
  if (c.date < today) return "La fecha va de hoy en adelante: una simulación mira hacia adelante.";
  if (n.endDate && c.endDate && c.endDate < c.date) return "«Hasta» va después de «desde».";
  if (n.eaRate === "required" && (c.eaRate === null || c.eaRate < 0 || c.eaRate > 1000)) return "Escribe la tasa E.A. (de 0 % a 1.000 %).";
  if (n.term === "required" && !(c.termMonths && Number.isInteger(c.termMonths) && c.termMonths >= 1 && c.termMonths <= 600))
    return "Escribe el plazo en meses (de 1 a 600).";
  if (n.name === "required" && !c.name?.trim()) return "Ponle un nombre.";
  return null;
}

/* ---------- Metas ---------- */

export const GOAL_KIND_LABELS: Record<GoalKind, string> = {
  SAVINGS: "Ahorro",
  EMERGENCY_FUND: "Fondo de emergencia",
  PURCHASE: "Compra",
  DEBT_PAYOFF: "Salir de deudas",
  DEBT_LOAD: "Bajar la carga",
  OTHER: "Otra",
};

export const GOAL_KIND_ICONS: Record<GoalKind, string> = {
  SAVINGS: "🐷",
  EMERGENCY_FUND: "🛟",
  PURCHASE: "🛍️",
  DEBT_PAYOFF: "🧾",
  DEBT_LOAD: "⚖️",
  OTHER: "🎯",
};

export const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  DONE: "Lograda",
  ON_TRACK: "Al día",
  BEHIND: "Atrasada",
  LATE: "No llega a la fecha",
  NO_PLAN: "Sin plan",
};

export function goalStatusTone(s: GoalStatus): string {
  if (s === "DONE" || s === "ON_TRACK") return "ff-chip--ok";
  if (s === "BEHIND") return "ff-chip--gold";
  if (s === "LATE") return "ff-chip--late";
  return "";
}

/** Las metas de plata: valor, lo que llevas y aporte. Las de deudas y carga van por su lado. */
export const isAmountGoal = (k: GoalKind) => k === "SAVINGS" || k === "EMERGENCY_FUND" || k === "PURCHASE" || k === "OTHER";

export type GoalDraft = {
  name: string;
  kind: GoalKind;
  targetAmount: number | null;
  savedAmount: number | null;
  targetPct: number | null;
  targetDate: string | null;
  priority: number;
  monthlyContribution: number | null;
  accountId: string | null;
  useAccountBalance: boolean;
  debtKeys: string[];
  note: string;
};

/** Lo que le falta a una meta, o null. */
export function goalProblem(d: GoalDraft, today: string): string | null {
  if (!d.name.trim()) return "Ponle un nombre.";
  if (isAmountGoal(d.kind) && !(d.targetAmount && d.targetAmount > 0)) return "Escribe cuánto quieres juntar.";
  if (d.kind === "DEBT_LOAD" && !(d.targetPct && d.targetPct >= 1 && d.targetPct <= 100)) return "Escribe la carga que quieres (de 1 % a 100 %).";
  if (d.useAccountBalance && !d.accountId) return "Elige la cuenta que lleva la plata de la meta.";
  if (d.targetDate && d.targetDate <= today) return "La fecha de la meta va después de hoy.";
  return null;
}

/** Lo que se manda a la API: solo lo que usa cada tipo de meta. `creating`: el tipo solo se manda al crear. */
export function goalPayload(d: GoalDraft, creating: boolean): GoalPayload {
  const amount = isAmountGoal(d.kind);
  const out: GoalPayload = {
    name: d.name.trim(),
    targetAmount: amount ? d.targetAmount : null,
    targetPct: d.kind === "DEBT_LOAD" ? d.targetPct : null,
    targetDate: d.targetDate,
    priority: d.priority,
    monthlyContribution: amount ? d.monthlyContribution : null,
    accountId: amount ? d.accountId : null,
    useAccountBalance: amount && !!d.accountId ? d.useAccountBalance : false,
    debtKeys: d.kind === "DEBT_PAYOFF" ? d.debtKeys : null,
    note: d.note.trim() || null,
  };
  if (amount && !(d.useAccountBalance && d.accountId)) out.savedAmount = d.savedAmount ?? 0;
  if (creating) out.kind = d.kind;
  return out;
}
