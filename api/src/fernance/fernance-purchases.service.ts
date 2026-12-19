import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { FinancePurchase, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { PurchaseDto } from './dto/purchase.dto';
import {
  addDaysKey,
  addMonthsKey,
  altDownOf,
  checkPurchase,
  fmtMoney,
  MAX_PURCHASE_TERM,
  moneyStr,
  PURCHASE_VARIANT_NAMES,
  PURCHASE_VARIANTS,
  purchaseConclusion,
  purchasePlan,
  type PurchaseInput,
  type PurchaseOutcome,
} from './engine';
import { runEngine } from './fernance-credit-finance.utils';
import { FernanceForecastService } from './fernance-forecast.service';
import { roundMoney } from './fernance.utils';

/** Máximo de compras guardadas por persona. */
export const MAX_PURCHASES = 30;

const MONEY_FIELDS = [
  'price',
  'downPayment',
  'insurance',
  'fuel',
  'maintenance',
  'parking',
  'otherMonthly',
  'soat',
  'taxes',
  'replacedMonthly',
  'altDownPayment',
] as const;

/** Lo que se guarda de una compra (sin el nombre, que va en su columna). */
type PurchaseInputs = Omit<PurchaseDto, 'name'>;

function inputsJson(dto: PurchaseDto): Prisma.InputJsonValue {
  const out: Record<string, number | null> = {};
  for (const k of MONEY_FIELDS) out[k] = dto[k] ?? null;
  out.eaPercent = dto.eaPercent ?? null;
  out.termMonths = dto.termMonths ?? null;
  out.horizonMonths = dto.horizonMonths ?? 24;
  return out;
}

/** Lee lo guardado sin confiar en su forma (un respaldo viejo o una edición a mano no rompen nada). */
export function parseInputs(json: unknown): PurchaseInputs {
  const o =
    json && typeof json === 'object' && !Array.isArray(json)
      ? (json as Record<string, unknown>)
      : {};
  const num = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  const horizon = num(o.horizonMonths);
  return {
    price: num(o.price) ?? 0,
    downPayment: num(o.downPayment) ?? 0,
    eaPercent: num(o.eaPercent),
    termMonths: num(o.termMonths),
    insurance: num(o.insurance),
    fuel: num(o.fuel),
    maintenance: num(o.maintenance),
    parking: num(o.parking),
    otherMonthly: num(o.otherMonthly),
    soat: num(o.soat),
    taxes: num(o.taxes),
    replacedMonthly: num(o.replacedMonthly),
    altDownPayment: num(o.altDownPayment),
    horizonMonths:
      horizon === 12 || horizon === 24 || horizon === 36 ? horizon : 24,
  };
}

const MAX_MONEY = 999_999_999_999;
const isMoney = (v: number | null | undefined) =>
  v === null ||
  v === undefined ||
  (v >= 0 && v <= MAX_MONEY && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6);

/**
 * Una compra de un respaldo: se revisa como si la escribieras (montos, tasa, plazo y que cuadre). Devuelve lo que se
 * guarda, o null si no pasa (esa compra se salta).
 */
export function purchaseFromBackup(
  name: string,
  raw: unknown,
): Prisma.InputJsonValue | null {
  const x = parseInputs(raw);
  if (!MONEY_FIELDS.every((k) => isMoney(x[k]))) return null;
  if (
    x.eaPercent !== null &&
    x.eaPercent !== undefined &&
    (x.eaPercent < 0 || x.eaPercent > 1000)
  )
    return null;
  if (
    x.termMonths !== null &&
    x.termMonths !== undefined &&
    (!Number.isInteger(x.termMonths) ||
      x.termMonths < 1 ||
      x.termMonths > MAX_PURCHASE_TERM)
  )
    return null;
  try {
    checkPurchase(engineInput(name, x));
  } catch {
    return null;
  }
  return inputsJson({ name, ...x });
}

function engineInput(name: string, x: PurchaseInputs): PurchaseInput {
  return {
    name,
    price: x.price,
    downPayment: x.downPayment,
    eaPercent: x.eaPercent ?? null,
    termMonths: x.termMonths ?? null,
    insurance: x.insurance ?? null,
    fuel: x.fuel ?? null,
    maintenance: x.maintenance ?? null,
    parking: x.parking ?? null,
    otherMonthly: x.otherMonthly ?? null,
    soat: x.soat ?? null,
    taxes: x.taxes ?? null,
    replacedMonthly: x.replacedMonthly ?? null,
    altDownPayment: x.altDownPayment ?? null,
  };
}

/**
 * «¿Puedo permitirme esta compra?» (sección 21): la cuota, lo que cuesta tenerla, los intereses, lo que ahorras en
 * transporte, la carga nueva, la plata que te queda y cómo cambian tus deudas, en seis opciones (ahora, en 3 o 6
 * meses, con más cuota inicial, de contado y no comprar). Cada opción es un escenario del simulador de la fase 4 con tus
 * datos leídos una sola vez. Nada de esto mueve plata ni cambia tus deudas.
 */
@Injectable()
export class FernancePurchasesService {
  constructor(
    private prisma: PrismaService,
    private forecast: FernanceForecastService,
  ) {}

  private out(row: FinancePurchase) {
    return {
      id: row.id,
      name: row.name,
      inputs: parseInputs(row.inputs),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async row(userId: string, id: string) {
    const row = await this.prisma.financePurchase.findFirst({
      where: { id, userId },
    });
    if (!row) throw new NotFoundException('No encontré esa compra.');
    return row;
  }

  async list(userId: string) {
    const rows = await this.prisma.financePurchase.findMany({
      where: { userId },
      orderBy: [{ updatedAt: 'desc' }],
    });
    return rows.map((r) => this.out(r));
  }

  async create(userId: string, dto: PurchaseDto) {
    runEngine(() => checkPurchase(engineInput(dto.name, dto)));
    const count = await this.prisma.financePurchase.count({
      where: { userId },
    });
    if (count >= MAX_PURCHASES)
      throw new BadRequestException(
        `Puedes guardar hasta ${MAX_PURCHASES} compras: borra una que ya no uses.`,
      );
    const row = await this.prisma.financePurchase.create({
      data: { userId, name: dto.name.trim(), inputs: inputsJson(dto) },
    });
    return this.out(row);
  }

  async update(userId: string, id: string, dto: PurchaseDto) {
    await this.row(userId, id);
    runEngine(() => checkPurchase(engineInput(dto.name, dto)));
    const row = await this.prisma.financePurchase.update({
      where: { id },
      data: { name: dto.name.trim(), inputs: inputsJson(dto) },
    });
    return this.out(row);
  }

  /** Borra la compra guardada (solo la simulación). */
  async remove(userId: string, id: string) {
    await this.row(userId, id);
    await this.prisma.financePurchase.delete({ where: { id } });
    return { ok: true };
  }

  preview(userId: string, dto: PurchaseDto) {
    return this.evaluate(
      userId,
      engineInput(dto.name.trim(), dto),
      dto.horizonMonths ?? 24,
    );
  }

  async previewSaved(userId: string, id: string) {
    const row = await this.row(userId, id);
    const inputs = parseInputs(row.inputs);
    const result = await this.evaluate(
      userId,
      engineInput(row.name, inputs),
      inputs.horizonMonths ?? 24,
    );
    return { ...result, purchase: this.out(row) };
  }

  private async evaluate(
    userId: string,
    input: PurchaseInput,
    horizonMonths: number,
  ) {
    runEngine(() => checkPurchase(input));
    const pre = await this.forecast.loadPlanning(userId);
    const s = await this.forecast.snapshot(userId, pre);
    const capacity = this.forecast.capacityOf(s);
    const today = pre.ctx.today;
    const until = addDaysKey(addMonthsKey(today, horizonMonths), -1);

    const outcomes: PurchaseOutcome[] = [];
    const options = [];
    let notes: string[] = [];
    let assumptions: string[] = [];
    for (const variant of PURCHASE_VARIANTS) {
      const plan = runEngine(() => purchasePlan(input, variant, today, until));
      const r = this.forecast.compareLoaded(pre, {
        horizonMonths,
        changes: plan.changes,
        strategy: null,
      });
      if (variant === 'NOW') {
        notes = r.notes;
        assumptions = r.assumptions;
      }
      const side = variant === 'KEEP' ? r.before : r.after;
      const outcome: PurchaseOutcome = {
        variant,
        date: plan.date,
        costs: plan.costs,
        lowest: side.cash.lowest,
        firstRedDay: side.cash.firstRedDay,
        redDays: side.cash.redDays,
        closing: side.cash.closing,
        debtFreeDate: side.debtFreeDate,
        totalInterest: side.totalInterest,
      };
      outcomes.push(outcome);
      options.push({
        ...outcome,
        name: PURCHASE_VARIANT_NAMES[variant],
        downPayment: plan.downPayment,
        /** La compra cae después de lo que se mira: no se pudo ver su efecto. */
        outside: plan.date !== null && plan.date > until,
        months: side.cash.periods.map((p) => ({
          key: p.key,
          closing: p.closing,
          lowest: p.lowest,
          redDays: p.redDays,
        })),
      });
    }
    const conclusion = runEngine(() =>
      purchaseConclusion(outcomes, {
        name: input.name,
        capacityMonthly: capacity.margin,
      }),
    );

    // La carga y lo que te queda al mes, con la cuota y los costos de la compra de hoy.
    const now = outcomes.find((o) => o.variant === 'NOW')?.costs ?? null;
    const next = s.months[0];
    const income = Number(next.income);
    const required = Number(next.required);
    const installment = now ? Number(now.installment) : 0;
    const pct = (v: number) =>
      income > 0 ? ((v / income) * 100).toFixed(2) : null;
    const liquidityBefore = Number(next.liquidity);
    const net = now ? Number(now.netMonthly) : 0;

    return {
      today,
      until,
      horizonMonths,
      name: input.name,
      costs: now,
      options,
      conclusion,
      load: {
        month: next.month,
        income: moneyStr(income),
        required: moneyStr(required),
        before: pct(required),
        after: pct(required + installment),
        ranges: s.ranges,
      },
      liquidity: {
        month: next.month,
        before: moneyStr(liquidityBefore),
        after: moneyStr(roundMoney(liquidityBefore - net)),
      },
      capacity: {
        margin: capacity.margin,
        binding: capacity.binding,
        steps: capacity.steps,
      },
      assumptions: [
        ...assumptions,
        'La cuota sale de la tasa y el plazo que escribiste (cuota fija); la primera, un mes después de la compra.',
        'Los costos de tenerla son los que escribiste (lo que dejaste en blanco cuenta como cero); el SOAT y los impuestos, una vez al año desde la compra.',
        'Lo que dejas de gastar en transporte se cuenta como plata que ya no sale cada mes.',
        'Comprar en 3 o 6 meses supone el mismo precio, la misma tasa y los mismos costos de hoy.',
        `«Con más cuota inicial»: ${fmtMoney(altDownOf(input))}${input.altDownPayment === null || input.altDownPayment === undefined ? ' (tu cuota inicial más el 10 % del precio)' : ''}.`,
        'La carga financiera y lo que te queda son los del próximo mes, con tus ingresos y fijos de hoy.',
      ],
      notes,
      estimated: true,
    };
  }
}
