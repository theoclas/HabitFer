import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  debtReminder,
  monthlyCommitment,
  projectDebt,
  type DebtSpec,
} from './engine';
import { FinanceExportService } from './finance-export.service';
import { FernanceAccountsService } from './fernance-accounts.service';
import { FernanceAlertsService } from './fernance-alerts.service';
import { FernanceBalanceService } from './fernance-balance.service';
import { FernanceCategoriesService } from './fernance-categories.service';
import { FernanceCreditFinanceService } from './fernance-credit-finance.service';
import { FernanceCreditPaymentsService } from './fernance-credit-payments.service';
import { FernanceCreditsService } from './fernance-credits.service';
import { FernanceForecastService } from './fernance-forecast.service';
import { FernanceFxService } from './fernance-fx.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { FernanceLookalikesService } from './fernance-lookalikes.service';
import { FernanceOpenCreditsService } from './fernance-open-credits.service';
import { FernancePlanningService } from './fernance-planning.service';
import { FernancePlansService } from './fernance-plans.service';
import { FernanceRecurringService } from './fernance-recurring.service';
import { FernanceRequestKeysService } from './fernance-request-keys.service';
import { FernanceTransactionsService } from './fernance-transactions.service';
import { FernanceXlsxService } from './fernance-xlsx.service';
import { fromJson, memoryPrisma, type Row } from './testing/memory-prisma';

/**
 * Deudas «sin fecha fija» de punta a punta: crear, abonar, corregir lo que se debe, recordar, planear, pasar un crédito
 * a este tipo y devolverle sus cuotas. Los servicios completos sobre una base en memoria. Números genéricos: nada de los
 * datos reales de nadie. Hoy es el 10 de marzo de 2027.
 */

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2027, 2, 10, 10, 0, 0) });
});
afterEach(() => {
  jest.useRealTimers();
});

const on = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  jest.setSystemTime(new Date(y, m - 1, d, 10, 0, 0));
};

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
  const credits = new FernanceCreditsService(db, accounts);
  const open = new FernanceOpenCreditsService(db, credits, accounts);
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
  const payments = new FernanceCreditPaymentsService(db, credits, accounts);
  const recurring = new FernanceRecurringService(db, accounts, transactions);
  const forecast = new FernanceForecastService(
    db,
    ledger,
    fx,
    recurring,
    plans,
    finance,
  );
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
    openingBalance: 5_000_000,
  } as never);
  let n = 0;
  return {
    client,
    rowsOf,
    credits,
    open,
    plans,
    finance,
    payments,
    forecast,
    planning,
    bank,
    balance: new FernanceBalanceService(db, ledger, fx),
    alerts: new FernanceAlertsService(
      db,
      forecast,
      planning,
      { activeWith: () => Promise.resolve([]) } as never,
      {} as never,
      {} as never,
      {} as never,
    ),
    xlsx: new FernanceXlsxService(
      credits,
      finance,
      payments,
      transactions,
      forecast,
    ),
    cash: async () => (await accounts.getOne('u1', bank.id)).balance,
    overview: async () =>
      finance.overview('u1', (await plans.pathInputs('u1')) ?? undefined),
    debt: (over: Row = {}) =>
      open.create('u1', {
        mode: 'OPEN',
        accountId: bank.id,
        name: 'Le debo a un amigo',
        owed: 600_000,
        ...over,
      } as never),
    pay: (id: string, amount: number, over: Row = {}) =>
      payments.create('u1', id, {
        kind: 'EXTRA',
        date: '2027-03-10',
        amount,
        idempotencyKey: `clave-de-prueba-${++n}`,
        ...over,
      } as never),
  };
}

/** Un crédito sin intereses de 4 cuotas iguales, sin pagar. */
const simple = (w: Awaited<ReturnType<typeof world>>, over: Row = {}) =>
  w.credits.create('u1', {
    accountId: w.bank.id,
    name: 'Compra a cuotas',
    totalAmount: 400_000,
    installmentAmount: 100_000,
    firstDueDate: '2027-04-05',
    ...over,
  });

describe('Deuda sin fecha fija: crear y abonar', () => {
  it('se crea solo con quién y cuánto: sin cuotas, sin vencimientos y sin mover la cuenta', async () => {
    const w = await world();
    const c = await w.debt();
    expect(c).toMatchObject({
      mode: 'OPEN',
      status: 'ACTIVE',
      pendingTotal: 600_000,
      principalOutstanding: 600_000,
      pendingCount: 0,
      overdueCount: 0,
      nextDue: null,
      installments: [],
      open: {
        owed: 600_000,
        base: 600_000,
        paid: 0,
        reminder: null,
        converted: false,
        canUndo: false,
      },
    });
    expect(await w.cash()).toBe(5_000_000);
  });

  it('cada abono baja lo que se debe y sale de la cuenta; al llegar a cero queda pagada', async () => {
    const w = await world();
    const c = await w.debt();
    await w.pay(c.id, 150_000);
    let now = await w.credits.getOne('u1', c.id);
    expect(now.open).toMatchObject({ owed: 450_000, paid: 150_000 });
    expect(now.status).toBe('ACTIVE');
    expect(await w.cash()).toBe(4_850_000);
    await w.pay(c.id, 450_000, { kind: 'PAYOFF' });
    now = await w.credits.getOne('u1', c.id);
    expect(now.status).toBe('PAID_OFF');
    expect(now.open?.owed).toBe(0);
    expect(await w.cash()).toBe(4_400_000);
  });

  it('la vista previa dice cuánto quedarías debiendo y no guarda nada', async () => {
    const w = await world();
    const c = await w.debt();
    const p = await w.payments.preview('u1', c.id, {
      kind: 'EXTRA',
      date: '2027-03-10',
      amount: 200_000,
    } as never);
    expect(p.owedAfter).toBe(400_000);
    expect(w.rowsOf('CreditPayment')).toHaveLength(0);
  });

  it('no deja abonar más de lo que se debe, ni pagar una cuota, ni antes de anotarla', async () => {
    const w = await world();
    const c = await w.debt();
    await expect(w.pay(c.id, 600_001)).rejects.toThrow('más de lo que debes');
    await expect(w.pay(c.id, 100_000, { kind: 'INSTALLMENT' })).rejects.toThrow(
      'no tiene cuotas',
    );
    await expect(w.pay(c.id, 100_000, { date: '2027-03-01' })).rejects.toThrow(
      'antes de anotar',
    );
    await expect(
      w.pay(c.id, 100_000, { kind: 'PAYOFF' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(await w.cash()).toBe(5_000_000);
  });

  it('el mismo envío dos veces es un solo abono, y reversarlo devuelve lo que se debía', async () => {
    const w = await world();
    const c = await w.debt();
    const send = () => w.pay(c.id, 100_000, { idempotencyKey: 'una-sola-vez' });
    await send();
    await send();
    expect(w.rowsOf('CreditPayment')).toHaveLength(1);
    const { payments } = await w.payments.list('u1', c.id);
    expect(payments[0]).toMatchObject({ canReverse: true, kind: 'EXTRA' });
    await w.payments.reverse('u1', payments[0].id, {
      reason: 'Me equivoqué',
    });
    const now = await w.credits.getOne('u1', c.id);
    expect(now.open).toMatchObject({ owed: 600_000, paid: 0 });
    expect(await w.cash()).toBe(5_000_000);
  });

  it('corregir lo que se debe no toca los abonos y avisa si cambió mientras tanto', async () => {
    const w = await world();
    const c = await w.debt();
    await w.pay(c.id, 100_000);
    const up = await w.open.updateOwed('u1', c.id, {
      owed: 700_000,
      seenOwed: 500_000,
    });
    expect(up.open).toMatchObject({ owed: 700_000, paid: 100_000 });
    await expect(
      w.open.updateOwed('u1', c.id, { owed: 1, seenOwed: 500_000 }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(await w.cash()).toBe(4_900_000);
  });

  it('otra persona no la ve ni le abona', async () => {
    const w = await world();
    const c = await w.debt();
    await expect(w.credits.getOne('u2', c.id)).rejects.toThrow();
    await expect(
      w.open.updateOwed('u2', c.id, { owed: 1, seenOwed: 600_000 }),
    ).rejects.toThrow();
    await expect(w.open.convert('u2', c.id, {})).rejects.toThrow();
  });
});

describe('Deuda sin fecha fija: en lo que debes y en tus planes', () => {
  it('cuenta en lo que debes, sin vencidos; sin pago sugerido no inventa cuándo terminas', async () => {
    const w = await world();
    const c = await w.debt();
    const o = await w.overview();
    expect(o.debt?.all).toMatchObject({
      currentDebt: 600_000,
      principal: 600_000,
      pendingCost: 0,
      withoutInfo: 0,
    });
    expect(o.overdue.count).toBe(0);
    expect(o.counts.withoutInfo).toBe(0);
    expect(o.distribution.slices.map((s) => s.creditId)).toEqual([c.id]);
    expect(o.path.currentDebt).toBe(600_000);
    expect(o.path.debtFreeDate).toBeNull();
    expect(o.path.pendingReasons.join()).toContain('cuánto le abonas');
    expect(o.path.monthlyCommitted).toBe(0);
  });

  it('con un pago sugerido se proyecta como opcional: el mínimo sigue en cero', async () => {
    const w = await world();
    await w.debt({ plannedPayment: 200_000, paymentDay: 20 });
    const o = await w.overview();
    // 20 de marzo, 20 de abril y 20 de mayo.
    expect(o.path.debtFreeDate).toBe('2027-05-20');
    const m = await w.plans.commitment('u1', '2027-03');
    expect(m.lines[0]).toMatchObject({
      frequency: 'OPTIONAL',
      minimum: '0.00',
      payment: '200000.00',
      additional: '200000.00',
      shortfall: '0.00',
    });
    expect(m.totals.minimum).toBe('0.00');
  });

  it('lo abonado este mes cuenta una sola vez en el compromiso y en tu salud financiera', async () => {
    const w = await world();
    const c = await w.debt({ plannedPayment: 200_000, paymentDay: 20 });
    await w.pay(c.id, 50_000);
    const m = await w.plans.commitment('u1', '2027-03');
    // De los 200.000 de marzo ya van 50.000: faltan 150.000.
    expect(m.lines[0]).toMatchObject({
      minimum: '0.00',
      alreadyPaid: '50000.00',
      payment: '200000.00',
    });
    const h = await w.forecast.health('u1');
    expect(h.current.paidApart).toBe('0.00');
    expect(h.current.required).toBe('0.00');
    expect(h.current.planned).toBe('200000.00');
    expect(h.position.principal).toBe('550000.00');
  });

  it('si ya abonó todo lo sugerido, el próximo pago es el mes siguiente', async () => {
    const w = await world();
    const c = await w.debt({ plannedPayment: 200_000, paymentDay: 20 });
    await w.pay(c.id, 200_000);
    const { projection } = await w.plans.projectAll('u1');
    expect(projection.debts[0].rows.map((r) => r.date)).toEqual([
      '2027-04-20',
      '2027-05-20',
    ]);
    const m = await w.plans.commitment('u1', '2027-03');
    expect(m.lines[0].payment).toBe('200000.00');
  });

  it('pasarse del día sugerido no la deja vencida: pasa al mes siguiente', async () => {
    const w = await world();
    await w.debt({ plannedPayment: 200_000, paymentDay: 5 });
    const { projection } = await w.plans.projectAll('u1');
    expect(projection.debts[0].rows[0].date).toBe('2027-04-05');
    const facts = await w.alerts.facts('u1', 5);
    expect(facts.dues).toEqual([]);
  });

  it('pagada del todo este mes, sigue en lo ya pagado del mes', async () => {
    const w = await world();
    const c = await w.debt({ owed: 80_000 });
    await w.pay(c.id, 80_000, { kind: 'PAYOFF' });
    const m = await w.plans.commitment('u1', '2027-03');
    expect(m.lines).toHaveLength(1);
    expect(m.totals).toMatchObject({
      minimum: '0.00',
      alreadyPaid: '80000.00',
      payment: '80000.00',
    });
    expect((await w.plans.commitment('u1', '2027-04')).lines).toHaveLength(0);
  });

  it('en la proyección y el calendario sale como abono opcional', async () => {
    const w = await world();
    await w.debt({ plannedPayment: 200_000, paymentDay: 20 });
    const cal = await w.planning.calendar('u1', {
      from: '2027-03-01',
      to: '2027-03-31',
    });
    expect(JSON.stringify(cal)).toContain('Abono opcional: Le debo a un amigo');
    const p = await w.forecast.projection('u1', {});
    expect(JSON.stringify(p)).not.toContain('Cuota: Le debo a un amigo');
  });

  it('el abono aparece en el Balance como un pago de deuda', async () => {
    const w = await world();
    const c = await w.debt();
    await w.pay(c.id, 120_000);
    const v = await w.balance.view('u1', {
      from: '2027-03-01',
      to: '2027-03-31',
    });
    expect(JSON.stringify(v)).toContain('120000');
  });

  it('sus gráficas: la línea de lo que debes, y las demás dicen por qué no aplican', async () => {
    const w = await world();
    const c = await w.debt();
    on('2027-04-10');
    await w.pay(c.id, 100_000, { date: '2027-04-10' });
    const g = await w.finance.creditCharts('u1', c.id);
    expect(g.balance.points.map((p) => [p.date, p.real])).toEqual([
      ['2027-03-10', '600000.00'],
      ['2027-04-10', '500000.00'],
    ]);
    expect(g.years.rows).toBeNull();
    expect(g.years.message).toContain('no tiene cuotas');
    await expect(w.finance.creditSchedule('u1', c.id)).rejects.toThrow();
  });
});

describe('Deuda sin fecha fija: el recordatorio', () => {
  it('recuerda desde su día, sin vencer, hasta que abonas algo', async () => {
    const w = await world();
    const c = await w.debt({
      reminderEvery: 'MONTHLY',
      reminderFrom: '2027-04-01',
    });
    expect((await w.alerts.facts('u1', 5)).reminders).toEqual([]);
    on('2027-04-03');
    const list = await w.alerts.compute('u1', 5);
    const alert = list.find((a) => a.code === 'DEBT_REMINDER');
    expect(alert).toMatchObject({
      level: 'info',
      date: '2027-04-01',
      key: `remind:credit:${c.id}:2027-04-01`,
    });
    expect(alert?.text).toContain('$ 600.000');
    // Lo que sale de la app sin el permiso de detalle no lleva nombres ni cifras.
    expect(alert?.privateText).not.toMatch(/amigo|\d/);
    expect(list.some((a) => a.code === 'OVERDUE')).toBe(false);
    await w.pay(c.id, 20_000, { date: '2027-04-03' });
    const after = await w.alerts.compute('u1', 5);
    expect(after.some((a) => a.code === 'DEBT_REMINDER')).toBe(false);
    const now = await w.credits.getOne('u1', c.id);
    expect(now.open?.reminder).toMatchObject({ due: null, next: '2027-05-01' });
  });

  it('se puede cambiar o quitar', async () => {
    const w = await world();
    const c = await w.debt({ reminderEvery: 'WEEKLY' });
    expect(c.open?.reminder?.every).toBe('WEEKLY');
    const off = await w.credits.update('u1', c.id, {
      reminderEvery: null,
    });
    expect(off.open?.reminder).toBeNull();
  });

  it.each([
    ['WEEKLY', '2027-03-08', '2027-03-15'],
    ['SEMIMONTHLY', '2027-03-01', '2027-03-15'],
    ['MONTHLY', '2027-03-01', '2027-04-01'],
    ['BIMONTHLY', '2027-03-01', '2027-05-01'],
    ['QUARTERLY', '2027-03-01', '2027-06-01'],
  ] as const)('cada cuánto: %s', (every, from, next) => {
    const r = { every, from, today: '2027-03-10' };
    expect(debtReminder({ ...r, payments: [] })).toEqual({ due: from, next });
    expect(debtReminder({ ...r, payments: ['2027-03-09'] }).due).toBeNull();
  });

  it('un abono poco antes de la fecha ya cuenta para ella', () => {
    const r = debtReminder({
      every: 'MONTHLY',
      from: '2027-03-15',
      today: '2027-03-15',
      payments: ['2027-03-10'],
    });
    expect(r).toEqual({ due: null, next: '2027-04-15' });
  });
});

describe('Pasar un crédito a «sin fecha fija» y devolverle sus cuotas', () => {
  it('lo que falta pasa a ser lo que se debe; los pagos de antes y la cuenta no cambian', async () => {
    const w = await world();
    const c = await simple(w, { firstDueDate: '2027-03-05' });
    await w.credits.payInstallment('u1', c.installments[0].id, {
      paidDate: '2027-03-05',
    });
    const cash = await w.cash();
    const before = await w.credits.getOne('u1', c.id);
    const o = await w.open.convert('u1', c.id, {
      reminderEvery: 'MONTHLY',
      plannedPayment: 50_000,
    });
    expect(o).toMatchObject({
      mode: 'OPEN',
      pendingCount: 0,
      paidCount: 1,
      plannedPayment: 50_000,
      open: { owed: 300_000, converted: true, canUndo: true },
    });
    expect(await w.cash()).toBe(cash);
    const back = await w.open.undo('u1', c.id);
    expect(back.mode).toBe('SIMPLE');
    expect(back.open).toBeNull();
    expect(back.installments).toEqual(before.installments);
    expect(back.pendingTotal).toBe(before.pendingTotal);
    expect(await w.cash()).toBe(cash);
  });

  it('con abonos nuevos ya no se le devuelven las cuotas; al reversarlos, sí', async () => {
    const w = await world();
    const c = await simple(w);
    await w.open.convert('u1', c.id, {});
    await w.pay(c.id, 30_000);
    await expect(w.open.undo('u1', c.id)).rejects.toThrow('abonos nuevos');
    const { payments } = await w.payments.list('u1', c.id);
    await w.payments.reverse('u1', payments[0].id, {
      reason: 'Prueba',
    });
    const back = await w.open.undo('u1', c.id);
    expect(back.pendingTotal).toBe(400_000);
  });

  it('uno que cobra intereses no se puede: se perdería lo que cuesta', async () => {
    const w = await world();
    const c = await w.finance.createFinancial('u1', {
      mode: 'FINANCIAL',
      accountId: w.bank.id,
      name: 'Préstamo con tasa',
      terms: {
        system: 'FRENCH',
        principal: 1_200_000,
        rate: { percent: 24, kind: 'EA' },
        periodMonths: 1,
        dayCount: 'MONTHLY_UNIFORM',
        startDate: '2027-03-10',
        firstDueDate: '2027-04-10',
        periods: 12,
      },
    } as never);
    await expect(w.open.convert('u1', c.id, {})).rejects.toThrow('intereses');
  });

  it('las cuotas no se rehacen ni se completan mientras no tenga fecha fija', async () => {
    const w = await world();
    const c = await w.debt();
    await expect(
      w.credits.replan('u1', c.id, {
        installments: 3,
        firstDueDate: '2027-04-01',
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      w.credits.update('u1', c.id, { minimumPayment: 10_000 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('Copia de seguridad y Excel de una deuda sin fecha fija', () => {
  const plain = (c: unknown) =>
    JSON.parse(
      JSON.stringify(c, (k, v: unknown) =>
        /id$|Id$|^(createdAt|updatedAt|account)$/.test(k) ? undefined : v,
      ),
    ) as Row;

  it('exportar e importar deja lo mismo, y dos veces no la repite', async () => {
    const w = await world();
    const c = await w.debt({
      reminderEvery: 'QUARTERLY',
      reminderFrom: '2027-04-01',
      plannedPayment: 90_000,
    });
    await w.pay(c.id, 100_000);
    const old = await simple(w);
    await w.open.convert('u1', old.id, {});
    const service = (client: unknown) =>
      new FinanceExportService(
        client as never,
        { ensureDefaults: () => Promise.resolve() } as never,
      );
    const file = fromJson(
      JSON.stringify(await service(w.client).exportJson('u1')),
    );
    expect(file.version).toBe(12);
    const { client } = memoryPrisma();
    const report = await service(client).importJson('u1', file);
    expect(report).toMatchObject({ credits: 2, creditPayments: 1 });
    expect((await service(client).importJson('u1', file)).credits).toBe(0);
    const credits = new FernanceCreditsService(client as never, {} as never);
    const copies = await credits.list('u1');
    for (const id of [c.id, old.id]) {
      const mine = await w.credits.getOne('u1', id);
      const copy = copies.find((x) => x.name === mine.name)!;
      expect(plain(copy)).toEqual(plain(mine));
    }
    expect(copies.find((x) => x.name === old.name)?.open?.canUndo).toBe(true);
    const csv = await service(w.client).exportCsv('u1');
    expect(csv).toContain('Abono');
    expect(csv).not.toContain('Abono a capital');
  });

  it('el Excel sale completo', async () => {
    const w = await world();
    const c = await w.debt({ reminderEvery: 'MONTHLY' });
    await w.pay(c.id, 100_000);
    expect((await w.xlsx.credit('u1', c.id)).buffer.length).toBeGreaterThan(0);
    expect((await w.xlsx.creditsList('u1')).buffer.length).toBeGreaterThan(0);
  });
});

describe('Motor: una deuda sin mínimo', () => {
  const spec = (over: Partial<DebtSpec> = {}): DebtSpec => ({
    key: 'credit:a',
    name: 'Amigo',
    balance: 300_000,
    monthlyRate: '0',
    dues: [],
    firstPaymentDate: '2027-03-20',
    paymentDay: 20,
    defaultPayment: null,
    steps: [],
    today: '2027-03-10',
    ...over,
  });

  it('sin pago sugerido no proyecta ni afirma una fecha', () => {
    const p = projectDebt(spec());
    expect(p.rows).toEqual([]);
    expect(p.payoffDate).toBeNull();
  });

  it('un plan que ya cumpliste este mes sigue el mes que viene', () => {
    const p = projectDebt(
      spec({
        dues: [{ date: '2027-03-20', amount: 0, paid: '120000.00' }],
        steps: [
          { kind: 'RECURRING', amount: 100_000, startDate: '2027-03-01' },
        ],
      }),
    );
    expect(p.rows.map((r) => r.payment)).toEqual([
      '0.00',
      '100000.00',
      '100000.00',
      '100000.00',
    ]);
    expect(p.rows[0].notes[0]).toContain('este mes');
    expect(p.payoffDate).toBe('2027-06-20');
  });

  it('un abono de otro mes no cuenta en este', () => {
    const m = monthlyCommitment('2027-03', '2027-03-10', [
      {
        key: 'credit:a',
        name: 'Amigo',
        kind: 'credit',
        currency: 'COP',
        factor: '1',
        share: '1',
        singlePayment: false,
        installments: [],
        rows: [],
        payoffDate: null,
        budgeted: false,
        optional: true,
        voluntary: [
          { date: '2027-02-20', amount: '10000' },
          { date: '2027-03-02', amount: '25000' },
        ],
      },
    ]);
    expect(m.totals).toMatchObject({
      minimum: '0.00',
      alreadyPaid: '25000.00',
      additional: '25000.00',
      recurring: '25000.00',
    });
  });
});
