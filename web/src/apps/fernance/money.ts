/** Plata y fechas de FerFinance: pesos colombianos sin centavos, con punto de miles. */

const COP = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0, minimumFractionDigits: 0 });

/** «$ 1.500.000». */
export function formatCop(amount: number): string {
  return COP.format(Math.round(amount)).replace(/ /g, " ");
}

/** «+$ 1.500.000» o «−$ 300.000». */
export function formatCopSigned(amount: number): string {
  const rounded = Math.round(amount);
  if (rounded === 0) return formatCop(0);
  return (rounded > 0 ? "+" : "−") + formatCop(Math.abs(rounded));
}

/** Solo los dígitos con punto de miles, para el campo de plata: 1500000 → «1.500.000». */
export function formatThousands(value: string | number | undefined | null): string {
  if (value === undefined || value === null) return "";
  const digits = String(value).split(/[.,]/)[0].replace(/\D/g, "");
  if (!digits) return "";
  return digits.replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/**
 * Lee lo que se escribe en un campo de plata. Los puntos (y las comas) de miles se ignoran; unos centavos
 * al final («,50», o «.50» si los miles van con comas) se descartan. «1.500.900» → 1500900.
 */
export function parseMoneyInput(raw: string | number | undefined | null): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? Math.round(raw) : null;
  let s = raw.trim().replace(/[^\d.,]/g, "");
  if (!s) return null;
  const last = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  if (last >= 0) {
    const sep = s[last];
    const tail = s.slice(last + 1);
    const before = s.slice(0, last);
    const other = sep === "," ? "." : ",";
    if (tail.length >= 1 && tail.length <= 2 && (sep === "," || before.includes(other))) s = before;
  }
  const digits = s.replace(/\D/g, "");
  if (!digits) return null;
  const n = Number(digits);
  return Number.isSafeInteger(n) ? n : null;
}

/** Días de `a` a `b` (AAAA-MM-DD). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);
}

/** «vence hoy», «vence mañana», «en 5 días», «vencida hace 9 días». */
export function dueLabel(dueKey: string, todayKey: string): string {
  const d = daysBetween(todayKey, dueKey);
  if (d === 0) return "vence hoy";
  if (d === 1) return "vence mañana";
  if (d > 1) return `en ${d} días`;
  if (d === -1) return "vencida desde ayer";
  return `vencida hace ${-d} días`;
}

/** La fecha `months` meses después, el mismo día o el último del mes (igual que la API). */
export function addMonthsKey(key: string, months: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const yy = first.getUTCFullYear();
  const mm = first.getUTCMonth();
  const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  const day = Math.min(d, last);
  return `${yy}-${String(mm + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/* ---------- Créditos con tasa: centavos, tasas y fechas largas ---------- */

const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** Un valor de la API (texto decimal como «6426566.62») o un número; null si no es un número. */
export function toAmount(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** «$ 1.500.000» o «$ 6.426.566,62»: los centavos solo salen si los hay (igual que la API). */
export function formatMoney(amount: string | number | null | undefined, alwaysCents = false): string {
  const n = toAmount(amount) ?? 0;
  const cents = Math.round(Math.abs(n) * 100);
  const int = Math.floor(cents / 100);
  const dec = cents % 100;
  const body = groupThousands(String(int)) + (dec || alwaysCents ? `,${String(dec).padStart(2, "0")}` : "");
  return `${n < 0 && cents > 0 ? "−" : ""}$ ${body}`;
}

/** En un texto, «$ 1.500.000» no se parte entre el signo y el número (pone un espacio que no corta la línea). */
export function keepMoneyTogether(text: string): string {
  return text.replace(/\$ (?=[\d−-])/g, "$\u00a0");
}

/**
 * Un valor en su moneda: «$ 1.500.000» en pesos (centavos solo si los hay), «USD 1.234,50» en dólares y «EUR 80,00» en
 * euros (en las otras monedas, siempre con centavos). Igual que los mensajes de la API.
 */
export function formatMoneyIn(amount: string | number | null | undefined, currency: string | null | undefined = "COP"): string {
  if (!currency || currency === "COP") return formatMoney(amount);
  const text = formatMoney(amount, true);
  return text.replace("$ ", `${currency} `);
}

/** Con signo, en su moneda: «+USD 12,50» o «−$ 300.000». */
export function formatMoneyInSigned(amount: number, currency: string | null | undefined = "COP"): string {
  if (Math.round(amount * 100) === 0) return formatMoneyIn(0, currency);
  return (amount > 0 ? "+" : "−") + formatMoneyIn(Math.abs(amount), currency);
}

/** ¿Esta moneda lleva centavos al escribirla? (los pesos no). */
export function currencyHasCents(currency: string | null | undefined): boolean {
  return Boolean(currency && currency !== "COP");
}

/** Para el eje de una gráfica: «$ 6,4 M», «$ 850 mil», «$ 0». En otra moneda, «1,2 mil USD» (los valores son más chicos). */
export function formatMoneyShort(amount: number, currency: string | null | undefined = "COP"): string {
  const a = Math.abs(amount);
  const sign = amount < 0 ? "−" : "";
  if (currency && currency !== "COP") {
    const short = (n: number) => n.toFixed(1).replace(/\.0$/, "").replace(".", ",");
    if (a >= 1_000_000) return `${sign}${short(a / 1_000_000)} M ${currency}`;
    if (a >= 1_000) return `${sign}${short(a / 1_000)} mil ${currency}`;
    return `${sign}${Math.round(a)} ${currency}`;
  }
  if (a >= 1_000_000) {
    const m = a / 1_000_000;
    return `${sign}$ ${(m >= 100 ? Math.round(m).toString() : m.toFixed(1).replace(/\.0$/, "")).replace(".", ",")} M`;
  }
  if (a >= 1_000) return `${sign}$ ${Math.round(a / 1_000)} mil`;
  return `${sign}$ ${Math.round(a)}`;
}

/** Las monedas en palabras: «en dólares». */
export const CURRENCY_WORDS: Record<string, string> = { COP: "pesos", USD: "dólares", EUR: "euros" };

/** Una unidad de la moneda: «pesos por dólar». */
export function unitWord(currency: string): string {
  return currency === "USD" ? "dólar" : currency === "EUR" ? "euro" : currency;
}

/** Una tasa (fracción) como porcentaje: 0.2925 → «29,25%». */
export function formatPercent(fraction: string | number | null | undefined, decimals = 2): string {
  const n = toAmount(fraction) ?? 0;
  return `${(n * 100).toFixed(decimals).replace(".", ",")}%`;
}

/** Un porcentaje como se escribió (29.25 → «29,25%»), sin ceros de más y con hasta 4 decimales. */
export function formatPercentInput(percent: number): string {
  const fixed = (Math.round(percent * 10_000) / 10_000).toFixed(4).replace(/\.?0+$/, "");
  return `${fixed.replace(".", ",")}%`;
}

const NOMINAL_SUFFIX: Record<number, string> = { 12: "M", 6: "B", 4: "T", 2: "S", 1: "A" };

/** La tasa como la escribiste: «29,25% E.A.», «2,16% M.V.», «24% N.M.V.» (o N.T.A. si es anticipada). */
export function formatRateInput(percent: number, kind: "EA" | "EM" | "NOMINAL", compoundingPerYear?: number | null, timing?: "VENCIDA" | "ANTICIPADA" | null): string {
  const p = formatPercentInput(percent);
  if (kind === "EA") return `${p} E.A.`;
  if (kind === "EM") return `${p} M.V.`;
  const per = NOMINAL_SUFFIX[compoundingPerYear ?? 12] ?? "M";
  return `${p} N.${per}.${timing === "ANTICIPADA" ? "A" : "V"}.`;
}

/** «13 de enero de 2027»: siempre con el año (las fechas de un crédito suelen ser de otros años). */
export function fullDate(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  if (!y || !m || !d) return key;
  return `${d} de ${MONTHS_LONG[m - 1]} de ${y}`;
}

/** «13 ene 2027», para tablas angostas. */
export function shortDate(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  if (!y || !m || !d) return key;
  return `${d} ${MONTHS_SHORT[m - 1]} ${y}`;
}

/** «diciembre de 2026» (de «2026-12» o de una fecha). */
export function monthLong(key: string): string {
  const [y, m] = key.split("-").map(Number);
  if (!y || !m) return key;
  return `${MONTHS_LONG[m - 1]} de ${y}`;
}

/** El mes AAAA-MM movido `delta` meses: («2026-12», 1) → «2027-01». */
export function shiftMonthKey(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const total = y * 12 + (m - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/** «ene 2027», para ejes y listas cortas. */
export function monthYear(key: string): string {
  const [y, m] = key.split("-").map(Number);
  if (!y || !m) return key;
  return `${MONTHS_SHORT[m - 1]} ${y}`;
}

/**
 * Lee un campo de plata con centavos (formato de Colombia): «1.500.000,50» → 1500000.5. Los puntos son de miles;
 * la coma separa los centavos (o el punto, si los miles van con comas: «1,500,000.50»).
 */
export function parseMoneyCents(raw: string | number | undefined | null): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? Math.round(raw * 100) / 100 : null;
  let s = raw.trim().replace(/[^\d.,]/g, "");
  if (!s) return null;
  let cents = "";
  const last = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  if (last >= 0) {
    const sep = s[last];
    const tail = s.slice(last + 1);
    const before = s.slice(0, last);
    const other = sep === "," ? "." : ",";
    if (tail.length <= 2 && (sep === "," || before.includes(other))) {
      cents = tail;
      s = before;
    }
  }
  const digits = s.replace(/\D/g, "");
  if (!digits && !cents) return null;
  const n = Number(digits || "0") + (cents ? Number(cents.padEnd(2, "0")) / 100 : 0);
  return Number.isFinite(n) && n <= 999_999_999_999.99 ? Math.round(n * 100) / 100 : null;
}

/** Lo que se ve en un campo de plata con centavos: 1500000.5 → «1.500.000,50». */
export function formatThousandsCents(value: string | number | undefined | null): string {
  if (value === undefined || value === null || value === "") return "";
  const n = typeof value === "number" ? value : Number(String(value).replace(",", "."));
  if (!Number.isFinite(n)) return "";
  const cents = Math.round(Math.abs(n) * 100);
  const dec = cents % 100;
  return `${n < 0 ? "-" : ""}${groupThousands(String(Math.floor(cents / 100)))}${dec ? `,${String(dec).padStart(2, "0")}` : ""}`;
}

/** Lee un porcentaje: «29,25» o «29.25» → 29.25 (aquí el punto y la coma son decimales). */
export function parsePercentInput(raw: string | number | undefined | null): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const s = raw.trim().replace(/\s|%/g, "").replace(",", ".");
  if (!/^\d*\.?\d*$/.test(s) || s === "" || s === ".") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
