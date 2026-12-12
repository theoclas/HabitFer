/** Lo que manda un asistente conectado (Claude, ChatGPT) para anotar: piezas puras, con pruebas. */
import type { MealSlot } from '@prisma/client';
import type { EntryInput, FoodForEntry, Prep } from '../entry.utils';
import { normalize } from '../search.utils';

export const MEAL_SLOTS = ['DESAYUNO', 'MEDIAS_NUEVES', 'ALMUERZO', 'ONCES', 'COMIDA'] as const;
export const PREPS = ['COCIDO', 'ASADO', 'SUDADO', 'FRITO'] as const;

/** Un elemento de «anotar_comida» tal como lo manda el asistente. */
export type ToolItem = {
  alimento_id?: string;
  gramos?: number;
  medida?: string;
  cantidad?: number;
  preparacion?: Prep;
  aceite_g?: number;
  nombre?: string;
  kcal?: number;
  proteina_g?: number;
  grasa_g?: number;
  carbohidratos_g?: number;
};

/** De la base de NutriFer (con su id). */
export type FoodItem = {
  kind: 'food';
  foodId: string;
  grams?: number;
  medida?: string;
  quantity?: number;
  prep: Prep | null;
  oilGrams: number | null;
};

/** Un estimado del asistente: se guarda como registro rápido. */
export type QuickItem = { kind: 'quick'; name: string; kcal: number; protein: number; fat: number; carbs: number };

/** Error con el mensaje para el asistente (vuelve como resultado con error, no como fallo). */
export class ToolInputError extends Error {}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Comida del día por la hora de Colombia: así queda bien aunque el asistente no diga cuál. */
export function mealForTime(hour: number, minute = 0): MealSlot {
  const t = hour * 60 + minute;
  if (t < 4 * 60) return 'COMIDA';
  if (t < 10 * 60) return 'DESAYUNO';
  if (t < 11 * 60 + 30) return 'MEDIAS_NUEVES';
  if (t < 15 * 60) return 'ALMUERZO';
  if (t < 18 * 60) return 'ONCES';
  return 'COMIDA';
}

/** Qué es cada elemento: de la base (con su id) o un estimado (nombre y kcal). `n` es su número, para el mensaje. */
export function classifyItem(item: ToolItem, n: number): FoodItem | QuickItem {
  const id = item.alimento_id?.trim();
  if (id)
    return {
      kind: 'food',
      foodId: id,
      grams: item.gramos,
      medida: item.medida?.trim() || undefined,
      quantity: item.cantidad,
      prep: item.preparacion ?? null,
      oilGrams: item.aceite_g ?? null,
    };
  const name = item.nombre?.replace(/\s+/g, ' ').trim();
  if (!name || item.kcal === undefined)
    throw new ToolInputError(
      `El elemento ${n} necesita alimento_id (de buscar_alimentos), o nombre y kcal si es un estimado.`,
    );
  return {
    kind: 'quick',
    name: name.slice(0, 80),
    kcal: Math.round(item.kcal),
    protein: r1(item.proteina_g ?? 0),
    fat: r1(item.grasa_g ?? 0),
    carbs: r1(item.carbohidratos_g ?? 0),
  };
}

/**
 * La entrada de computeEntry para un alimento de la base. `medida` por su nombre (si no existe, error con las que
 * hay), si no `gramos` (el total que se comió) y si no la medida por defecto × `cantidad`. Un plato por partes
 * (bandeja paisa…) se anota por platos: los gramos se vuelven «cuántos platos».
 */
export function entryInputFor(food: FoodForEntry, item: FoodItem, n: number): EntryInput {
  const base = { prep: item.prep, oilGrams: item.oilGrams };
  if (item.medida) {
    const wanted = normalize(item.medida);
    const portion = food.portions.find((p) => normalize(p.label) === wanted);
    if (!portion) {
      const options = food.portions.map((p) => `«${p.label}» (${Math.round(p.grams)} g)`).join(', ');
      throw new ToolInputError(
        `El elemento ${n}: «${item.medida}» no es una medida de ${food.name}. ` +
          (options ? `Sus medidas son ${options}; ` : '') +
          'o manda los gramos.',
      );
    }
    return { ...base, portionId: portion.id, quantity: item.quantity ?? 1 };
  }
  if (food.parts.length > 0) {
    const plate = food.parts.reduce((g, p) => g + p.grams, 0);
    const byGrams = item.grams !== undefined && plate > 0 ? Math.round((item.grams / plate) * 100) / 100 : undefined;
    const quantity = item.quantity ?? byGrams ?? 1;
    return { ...base, quantity: Math.min(50, Math.max(0.05, quantity)) };
  }
  if (item.grams !== undefined) return { ...base, grams: item.grams };
  return { ...base, quantity: item.quantity ?? 1 };
}
