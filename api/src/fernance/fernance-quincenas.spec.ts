import { BadRequestException } from '@nestjs/common';
import { FinanceExportService } from './finance-export.service';
import { FernanceAccountsService } from './fernance-accounts.service';
import { FernanceCardsService } from './fernance-cards.service';
import { FernanceCategoriesService } from './fernance-categories.service';
import { FernanceFxService } from './fernance-fx.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { FernanceLookalikesService } from './fernance-lookalikes.service';
import { FernancePlanningService } from './fernance-planning.service';
import { FernancePlansService } from './fernance-plans.service';
import { FernanceRecurringService } from './fernance-recurring.service';
import { FernanceRequestKeysService } from './fernance-request-keys.service';
import { FernanceTransactionsService } from './fernance-transactions.service';
import { fromJson, memoryPrisma } from './testing/memory-prisma';

/**
 * El pago de una tarjeta en el día que escojas, sin repetirlo cuando ya lo hiciste, y el mes por quincenas. Los servicios
 * completos sobre una base en memoria. Números genéricos: nada de los datos reales de nadie. Hoy es el 6 de marzo de 2027.
 */
const on = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  jest.setSystemTime(new Date(y, m - 1, d, 10, 0, 0));
};
beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2027, 2, 6, 10, 0, 0) });
});
afterEach(() => {
  jest.useRealTimers();
});

async function world() {
  const { client, rowsOf } = memoryPrisma();
  const db = client as never;
  const ledger = new FernanceLedgerService(db);
  const keys = new FernanceRequestKeysService(db);
  const fx = new FernanceFxService(db);
  const accounts = new FernanceAccountsService(db, ledger, keys);
  const transactions = new FernanceTransactionsService(
    db,
    accounts,
    new FernanceCategoriesService(db),
    ledger,
    fx,
    keys,
    new FernanceLookalikesService(db),
  );
  const cards = new FernanceCardsService(
    db,
    accounts,
    ledger,
    transactions,
    keys,
  );
  const plans = new FernancePlansService(db, cards, accounts, fx);
  const recurring = new FernanceRecurringService(db, accounts, transactions);
  const planning = new FernancePlanningService(
    db,
    ledger,
    fx,
    recurring,
    plans,
  );
  const bank = await accounts.create('u1', {
    name: 'Ahorros',
    type: 'PERSONAL',
    kind: 'SAVINGS',
    openingBalance: 1_000_000,
    openingDate: '2027-02-01',
  });
  const card = await accounts.create('u1', {
    name: 'Oro',
    type: 'PERSONAL',
    kind: 'CREDIT_CARD',
    openingBalance: -1_500_000,
    openingDate: '2027-02-01',
  } as never);
  await cards.saveProfile('u1', card.id, {
    creditLimit: 3_000_000,
    statementDay: 15,
    dueDay: 4,
    plannedPayment: 200_000,
    payFromAccountId: bank.id,
  } as never);
  const step = {
    kind: 'RECURRING',
    amount: 600_000,
    startDate: '2027-03-17',
    repetitions: 1,
    dayOfMonth: 17,
  };
  return {
    client,
    rowsOf,
    bank,
    card,
    cards,
    plans,
    planning,
    transactions,
    backup: new FinanceExportService(db, {
      ensureDefaults: () => Promise.resolve([]),
    } as never),
    step,
    plan: (over: object = {}) =>
      plans.save('u1', { cardAccountId: card.id }, {
        steps: [{ ...step, ...over }],
      } as never),
    pay: (amount: number, date: string) =>
      transactions.create('u1', {
        type: 'TRANSFER',
        accountId: bank.id,
        toAccountId: card.id,
        amount,
        date,
      } as never),
    /** Los pagos de la tarjeta en el calendario: [día, valor, proyectado]. */
    payments: async (from = '2027-03-01', to = '2027-04-30') =>
      (await planning.calendar('u1', { from, to })).days.flatMap((d) =>
        d.events
          .filter((e) => Number(e.amount) < 0)
          .map((e) => [d.date, Number(e.amount), e.projected]),
      ),
    next: async () => (await cards.getOne('u1', card.id)).next,
  };
}

describe('Pagar la tarjeta el día que escojas', () => {
  it('sale ese día en el calendario, no en la fecha límite', async () => {
    const w = await world();
    expect(await w.payments()).toEqual([['2027-04-04', -200_000, true]]);
    await w.plan();
    expect(await w.payments()).toEqual([['2027-03-17', -600_000, true]]);
    expect(await w.next()).toMatchObject({
      date: '2027-04-04',
      planned: 600_000,
      payOn: '2027-03-17',
    });
  });

  it('al pagarla no se repite en la fecha límite, y el mes siguiente sigue', async () => {
    const w = await world();
    await w.plan();
    on('2027-03-17');
    await w.pay(600_000, '2027-03-17');
    on('2027-03-18');
    expect(await w.payments('2027-03-01', '2027-05-30')).toEqual([
      ['2027-03-17', -600_000, false],
      ['2027-05-04', -200_000, true],
    ]);
    expect(await w.next()).toMatchObject({ planned: 0, paid: 600_000 });
  });

  it('sin plan tampoco se cuenta dos veces lo que ya pagaste', async () => {
    const w = await world();
    on('2027-03-18');
    await w.pay(150_000, '2027-03-18');
    expect(await w.payments()).toEqual([
      ['2027-03-18', -150_000, false],
      ['2027-04-04', -50_000, true],
    ]);
  });

  it('el presupuesto del mes lo cuenta en el mes en que sale', async () => {
    const w = await world();
    await w.plan();
    const total = async (month: string) =>
      JSON.stringify(await w.planning.budget('u1', month));
    expect(await total('2027-03')).toContain('600000');
    expect(await total('2027-04')).not.toContain('600000');
  });

  it('guarda el día y pide el valor del pago', async () => {
    const w = await world();
    await w.plan();
    expect(w.rowsOf('FinancePaymentPlanStep')[0].dayOfMonth).toBe(17);
    await expect(
      w.plans.preview('u1', {
        cardAccountId: w.card.id,
        steps: [{ ...w.step, amount: null }],
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('la copia de seguridad lleva el día', async () => {
    const w = await world();
    await w.plan();
    const copy = fromJson(
      JSON.stringify(await w.backup.exportJson('u1')),
    ) as never;
    expect(JSON.stringify(copy)).toContain('"dayOfMonth":17');
  });
});

describe('El mes por quincenas', () => {
  it('reparte el calendario: mismos totales, lo pagado y lo que falta', async () => {
    const w = await world();
    await w.plan();
    await w.transactions.create('u1', {
      type: 'EXPENSE',
      accountId: w.bank.id,
      amount: 40_000,
      date: '2027-03-05',
    } as never);
    const f = await w.planning.fortnights('u1', { month: '2027-03' });
    const c = await w.planning.calendar('u1', {
      from: '2027-03-01',
      to: '2027-03-31',
    });
    expect([f.opening, f.income, f.expense, f.closing]).toEqual([
      c.opening,
      c.income,
      c.expense,
      c.closing,
    ]);
    expect(f.columns.map((x) => x.key)).toEqual(['2027-03-Q1', '2027-03-Q2']);
    const oro = f.rows.find((r) => r.key === `card:${w.card.id}`);
    expect(oro).toMatchObject({ name: 'Oro', group: 'DEBT' });
    expect(oro?.cells[0]).toBeNull();
    expect(oro?.cells[1]).toMatchObject({
      amount: '600000.00',
      status: 'PENDING',
    });
    expect(f.columns[0]).toMatchObject({
      expenseDone: '40000.00',
      expensePending: '0.00',
    });
  });

  it('lo pagado queda en la misma fila y pasa a pagado', async () => {
    const w = await world();
    await w.plan();
    on('2027-03-18');
    await w.pay(600_000, '2027-03-17');
    const f = await w.planning.fortnights('u1', {
      month: '2027-03',
      months: 2,
    });
    expect(f.columns).toHaveLength(4);
    const oro = f.rows.filter((r) => r.key === `card:${w.card.id}`);
    expect(oro).toHaveLength(1);
    expect(oro[0].cells.map((x) => x?.status ?? null)).toEqual([
      null,
      'PAID',
      null,
      null,
    ]);
  });

  it('cada persona ve lo suyo', async () => {
    const w = await world();
    const f = await w.planning.fortnights('u2', { month: '2027-03' });
    expect(f.rows).toEqual([]);
  });
});
