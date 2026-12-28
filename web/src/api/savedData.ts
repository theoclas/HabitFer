/**
 * Qué datos en pantalla salieron de la copia guardada en el teléfono (sin conexión, o si el servidor no respondió a
 * tiempo). El service worker les pone la cabecera `x-hf-saved-at` con el momento en que se guardaron; aquí se lleva la
 * cuenta por dirección para poder decirlo en pantalla.
 */
export const SAVED_AT_HEADER = "x-hf-saved-at";

/** Lo que se pide una vez y se usa en todas las pantallas: sigue contando al pasar a otra. */
const SHARED = ["/fernance/accounts", "/fernance/categories"];

let saved = new Map<string, number>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Anota una respuesta: con la cabecera, son datos guardados; sin ella, llegaron del servidor y ya no lo son. */
export function trackResponse(url: string, savedAt: unknown) {
  const path = url.split("?")[0];
  const at = typeof savedAt === "string" ? Date.parse(savedAt) : NaN;
  if (Number.isFinite(at)) {
    if (saved.get(path) === at) return;
    saved = new Map(saved).set(path, at);
    emit();
  } else if (saved.has(path)) {
    saved = new Map(saved);
    saved.delete(path);
    emit();
  }
}

/** Al pasar a otra pantalla, lo de la anterior ya no está a la vista (lo compartido sí). `all`: olvidar todo. */
export function forgetSaved(all = false) {
  const next = new Map(all ? [] : [...saved].filter(([path]) => SHARED.includes(path)));
  if (next.size === saved.size) return;
  saved = next;
  emit();
}

/** El momento del dato guardado más viejo de una app (null = todo llegó del servidor). */
export function oldestSaved(prefix: string): number | null {
  let oldest: number | null = null;
  for (const [path, at] of saved) if (path.startsWith(prefix) && (oldest === null || at < oldest)) oldest = at;
  return oldest;
}

export function subscribeSaved(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** «de las 3:45 p. m.» si es de hoy; si no, «del 27 dic, 3:45 p. m.». */
export function savedLabel(at: number, now: number = Date.now()): string {
  const zone = { timeZone: "America/Bogota" };
  const day = (t: number) => new Date(t).toLocaleDateString("en-CA", zone);
  const h24 = new Date(at).toLocaleTimeString("en-GB", { ...zone, hour: "2-digit", minute: "2-digit" });
  const [h, m] = h24.split(":").map(Number);
  const time = `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "a. m." : "p. m."}`;
  if (day(at) === day(now)) return `de ${h % 12 === 1 ? "la" : "las"} ${time}`;
  const months = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  const [, month, d] = day(at).split("-").map(Number);
  return `del ${d} ${months[month - 1]}, ${time}`;
}
