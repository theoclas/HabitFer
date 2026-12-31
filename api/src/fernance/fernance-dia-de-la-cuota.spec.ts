import { BadRequestException } from '@nestjs/common';
import { FinanceExportService } from './finance-export.service';
import { FernanceAccountsService } from './fernance-accounts.service';
import { FernanceCategoriesService } from './fernance-categories.service';
import { FernanceCreditFinanceService } from './fernance-credit-finance.service';
import { FernanceCreditPaymentsService } from './fernance-credit-payments.service';
import { FernanceCreditsService } from './fernance-credits.service';
import { FernanceFxService } from './fernance-fx.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { FernanceLookalikesService } from './fernance-lookalikes.service';
import { FernanceOpenCreditsService } from './fernance-open-credits.service';
import { FernancePlanningService } from './fernance-planning.service';
import { FernancePlansService } from './fernance-plans.service';
import { FernanceRecurringService } from './fernance-recurring.service';
import { FernanceRequestKeysService } from './fernance-request-keys.service';
import { FernanceTransactionsService } from './fernance-transactions.service';
import { fromJson, memoryPrisma } from './testing/memory-prisma';

/**
 * Escoger el día en que pagas la cuota de un crédito, de punta a punta: el calendario, el compromiso del mes y el pago ya
 * hecho. Los servicios completos sobre una base en memoria. Números genéricos: nada de los datos reales de nadie. Hoy es
 * el 1 de marzo de 2027.
 */
beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2027, 2, 1, 10, 0, 0) });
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
  const planning = new FernancePlanningService(
    db,
    ledger,
    fx,
    new FernanceRecurringService(db, accounts, transactions),
    plans,
  );
  const payments = new FernanceCreditPaymentsService(db, credits, accounts);
  const bank = await accounts.create('u1', {
    name: 'Ahorros',
    type: 'PERSONAL',
    kind: 'SAVINGS',
    openingBalance: 2_000_000,
    openingDate: '2027-02-01',
  });
  const credit = await credits.create('u1', {
    accountId: bank.id,
    name: 'Compra a cuotas',
    totalAmount: 400_000,
    installmentAmount: 100_000,
    firstDueDate: '2027-03-13',
  } as never);
  const finance = new FernanceCreditFinanceService(
    db,
    credits,
    accounts,
    ledger,
  );
  return {
    rowsOf,
    credits,
    backup: new FinanceExportService(db, {
      ensureDefaults: () => Promise.resolve([]),
    } as never),
    /** Un préstamo con intereses, como los de un banco. */
    loan: () =>
      finance.createFinancial('u1', {
        mode: 'FINANCIAL',
        accountId: bank.id,
        name: 'Préstamo con tasa',
        terms: {
          system: 'FRENCH',
          principal: 1_200_000,
          rate: { percent: 24, kind: 'EA' },
          periodMonths: 1,
          dayCount: 'MONTHLY_UNIFORM',
          startDate: '2027-02-13',
          firstDueDate: '2027-03-13',
          periods: 12,
        },
      } as never),
    bank,
    credit,
    plans,
    payments,
    debt: () =>
      new FernanceOpenCreditsService(db, credits, accounts).create('u1', {
        mode: 'OPEN',
        accountId: bank.id,
        name: 'Le debo a un amigo',
        owed: 300_000,
      } as never),
    plan: (over: object = {}, id = credit.id) =>
      plans.save('u1', { creditId: id }, {
        steps: [
          {
            kind: 'RECURRING',
            startDate: '2027-03-01',
            dayOfMonth: 4,
            ...over,
          },
        ],
      } as never),
    calendar: () =>
      planning.calendar('u1', { from: '2027-03-01', to: '2027-05-31' }),
    events: async () =>
      (
        await planning.calendar('u1', { from: '2027-03-01', to: '2027-05-31' })
      ).days.flatMap((d) =>
        d.events.map((e) => [d.date, Number(e.amount), e.label, e.projected]),
      ),
  };
}

describe('Escoger el día en que pagas la cuota', () => {
  it('el calendario la muestra ese día, una sola vez, y terminas con lo mismo', async () => {
    const w = await world();
    const before = await w.calendar();
    await w.plan();
    expect(await w.events()).toEqual([
      ['2027-03-04', -100_000, 'Cuota: Compra a cuotas', true],
      ['2027-04-04', -100_000, 'Cuota: Compra a cuotas', true],
      ['2027-05-04', -100_000, 'Cuota: Compra a cuotas', true],
    ]);
    expect((await w.calendar()).closing).toBe(before.closing);
    expect(w.rowsOf('CreditInstallment')[0].status).toBe('PENDING');
    expect(w.rowsOf('CreditPayment')).toHaveLength(0);
  });

  it('un plan que paga más que la cuota se sigue viendo como plan', async () => {
    const w = await world();
    await w.plan({ amount: 150_000 });
    expect((await w.events())[0]).toEqual([
      '2027-03-04',
      -150_000,
      'Plan: Compra a cuotas',
      true,
    ]);
  });

  it('al pagar la cuota de un préstamo ese día no se repite, y la siguiente sigue en su día', async () => {
    const w = await world();
    const loan = await w.loan();
    await w.plan({}, loan.id);
    const cuota = Number(
      w.rowsOf('CreditInstallment').find((i) => i.creditId === loan.id)?.amount,
    );
    jest.setSystemTime(new Date(2027, 2, 4, 10, 0, 0));
    await w.payments.create('u1', loan.id, {
      kind: 'INSTALLMENT',
      date: '2027-03-04',
      amount: cuota,
      idempotencyKey: 'clave-de-prueba-1',
    } as never);
    const mine = (await w.events()).filter((e) =>
      String(e[2]).includes('Préstamo'),
    );
    expect(mine.map((e) => [e[0], e[1], e[3]])).toEqual([
      ['2027-03-04', -cuota, false],
      ['2027-04-04', -cuota, true],
      ['2027-05-04', -cuota, true],
    ]);
    expect((await w.credits.getOne('u1', loan.id)).paidCount).toBe(1);
  });

  it('la copia de seguridad lo lleva y lo devuelve', async () => {
    const w = await world();
    await w.plan();
    const file = fromJson(JSON.stringify(await w.backup.exportJson('u1')));
    const copy = await world();
    await copy.backup.importJson('u1', file as never);
    expect(copy.rowsOf('FinancePaymentPlanStep')).toEqual([
      expect.objectContaining({ amount: null, dayOfMonth: 4 }),
    ]);
  });

  it('el compromiso del mes no cambia ni inventa un faltante', async () => {
    const w = await world();
    const totals = async () =>
      (await w.plans.commitment('u1', '2027-03')).totals;
    const before = await totals();
    await w.plan();
    expect(await totals()).toEqual(before);
    expect(before).toMatchObject({ minimum: '100000.00', shortfall: '0.00' });
  });

  it('sin día y sin valor no se guarda, ni en una deuda sin fecha fija', async () => {
    const w = await world();
    await expect(w.plan({ dayOfMonth: null })).rejects.toThrow(
      'escribe el valor o el día',
    );
    const debt = await w.debt();
    await expect(w.plan({ amount: 50_000 }, debt.id)).rejects.toThrow(
      'no tiene fecha fija',
    );
    await expect(w.plan({}, debt.id)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(w.rowsOf('FinancePaymentPlanStep')).toHaveLength(0);
  });
});
