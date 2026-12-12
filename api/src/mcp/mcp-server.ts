import { HttpException } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { MEAL_SLOTS, PREPS } from '../nutrition/assistant/tool-items';
import type { NutritionToolsService, ToolResult } from '../nutrition/assistant/tools.service';

/** Lo primero que lee el asistente al conectarse (las primeras 512 letras deben bastar solas). */
export const INSTRUCTIONS = [
  'HabitFer conecta con NutriFer, el diario de comida de la persona (comida colombiana, calorías y macros).',
  'Para anotar lo de una foto o lo que te cuente: 1) identifica cada alimento y calcula sus gramos;',
  '2) búscalo con buscar_alimentos (nombres sencillos de Colombia); 3) muéstrale la lista con gramos y kcal y',
  'pídele que confirme; 4) anótalo con anotar_comida usando el alimento_id de la base, o como estimado',
  '(nombre y kcal) si no hay nada parecido. Habla siempre en español sencillo.',
  'Más: ver_dia dice qué lleva hoy frente a su meta; borrar_anotaciones corrige un error; ver_informe trae sus',
  'promedios y su peso para aconsejarle. No es consejo médico.',
].join(' ');

const DATE = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha va como AAAA-MM-DD.')
  .describe('Día en formato AAAA-MM-DD. Si no se manda, es hoy (hora de Colombia).');

const MEAL = z
  .enum(MEAL_SLOTS)
  .describe(
    'Comida del día: DESAYUNO, MEDIAS_NUEVES (media mañana), ALMUERZO, ONCES (media tarde) o COMIDA (la cena). ' +
      'Si no se sabe, no la mandes: se usa la de la hora actual en Colombia.',
  );

const ITEM = z
  .object({
    alimento_id: z
      .string()
      .max(40)
      .optional()
      .describe('El id de buscar_alimentos. Úsalo siempre que haya algo parecido en la base.'),
    gramos: z
      .number()
      .min(1)
      .max(5000)
      .optional()
      .describe('Lo que se comió en total, en gramos (con alimento_id). Si no hay gramos ni medida, va la medida por defecto.'),
    medida: z
      .string()
      .max(80)
      .optional()
      .describe('Una medida casera del alimento, escrita igual que en «medidas» de buscar_alimentos (p. ej. «Arepa mediana»).'),
    cantidad: z
      .number()
      .min(0.05)
      .max(50)
      .optional()
      .describe('Cuántas de esa medida (o de la medida por defecto, o cuántos platos si es un plato por partes). Por defecto 1.'),
    preparacion: z.enum(PREPS).optional().describe('Cómo se preparó: COCIDO, ASADO, SUDADO o FRITO.'),
    aceite_g: z.number().min(0).max(300).optional().describe('Aceite que absorbió (si fue frito), en gramos.'),
    nombre: z
      .string()
      .min(1)
      .max(80)
      .optional()
      .describe('Solo para un estimado (sin alimento_id): el nombre del plato o alimento.'),
    kcal: z.number().min(1).max(5000).optional().describe('Solo para un estimado: las calorías.'),
    proteina_g: z.number().min(0).max(500).optional().describe('Estimado: proteína en gramos.'),
    grasa_g: z.number().min(0).max(500).optional().describe('Estimado: grasa en gramos.'),
    carbohidratos_g: z.number().min(0).max(1000).optional().describe('Estimado: carbohidratos en gramos.'),
  })
  .describe('Un alimento: de la base (alimento_id + gramos o medida) o un estimado (nombre + kcal y macros).');

/** El mensaje de un error de la app, para el asistente. */
function messageOf(err: unknown): string {
  if (err instanceof HttpException) {
    const r = err.getResponse();
    if (typeof r === 'string') return r;
    const m = (r as { message?: unknown }).message;
    return Array.isArray(m) ? m.join(' ') : typeof m === 'string' ? m : err.message;
  }
  return 'Algo falló en NutriFer. Intenta otra vez en un momento.';
}

/** El resultado de una herramienta: la frase y los datos (JSON); los errores vuelven con isError y el porqué. */
async function run(fn: () => Promise<ToolResult>): Promise<CallToolResult> {
  try {
    const r = await fn();
    const hasData = Object.keys(r.datos).length > 0;
    return {
      content: [{ type: 'text', text: hasData ? `${r.texto}\n\n${JSON.stringify(r.datos)}` : r.texto }],
    };
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: messageOf(err) }] };
  }
}

/** Un servidor MCP para una persona (sin estado: uno por pedido, ya con su permiso revisado). */
export function buildMcpServer(userId: string, tools: NutritionToolsService): McpServer {
  const server = new McpServer({ name: 'habitfer', title: 'HabitFer', version: '1.0.0' }, { instructions: INSTRUCTIONS });

  server.registerTool(
    'buscar_alimentos',
    {
      title: 'Buscar alimentos en NutriFer',
      description:
        'Busca en la base de NutriFer (tabla colombiana del ICBF, platos típicos, empacados y los alimentos propios ' +
        'de la persona). Úsala antes de anotar, una vez por cada alimento, con nombres sencillos de Colombia ' +
        '(«arroz blanco», «arepa de maíz», «pechuga a la plancha»). Devuelve el alimento_id, los valores por 100 g y ' +
        'sus medidas caseras con gramos y kcal.',
      inputSchema: {
        texto: z.string().min(2).max(80).describe('Lo que se busca, p. ej. «papa criolla».'),
        limite: z.number().int().min(1).max(15).optional().describe('Cuántos resultados (6 por defecto).'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ texto, limite }) => run(() => tools.searchFoods(userId, texto, limite ?? 6)),
  );

  server.registerTool(
    'anotar_comida',
    {
      title: 'Anotar en el diario de NutriFer',
      description:
        'Anota en el diario lo que comió la persona, en una comida del día. Antes, muéstrale lo que vas a anotar ' +
        '(alimento, cantidad y kcal) y espera su «sí». Cada elemento va de la base (alimento_id con gramos o medida) ' +
        'o, si no hay nada parecido, como estimado (nombre y kcal, y si puedes proteína, grasa y carbohidratos). ' +
        'Prefiere siempre la base: sus valores son más confiables. Todo se anota junto o nada.',
      inputSchema: {
        items: z.array(ITEM).min(1).max(20).describe('Lo que se comió.'),
        comida: MEAL.optional(),
        fecha: DATE.optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ items, comida, fecha }) => run(() => tools.logMeal(userId, { items, comida, fecha })),
  );

  server.registerTool(
    'ver_dia',
    {
      title: 'Ver el día en NutriFer',
      description:
        'Lo anotado en un día por comidas (con los ids de cada anotación), el total frente a la meta de calorías y ' +
        'macros, lo que falta y el agua. Para hoy dice también la hora de Colombia y la comida que toca.',
      inputSchema: { fecha: DATE.optional() },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ fecha }) => run(() => tools.day(userId, fecha)),
  );

  server.registerTool(
    'borrar_anotaciones',
    {
      title: 'Borrar anotaciones del diario',
      description:
        'Borra anotaciones del diario por su id (salen en anotar_comida y en ver_dia). Úsala solo cuando la persona ' +
        'lo pida, por ejemplo para corregir algo que quedó mal.',
      inputSchema: {
        ids: z.array(z.string().min(1).max(40)).min(1).max(20).describe('Los ids de las anotaciones.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ ids }) => run(() => tools.removeEntries(userId, ids)),
  );

  server.registerTool(
    'ver_informe',
    {
      title: 'Ver el informe de la dieta',
      description:
        'El informe de NutriFer en Markdown: perfil y metas, promedios de los días completos, por comida y por grupo, ' +
        'lo que más aporta, peso y tendencia, ayuno y cada día con lo que se comió. Para aconsejar sobre la dieta.',
      inputSchema: {
        dias: z.number().int().min(1).max(92).optional().describe('Cuántos días hacia atrás (14 por defecto).'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ dias }) => run(() => tools.report(userId, dias ?? 14)),
  );

  return server;
}
