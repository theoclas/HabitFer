import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CreditStatus, FinanceFxSource, FinanceTxType } from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import { FxScenariosDto, UpsertFxRateDto } from './dto/fx.dto';
import {
  budgetVsActual,
  checkFxRate,
  dec,
  EngineError,
  fxScenarios,
  pickRate,
  type FxRateRow,
  type PickedRate,
} from './engine';
import { fxRateRows } from './fernance-credit-currency.utils';
import { decimalToNumber, roundMoney } from './fernance.utils';

/** La TRM oficial (Superintendencia Financiera) en datos abiertos: solo se descarga; no se envía nada tuyo. */
const TRM_URL = 'https://www.datos.gov.co/resource/32sa-8pi3.json';
const TRM_TIMEOUT_MS = 8000;
/** Si la página no responde a la primera, se intenta una vez más. */
const TRM_TRIES = 2;

/** La última TRM que ya rige: la de mañana se publica desde la tarde y todavía no cuenta. */
export function trmUrl(todayKey: string): string {
  const q = new URLSearchParams({
    $where: `vigenciadesde <= '${todayKey}T00:00:00.000'`,
    $order: 'vigenciadesde DESC',
    $limit: '1',
  });
  return `${TRM_URL}?${q.toString()}`;
}

/**
 * Lee la respuesta de datos abiertos. Un fin de semana o un festivo sigue rigiendo la del último día hábil, así que la
 * tasa queda con la fecha de hoy; si la publicación está atrasada, con el último día en que rigió.
 */
export function readTrm(
  data: unknown,
  todayKey: string,
): { rate: number; date: string } {
  const first = (Array.isArray(data) ? data[0] : undefined) as
    | { valor?: string; vigenciadesde?: string; vigenciahasta?: string }
    | undefined;
  const rate = Number(first?.valor);
  const from = String(first?.vigenciadesde ?? '').slice(0, 10);
  const until = String(first?.vigenciahasta ?? '').slice(0, 10) || from;
  const isKey = (k: string) => /^\d{4}-\d{2}-\d{2}$/.test(k);
  if (!Number.isFinite(rate) || !isKey(from) || !isKey(until))
    throw new Error('respuesta sin TRM');
  if (from > todayKey) throw new Error('la TRM todavía no rige');
  checkFxRate(rate);
  return { rate, date: until < todayKey ? until : todayKey };
}

export interface FxConverter {
  /** Un valor a pesos con la tasa vigente en su fecha (null = no hay tasa de esa moneda). */
  toBase: (amount: number, currency: string, dateKey: string) => number | null;
  /** Un valor a pesos con la tasa más reciente (para valorar un saldo de hoy). */
  latestToBase: (amount: number, currency: string) => number | null;
  /** De una moneda a otra, pasando por pesos, con las tasas vigentes en la fecha (null = la más reciente). */
  cross: (
    amount: number,
    from: string,
    to: string,
    dateKey: string | null,
  ) => number | null;
  /** Las monedas a las que les faltó una tasa. */
  missing: Set<string>;
  /** Hubo que usar una tasa de después de la fecha (no había una de antes). */
  approximate: Set<string>;
  reference: (currency: string) => PickedRate | null;
}

function serializeRate(r: {
  id: string;
  currency: string;
  date: Date;
  rate: { toString(): string };
  source: FinanceFxSource;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: r.id,
    currency: r.currency,
    date: toDateKey(r.date),
    rate: decimalToNumber(r.rate),
    source: r.source,
    note: r.note,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/**
 * Tasas de cambio de FerFinance: las que escribes, la TRM (si la traes) y las de presupuesto. Los movimientos
 * confirmados nunca cambian por una tasa nueva: los totales en pesos usan la tasa vigente en la fecha de cada uno, y
 * una transferencia entre monedas guarda su tasa real.
 */
@Injectable()
export class FernanceFxService {
  private readonly logger = new Logger(FernanceFxService.name);

  constructor(private prisma: PrismaService) {}

  async rows(userId: string): Promise<FxRateRow[]> {
    return fxRateRows(this.prisma, userId);
  }

  converterFrom(rows: FxRateRow[]): FxConverter {
    const missing = new Set<string>();
    const approximate = new Set<string>();
    const rateOn = (currency: string, on: string | null) => {
      const pick = pickRate(rows, currency, 'REFERENCE', on);
      if (!pick) {
        missing.add(currency);
        return null;
      }
      if (pick.approximate) approximate.add(currency);
      return dec(pick.rate);
    };
    const convert = (amount: number, currency: string, on: string | null) => {
      if (currency === 'COP') return amount;
      const rate = rateOn(currency, on);
      return rate && roundMoney(dec(amount).times(rate).toNumber());
    };
    const cross = (
      amount: number,
      from: string,
      to: string,
      on: string | null,
    ) => {
      if (from === to) return amount;
      const a = rateOn(from, on);
      const b = rateOn(to, on);
      return a && b && roundMoney(dec(amount).times(a).div(b).toNumber());
    };
    return {
      toBase: (amount, currency, dateKey) => convert(amount, currency, dateKey),
      latestToBase: (amount, currency) => convert(amount, currency, null),
      cross,
      missing,
      approximate,
      reference: (currency) => pickRate(rows, currency, 'REFERENCE'),
    };
  }

  async converter(userId: string): Promise<FxConverter> {
    return this.converterFrom(await this.rows(userId));
  }

  /** Las monedas de tus cuentas y tus créditos activos. */
  async currenciesInUse(userId: string): Promise<string[]> {
    const [accounts, credits] = await Promise.all([
      this.prisma.financeAccount.findMany({
        where: { userId, archivedAt: null },
        select: { currency: true },
        distinct: ['currency'],
      }),
      this.prisma.credit.findMany({
        where: {
          userId,
          status: CreditStatus.ACTIVE,
          currencySet: true,
          account: { archivedAt: null },
        },
        select: { currency: true },
        distinct: ['currency'],
      }),
    ]);
    return [
      ...new Set([...accounts, ...credits].map((r) => r.currency)),
    ].sort();
  }

  async list(userId: string, currency?: string) {
    const [rates, inUse] = await Promise.all([
      this.prisma.financeFxRate.findMany({
        where: { userId, ...(currency ? { currency } : {}) },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: 200,
      }),
      this.currenciesInUse(userId),
    ]);
    const rows = await this.rows(userId);
    const summary = (['USD', 'EUR'] as const).map((c) => ({
      currency: c,
      reference: pickRate(rows, c, 'REFERENCE'),
      budget: rows.some((r) => r.currency === c && r.source === 'BUDGET')
        ? pickRate(rows, c, 'BUDGET')
        : null,
    }));
    return {
      rates: rates.map(serializeRate),
      summary,
      currenciesInUse: inUse,
      today: localTodayKey(),
    };
  }

  async upsert(userId: string, dto: UpsertFxRateDto) {
    try {
      checkFxRate(dto.rate);
    } catch (e) {
      if (e instanceof EngineError) throw new BadRequestException(e.message);
      throw e;
    }
    if (dto.date > localTodayKey() && dto.source === 'MANUAL')
      throw new BadRequestException(
        'La tasa de un día que no ha llegado va como tasa de presupuesto.',
      );
    const source = dto.source as FinanceFxSource;
    const date = parseDateKey(dto.date);
    const row = await this.prisma.financeFxRate.upsert({
      where: {
        userId_currency_source_date: {
          userId,
          currency: dto.currency,
          source,
          date,
        },
      },
      create: {
        userId,
        currency: dto.currency,
        date,
        source,
        rate: roundMoney(dto.rate),
        note: dto.note?.trim() || null,
      },
      update: { rate: roundMoney(dto.rate), note: dto.note?.trim() || null },
    });
    return serializeRate(row);
  }

  async remove(userId: string, id: string) {
    const row = await this.prisma.financeFxRate.findFirst({
      where: { id, userId },
    });
    if (!row) throw new NotFoundException('No encontré esa tasa.');
    await this.prisma.financeFxRate.delete({ where: { id } });
    return { ok: true };
  }

  /** Descarga la TRM que rige hoy, con un segundo intento. El pedido no lleva nada tuyo. */
  private async downloadTrm(todayKey: string) {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(trmUrl(todayKey), {
          signal: AbortSignal.timeout(TRM_TIMEOUT_MS),
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return readTrm(await res.json(), todayKey);
      } catch (e) {
        this.logger.warn(
          `No se pudo traer la TRM (intento ${attempt}): ${(e as Error).message}`,
        );
        if (attempt >= TRM_TRIES)
          throw new ServiceUnavailableException(
            'No se pudo consultar el dólar en este momento. Tu tasa sigue igual: intenta en un rato o escríbela a mano.',
          );
      }
    }
  }

  /**
   * Pone el dólar al día con la TRM oficial (datos abiertos del Gobierno) y dice cuál era la tasa de antes. Si no
   * responde, no cambia nada.
   */
  async fetchTrm(userId: string) {
    const { rate, date: dateKey } = await this.downloadTrm(localTodayKey());
    const previous = pickRate(await this.rows(userId), 'USD', 'REFERENCE');
    const date = parseDateKey(dateKey);
    const row = await this.prisma.financeFxRate.upsert({
      where: {
        userId_currency_source_date: {
          userId,
          currency: 'USD',
          source: FinanceFxSource.TRM,
          date,
        },
      },
      create: {
        userId,
        currency: 'USD',
        date,
        source: FinanceFxSource.TRM,
        rate: roundMoney(rate),
        note: 'TRM oficial',
      },
      update: { rate: roundMoney(rate) },
    });
    return {
      ...serializeRate(row),
      previous: previous && { ...previous, rate: Number(previous.rate) },
    };
  }

  /** ¿Cuánto sería en pesos con distintas tasas? Y, si hay pagos en esa moneda, presupuesto contra realidad. */
  async scenarios(userId: string, dto: FxScenariosDto) {
    const rows = await this.rows(userId);
    const reference = pickRate(rows, dto.currency, 'REFERENCE');
    const hasBudget = rows.some(
      (r) => r.currency === dto.currency && r.source === 'BUDGET',
    );
    const budget = hasBudget ? pickRate(rows, dto.currency, 'BUDGET') : null;
    let list;
    try {
      list = fxScenarios({
        amount: dto.amount,
        currency: dto.currency,
        reference: reference?.rate ?? null,
        budget: budget?.rate ?? null,
        rates: dto.rates?.map((r) => ({ label: r.label, rate: r.rate })),
      });
    } catch (e) {
      if (e instanceof EngineError) throw new BadRequestException(e.message);
      throw e;
    }
    return {
      currency: dto.currency,
      amount: dto.amount,
      reference,
      budget,
      scenarios: list,
      actual: budget
        ? await this.budgetVsActual(userId, dto.currency, budget.rate)
        : null,
    };
  }

  /**
   * Los pagos hechos en pesos hacia cuentas en otra moneda (transferencias con su tasa real) contra la tasa de
   * presupuesto: ¿cuánto más o menos costaron?
   */
  async budgetVsActual(userId: string, currency: string, budgetRate: string) {
    const txs = await this.prisma.financeTransaction.findMany({
      where: {
        userId,
        type: FinanceTxType.TRANSFER,
        toAmount: { not: null },
        toAccount: { currency },
        account: { currency: 'COP' },
      },
      select: { date: true, amount: true, toAmount: true },
      orderBy: { date: 'desc' },
      take: 500,
    });
    if (!txs.length) return null;
    return {
      count: txs.length,
      ...budgetVsActual(
        txs.map((t) => ({
          date: toDateKey(t.date),
          foreignAmount: t.toAmount!.toString(),
          baseAmount: t.amount.toString(),
        })),
        budgetRate,
      ),
    };
  }
}
