import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { FinanceExportService } from './finance-export.service';
import { FernanceAccountsService } from './fernance-accounts.service';
import { FernanceBalanceService } from './fernance-balance.service';
import { FernanceCategoriesService } from './fernance-categories.service';
import { FernanceCreditFinanceService } from './fernance-credit-finance.service';
import { FernanceCreditPaymentsService } from './fernance-credit-payments.service';
import { FernanceCreditsService } from './fernance-credits.service';
import { FernanceFxService } from './fernance-fx.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { FernanceLookalikesService } from './fernance-lookalikes.service';
import { FernancePlanningService } from './fernance-planning.service';
import { FernancePlansService } from './fernance-plans.service';
import { FernanceRecurringService } from './fernance-recurring.service';
import { FernanceRequestKeysService } from './fernance-request-keys.service';
import { FernanceSummaryService } from './fernance-summary.service';
import { FernanceTransactionsService } from './fernance-transactions.service';
import { fromJson, memoryPrisma, type Row } from './testing/memory-prisma';

/**
 * Créditos en dólares de punta a punta (auditoría, fase 4): los servicios completos sobre una base en memoria.
 * Números genéricos: nada de los datos reales de nadie. Hoy es el 20 de diciembre de 2026.
 */

const DEC = { from: '2026-12-01', to: '2026-12-31' };

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 11, 20, 10, 0, 0) });
});
afterEach(() => {
  jest.useRealTimers();
});

function world() {
  const { client, rowsOf, insert } = memoryPrisma();
  const db = client as never;
  const ledger = new FernanceLedgerService(db);
  const keys = new FernanceRequestKeysService(db);
  const fx = new FernanceFxService(db);
  const accounts = new FernanceAccountsService(db, ledger, keys);
  const looks = new FernanceLookalikesService(db);
  const transactions = new FernanceTransactionsService(
    db,
    accounts,
    new FernanceCategoriesService(db),
    ledger,
    fx,
    keys,
    looks,
  );
  const credits = new FernanceCreditsService(db, accounts);
  const plans = new FernancePlansService(
    db,
    { build: () => Promise.resolve([]) } as never,
    accounts,
    fx,
  );
  const finance = new FernanceCreditFinanceService(
    db,
    credits,
    accounts,
    ledger,
  );
  let n = 0;
  return {
    rowsOf,
    fx,
    accounts,
    transactions,
    credits,
    plans,
    finance,
    overview: async () =>
      finance.overview('u1', (await plans.pathInputs('u1')) ?? undefined),
    payments: new FernanceCreditPaymentsService(db, credits, accounts),
    planning: new FernancePlanningService(
      db,
      ledger,
      fx,
      new FernanceRecurringService(db, accounts, transactions),
      plans,
    ),
    summary: new FernanceSummaryService(db, ledger, fx),
    balance: new FernanceBalanceService(db, ledger, fx),
    backup: new FinanceExportService(db, {
      ensureDefaults: () => Promise.resolve(),
    } as never),
    account: (name: string, over: Row = {}) =>
      accounts.create('u1', {
        name,
        type: 'PERSONAL',
        kind: 'SAVINGS',
        ...over,
      } as never),
    rate: (date: string, rate: number, currency = 'USD') =>
      insert('FinanceFxRate', {
        userId: 'u1',
        currency,
        date: new Date(`${date}T00:00:00Z`),
        rate,
        source: 'MANUAL',
      }),
    today: async (id: string) => (await accounts.getOne('u1', id)).balance,
    key: () => `clave-de-prueba-${++n}`,
  };
}

/** Una cuenta en pesos, otra en dólares y un préstamo de 1.200 dólares al 24 % E.A. en 12 cuotas. */
async function setup() {
  const w = world();
  jest.setSystemTime(new Date(2026, 10, 1, 10, 0, 0));
  w.rate('2026-11-01', 4000);
  const cop = await w.account('Ahorros', { openingBalance: 5_000_000 });
  const usd = await w.account('Dólares', {
    currency: 'USD',
    openingBalance: 1000,
  });
  const credit = await w.finance.createFinancial('u1', {
    mode: 'FINANCIAL',
    accountId: cop.id,
    name: 'Préstamo en dólares',
    currency: 'USD',
    terms: {
      system: 'FRENCH',
      principal: 1200,
      rate: { percent: 24, kind: 'EA' },
      periodMonths: 1,
      dayCount: 'MONTHLY_UNIFORM',
      startDate: '2026-11-01',
      firstDueDate: '2026-12-01',
      periods: 12,
    },
  } as never);
  jest.setSystemTime(new Date(2026, 11, 20, 10, 0, 0));
  w.rate('2026-12-15', 4200);
  const first = credit.installments[0];
  const pay = (over: Row = {}) =>
    w.payments.create('u1', credit.id, {
      kind: 'INSTALLMENT',
      date: '2026-12-01',
      amount: first.amount,
      idempotencyKey: w.key(),
      ...over,
    } as never);
  return { ...w, cop, usd, credit, first, pay };
}

const err = async (p: Promise<unknown>) => {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  if (!(e instanceof Error)) throw new Error('No falló');
  return e;
};

describe('Un crédito en dólares', () => {
  it('nace en su moneda, con la tasa de referencia de ese día y sin sumar pesos con dólares', async () => {
    const w = await setup();
    expect(w.credit).toMatchObject({
      currency: 'USD',
      fxBaseRate: 4000,
      fxBaseDate: '2026-11-01',
      principalOutstanding: 1200,
    });
    // Las cuotas llevan centavos: no se redondean a pesos.
    expect(w.first.amount % 1).not.toBe(0);
    const ov = await w.overview();
    // Los totales van en pesos con la tasa más reciente, y el crédito en la suya.
    expect(ov.principalOutstanding).toBe(1200 * 4200);
    expect(ov.converted).toBe(true);
  });

  it('una tasa escrita manda sobre la de referencia; en pesos no hay tasa', async () => {
    const w = await setup();
    const base = {
      accountId: w.cop.id,
      name: 'Compra',
      totalAmount: 100.5,
      installmentAmount: 33.5,
      firstDueDate: '2027-01-05',
    };
    const c = await w.credits.create('u1', {
      ...base,
      currency: 'USD',
      fxBaseRate: 4111.25,
      fxBaseDate: '2026-12-10',
    });
    expect(c).toMatchObject({
      currency: 'USD',
      fxBaseRate: 4111.25,
      fxBaseDate: '2026-12-10',
      totalAmount: 100.5,
    });
    expect(c.installments.map((i) => i.amount)).toEqual([33.5, 33.5, 33.5]);
    await expect(
      w.credits.create('u1', { ...base, fxBaseRate: 4000 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('sin tasa de referencia no se inventa: no suma y se avisa', async () => {
    const w = world();
    const cop = await w.account('Ahorros');
    await w.credits.create('u1', {
      accountId: cop.id,
      name: 'Compra',
      currency: 'USD',
      totalAmount: 100,
      installmentAmount: 50,
      firstDueDate: '2026-12-28',
    });
    const ov = await w.overview();
    expect(ov.pendingTotal).toBe(0);
    expect(ov.withoutRate).toHaveLength(1);
    const s = await w.summary.getSummary('u1', undefined, DEC.from, DEC.to);
    expect(s.missingRates).toEqual(['USD']);
    expect(s.totals.committed).toBe(0);
    const b = await w.balance.view('u1', DEC);
    expect(b.missingRates).toEqual(['USD']);
  });
});

describe('Pagar un crédito en dólares', () => {
  it('desde pesos hay que decir lo que salió: la vista previa lo propone, guardar no lo supone', async () => {
    const w = await setup();
    const dto = {
      kind: 'INSTALLMENT',
      date: '2026-12-01',
      amount: w.first.amount,
    } as never;
    const p = await w.payments.preview('u1', w.credit.id, dto);
    expect(p.currency).toBe('USD');
    expect(p.exchange).toMatchObject({
      accountCurrency: 'COP',
      accountAmount: Math.round(w.first.amount * 4000),
      rate: 4000,
      rateDate: '2026-11-01',
      suggested: true,
    });
    const e = (await err(w.pay())) as BadRequestException;
    expect(e.getResponse()).toMatchObject({ code: 'EXCHANGE_NEEDED' });
    expect(await w.today(w.cop.id)).toBe(5_000_000);
  });

  it('de la cuenta sale lo que de verdad salió, la deuda baja en dólares y la diferencia va aparte', async () => {
    const w = await setup();
    const out = 480_000;
    await w.pay({ accountAmount: out });
    expect(await w.today(w.cop.id)).toBe(5_000_000 - out);
    const principal = w.first.principalPart!;
    const c = await w.credits.getOne('u1', w.credit.id);
    expect(c.principalOutstanding).toBeCloseTo(1200 - principal, 2);
    const fx = await w.finance.creditFx('u1', w.credit.id);
    expect(fx.history).toHaveLength(1);
    expect(fx.history[0]).toMatchObject({
      creditAmount: w.first.amount,
      accountAmount: out,
      accountCurrency: 'COP',
      rateDate: '2026-12-01',
      real: true,
      base: out,
    });
    const pos = fx.position!;
    expect(
      Number(pos.principalBase) + Number(pos.costsBase) + Number(pos.realized),
    ).toBeCloseTo(out, 2);
    expect(Number(pos.realized)).toBeCloseTo(
      (out * principal) / w.first.amount - principal * 4000,
      1,
    );
  });

  it('si después cambia la TRM, solo cambia lo que falta: el pago conserva su tasa y su valor', async () => {
    const w = await setup();
    await w.pay({ accountAmount: 480_000 });
    const look = async () => {
      const fx = await w.finance.creditFx('u1', w.credit.id);
      const [m] = (await w.transactions.movements('u1', {})).items;
      const s = await w.summary.getSummary('u1', undefined, DEC.from, DEC.to);
      return {
        fixed: {
          history: fx.history,
          realized: fx.position!.realized,
          paid: fx.position!.paidBase,
          movement: [m.amount, m.baseAmount, m.creditFx],
          totals: [s.totals.creditPrincipal, s.totals.creditCost],
          diff: s.totals.creditFxDiff,
          balance: await w.today(w.cop.id),
        },
        owed: fx.position!.outstandingBase,
        usd: fx.position!.outstanding,
      };
    };
    const before = await look();
    w.rate('2026-12-19', 4500);
    // Y una tasa de un día anterior al pago tampoco lo cambia.
    w.rate('2026-11-28', 3700);
    const after = await look();
    expect(after.fixed).toEqual(before.fixed);
    expect(after.usd).toBe(before.usd);
    expect(Number(before.owed)).toBeCloseTo(Number(before.usd) * 4200, 1);
    expect(Number(after.owed)).toBeCloseTo(Number(after.usd) * 4500, 1);
  });

  it('desde la cuenta en dólares sale lo mismo, y la tasa de ese día queda guardada', async () => {
    const w = await setup();
    await w.pay({ accountId: w.usd.id });
    expect(await w.today(w.usd.id)).toBeCloseTo(1000 - w.first.amount, 2);
    expect(await w.today(w.cop.id)).toBe(5_000_000);
    const fx = await w.finance.creditFx('u1', w.credit.id);
    expect(fx.history[0]).toMatchObject({ rate: 4000, real: false });
  });

  it('un abono todo a capital baja la deuda en dólares exactamente por lo abonado', async () => {
    const w = await setup();
    await w.pay({ accountAmount: 480_000 });
    const before = (await w.credits.getOne('u1', w.credit.id))
      .principalOutstanding!;
    // El día del corte de la cuota no hay intereses causados: todo va a capital.
    await w.pay({ kind: 'EXTRA', amount: 200, accountAmount: 850_000 });
    const c = await w.credits.getOne('u1', w.credit.id);
    expect(c.principalOutstanding).toBeCloseTo(before - 200, 2);
    expect(await w.today(w.cop.id)).toBe(5_000_000 - 480_000 - 850_000);
  });

  it('la misma clave no paga dos veces; con otra cantidad salida, se rechaza', async () => {
    const w = await setup();
    const dto = { accountAmount: 480_000, idempotencyKey: 'la-misma-clave' };
    await w.pay(dto);
    await w.pay(dto);
    expect(await w.today(w.cop.id)).toBe(4_520_000);
    expect(await err(w.pay({ ...dto, accountAmount: 490_000 }))).toBeInstanceOf(
      ConflictException,
    );
    expect(await w.today(w.cop.id)).toBe(4_520_000);
  });

  it('corregir la nota o el día no cambia lo que salió; reversar lo devuelve', async () => {
    const w = await setup();
    await w.pay({ accountAmount: 480_000 });
    const [p] = (await w.payments.list('u1', w.credit.id)).payments;
    expect(p).toMatchObject({ accountAmount: 480_000 });
    await w.payments.update('u1', p.id, { note: 'Con la tarjeta débito' });
    await w.payments.update('u1', p.id, { date: '2026-12-02' });
    const [q] = (await w.payments.list('u1', w.credit.id)).payments;
    expect(q).toMatchObject({
      accountAmount: 480_000,
      fxRate: p.fxRate,
      fxRateDate: '2026-12-02',
    });
    // Pasarlo a la cuenta en dólares: ahora sale lo mismo que se pagó.
    await w.payments.update('u1', p.id, { accountId: w.usd.id });
    expect(await w.today(w.cop.id)).toBe(5_000_000);
    expect(await w.today(w.usd.id)).toBeCloseTo(1000 - w.first.amount, 2);
    // Y de vuelta a pesos hay que decir cuánto salió.
    expect(
      await err(w.payments.update('u1', p.id, { accountId: w.cop.id })),
    ).toBeInstanceOf(BadRequestException);
    await w.payments.reverse('u1', p.id, { reason: 'Era otro' });
    expect(await w.today(w.usd.id)).toBe(1000);
    const c = await w.credits.getOne('u1', w.credit.id);
    expect(c.principalOutstanding).toBe(1200);
  });

  it('un crédito en pesos pagado con dólares: baja en pesos y sale en dólares', async () => {
    const w = await setup();
    const c = await w.credits.create('u1', {
      accountId: w.cop.id,
      name: 'Nevera',
      totalAmount: 820_000,
      installmentAmount: 410_000,
      firstDueDate: '2026-12-10',
    });
    await w.credits.payInstallment('u1', c.installments[0].id, {
      accountId: w.usd.id,
      accountAmount: 100,
      paidDate: '2026-12-10',
    });
    expect(await w.today(w.usd.id)).toBe(900);
    const now = await w.credits.getOne('u1', c.id);
    expect(now.pendingTotal).toBe(410_000);
    expect(now.installments[0]).toMatchObject({
      paidAccountAmount: 100,
      paidFxRate: 4100,
    });
    await w.credits.unpayInstallment('u1', c.installments[0].id);
    expect(await w.today(w.usd.id)).toBe(1000);
    expect((await w.credits.getOne('u1', c.id)).installments[0]).toMatchObject({
      paidAccountAmount: null,
      paidFxRate: null,
    });
  });

  it('otro usuario no lo ve ni lo paga', async () => {
    const w = await setup();
    await expect(w.finance.creditFx('u2', w.credit.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      w.credits.undoReplacement('u2', w.credit.id),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('Las pantallas dicen lo mismo', () => {
  it('Resumen, Balance, Movimientos y CSV: en pesos, una sola vez y con la diferencia aparte', async () => {
    const w = await setup();
    await w.pay({ accountAmount: 480_000 });
    const s = await w.summary.getSummary('u1', undefined, DEC.from, DEC.to);
    const b = await w.balance.view('u1', DEC);
    const m = await w.transactions.movements('u1', DEC);
    const fx = await w.finance.creditFx('u1', w.credit.id);
    const diff = Number(fx.position!.realized);
    expect(diff).not.toBe(0);
    expect(s.totals.paidInstallments).toBe(480_000);
    expect(b.outflows.debts.total).toBe(480_000);
    expect(m.totals.installments).toBe(480_000);
    for (const x of [
      s.totals.creditFxDiff,
      m.totals.creditFxDiff,
      b.outflows.debts.fxDiff,
    ])
      expect(x).toBe(diff);
    expect(b.outflows.debts.capital).toBe(s.totals.creditPrincipal);
    expect(b.outflows.debts.costs).toBe(s.totals.creditCost);
    expect(s.totals.creditPrincipal + s.totals.creditCost).toBe(480_000);
    // El saldo de las cuentas: 4.520.000 pesos y 1.000 dólares con la tasa más reciente.
    expect(s.balances.total).toBe(4_520_000 + 4_200_000);
    expect(b.totals.today).toBe(s.balances.total);
    const csv = await w.backup.exportCsv('u1');
    const line = csv.split(/\r?\n/).find((l) => l.includes('pago de crédito'))!;
    expect(line).toContain('-480000');
    expect(line).toContain('USD');
  });

  it('mirando solo la cuenta en pesos, la cuota que falta se estima con la tasa', async () => {
    const w = await setup();
    const s = await w.summary.getSummary('u1', w.cop.id, DEC.from, DEC.to);
    // La de diciembre está vencida: se valora con la tasa de su fecha.
    expect(s.currency).toBe('COP');
    expect(s.overdue[0]).toMatchObject({
      amount: w.first.amount,
      currency: 'USD',
    });
    expect(s.totals.committed).toBeCloseTo(w.first.amount * 4000, 1);
    const b = await w.balance.view('u1', { ...DEC, accountId: w.cop.id });
    // En el Balance lo vencido se cuenta hoy, con la tasa de hoy.
    expect(b.outflows.debts.projected).toBeCloseTo(w.first.amount * 4200, 1);
  });

  it('Planear proyecta en dólares y el compromiso del mes suma en pesos', async () => {
    const w = await setup();
    const { specs, meta } = await w.plans.debts('u1', '2026-12-20');
    expect(specs[0]).toMatchObject({ currency: 'USD', toBase: '4200' });
    expect(meta.get(`credit:${w.credit.id}`)?.currency).toBe('USD');
    const c = await w.plans.commitment('u1', '2027-01');
    expect(c.lines[0].currency).toBe('USD');
    expect(Number(c.totals.minimum)).toBeCloseTo(
      Number(c.lines[0].minimum) * 4200,
      1,
    );
  });

  it('el calendario de Planear empieza y va igual que el Balance, aunque la tasa cambie en el mes', async () => {
    const w = await setup();
    await w.pay({ accountAmount: 480_000 });
    const b = await w.balance.view('u1', DEC);
    const c = await w.planning.calendar('u1', DEC);
    expect(Number(c.opening)).toBe(b.totals.opening);
    const today = c.days.find((d) => d.date === '2026-12-20');
    expect(Number(today?.closing)).toBe(b.totals.today);
  });

  it('un gasto igual a lo que salió por el pago avisa que ya está anotado', async () => {
    const w = await setup();
    await w.pay({ accountAmount: 480_000 });
    await expect(
      w.transactions.create('u1', {
        type: 'EXPENSE',
        accountId: w.cop.id,
        amount: 480_000,
        date: '2026-12-01',
      } as never),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('Pasar un crédito a otra moneda', () => {
  const move = async () => {
    const w = await setup();
    const old = await w.credits.create('u1', {
      accountId: w.cop.id,
      name: 'Tarjeta de viajes',
      totalAmount: 800_000,
      installmentAmount: 400_000,
      firstDueDate: '2026-12-05',
    });
    await w.credits.payInstallment('u1', old.installments[0].id, {
      paidDate: '2026-12-05',
    });
    const before = await w.credits.getOne('u1', old.id);
    const next = await w.credits.create('u1', {
      accountId: w.cop.id,
      name: 'Tarjeta de viajes USD',
      currency: 'USD',
      totalAmount: 100,
      installmentAmount: 100,
      firstDueDate: '2027-01-05',
      replacesCreditId: old.id,
    });
    return { ...w, old: before, next };
  };

  it('el de antes queda cancelado con toda su historia, y no cuenta dos veces', async () => {
    const w = await move();
    const old = await w.credits.getOne('u1', w.old.id);
    expect(old.status).toBe('CANCELLED');
    expect(old.installments).toEqual(w.old.installments);
    expect(await w.today(w.cop.id)).toBe(4_600_000);
    const ov = await w.overview();
    expect(ov.counts.active).toBe(2);
    // Reactivarlo contaría la misma deuda dos veces.
    await expect(
      w.credits.update('u1', w.old.id, { status: 'ACTIVE' }),
    ).rejects.toThrow(/en otra moneda/);
  });

  it('se deshace y todo vuelve a como estaba', async () => {
    const w = await move();
    expect((await w.finance.creditFx('u1', w.next.id)).replaces).toEqual({
      id: w.old.id,
      canUndo: true,
    });
    const back = await w.credits.undoReplacement('u1', w.next.id);
    expect(back).toEqual(w.old);
    await expect(w.credits.getOne('u1', w.next.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('con pagos en el nuevo ya no se deshace', async () => {
    const w = await move();
    await w.credits.payInstallment('u1', w.next.installments[0].id, {
      accountAmount: 420_000,
      paidDate: '2026-12-20',
    });
    await expect(w.credits.undoReplacement('u1', w.next.id)).rejects.toThrow(
      /ya tiene pagos/,
    );
  });

  it('a la misma moneda no se pasa, y si falla no queda nada a medias', async () => {
    const w = await move();
    const n = w.rowsOf('Credit').length;
    await expect(
      w.credits.create('u1', {
        accountId: w.cop.id,
        name: 'Otra',
        currency: 'USD',
        totalAmount: 100,
        installmentAmount: 100,
        firstDueDate: '2027-01-05',
        replacesCreditId: w.next.id,
      }),
    ).rejects.toThrow(/ya está en USD/);
    expect(w.rowsOf('Credit')).toHaveLength(n);
  });
});

describe('Lo de antes no cambia', () => {
  it('un crédito viejo en una cuenta en dólares sigue en dólares, y al moverlo conserva su moneda', async () => {
    const w = await setup();
    const c = await w.credits.create('u1', {
      accountId: w.usd.id,
      name: 'Viejo',
      totalAmount: 100,
      installmentAmount: 50,
      firstDueDate: '2027-01-05',
    });
    // Como los de antes: la moneda guardada no decía nada.
    const row = w.rowsOf('Credit').find((r) => r.id === c.id)!;
    Object.assign(row, { currency: 'COP', currencySet: false });
    expect((await w.credits.getOne('u1', c.id)).currency).toBe('USD');
    const moved = await w.credits.update('u1', c.id, {
      accountId: w.cop.id,
    });
    expect(moved.currency).toBe('USD');
    expect(moved.pendingTotal).toBe(100);
  });

  it('un crédito en pesos no guarda ninguna tasa', async () => {
    const w = await setup();
    const c = await w.credits.create('u1', {
      accountId: w.cop.id,
      name: 'Moto',
      totalAmount: 200_000,
      installmentAmount: 100_000,
      firstDueDate: '2026-12-05',
    });
    await w.credits.payInstallment('u1', c.installments[0].id, {
      paidDate: '2026-12-05',
    });
    const now = await w.credits.getOne('u1', c.id);
    expect(now).toMatchObject({ currency: 'COP', fxBaseRate: null });
    expect(now.installments[0]).toMatchObject({
      paidAccountAmount: null,
      paidFxRate: null,
    });
    const fx = await w.finance.creditFx('u1', c.id);
    expect(fx).toMatchObject({ currency: 'COP', position: null, history: [] });
  });
});

describe('Respaldo', () => {
  it('exportar e importar conserva la moneda, las tasas y lo que salió', async () => {
    const w = await setup();
    await w.pay({ accountAmount: 480_000 });
    const file = fromJson(JSON.stringify(await w.backup.exportJson('u1')));
    const copy = world();
    await copy.backup.importJson('u1', file);
    const [c] = await copy.credits.list('u1');
    expect(c).toMatchObject({
      currency: 'USD',
      fxBaseRate: 4000,
      fxBaseDate: '2026-11-01',
    });
    const strip = (x: Awaited<ReturnType<typeof w.finance.creditFx>>) => ({
      ...x,
      history: x.history.map(({ id: _id, ...h }) => (void _id, h)),
    });
    expect(strip(await copy.finance.creditFx('u1', c.id))).toEqual(
      strip(await w.finance.creditFx('u1', w.credit.id)),
    );
    const cop = (await copy.accounts.list('u1')).find(
      (a) => a.name === 'Ahorros',
    )!;
    expect(cop.balance).toBe(4_520_000);
  });
});
