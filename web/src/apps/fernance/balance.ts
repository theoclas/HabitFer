/**
 * El Balance: ayudas para dibujarlo. Todos los números ya vienen calculados de la API (entró, salió, grupos, saldos y
 * lo proyectado); aquí solo hay textos, escalas de los ejes y la geometría del mapa.
 */
import { formatCop, formatMoneyIn, formatMoneyShort } from "./money.ts";
import type { BalanceBucket, BalanceDay, BalanceGranularity, BalanceGroup, BalanceMovement } from "./types";

/** El orden de los grupos en las barras apiladas, en la leyenda y en las tablas. */
export const GROUP_ORDER: BalanceGroup[] = ["fixed", "capital", "costs", "unsplit", "daily"];

export const GROUP_LABELS: Record<BalanceGroup, string> = {
  fixed: "Fijos",
  capital: "Deudas: capital",
  costs: "Intereses y seguros",
  unsplit: "Cuotas sin desglose",
  daily: "Día a día",
};

/** El color de cada cosa (clases «is-…» de ferfinance.css): lo que entra y lo que te quedó van en verde. */
export type BalanceColor = BalanceGroup | "in" | "had";

const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

const partsOf = (key: string) => key.split("-").map(Number);

export function capitalize(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** «19 dic». */
export function dayShort(key: string): string {
  const [, m, d] = partsOf(key);
  return `${d} ${MONTHS_SHORT[m - 1]}`;
}

/** «19 de diciembre» (con el año si no es `refYear`). */
export function dayLong(key: string, refYear?: number): string {
  const [y, m, d] = partsOf(key);
  return `${d} de ${MONTHS_LONG[m - 1]}${refYear !== undefined && refYear !== y ? ` de ${y}` : ""}`;
}

/** «diciembre» (o «diciembre de 2025» si no es `refYear`). */
export function monthName(month: string, refYear?: number): string {
  const [y, m] = partsOf(month);
  return `${MONTHS_LONG[m - 1]}${refYear !== undefined && refYear !== y ? ` de ${y}` : ""}`;
}

/** «dic» (para el eje). */
export function monthShort(month: string): string {
  return MONTHS_SHORT[partsOf(month)[1] - 1];
}

export function weekdayOf(key: string): string {
  const [y, m, d] = partsOf(key);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/** ¿El periodo es un mes entero? */
export function isWholeMonth(from: string, to: string): boolean {
  const [y, m, d] = partsOf(from);
  if (d !== 1 || to.slice(0, 7) !== from.slice(0, 7)) return false;
  return partsOf(to)[2] === new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** «Del 1 al 19 de diciembre», «Del 28 de noviembre al 4 de diciembre» y, si cambia el año, con los años. */
export function spanLabel(from: string, to: string): string {
  const [fy, fm, fd] = partsOf(from);
  const [ty, tm, td] = partsOf(to);
  if (from === to) return `El ${fd} de ${MONTHS_LONG[fm - 1]}`;
  if (fy === ty && fm === tm) return `Del ${fd} al ${td} de ${MONTHS_LONG[tm - 1]}`;
  if (fy === ty) return `Del ${fd} de ${MONTHS_LONG[fm - 1]} al ${td} de ${MONTHS_LONG[tm - 1]}`;
  return `Del ${fd} de ${MONTHS_LONG[fm - 1]} de ${fy} al ${td} de ${MONTHS_LONG[tm - 1]} de ${ty}`;
}

/** La etiqueta del eje: el día («19»), la semana («14 dic») o el mes («dic»). */
export function axisLabel(bucket: BalanceBucket, granularity: BalanceGranularity): string {
  if (granularity === "day") return String(partsOf(bucket.from)[2]);
  if (granularity === "week") return dayShort(bucket.from);
  return monthShort(bucket.key);
}

/** El título del tramo elegido: «Sábado 19 de diciembre», «Semana del 14 al 20 de diciembre» o «Diciembre de 2026». */
export function bucketTitle(bucket: BalanceBucket, granularity: BalanceGranularity, refYear?: number): string {
  if (granularity === "day") return capitalize(`${weekdayOf(bucket.from)} ${dayLong(bucket.from, refYear)}`);
  if (granularity === "week") return `Semana ${spanLabel(bucket.from, bucket.to).replace(/^Del /, "del ").replace(/^El /, "del ")}`;
  const [y, m] = partsOf(bucket.key);
  return capitalize(`${MONTHS_LONG[m - 1]} de ${y}`);
}

/** «el 15», «el 5 y el 18», «el 5, el 12 y el 18»; más de tres: «4 veces, del 2 al 28». */
export function datesText(keys: string[]): string {
  if (!keys.length) return "";
  const sameMonth = keys.every((k) => k.slice(0, 7) === keys[0].slice(0, 7));
  const one = (k: string) => (sameMonth ? `el ${partsOf(k)[2]}` : `el ${dayShort(k)}`);
  if (keys.length === 1) return one(keys[0]);
  if (keys.length <= 3) return `${keys.slice(0, -1).map(one).join(", ")} y ${one(keys[keys.length - 1])}`;
  const first = keys[0];
  const last = keys[keys.length - 1];
  return `${keys.length} veces, ${sameMonth ? `del ${partsOf(first)[2]} al ${partsOf(last)[2]}` : `del ${dayShort(first)} al ${dayShort(last)}`}`;
}

/** Un paso «redondo» (1, 2, 2,5 o 5 por una potencia de 10) para partir `span` en unas `count` partes. */
export function niceStep(span: number, count = 4): number {
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const raw = span / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * pow;
}

/**
 * La escala de las barras: lo que entra hacia arriba y lo que sale hacia abajo, con un solo eje (los mismos pesos por
 * píxel arriba y abajo). `ticks` va de arriba hacia abajo e incluye el 0.
 */
export function flowScale(maxUp: number, maxDown: number, count = 4) {
  const up = Math.max(0, maxUp);
  const down = Math.max(0, maxDown);
  const step = niceStep(up + down, count);
  const top = Math.ceil(up / step - 1e-9) * step || 0;
  const bottom = Math.ceil(down / step - 1e-9) * step || 0;
  const ticks: number[] = [];
  for (let v = top; v >= -bottom - step / 1000; v -= step) ticks.push(Math.round(v * 100) / 100 || 0);
  return { step, top, bottom, ticks };
}

/** La escala de la línea del saldo: de lo más bajo a lo más alto, con pasos redondos. `ticks` va de abajo hacia arriba. */
export function lineScale(values: number[], count = 3) {
  const finite = values.filter((v) => Number.isFinite(v));
  if (!finite.length) return { lo: 0, hi: 1, ticks: [0, 1] };
  const lo0 = Math.min(...finite);
  const hi0 = Math.max(...finite);
  const step = niceStep(hi0 - lo0 || Math.max(Math.abs(hi0), 1) * 0.5, count);
  let lo = Math.floor(lo0 / step + 1e-9) * step;
  let hi = Math.ceil(hi0 / step - 1e-9) * step;
  if (lo === hi) {
    lo -= step;
    hi += step;
  }
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 1000; v += step) ticks.push(Math.round(v * 100) / 100 || 0);
  return { lo, hi, ticks };
}

/** Cada cuántas columnas va una etiqueta del eje para que no se toquen (unos `minPx` por etiqueta). */
export function labelEvery(count: number, widthPx: number, minPx = 28): number {
  if (count <= 0 || !(widthPx > 0)) return 1;
  const fit = Math.max(1, Math.floor(widthPx / minPx));
  const raw = Math.ceil(count / fit);
  for (const s of [1, 2, 3, 5, 7, 10, 15]) if (s >= raw) return s;
  return raw;
}

/** ¿Lleva etiqueta la columna `index`? Por días: el 1 y los múltiplos del paso (1, 5, 10, 15…). */
export function showsLabel(index: number, step: number, granularity: BalanceGranularity, bucket: BalanceBucket): boolean {
  if (step <= 1) return true;
  if (granularity !== "day") return index % step === 0;
  const day = partsOf(bucket.from)[2];
  return day % step === 0 || (day === 1 && step >= 3);
}

/** Un valor en la moneda de lo que se mira: «$ 1.500.000» (pesos sin centavos) o «USD 1.234,50». Negativo: «−$ 300.000». */
export function moneyText(value: number, currency: string): string {
  const abs = Math.abs(value);
  const text = currency === "COP" ? formatCop(abs) : formatMoneyIn(abs, currency);
  const zero = currency === "COP" ? Math.round(abs) === 0 : Math.round(abs * 100) === 0;
  return glueMoney(value < 0 && !zero ? `−${text}` : text);
}
/** Junta el signo de la moneda con la cifra, y la cifra con «%», para que nunca queden en renglones distintos. */
export function glueMoney(text: string): string {
  return text.replace(/(\$|\b[A-Z]{3}) (?=\d)/g, "$1\u00a0").replace(/(\d) %/g, "$1\u00a0%");
}

/** Con signo: «+$ 540.000» o «−$ 164.881» (el 0, sin signo). */
export function signedMoneyText(value: number, currency: string): string {
  const zero = currency === "COP" ? Math.round(value) === 0 : Math.round(value * 100) === 0;
  if (zero) return moneyText(0, currency);
  return value > 0 ? `+${moneyText(value, currency)}` : moneyText(value, currency);
}

/** Corto, para ejes y lugares pequeños: «$ 1,2 M», «$ 850 mil», «−USD 3 mil». */
export function shortMoneyText(value: number, currency: string): string {
  const text = formatMoneyShort(value);
  return currency === "COP" ? text : text.replace("$ ", `${currency} `);
}

/** Corto y con signo: «+$ 1,2 M» o «−$ 300 mil» (el 0, sin signo). */
export function signedShortMoneyText(value: number, currency: string): string {
  const text = shortMoneyText(value, currency);
  // Lo que se redondea a «$ 0» va sin signo.
  return value > 0 && Math.round(value) !== 0 ? `+${text}` : text;
}
/** Separa la unidad de un monto corto: «−$ 200 mil» → [«−$ 200», «mil»]; «$ 850» → [«$ 850», «»]. */
export function splitShortUnit(text: string): [string, string] {
  const m = /^(.*) (M|mil)$/.exec(text);
  return m ? [m[1], m[2]] : [text, ""];
}
/** «35,4 %» (sin «,0»). */
export function pctText(pct: number): string {
  const rounded = Math.round(pct * 10) / 10;
  return `${String(rounded).replace(".", ",")}\u00a0%`;
}

/** «$ 36» de cada $ 100 (o «menos de $ 1»). */
export function per100Text(pct: number): string {
  if (pct > 0 && pct < 0.5) return "menos de $ 1";
  return `$ ${Math.round(pct)}`;
}

/* ---------------------------------------------------------------- el mapa de tu plata (Sankey) */

/** Apila nodos de arriba abajo con `gap` entre ellos y los centra en `height` (la misma escala para todos). */
export function stackNodes<T extends { value: number }>(items: T[], scale: number, height: number, gap: number, minH = 2): (T & { y: number; h: number })[] {
  const hs = items.map((i) => Math.max(minH, i.value * scale));
  const total = hs.reduce((a, b) => a + b, 0) + gap * Math.max(0, items.length - 1);
  let y = (height - total) / 2;
  return items.map((item, k) => {
    const node = { ...item, y, h: hs[k] };
    y += hs[k] + gap;
    return node;
  });
}

/** Separa los centros de las etiquetas (de arriba abajo) para que no se monten: al menos `minGap`, dentro de [top, bottom]. */
export function spreadLabels(centers: number[], minGap: number, top: number, bottom: number): number[] {
  const out = [...centers];
  for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i], i === 0 ? top : out[i - 1] + minGap);
  const last = out.length - 1;
  if (last >= 0 && out[last] > bottom) {
    out[last] = bottom;
    for (let i = last - 1; i >= 0; i--) out[i] = Math.min(out[i], out[i + 1] - minGap);
  }
  return out;
}

/** La cinta entre dos nodos: de [a0, a1] en x0 a [b0, b1] en x1, con curvas suaves. */
export function ribbonPath(x0: number, a0: number, a1: number, x1: number, b0: number, b1: number): string {
  const xm = (x0 + x1) / 2;
  const r = (n: number) => Math.round(n * 10) / 10;
  return `M${r(x0)} ${r(a0)} C${r(xm)} ${r(a0)} ${r(xm)} ${r(b0)} ${r(x1)} ${r(b0)} L${r(x1)} ${r(b1)} C${r(xm)} ${r(b1)} ${r(xm)} ${r(a1)} ${r(x0)} ${r(a1)} Z`;
}

/* ---------------------------------------------------------------- «Día a día» y «Hoja» */

export type BalanceView = "graficas" | "dias" | "hoja";
export const BALANCE_VIEWS: { value: BalanceView; label: string }[] = [
  { value: "graficas", label: "Gráficas" },
  { value: "dias", label: "Día a día" },
  { value: "hoja", label: "Hoja" },
];
export const readView = (raw: string | null): BalanceView => BALANCE_VIEWS.find((v) => v.value === raw)?.value ?? "graficas";

export const SECTION_LABELS: Record<string, string> = { income: "Entró", fixed: "Fijo", debts: "Deuda", daily: "Día a día" };
const OUT_LABELS: Record<BalanceDay["out"][number]["section"], string> = { fixed: "Fijos", debts: "Deudas", daily: "Día a día" };
const TILE_ORDER: BalanceMovement["section"][] = ["income", "fixed", "debts", "daily", "transfer", "adjustment"];

/** El color de un movimiento: una deuda con capital e intereses lleva los dos. */
export function moveColor(m: BalanceMovement): BalanceColor | "debt" | "move" {
  if (m.section === "income") return "in";
  if (m.section === "fixed") return "fixed";
  if (m.section === "daily") return "daily";
  if (m.section === "debts") {
    if (m.groups.capital > 0 && m.groups.costs > 0) return "debt";
    if (m.groups.capital > 0) return "capital";
    if (m.groups.costs > 0) return "costs";
    return "unsplit";
  }
  return "move";
}

/** De dónde salió y qué fue: «Ahorros · Mercado · Supermercado La 10», «Ahorros · capital $ 530.000 · intereses…». */
export function moveSub(m: BalanceMovement, currency: string): string {
  const fm = (v: number) => moneyText(v, currency);
  const bits: string[] = [];
  if (m.accountName) bits.push(m.accountName);
  if (m.category && m.category !== m.title && m.category !== m.name) bits.push(m.category);
  if (!m.category && m.section === "daily") bits.push("sin categoría");
  if (m.detail) bits.push(m.detail);
  if (m.section === "debts") {
    if (m.groups.capital > 0 && m.groups.costs > 0) bits.push(`capital ${fm(m.groups.capital)} · intereses y seguros ${fm(m.groups.costs)}`);
    else if (m.groups.capital > 0) bits.push("todo bajó la deuda");
    else if (m.groups.costs > 0) bits.push("intereses y seguros");
    else bits.push("sin desglose de intereses");
  } else if (m.section === "transfer") bits.push(m.effect === 0 ? "entre tus cuentas" : m.effect > 0 ? "llegó de otro libro u otra cuenta" : "salió a otro libro u otra cuenta");
  else if (m.section === "adjustment") bits.push(m.effect < 0 ? "cuadre con el banco: bajó tu saldo" : "cuadre con el banco: subió tu saldo");
  if (m.projected) bits.push(m.late ? "ya pasó su fecha y no se ha pagado" : "proyectado");
  if (m.estimated) bits.push("valor aproximado");
  return bits.join(" · ");
}

/** «16 % de lo que salió ese día» (con lo que falta, si es de hoy en adelante). */
export function movePctText(m: BalanceMovement): string {
  if (m.dayPct === null) return "";
  if (m.dayPct === 100) return m.section === "income" ? "lo único que entra ese día" : "lo único que sale ese día";
  return `${pctText(m.dayPct)} de lo que ${m.section === "income" ? (m.projected ? "entra" : "entró") : m.projected ? "sale" : "salió"} ese día`;
}

/** En qué se fue el día: «Deudas 92,5 % · Día a día 7,5 %» o «todo en deudas». */
export function daySharesText(day: BalanceDay): string {
  if (!day.out.length) return "";
  if (day.out.length === 1) return `todo en ${OUT_LABELS[day.out[0].section].toLowerCase()}`;
  return [...day.out]
    .sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))
    .map((s) => `${OUT_LABELS[s.section]} ${pctText(s.pct ?? 0)}`)
    .join(" · ");
}

/** Los movimientos de un día, juntos por lo que son y del más grande al más pequeño (primero lo que ya pasó). */
export function sortTiles(moves: BalanceMovement[]): BalanceMovement[] {
  return [...moves].sort(
    (a, b) => Number(a.projected) - Number(b.projected) || TILE_ORDER.indexOf(a.section) - TILE_ORDER.indexOf(b.section) || b.amount - a.amount || a.name.localeCompare(b.name, "es"),
  );
}

const nextDay = (key: string, n: number) => {
  const [y, m, d] = partsOf(key);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

export type TimelineItem = { kind: "day"; day: BalanceDay } | { kind: "quiet"; from: string; to: string; future: boolean };

/** Los días en orden; los que no tienen nada van juntos en un renglón (aparte los que pasaron y los que vienen). */
export function dayTimeline(days: BalanceDay[], from: string, to: string, today: string): TimelineItem[] {
  const out: TimelineItem[] = [];
  const quiet = (a: string, b: string) => {
    if (a > b) return;
    // Hoy sin movimientos cuenta con lo que ya pasó.
    if (a <= today && b > today) {
      out.push({ kind: "quiet", from: a, to: today, future: false }, { kind: "quiet", from: nextDay(today, 1), to: b, future: true });
      return;
    }
    out.push({ kind: "quiet", from: a, to: b, future: a > today });
  };
  let cursor = from;
  for (const day of days) {
    quiet(cursor, nextDay(day.date, -1));
    out.push({ kind: "day", day });
    cursor = nextDay(day.date, 1);
  }
  quiet(cursor, to);
  return out;
}

/** Un valor de la hoja, sin el signo de la moneda: «1.250.000» o «−5.000» (en otras monedas, con centavos). */
export function cellText(value: number, currency: string): string {
  return moneyText(value, currency).replace(/(\$|\b[A-Z]{3})\u00a0/, "");
}

/** El encabezado de una columna: «20» y «dom», «14 dic» y «a 20 dic», o «dic» y «2026». */
export function sheetColumnLabel(b: BalanceBucket, granularity: BalanceGranularity): { top: string; sub: string } {
  if (granularity === "day") return { top: dayShort(b.from), sub: weekdayOf(b.from).slice(0, 3) };
  if (granularity === "week") return { top: dayShort(b.from), sub: b.from === b.to ? "" : `al ${dayShort(b.to)}` };
  return { top: monthShort(b.key), sub: b.key.slice(0, 4) };
}

/** Lo más grande de un día (para el globito de la gráfica): los nombres y cuántos quedaron por fuera. */
export function topMoves(moves: BalanceMovement[], income: boolean, max = 4): { shown: BalanceMovement[]; more: number } {
  const mine = moves.filter((m) => (income ? m.section === "income" : m.section === "fixed" || m.section === "debts" || m.section === "daily")).sort((a, b) => b.amount - a.amount);
  return { shown: mine.slice(0, max), more: Math.max(0, mine.length - max) };
}
