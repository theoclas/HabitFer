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
 * Una tarjeta con lo que debe diferido a cuotas: lo pagado cubre la cuota una sola vez y lo que se paga de más baja el
 * capital, y con él las cuotas o el plazo. Números genéricos: nada de los datos reales de nadie. Hoy es el 6 de marzo de
 * 2027; la tarjeta debe 1.200.000 a 12 cuotas de capital fijo, al 2 % mensual.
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
    openingBalance: -1_200_000,
    openingDate: '2027-02-01',
  } as never);
  await cards.saveProfile('u1', card.id, {
    creditLimit: 3_000_000,
    statementDay: 15,
    dueDay: 4,
    plannedPayment: 90_000,
    payFromAccountId: bank.id,
  });
  const step = {
    kind: 'RECURRING',
    amount: 500_000,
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
    defer: (over: object = {}) =>
      cards.applyRedefer('u1', card.id, {
        date: '2027-03-06',
        installments: 12,
        system: 'GERMAN',
        hasInterest: true,
        rate: { percent: 2, kind: 'EM' },
        rateSource: 'CONTRACT',
        ...over,
      } as never),
    effect: (extraEffect: string | null) =>
      cards.saveProfile('u1', card.id, { extraEffect } as never),
    /** La proyección: [fecha, pide, paga, intereses, queda]. */
    rows: async () => {
      const r = await plans.projectAll('u1');
      const d = r.projection.debts.find((x) => x.key === `card:${card.id}`)!;
      return d.rows.map((x) => [
        x.date,
        Number(x.required),
        Number(x.payment),
        Number(x.interest),
        Number(x.closing),
      ]);
    },
    messages: async () =>
      (await plans.projectAll('u1')).projection.debts
        .find((x) => x.key === `card:${card.id}`)!
        .messages.map((m) => m.text),
    one: () => cards.getOne('u1', card.id),
    next: async () => (await cards.getOne('u1', card.id)).next,
  };
}

describe('Una tarjeta a cuotas', () => {
  it('sin pagar de más, pide las cuotas de la tabla', async () => {
    const w = await world();
    await w.defer();
    const rows = await w.rows();
    expect(rows).toHaveLength(12);
    expect(rows[0]).toEqual([
      '2027-04-04',
      124_000,
      124_000,
      24_000,
      1_100_000,
    ]);
    expect(rows[1]).toEqual([
      '2027-05-04',
      122_000,
      122_000,
      22_000,
      1_000_000,
    ]);
    expect(rows[11]).toEqual(['2028-03-04', 102_000, 102_000, 2_000, 0]);
    // Lo que piensas pagar no alcanza: se avisa y se cuenta la cuota.
    expect((await w.messages()).join()).toContain('es menor que la cuota');
  });

  it('avisa también cuando el plan solo dice un mes y los demás no alcanzan', async () => {
    const w = await world();
    await w.defer();
    await w.plan();
    expect((await w.messages()).join()).toMatch(
      /Tu pago planeado .* es menor que la cuota del 4 de mayo de 2027/,
    );
  });

  it('lo planeado de más: terminas antes o baja la cuota, según el banco', async () => {
    const w = await world();
    await w.defer();
    await w.plan();
    const first = ['2027-04-04', 124_000, 500_000, 24_000, 724_000];
    // No se sabe qué hace el banco: la cuota no baja (solo sus intereses).
    const rows = await w.rows();
    expect(rows[0]).toEqual(first);
    expect(rows[1]).toEqual(['2027-05-04', 114_480, 114_480, 14_480, 624_000]);
    expect(rows).toHaveLength(9);
    expect(rows[8]).toEqual(['2027-12-04', 24_480, 24_480, 480, 0]);
    expect((await w.one()).assumptions.join()).toContain('Pregúntale al banco');

    await w.effect('REDUCE_TERM');
    expect(await w.rows()).toEqual(rows);

    await w.effect('REDUCE_INSTALLMENT');
    const lower = await w.rows();
    expect(lower[0]).toEqual(first);
    // 724.000 en 11 cuotas; se paga lo planeado porque es más que la cuota.
    expect(lower[1]).toEqual([
      '2027-05-04',
      80_298.18,
      90_000,
      14_480,
      648_480,
    ]);
    expect((await w.messages()).join()).not.toContain('es menor que la cuota');
  });

  it('al pagar, la cuota no se vuelve a pedir y todo queda igual que en el plan', async () => {
    const w = await world();
    await w.defer();
    await w.plan();
    const before = await w.rows();
    on('2027-03-17');
    await w.pay(500_000, '2027-03-17');
    const after = await w.rows();
    expect(after[0]).toEqual(['2027-04-04', 0, 0, 24_000, 724_000]);
    expect(after.slice(1)).toEqual(before.slice(1));
    expect(await w.payments('2027-03-17', '2027-05-31')).toEqual([
      ['2027-03-17', -500_000, false],
      ['2027-05-04', -114_480, true],
    ]);
    const card = await w.one();
    expect(card.next).toMatchObject({
      total: 0,
      minimum: 0,
      planned: 0,
      paid: 500_000,
    });
    expect(card.messages.map((m) => m.text).join()).not.toContain('suman');
    expect(card.purchaseList[0].state).toMatchObject({
      paidCount: 1,
      outstanding: 724_000,
      next: { due: '2027-05-04', payment: 114_480 },
    });
    const rows = card.purchaseList[0].schedule!.rows;
    expect(rows[0]).toMatchObject({
      payment: 124_000,
      extra: 376_000,
      closingBalance: 724_000,
    });
    expect(rows[1]).toMatchObject({ payment: 114_480, extra: 0 });
  });

  it('lo mismo sin día propio: cuenta lo pagado después del corte', async () => {
    const w = await world();
    await w.defer();
    on('2027-03-20');
    await w.pay(500_000, '2027-03-20');
    const rows = await w.rows();
    expect(rows[0]).toEqual(['2027-04-04', 0, 0, 24_000, 724_000]);
    expect(rows[1]).toEqual(['2027-05-04', 114_480, 114_480, 14_480, 624_000]);
  });

  it('un pago incompleto pide lo que falta y no baja nada', async () => {
    const w = await world();
    await w.defer();
    on('2027-03-20');
    await w.pay(50_000, '2027-03-20');
    const rows = await w.rows();
    expect(rows[0].slice(1, 3)).toEqual([74_000, 74_000]);
    expect(rows[1].slice(1, 4)).toEqual([122_000, 122_000, 22_000]);
  });

  it('pasada la fecha, las cuotas siguen bajas y dice qué intereses faltan en el saldo', async () => {
    const w = await world();
    await w.defer();
    await w.plan();
    on('2027-03-17');
    await w.pay(500_000, '2027-03-17');
    on('2027-04-10');
    const card = await w.one();
    expect(card.purchaseList[0].state).toMatchObject({
      paidCount: 1,
      outstanding: 724_000,
    });
    expect(card.purchases.undetailed).toBe(0);
    expect(card.messages.map((m) => m.text).join()).toMatch(
      /24\.000 de intereses/,
    );
    expect((await w.rows())[0].slice(0, 4)).toEqual([
      '2027-05-04',
      114_480,
      114_480,
      14_480,
    ]);

    await w.effect('REDUCE_INSTALLMENT');
    const lower = (await w.one()).purchaseList[0].schedule!.rows;
    expect(lower).toHaveLength(12);
    expect(lower[1]).toMatchObject({ payment: 80_298.18 });
    expect(lower[11].closingBalance).toBe(0);
  });

  it('diferido después de un corte: lo que sigue es la primera cuota, sin contarle pagos viejos', async () => {
    on('2027-02-20');
    const w = await world();
    await w.pay(50_000, '2027-02-18');
    await w.defer({ date: '2027-02-20', amount: 1_150_000 });
    const card = await w.one();
    expect(card.next).toMatchObject({
      date: '2027-04-04',
      cutoff: '2027-03-15',
      paid: 0,
    });
    // 1.150.000 / 12 + 2 % de 1.150.000
    expect(card.next!.total).toBeCloseTo(118_833.33, 2);
    expect((await w.rows())[0][1]).toBeCloseTo(118_833.33, 2);
    // Lo pagado antes de la primera cuota baja el capital y no la cuota.
    on('2027-02-25');
    await w.pay(100_000, '2027-02-25');
    expect((await w.rows())[0][3]).toBe(21_000);
  });

  it('pagar justo la cuota no cambia las demás', async () => {
    const w = await world();
    await w.defer();
    on('2027-04-02');
    await w.pay(124_000, '2027-04-02');
    on('2027-04-20');
    const rows = await w.rows();
    expect(rows[0].slice(0, 4)).toEqual([
      '2027-05-04',
      122_000,
      122_000,
      22_000,
    ]);
  });

  it('lo pagado antes del primer corte baja el capital y la cuota sigue', async () => {
    const w = await world();
    await w.defer();
    on('2027-03-12');
    await w.pay(300_000, '2027-03-12');
    const rows = await w.rows();
    // 900.000 al 2 %: 18.000 de intereses, y la misma parte de capital.
    expect(rows[0]).toEqual(['2027-04-04', 118_000, 118_000, 18_000, 800_000]);
    expect((await w.one()).purchases.outstanding).toBe(900_000);
  });

  it('lo comprado de contado se paga antes de bajar el capital', async () => {
    const w = await world();
    await w.defer();
    on('2027-03-10');
    await w.transactions.create('u1', {
      type: 'EXPENSE',
      accountId: w.card.id,
      amount: 60_000,
      date: '2027-03-10',
    } as never);
    on('2027-03-20');
    await w.pay(500_000, '2027-03-20');
    const rows = (await w.one()).purchaseList[0].schedule!.rows;
    expect(rows[0]).toMatchObject({ extra: 316_000, closingBalance: 784_000 });
  });

  it('con el extracto manda el banco: cubre lo que pidió y lo demás baja el capital', async () => {
    const w = await world();
    await w.defer();
    on('2027-03-16');
    await w.cards.createStatement('u1', w.card.id, {
      statementDate: '2027-03-15',
      dueDate: '2027-04-04',
      totalDue: 1_200_000,
      minimumDue: 130_000,
    });
    on('2027-03-20');
    await w.pay(500_000, '2027-03-20');
    expect((await w.one()).purchaseList[0].schedule!.rows[0]).toMatchObject({
      extra: 370_000,
      closingBalance: 730_000,
    });
    const rows = await w.rows();
    expect(rows[0].slice(1, 3)).toEqual([0, 0]);
    expect(rows[1].slice(0, 4)).toEqual([
      '2027-05-04',
      114_600,
      114_600,
      14_600,
    ]);
  });

  it('cuota fija: con menos deuda, más de la cuota se va a capital', async () => {
    const w = await world();
    await w.defer({ system: 'FRENCH' });
    await w.plan();
    const rows = await w.rows();
    const usual = rows[0][1] as number;
    expect(rows[1][1]).toBeCloseTo(usual, 1);
    await w.effect('REDUCE_INSTALLMENT');
    const lower = await w.rows();
    expect(lower[1][1] as number).toBeLessThan(usual * 0.7);
  });

  it('las quincenas y el calendario cuadran con la cuota nueva', async () => {
    const w = await world();
    await w.defer();
    await w.plan();
    const may = await w.planning.fortnights('u1', {
      month: '2027-05',
    });
    const row = may.rows.find((r) => r.name.includes('Oro'))!;
    expect(Math.abs(Number(row.cells[0]!.amount))).toBe(114_480);
  });

  it('la opción se guarda, se borra y va en la copia de seguridad', async () => {
    const w = await world();
    await w.defer();
    await w.effect('REDUCE_INSTALLMENT');
    expect((await w.one()).profile!.extraEffect).toBe('REDUCE_INSTALLMENT');
    const copy = fromJson(JSON.stringify(await w.backup.exportJson('u1')));
    expect(JSON.stringify(copy)).toContain(
      '"extraEffect":"REDUCE_INSTALLMENT"',
    );
    await w.effect(null);
    expect((await w.one()).profile!.extraEffect).toBeNull();
  });
});
