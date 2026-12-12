import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type MealEntry, type MealSlot } from '@prisma/client';
import { localTodayKey, toDateKey } from '../../common/date.utils';
import { PrismaService } from '../../prisma/prisma.service';
import { DEFAULT_WATER_GOAL_ML } from '../diary.constants';
import { asFood, checkedDate, computeOr400, FOOD_FOR_ENTRY, totalsOf } from '../entry.shared';
import { amountText } from '../entry.utils';
import { NutriHabitsService } from '../habits/nutri-habits.service';
import { MEAL_ORDER, mealNames } from '../meals';
import { roundTotals, sumTotals } from '../nutrition-math';
import { renderAssistantMarkdown } from './assistant-report';
import { AssistantService } from './assistant.service';
import { classifyItem, entryInputFor, mealForTime, ToolInputError, type ToolItem } from './tool-items';

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Lo que devuelve cada herramienta: una frase para el asistente y los datos. */
export type ToolResult = { texto: string; datos: Record<string, unknown> };

/** Una anotación, corta, para el asistente. */
function entryLite(e: MealEntry) {
  const amount = amountText(e);
  return {
    id: e.id,
    nombre: e.name,
    ...(amount ? { cantidad: amount } : {}),
    kcal: Math.round(e.kcal),
    proteina_g: r1(e.protein),
    grasa_g: r1(e.fat),
    carbohidratos_g: r1(e.carbs),
    ...(e.quick ? { estimado: true } : {}),
  };
}

const kcalText = (n: number) => Math.round(n).toLocaleString('es-CO');

/** La hora de ahora en el servidor (America/Bogota en producción). */
function nowLocal(now = new Date()) {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return { time: `${hh}:${mm}`, meal: mealForTime(now.getHours(), now.getMinutes()) };
}

/**
 * Las herramientas de NutriFer para un asistente conectado (Claude o ChatGPT, por MCP): buscar en la base, ver el
 * día, anotar lo que se comió (de la base o como estimado), borrar anotaciones y leer el informe.
 */
@Injectable()
export class NutritionToolsService {
  constructor(
    private prisma: PrismaService,
    private assistant: AssistantService,
    private nutriHabits: NutriHabitsService,
  ) {}

  async searchFoods(userId: string, texto: string, limite: number): Promise<ToolResult> {
    const r = await this.assistant.searchFoods(userId, texto, limite);
    const resultados = r.results.map((f) => ({
      alimento_id: f.id,
      nombre: f.name,
      ...(f.brand ? { marca: f.brand } : {}),
      ...(f.category ? { categoria: f.category } : {}),
      ...(f.own ? { propio: true } : {}),
      ...(f.isDish ? { plato_por_partes: true } : {}),
      por_100g: {
        kcal: Math.round(f.per100g.kcal),
        proteina_g: r1(f.per100g.protein),
        grasa_g: r1(f.per100g.fat),
        carbohidratos_g: r1(f.per100g.carbs),
        ...(f.per100g.fiber != null ? { fibra_g: r1(f.per100g.fiber) } : {}),
      },
      medidas: f.portions.map((p) => ({
        medida: p.label,
        gramos: r1(p.grams),
        kcal: p.kcal,
        ...(p.isDefault ? { por_defecto: true } : {}),
      })),
      ...(f.seals.length ? { sellos: f.seals } : {}),
    }));
    return {
      texto: resultados.length
        ? `${resultados.length} resultado(s) para «${texto}».`
        : `Nada para «${texto}». Prueba con un nombre más sencillo o anótalo como estimado (nombre y kcal).`,
      datos: { busqueda: texto, resultados },
    };
  }

  /** Lo anotado en un día, por comidas, frente a la meta. */
  private async daySummary(userId: string, dateKey: string) {
    const date = checkedDate(dateKey);
    const [entries, profile, extra] = await Promise.all([
      this.prisma.mealEntry.findMany({ where: { userId, date }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
      this.prisma.nutritionProfile.findUnique({ where: { userId } }),
      this.prisma.nutritionDay.findUnique({ where: { userId_date: { userId, date } } }),
    ]);
    const names = mealNames(profile?.mealNames);
    const comidas = MEAL_ORDER.map((slot) => {
      const list = entries.filter((e) => e.meal === slot);
      return {
        comida: slot,
        nombre: names[slot],
        kcal: Math.round(list.reduce((s, e) => s + e.kcal, 0)),
        anotaciones: list.map(entryLite),
      };
    });
    const t = roundTotals(sumTotals(entries.map(totalsOf)));
    const meta = profile
      ? {
          kcal: profile.kcalTarget,
          proteina_g: profile.proteinTarget,
          grasa_g: profile.fatTarget,
          carbohidratos_g: profile.carbsTarget,
        }
      : null;
    return {
      names,
      datos: {
        fecha: dateKey,
        comidas,
        total: {
          kcal: Math.round(t.kcal),
          proteina_g: r1(t.protein),
          grasa_g: r1(t.fat),
          carbohidratos_g: r1(t.carbs),
          fibra_g: r1(t.fiber),
        },
        meta,
        faltan_kcal: meta ? Math.round(meta.kcal - t.kcal) : null,
        agua_ml: extra?.waterMl ?? 0,
        meta_agua_ml: profile?.waterGoalMl ?? DEFAULT_WATER_GOAL_ML,
      },
    };
  }

  /** Cómo va el día, en una frase. */
  private dayLine(d: { total: { kcal: number }; meta: { kcal: number } | null; faltan_kcal: number | null }, today: boolean) {
    const when = today ? 'Hoy llevas' : 'Ese día suma';
    if (!d.meta) return `${when} ${kcalText(d.total.kcal)} kcal (aún no hay meta en NutriFer).`;
    const left = d.faltan_kcal ?? 0;
    const tail = left >= 0 ? `te quedan ${kcalText(left)}` : `te pasaste por ${kcalText(-left)}`;
    return `${when} ${kcalText(d.total.kcal)} de ${kcalText(d.meta.kcal)} kcal: ${tail}.`;
  }

  async day(userId: string, fecha?: string): Promise<ToolResult> {
    const today = localTodayKey();
    const dateKey = fecha ?? today;
    const { datos } = await this.daySummary(userId, dateKey);
    const now = nowLocal();
    const isToday = dateKey === today;
    const count = datos.comidas.reduce((n, c) => n + c.anotaciones.length, 0);
    return {
      texto: `${dateKey}: ${count} anotación(es). ${this.dayLine(datos, isToday)}`,
      datos: { ...datos, ...(isToday ? { hora_colombia: now.time, comida_de_ahora: now.meal } : {}) },
    };
  }

  /**
   * Anota varias cosas en una comida (todo o nada). De la base: con su id y gramos o medida. Estimados: como
   * registro rápido con su nombre, kcal y macros. Luego marca los hábitos de HabitFer conectados.
   */
  async logMeal(userId: string, input: { fecha?: string; comida?: MealSlot; items: ToolItem[] }): Promise<ToolResult> {
    const dateKey = input.fecha ?? localTodayKey();
    const date = checkedDate(dateKey);
    const meal = input.comida ?? nowLocal().meal;
    try {
      const items = input.items.map((item, i) => classifyItem(item, i + 1));
      const ids = [...new Set(items.flatMap((it) => (it.kind === 'food' ? [it.foodId] : [])))];
      const foods = ids.length
        ? await this.prisma.food.findMany({
            where: { id: { in: ids }, OR: [{ ownerId: null }, { ownerId: userId }] },
            include: FOOD_FOR_ENTRY,
          })
        : [];
      const byId = new Map(foods.map((f) => [f.id, f]));
      const base = Date.now();
      const rows: Prisma.MealEntryUncheckedCreateInput[] = items.map((it, i) => {
        // Un milisegundo de diferencia para que queden en el orden en que se mandaron.
        const common = { userId, date, meal, createdAt: new Date(base + i) };
        if (it.kind === 'quick')
          return {
            ...common,
            quick: true,
            name: it.name,
            quantity: 1,
            kcal: it.kcal,
            protein: it.protein,
            fat: it.fat,
            carbs: it.carbs,
          };
        const food = byId.get(it.foodId);
        if (!food)
          throw new ToolInputError(
            `El elemento ${i + 1}: el alimento ${it.foodId} no existe. Búscalo otra vez con buscar_alimentos.`,
          );
        const v = computeOr400(food, entryInputFor(asFood(food), it, i + 1));
        return {
          ...common,
          foodId: food.id,
          name: v.name,
          portionLabel: v.portionLabel,
          portionGrams: v.portionGrams,
          quantity: v.quantity,
          grams: v.grams,
          ...v.totals,
          parts: v.parts ?? Prisma.DbNull,
          prep: v.prep,
          oilGrams: v.oilGrams,
        };
      });
      const created = await this.prisma.$transaction(rows.map((data) => this.prisma.mealEntry.create({ data })));
      await this.nutriHabits.syncDay(userId, dateKey).catch(() => undefined);
      const { names, datos } = await this.daySummary(userId, dateKey);
      const kcal = Math.round(created.reduce((s, e) => s + e.kcal, 0));
      return {
        texto:
          `Anotado en ${names[meal]} (${dateKey}): ${created.length} cosa(s), ${kcalText(kcal)} kcal. ` +
          this.dayLine(datos, dateKey === localTodayKey()) +
          ' Si algo quedó mal, bórralo con borrar_anotaciones (ids en «anotado»).',
        datos: { anotado: created.map(entryLite), kcal_anotadas: kcal, comida: meal, dia: datos },
      };
    } catch (err) {
      if (err instanceof ToolInputError) throw new BadRequestException(err.message);
      throw err;
    }
  }

  /** Borra anotaciones de la persona por su id (por ejemplo, lo que se anotó mal). */
  async removeEntries(userId: string, ids: string[]): Promise<ToolResult> {
    const unique = [...new Set(ids)];
    const rows = await this.prisma.mealEntry.findMany({ where: { id: { in: unique }, userId } });
    if (rows.length === 0) throw new NotFoundException('Esas anotaciones no existen o ya se borraron.');
    await this.prisma.mealEntry.deleteMany({ where: { id: { in: rows.map((r) => r.id) }, userId } });
    for (const key of new Set(rows.map((r) => toDateKey(r.date))))
      await this.nutriHabits.syncDay(userId, key).catch(() => undefined);
    const found = new Set(rows.map((r) => r.id));
    const missing = unique.filter((id) => !found.has(id));
    const kcal = Math.round(rows.reduce((s, e) => s + e.kcal, 0));
    return {
      texto: `Borradas ${rows.length} anotación(es) (${kcalText(kcal)} kcal).${missing.length ? ` ${missing.length} no existían.` : ''}`,
      datos: {
        borradas: rows.map((e) => ({ ...entryLite(e), fecha: toDateKey(e.date), comida: e.meal })),
        ...(missing.length ? { no_encontradas: missing } : {}),
      },
    };
  }

  /** El informe de la dieta (el mismo de «Copiar informe»), en Markdown. */
  async report(userId: string, dias: number): Promise<ToolResult> {
    const report = await this.assistant.report(userId, { days: dias });
    return { texto: renderAssistantMarkdown(report), datos: {} };
  }
}
