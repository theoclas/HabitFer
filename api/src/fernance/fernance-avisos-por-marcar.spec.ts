import type { FinancePlanningSettings } from '@prisma/client';
import { FernanceAccountsService } from './fernance-accounts.service';
import { FernanceAlertsService } from './fernance-alerts.service';
import { FernanceCategoriesService } from './fernance-categories.service';
import { FernanceCreditFinanceService } from './fernance-credit-finance.service';
import { FernanceCreditPaymentsService } from './fernance-credit-payments.service';
import { FernanceCreditsService } from './fernance-credits.service';
import { FernanceForecastService } from './fernance-forecast.service';
import { FernanceFxService } from './fernance-fx.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { FernanceLookalikesService } from './fernance-lookalikes.service';
import { FernancePlanningService } from './fernance-planning.service';
import { FernancePlansService } from './fernance-plans.service';
import { FernanceRecurringService } from './fernance-recurring.service';
import { FernanceRequestKeysService } from './fernance-request-keys.service';
import { FernanceTransactionsService } from './fernance-transactions.service';
import { memoryPrisma } from './testing/memory-prisma';

/**
 * Los avisos de lo que hay que marcar como pagado o recibido, de punta a punta: salen cuando toca, se repiten cada día si
 * la persona lo pidió, se callan al marcarlo y nunca anotan nada por su cuenta. Los servicios completos sobre una base en
 * memoria. Números genéricos: nada de los datos reales de nadie. Hoy es el 10 de marzo de 2027.
 */
const day = (d: number) => jest.setSystemTime(new Date(2027, 2, d, 10, 0, 0));
beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2027, 2, 10, 10, 0, 0) });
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
  const credits = new FernanceCreditsService(db, accounts);
  const plans = new FernancePlansService(
    db,
    { build: () => Promise.resolve([]) } as never,
    accounts,
    fx,
  );
  const recurring = new FernanceRecurringService(db, accounts, transactions);
  const planning = new FernancePlanningService(
    db,
    ledger,
    fx,
    recurring,
    plans,
  );
  const finance = new FernanceCreditFinanceService(
    db,
    credits,
    accounts,
    ledger,
  );
  const forecast = new FernanceForecastService(
    db,
    ledger,
    fx,
    recurring,
    plans,
    finance,
  );
  const push = {
    enabled: true,
    sendToUser: jest.fn((_user: string, _msg: { body: string }) =>
      Promise.resolve({ sent: 1, removed: 0 }),
    ),
  };
  const whatsapp = {
    enabled: true,
    financeAlerts: jest.fn((_user: string, _msg: { items: string[] }) =>
      Promise.resolve(1),
    ),
  };
  const alerts = new FernanceAlertsService(
    db,
    forecast,
    planning,
    { activeWith: () => Promise.resolve([]) } as never,
    push as never,
    { enabled: false } as never,
    whatsapp as never,
  );
  const bank = await accounts.create('u1', {
    name: 'Ahorros',
    type: 'PERSONAL',
    kind: 'SAVINGS',
    openingBalance: 2_000_000,
    openingDate: '2027-02-01',
  });
  const fixed = (type: string, name: string, over: object = {}) =>
    recurring.create('u1', {
      type,
      name,
      amount: 90_000,
      accountId: bank.id,
      frequency: 'MONTHLY',
      startDate: '2027-03-10',
      dayOfMonth: 10,
      ...over,
    } as never);
  const row = (insist: boolean, detail = false) =>
    ({
      id: settings.id,
      userId: 'u1',
      alertsPush: true,
      alertsEmail: false,
      alertsWhatsapp: true,
      alertsDetail: detail,
      alertsInsist: insist,
      alertsDaysBefore: 5,
      alertsTime: '08:00',
      alertsSentOn: null,
    }) as unknown as FinancePlanningSettings;
  // La fila de ajustes existe: el resumen del día la marca como enviada.
  const settings = await (
    client as unknown as {
      financePlanningSettings: {
        create: (a: object) => Promise<{ id: string }>;
      };
    }
  ).financePlanningSettings.create({ data: { userId: 'u1' } });
  return {
    rowsOf,
    bank,
    recurring,
    credits,
    plans,
    payments: new FernanceCreditPaymentsService(db, credits, accounts),
    fixed,
    push,
    whatsapp,
    marks: async () =>
      (await alerts.compute('u1', 5)).filter((a) =>
        ['TO_CONFIRM', 'PLANNED_DUE', 'OVERDUE', 'DUE_SOON'].includes(a.code),
      ),
    send: async (insist: boolean, today: string, detail = false) =>
      (await alerts.sendDigest(row(insist, detail), today as never)).count,
  };
}

describe('Un ingreso que ya tocaba', () => {
  it('pregunta si llegó, lleva a marcarlo y no anota nada', async () => {
    const w = await world();
    const r = await w.fixed('INCOME', 'Clases');
    expect(await w.marks()).toMatchObject([
      {
        code: 'TO_CONFIRM',
        level: 'warning',
        title: '¿Ya llegó Clases?',
        text: 'Clases tocaba hoy: $ 90.000. Si ya llegó, márcalo como recibido. Si no, déjalo así: tu saldo todavía no lo cuenta.',
        privateText: 'Tienes un ingreso por confirmar.',
        link: `/plan?tab=fijos&confirmar=${r.id}`,
      },
    ]);
    expect(w.rowsOf('FinanceTransaction')).toHaveLength(0);
    expect(w.rowsOf('FinanceRecurringOccurrence')).toHaveLength(0);
  });

  it('antes del día no pregunta; después sigue preguntando, una sola vez por fijo', async () => {
    const w = await world();
    await w.fixed('INCOME', 'Clases', {
      frequency: 'SEMIMONTHLY',
      dayOfMonth: 10,
      secondDay: 20,
    });
    day(9);
    expect(await w.marks()).toEqual([]);
    day(21);
    const [a, ...more] = await w.marks();
    expect(more).toEqual([]);
    expect(a.text).toContain('Tienes 2 veces de Clases sin marcar');
    expect(a.text).toContain('En total, $ 180.000.');
  });

  it('se calla al marcarlo como recibido o al saltarlo', async () => {
    const w = await world();
    const a = await w.fixed('INCOME', 'Clases');
    const b = await w.fixed('INCOME', 'Arriendo del garaje');
    expect(await w.marks()).toHaveLength(2);
    await w.recurring.confirm('u1', a.id, {
      dueDate: '2027-03-10',
      date: '2027-03-10',
      amount: 90_000,
    } as never);
    await w.recurring.skip('u1', b.id, { dueDate: '2027-03-10' } as never);
    expect(await w.marks()).toEqual([]);
  });

  it('un gasto fijo sigue con su aviso de siempre y no sale dos veces', async () => {
    const w = await world();
    await w.fixed('EXPENSE', 'Internet');
    expect((await w.marks()).map((a) => a.code)).toEqual(['DUE_SOON']);
    day(12);
    expect((await w.marks()).map((a) => a.code)).toEqual(['OVERDUE']);
  });
});

describe('Un pago que planeaste antes de la fecha límite', () => {
  const planned = async () => {
    const w = await world();
    const credit = await w.credits.create('u1', {
      accountId: w.bank.id,
      name: 'Compra a cuotas',
      totalAmount: 400_000,
      installmentAmount: 100_000,
      firstDueDate: '2027-03-13',
    } as never);
    await w.plans.save('u1', { creditId: credit.id }, {
      steps: [{ kind: 'RECURRING', startDate: '2027-03-01', dayOfMonth: 11 }],
    } as never);
    return { ...w, credit };
  };

  it('el día que escogiste avisa de ese pago, en vez de «vence en N días»', async () => {
    const w = await planned();
    expect((await w.marks()).map((a) => a.code)).toEqual(['DUE_SOON']);
    day(11);
    expect(await w.marks()).toMatchObject([
      {
        code: 'PLANNED_DUE',
        title: 'Compra a cuotas: ya toca el pago que planeaste',
        text: 'Planeaste pagarle $ 100.000 a Compra a cuotas y ya es el día. Cuando lo pagues, regístralo. La fecha límite es el 13 de marzo de 2027.',
        privateText: 'Ya es el día de un pago que planeaste.',
        link: `/credits/${w.credit.id}?pagar=cuota`,
      },
    ]);
    // Al otro día sigue siendo el mismo aviso; el día límite manda el de siempre, y después el de vencido.
    const key = (await w.marks())[0].key;
    day(12);
    expect((await w.marks()).map((a) => a.key)).toEqual([key]);
    day(13);
    expect((await w.marks()).map((a) => a.code)).toEqual(['DUE_SOON']);
    day(14);
    expect((await w.marks()).map((a) => a.code)).toEqual(['OVERDUE']);
  });

  it('se calla cuando registras el pago', async () => {
    const w = await planned();
    day(11);
    const [first] = w
      .rowsOf('CreditInstallment')
      .filter((i) => i.creditId === w.credit.id);
    await w.credits.payInstallment(
      'u1',
      first.id as string,
      {
        paidDate: '2027-03-11',
        accountId: w.bank.id,
      } as never,
    );
    expect(await w.marks()).toEqual([]);
  });
});

describe('El resumen que insiste', () => {
  it('si lo pediste, repite cada día lo que falta marcar y se calla al marcarlo', async () => {
    const w = await world();
    const r = await w.fixed('INCOME', 'Clases');
    expect(await w.send(true, '2027-03-10')).toBe(1);
    day(11);
    expect(await w.send(true, '2027-03-11')).toBe(1);
    day(12);
    expect(await w.send(true, '2027-03-12')).toBe(1);
    expect(w.push.sendToUser).toHaveBeenCalledTimes(3);
    const msg = w.push.sendToUser.mock.calls[2][1];
    expect(msg.body).toContain('Tienes 1 cosa por marcar en FerFinance.');
    // Sin pedir el detalle no salen ni el nombre ni el valor.
    expect(JSON.stringify(w.push.sendToUser.mock.calls)).not.toMatch(
      /Clases|90\.000/,
    );
    await w.recurring.confirm('u1', r.id, {
      dueDate: '2027-03-10',
      date: '2027-03-12',
      amount: 90_000,
    } as never);
    day(13);
    expect(await w.send(true, '2027-03-13')).toBe(0);
    expect(w.push.sendToUser).toHaveBeenCalledTimes(3);
  });

  it('si no lo pediste, llega una sola vez', async () => {
    const w = await world();
    await w.fixed('INCOME', 'Clases');
    expect(await w.send(false, '2027-03-10')).toBe(1);
    day(11);
    expect(await w.send(false, '2027-03-11')).toBe(0);
    expect(w.push.sendToUser.mock.calls[0][1].body).toContain(
      'Tienes 1 aviso nuevo en FerFinance.',
    );
  });

  it('solo repite lo que hay que marcar: lo que vence en unos días llega una vez', async () => {
    const w = await world();
    await w.fixed('EXPENSE', 'Internet', {
      startDate: '2027-03-14',
      dayOfMonth: 14,
    });
    // Puede salir otro aviso ese día (la quincena): aquí solo se mira el del fijo.
    const told = async (d: number) => {
      day(d);
      w.whatsapp.financeAlerts.mockClear();
      await w.send(true, `2027-03-${d}`, true);
      return (w.whatsapp.financeAlerts.mock.calls[0]?.[1].items ?? []).filter(
        (i) => i.includes('Internet'),
      ).length;
    };
    expect(await told(10)).toBe(1);
    expect(await told(11)).toBe(0);
    expect(await told(14)).toBe(1);
    expect(await told(15)).toBe(1);
    expect(await told(16)).toBe(1);
  });

  it('lo que ocultas no se repite', async () => {
    const w = await world();
    await w.fixed('INCOME', 'Clases');
    const [a] = await w.marks();
    w.rowsOf('FinanceAlertState').push({
      id: 'e1',
      userId: 'u1',
      key: a.key,
      dismissedPrint: a.fingerprint,
      dismissedAt: new Date(),
      notifiedPrint: null,
      notifiedAt: null,
    });
    expect(await w.send(true, '2027-03-10')).toBe(0);
  });

  it('con el detalle encendido dice cuál y cuánto', async () => {
    const w = await world();
    await w.fixed('INCOME', 'Clases');
    await w.send(true, '2027-03-10', true);
    expect(w.whatsapp.financeAlerts.mock.calls[0][1].items[0]).toContain(
      'Clases tocaba hoy: $ 90.000.',
    );
  });
});
