/**
 * Funciones puras de los créditos con tasa: nombres en español, lo que se le manda a la API desde el formulario y
 * cómo leer un cronograma pegado. Los cálculos de verdad los hace la API (decimal.js): aquí no hay fórmulas.
 */
import type {
  AmortizationSystem,
  ChargeCalc,
  ChargeFrequency,
  ChargePayload,
  ChargeType,
  Credit,
  CreditKind,
  CreditLenderType,
  CreditOwnership,
  DayCount,
  GeneralInfoPayload,
  LegacyTotalMeaning,
  LoanTermsPayload,
  RateKind,
  RateSource,
  RateTiming,
  RateType,
  SolveField,
} from "./types";

import { CURRENCY_WORDS } from "./money.ts";

export const CREDIT_KIND_LABELS: Record<CreditKind, string> = {
  PERSONAL_LOAN: "Libre inversión",
  CONSUMER: "Consumo",
  MORTGAGE: "Hipotecario",
  VEHICLE: "Vehículo",
  MOTORCYCLE: "Moto",
  EDUCATION: "Educativo",
  CREDIT_CARD: "Tarjeta de crédito",
  FINANCED_PURCHASE: "Compra financiada",
  STORE_CREDIT: "Crédito de almacén",
  PRIVATE_LOAN: "Préstamo personal",
  FAMILY_LOAN: "Préstamo familiar",
  NO_INTEREST: "Préstamo sin intereses",
  FOREIGN_CURRENCY: "En moneda extranjera",
  INFORMAL: "Deuda informal",
  OTHER: "Otro",
};

export const CREDIT_KIND_ICONS: Record<CreditKind, string> = {
  PERSONAL_LOAN: "💼",
  CONSUMER: "🛒",
  MORTGAGE: "🏠",
  VEHICLE: "🚗",
  MOTORCYCLE: "🏍️",
  EDUCATION: "🎓",
  CREDIT_CARD: "💳",
  FINANCED_PURCHASE: "📦",
  STORE_CREDIT: "🏬",
  PRIVATE_LOAN: "🤝",
  FAMILY_LOAN: "👪",
  NO_INTEREST: "🆓",
  FOREIGN_CURRENCY: "💱",
  INFORMAL: "✍️",
  OTHER: "🗂️",
};

/** El orden en que se ofrecen los tipos (los más comunes primero). */
export const CREDIT_KINDS: CreditKind[] = [
  "PERSONAL_LOAN",
  "CONSUMER",
  "FINANCED_PURCHASE",
  "VEHICLE",
  "MOTORCYCLE",
  "MORTGAGE",
  "EDUCATION",
  "STORE_CREDIT",
  "CREDIT_CARD",
  "PRIVATE_LOAN",
  "FAMILY_LOAN",
  "NO_INTEREST",
  "INFORMAL",
  "FOREIGN_CURRENCY",
  "OTHER",
];

export const LENDER_TYPE_LABELS: Record<CreditLenderType, string> = {
  FINANCIAL_ENTITY: "Entidad financiera",
  PERSON: "Una persona",
  FAMILY: "Un familiar",
  MERCHANT: "Un comercio",
  PLATFORM: "Plataforma financiera",
  OTHER: "Otro",
};

export const OWNERSHIP_LABELS: Record<CreditOwnership, string> = {
  OWN: "Es mía",
  THIRD_PARTY: "De alguien a quien ayudo a pagar",
  SHARED: "Compartida",
};

export const SYSTEM_LABELS: Record<AmortizationSystem, string> = {
  FRENCH: "Cuota fija (sistema francés)",
  GERMAN: "Abono fijo a capital (sistema alemán)",
  AMERICAN: "Solo intereses y el capital al final",
  ZERO_INTEREST: "Sin intereses",
  CUSTOM: "Cuotas que yo decido",
  MANUAL: "Cronograma del banco (lo copio)",
};

export const RATE_KIND_LABELS: Record<RateKind, string> = {
  EA: "E.A. (efectiva anual)",
  EM: "M.V. (efectiva mensual)",
  NOMINAL: "Nominal anual",
};

export const COMPOUNDING_LABELS: Record<number, string> = {
  12: "Mes vencido (N.M.V.)",
  6: "Bimestre vencido (N.B.V.)",
  4: "Trimestre vencido (N.T.V.)",
  2: "Semestre vencido (N.S.V.)",
  1: "Año vencido (N.A.V.)",
};

export const RATE_TIMING_LABELS: Record<RateTiming, string> = {
  VENCIDA: "Vencida (lo usual)",
  ANTICIPADA: "Anticipada",
};

export const RATE_TYPE_LABELS: Record<RateType, string> = {
  FIXED: "Fija",
  VARIABLE: "Variable",
};

export const PERIOD_LABELS: Record<number, string> = {
  1: "Cada mes",
  2: "Cada dos meses",
  3: "Cada tres meses",
  6: "Cada seis meses",
  12: "Cada año",
};

export const DAY_COUNT_LABELS: Record<DayCount, string> = {
  MONTHLY_UNIFORM: "Todos los meses iguales (lo usual)",
  ACT_365: "Días reales sobre 365",
  ACT_360: "Días reales sobre 360",
  D30_360: "30/360",
};

export const CHARGE_TYPE_LABELS: Record<ChargeType, string> = {
  LIFE_INSURANCE: "Seguro de vida",
  UNEMPLOYMENT_INSURANCE: "Seguro de desempleo",
  VEHICLE_INSURANCE: "Seguro del vehículo",
  HANDLING_FEE: "Cuota de manejo",
  ADMIN_FEE: "Comisión administrativa",
  OTHER: "Otro cargo",
};

export const CHARGE_CALC_LABELS: Record<ChargeCalc, string> = {
  FIXED: "Valor fijo",
  PCT_BALANCE: "% del saldo de cada mes",
  PCT_ORIGINAL: "% del capital prestado",
};

export const CHARGE_FREQUENCY_LABELS: Record<ChargeFrequency, string> = {
  EVERY_PERIOD: "En cada cuota",
  ANNUAL: "Una vez al año",
  ONCE: "Una sola vez",
};

export const LEGACY_MEANING_LABELS: Record<LegacyTotalMeaning, { title: string; text: string }> = {
  TOTAL_TO_PAY: { title: "Todo lo que iba a pagar", text: "La suma de todas las cuotas, con intereses (cuota × número de cuotas)." },
  PRINCIPAL: { title: "Lo que me prestaron", text: "El capital: la plata que recibí, sin intereses." },
  CURRENT_BALANCE: { title: "Lo que debía cuando lo anoté", text: "El saldo que me decía el banco ese día." },
  UNKNOWN: { title: "No sé", text: "No pasa nada: lo que cuenta ahora son los datos de hoy." },
};

export const RATE_SOURCE_LABELS: Record<RateSource, string> = {
  CONTRACT: "Tasa del contrato",
  IMPLIED: "Tasa implícita estimada",
  USER_ESTIMATE: "Tasa estimada por ti",
  NONE: "Sin tasa",
};

/** El texto que exige la especificación cada vez que la tasa sale de los datos y no del contrato. */
export const IMPLIED_RATE_TEXT = "Tasa implícita estimada a partir de los datos ingresados";

const FIELD_LABELS: Record<SolveField, string> = {
  principal: "el valor que debes (capital)",
  rate: "la tasa de interés",
  periods: "el número de cuotas",
  installment: "el valor de la cuota",
  firstDueDate: "la fecha de la primera cuota",
};

function listEs(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`;
}

/** «Falta la tasa de interés y el número de cuotas.» */
export function missingText(fields: SolveField[]): string {
  if (!fields.length) return "";
  const text = listEs(fields.map((f) => FIELD_LABELS[f]));
  return `Falta ${text}.`;
}

/* ---------- Del formulario a lo que se manda ---------- */

export type ChargeForm = {
  key: string;
  name: string;
  type: ChargeType;
  calc: ChargeCalc;
  /** Pesos (valor fijo) o porcentaje (0,05 = 0,05 %). */
  value: number | null;
  frequency: ChargeFrequency;
  included: boolean;
  startDate?: string | null;
  endDate?: string | null;
  /** Lo que ya va causado de este cargo a la fecha del saldo. */
  accrued?: number | null;
};

export type ManualRowForm = {
  key: string;
  dueDate: string | null;
  amount: number | null;
  principal?: number | null;
  interest?: number | null;
  insurance?: number | null;
};

/** Lo que la persona escribe en el formulario: todo opcional; la API dice qué falta. */
export type TermsForm = {
  system: AmortizationSystem;
  principal?: number | null;
  installment?: number | null;
  periods?: number | null;
  firstDueDate?: string | null;
  noInterest?: boolean;
  ratePercent?: number | null;
  rateKind?: RateKind;
  compoundingPerYear?: number | null;
  rateTiming?: RateTiming;
  rateIsEstimate?: boolean;
  rateType?: RateType;
  periodMonths?: number;
  dayCount?: DayCount;
  /** Desembolso, o la fecha del saldo si el crédito ya va por la mitad. */
  startDate?: string | null;
  accruedInterest?: number | null;
  accruedLate?: number | null;
  accruedOther?: number | null;
  declaredDebt?: number | null;
  originalPrincipal?: number | null;
  charges?: ChargeForm[];
  customDefault?: number | null;
  customPayments?: ManualRowForm[];
  manualRows?: ManualRowForm[];
  note?: string | null;
};

const positive = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const date = (v: string | null | undefined): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Un cargo completo (con nombre y valor) tal como lo espera la API; null si está a medias. */
export function chargePayload(c: ChargeForm): ChargePayload | null {
  const name = c.name.trim();
  if (!name || !positive(c.value)) return null;
  return {
    name: name.slice(0, 80),
    type: c.type,
    calc: c.calc,
    value: c.value,
    frequency: c.frequency,
    included: c.included,
    ...(date(c.startDate) ? { startDate: c.startDate } : {}),
    ...(date(c.endDate) ? { endDate: c.endDate } : {}),
    ...(positive(c.accrued) ? { accrued: c.accrued } : {}),
  };
}

/**
 * Lo que se le manda a la API: solo lo que se escribió (lo vacío no viaja y el motor lo calcula si se puede).
 * Una tasa en 0 o «sin intereses» no manda tasa; las filas a medias del cronograma no viajan.
 */
export function buildTermsPayload(f: TermsForm): LoanTermsPayload {
  const p: LoanTermsPayload = { system: f.system };
  const noInterest = f.noInterest === true || f.system === "ZERO_INTEREST";
  if (positive(f.principal)) p.principal = f.principal;
  // La cuota solo se escribe en cuota fija; en alemán y americano cambia cada mes y sale de la tabla.
  if (positive(f.installment) && (f.system === "FRENCH" || f.system === "ZERO_INTEREST")) p.installment = f.installment;
  if (positive(f.periods) && f.system !== "MANUAL" && f.system !== "CUSTOM") p.periods = Math.round(f.periods);
  if (date(f.firstDueDate) && f.system !== "MANUAL") p.firstDueDate = f.firstDueDate;
  if (noInterest) p.noInterest = true;
  else if (positive(f.ratePercent) && f.rateKind) {
    p.rate = {
      percent: f.ratePercent,
      kind: f.rateKind,
      ...(f.rateKind === "NOMINAL" ? { compoundingPerYear: f.compoundingPerYear ?? 12 } : {}),
      ...(f.rateTiming === "ANTICIPADA" ? { timing: "ANTICIPADA" as const } : {}),
    };
    if (f.rateIsEstimate) p.rateIsEstimate = true;
  }
  if (f.rateType && f.rateType !== "FIXED") p.rateType = f.rateType;
  if (f.periodMonths && f.periodMonths !== 1) p.periodMonths = f.periodMonths;
  if (f.dayCount && f.dayCount !== "MONTHLY_UNIFORM") p.dayCount = f.dayCount;
  if (date(f.startDate)) p.startDate = f.startDate;
  if (positive(f.originalPrincipal)) p.originalPrincipal = f.originalPrincipal;
  const accrued = {
    ...(positive(f.accruedInterest) ? { interest: f.accruedInterest } : {}),
    ...(positive(f.accruedLate) ? { late: f.accruedLate } : {}),
    ...(positive(f.accruedOther) ? { other: f.accruedOther } : {}),
  };
  if (Object.keys(accrued).length) p.accrued = accrued;
  if (positive(f.declaredDebt)) p.declaredDebt = f.declaredDebt;
  const charges = (f.charges ?? []).map(chargePayload).filter((c): c is ChargePayload => c !== null);
  if (charges.length) p.charges = charges;
  if (f.system === "CUSTOM") {
    if (positive(f.customDefault)) p.customDefault = f.customDefault;
    const rows = (f.customPayments ?? []).filter((r) => date(r.dueDate) && positive(r.amount));
    if (rows.length) p.customPayments = rows.map((r) => ({ dueDate: r.dueDate as string, amount: r.amount as number }));
    if (date(f.firstDueDate)) p.firstDueDate = f.firstDueDate;
  }
  if (f.system === "MANUAL") {
    const rows = (f.manualRows ?? []).filter((r) => date(r.dueDate) && positive(r.amount));
    if (rows.length)
      p.manualRows = rows
        .map((r) => ({
          dueDate: r.dueDate as string,
          amount: r.amount as number,
          ...(positive(r.principal) ? { principal: r.principal } : {}),
          ...(positive(r.interest) ? { interest: r.interest } : {}),
          ...(positive(r.insurance) ? { insurance: r.insurance } : {}),
        }))
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }
  const note = f.note?.trim();
  if (note) p.note = note.slice(0, 300);
  return p;
}

/* ---------- Datos generales ---------- */

export type GeneralForm = {
  kind?: CreditKind | null;
  lenderType?: CreditLenderType | null;
  ownership: CreditOwnership;
  ownSharePct?: number | null;
  institution?: string | null;
  reference?: string | null;
  description?: string | null;
  holderName?: string | null;
  minimumPayment?: number | null;
  plannedPayment?: number | null;
  paymentDay?: number | null;
  originalPrincipal?: number | null;
  disbursementDate?: string | null;
  originalTermPeriods?: number | null;
  installmentsPaidDeclared?: number | null;
};

const text = (v: string | null | undefined): string | null => {
  const t = v?.trim();
  return t ? t : null;
};
const num = (v: number | null | undefined): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Los datos generales de un crédito, de lo que muestra un crédito guardado. */
export function generalFormFromCredit(c: Credit): GeneralForm {
  return {
    kind: c.kind,
    lenderType: c.lenderType,
    ownership: c.ownership,
    ownSharePct: c.ownSharePct,
    institution: c.institution,
    reference: c.reference,
    description: c.description,
    holderName: c.holderName,
    minimumPayment: c.minimumPayment,
    plannedPayment: c.plannedPayment,
    paymentDay: c.paymentDay,
    originalPrincipal: c.originalPrincipal,
    disbursementDate: c.disbursementDate,
    originalTermPeriods: c.originalTermPeriods,
    installmentsPaidDeclared: c.installmentsPaidDeclared,
  };
}

/**
 * Los datos generales que se mandan. Al crear (`clear` en false) solo viaja lo escrito; al editar (`clear` en
 * true) lo vacío viaja como null, para que la API borre el dato.
 */
export function generalPayload(g: GeneralForm, clear = false): GeneralInfoPayload {
  const out: GeneralInfoPayload = { ownership: g.ownership };
  const put = <K extends keyof GeneralInfoPayload>(key: K, value: GeneralInfoPayload[K] | null) => {
    if (value !== null && value !== undefined) out[key] = value;
    else if (clear) out[key] = null as GeneralInfoPayload[K];
  };
  put("kind", g.kind ?? null);
  put("lenderType", g.lenderType ?? null);
  if (g.ownership === "SHARED") put("ownSharePct", num(g.ownSharePct) ?? 50);
  put("institution", text(g.institution));
  put("reference", text(g.reference));
  put("description", text(g.description));
  put("holderName", text(g.holderName));
  put("minimumPayment", num(g.minimumPayment) && (g.minimumPayment as number) > 0 ? g.minimumPayment : null);
  put("plannedPayment", num(g.plannedPayment) && (g.plannedPayment as number) > 0 ? g.plannedPayment : null);
  put("paymentDay", num(g.paymentDay));
  put("originalPrincipal", num(g.originalPrincipal) && (g.originalPrincipal as number) > 0 ? g.originalPrincipal : null);
  put("disbursementDate", g.disbursementDate && /^\d{4}-\d{2}-\d{2}$/.test(g.disbursementDate) ? g.disbursementDate : null);
  put("originalTermPeriods", num(g.originalTermPeriods));
  put("installmentsPaidDeclared", num(g.installmentsPaidDeclared));
  return out;
}

/** ¿Parece el número completo de una tarjeta? (13 a 19 dígitos seguidos, con o sin espacios). Igual que la API. */
export function looksLikeCardNumber(value: string): boolean {
  return /\d{13,19}/.test(value.replace(/[\s-]/g, ""));
}

/* ---------- Pegar el cronograma del banco ---------- */

const DATE_RE = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})|(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/;

function validDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1) return null;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > last || y < 1990 || y > 2100) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Un valor en pesos escrito a la colombiana («$ 299.015,50», «299015»). */
function moneyToken(token: string): number | null {
  const t = token.replace(/[$\s]/g, "");
  if (!/\d/.test(t)) return null;
  let s = t;
  let cents = "";
  const last = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  if (last >= 0) {
    const sep = s[last];
    const tail = s.slice(last + 1);
    const before = s.slice(0, last);
    if (tail.length <= 2 && (sep === "," || before.includes(","))) {
      cents = tail;
      s = before;
    }
  }
  const digits = s.replace(/\D/g, "");
  if (!digits) return null;
  return Math.round((Number(digits) + (cents ? Number(cents.padEnd(2, "0")) / 100 : 0)) * 100) / 100;
}

/**
 * Lee un cronograma pegado: una cuota por línea, con la fecha (13/01/2027 o 2027-01-13) y luego el valor
 * («13/01/2027 299.015»). Si la línea trae más valores, se toma el primero después de la fecha.
 */
export function parseScheduleText(text: string): { rows: { dueDate: string; amount: number }[]; skipped: number[] } {
  const rows: { dueDate: string; amount: number }[] = [];
  const skipped: number[] = [];
  text.split(/\r?\n/).forEach((line, idx) => {
    if (!line.trim()) return;
    const m = DATE_RE.exec(line);
    const dueDate = m ? (m[1] ? validDate(+m[1], +m[2], +m[3]) : validDate(+m[6], +m[5], +m[4])) : null;
    if (!m || !dueDate) {
      skipped.push(idx + 1);
      return;
    }
    const after = line.slice(m.index + m[0].length);
    const token = after.match(/\$?\s?\d[\d.,]*/);
    const amount = token ? moneyToken(token[0]) : null;
    if (amount === null || amount <= 0) {
      skipped.push(idx + 1);
      return;
    }
    rows.push({ dueDate, amount });
  });
  rows.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return { rows, skipped };
}

/* ---------- Lo que se ve de un crédito ---------- */

/** Las etiquetas de la tarjeta: «Tasa estimada», «De un familiar», «Compartida 50 %», «Falta información». */
export function creditTags(c: Pick<Credit, "mode" | "status" | "lenderType" | "kind" | "ownership" | "ownSharePct" | "terms"> & { currency?: string }): string[] {
  const tags: string[] = [];
  if (c.currency && c.currency !== "COP") tags.push(`En ${CURRENCY_WORDS[c.currency] ?? c.currency}`);
  if (c.mode === "SIMPLE" && c.status === "ACTIVE") tags.push("Falta información");
  if (c.terms && (c.terms.rateSource === "IMPLIED" || c.terms.rateSource === "USER_ESTIMATE")) tags.push("Tasa estimada");
  if (c.lenderType === "FAMILY" || c.kind === "FAMILY_LOAN") tags.push("De un familiar");
  if (c.ownership === "THIRD_PARTY") tags.push("Ayudas a pagarla");
  if (c.ownership === "SHARED") tags.push(`Compartida ${c.ownSharePct ?? 50} %`);
  return tags;
}

/**
 * Desde cuándo cuenta «Capital pagado». Sin el capital original, el avance arranca en las condiciones vigentes: si el
 * crédito ya traía cuotas pagadas de antes (se completó su información o se cambiaron sus condiciones), un 0 % confunde
 * sin la fecha.
 */
export function capitalProgressSince(c: Pick<Credit, "originalPrincipal" | "terms" | "installments">): string | null {
  const terms = c.terms;
  // Una corrección con el banco guarda desde qué capital se mide: el avance no vuelve a empezar.
  if (c.originalPrincipal !== null || !terms || (terms.referencePrincipal ?? null) !== null) return null;
  return c.installments.some((i) => i.status === "PAID" && i.termsId !== terms.id) ? terms.effectiveFrom : null;
}

/** Lo que se propone al completar la información de un crédito o cambiar sus condiciones: los datos de hoy. */
export function termsFormFromCredit(c: Credit, todayKey: string): TermsForm {
  const pending = c.installments.filter((i) => i.status === "PENDING");
  const upcoming = pending.filter((i) => i.dueDate >= todayKey);
  const firstDue = upcoming[0]?.dueDate ?? null;
  // Sin cuotas vencidas, el capital de hoy es el «Capital pendiente» de la API (la misma cuenta de la lista y de Planear).
  // Con vencidas, las condiciones nuevas arrancan en la primera cuota por venir: su saldo inicial.
  const overdue = pending.length > upcoming.length;
  const t = c.terms;
  if (c.mode === "FINANCIAL" && t) {
    // «Sin intereses» se guarda como su propio sistema; en el formulario es cuota fija con la casilla marcada.
    const system: AmortizationSystem = t.system === "ZERO_INTEREST" ? "FRENCH" : t.system;
    const base: TermsForm = {
      system,
      principal: (overdue ? upcoming[0]?.openingBalance : c.principalOutstanding) ?? upcoming[0]?.openingBalance ?? c.principalOutstanding ?? null,
      periods: upcoming.length || null,
      firstDueDate: firstDue,
      noInterest: !t.hasInterest,
      ratePercent: t.rateInput,
      rateKind: t.rateKind ?? "EA",
      compoundingPerYear: t.compoundingPerYear,
      rateTiming: t.rateTiming ?? "VENCIDA",
      rateIsEstimate: t.rateSource === "USER_ESTIMATE",
      rateType: t.rateType,
      periodMonths: t.periodMonths,
      dayCount: t.dayCount,
      charges: c.charges.map((ch, k) => ({
        key: `c${k}`,
        name: ch.name,
        type: ch.type,
        calc: ch.calc,
        value: Number(ch.value),
        frequency: ch.frequency,
        included: ch.included,
        startDate: ch.startDate,
        endDate: ch.endDate,
      })),
    };
    // Una tasa implícita no se vuelve a mandar como «del contrato»: se recalcula con la cuota de hoy.
    if (t.rateSource === "IMPLIED" && system !== "MANUAL") {
      base.ratePercent = null;
      base.installment = upcoming[1]?.amount ?? upcoming[0]?.amount ?? c.installmentAmount;
    }
    if (system === "CUSTOM") {
      base.customDefault = c.installmentAmount;
      base.customPayments = upcoming
        .filter((i) => i.amount !== c.installmentAmount)
        .map((i) => ({ key: `p${i.id}`, dueDate: i.dueDate, amount: i.amount }));
    }
    if (system === "MANUAL") {
      if (t.rateSource === "IMPLIED") base.ratePercent = null;
      base.manualRows = upcoming.map((i) => ({
        key: `m${i.id}`,
        dueDate: i.dueDate,
        amount: i.amount,
        principal: i.principalPart,
        interest: i.interestPart,
        insurance: i.insurancePart,
      }));
    }
    return base;
  }
  return {
    system: "FRENCH",
    principal: null,
    installment: c.installmentAmount,
    periods: upcoming.length || null,
    firstDueDate: firstDue,
    rateKind: "EA",
    rateTiming: "VENCIDA",
    periodMonths: 1,
    dayCount: "MONTHLY_UNIFORM",
    charges: [],
  };
}
