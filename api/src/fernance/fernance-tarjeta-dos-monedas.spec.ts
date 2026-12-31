import { BadRequestException } from '@nestjs/common';
import { sharedLimit } from './fernance-cards.utils';
import { FernanceAccountsService } from './fernance-accounts.service';
import { FernanceCardsService } from './fernance-cards.service';
import { FernanceCategoriesService } from './fernance-categories.service';
import { FernanceFxService } from './fernance-fx.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { FernanceLookalikesService } from './fernance-lookalikes.service';
import {
  currencyInText,
  FernanceQuickService,
  inCardCurrency,
} from './fernance-quick.service';
import { FernanceRequestKeysService } from './fernance-request-keys.service';
import { FernanceTransactionsService } from './fernance-transactions.service';
import { FinanceExportService } from './finance-export.service';
import { addDaysKey } from './engine';
import { localTodayKey } from '../common/date.utils';
import { fromJson, memoryPrisma } from './testing/memory-prisma';

/**
 * Una tarjeta en pesos y en dólares: una sola tarjeta, dos saldos y un solo cupo.
 * Números genéricos: nada de los datos reales de nadie.
 */
const TODAY = localTodayKey();

function world() {
  const { client, rowsOf } = memoryPrisma();
  const db = client as never;
  const ledger = new FernanceLedgerService(db);
  const keys = new FernanceRequestKeysService(db);
  const fx = new FernanceFxService(db);
  const accounts = new FernanceAccountsService(db, ledger, keys);
  const categories = new FernanceCategoriesService(db);
  const transactions = new FernanceTransactionsService(
    db,
    accounts,
    categories,
    ledger,
    fx,
    keys,
    new FernanceLookalikesService(db),
  );
  const card = (over: object = {}) =>
    accounts.create('u1', {
      name: 'Oro',
      type: 'PERSONAL',
      kind: 'CREDIT_CARD',
      institution: 'Banco',
      last4: '1111',
      color: '#0D6E4C',
      openingBalance: -2_000_000,
      openingDate: addDaysKey(TODAY, -5),
      foreign: { currency: 'USD', openingBalance: -50.25 },
      ...over,
    } as never);
  return {
    rowsOf,
    ledger,
    accounts,
    transactions,
    cards: new FernanceCardsService(db, accounts, ledger, transactions, keys),
    quick: new FernanceQuickService(db, accounts, categories),
    backup: new FinanceExportService(db, {
      ensureDefaults: () => Promise.resolve([]),
    } as never),
    card,
    rate: (rate: number) =>
      fx.upsert('u1', {
        currency: 'USD',
        date: TODAY,
        rate,
        source: 'MANUAL',
      } as never),
    dollars: async (user = 'u1') =>
      (await accounts.list(user, true)).find((a) => a.currency === 'USD')!,
  };
}

describe('sharedLimit', () => {
  const usd = { rate: '4000', date: TODAY };

  it('descuenta las dos monedas de un solo cupo', () => {
    const s = sharedLimit(
      { currency: 'COP', debt: 2_000_000, limit: 5_000_000 },
      [{ currency: 'USD', debt: 50.25 }],
      () => usd,
    );
    expect(s).toMatchObject({
      used: 2_201_000,
      available: 2_799_000,
      utilization: 0.4402,
      estimated: true,
      missingRates: [],
    });
  });

  it('sin tasa no inventa cuánto queda; sin deuda en dólares no la necesita', () => {
    const card = { currency: 'COP', debt: 1_000_000, limit: 5_000_000 };
    expect(
      sharedLimit(card, [{ currency: 'USD', debt: 10 }], () => null),
    ).toMatchObject({
      used: null,
      available: null,
      utilization: null,
      missingRates: ['USD'],
    });
    expect(
      sharedLimit(card, [{ currency: 'USD', debt: 0 }], () => null),
    ).toMatchObject({
      used: 1_000_000,
      available: 4_000_000,
      estimated: false,
    });
  });

  it('también con el cupo en dólares y parte de la deuda en pesos', () => {
    const s = sharedLimit(
      { currency: 'USD', debt: 100, limit: 1000 },
      [{ currency: 'COP', debt: 400_000 }],
      () => usd,
    );
    expect(s).toMatchObject({ used: 200, available: 800, utilization: 0.2 });
  });
});

describe('tarjeta en pesos y en dólares', () => {
  it('se crea de una vez y sale como una sola tarjeta', async () => {
    const w = world();
    await w.rate(4000);
    const main = await w.card();
    await w.cards.saveProfile('u1', main.id, {
      creditLimit: 5_000_000,
      statementDay: 15,
      dueDay: 4,
      plannedPayment: 300_000,
    } as never);
    const list = await w.cards.list('u1');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      name: 'Oro',
      debt: 2_000_000,
      limit: 5_000_000,
      availableEstimated: 2_799_000,
      utilization: 0.4402,
      shared: { used: 2_201_000, estimated: true, missingRates: [] },
    });
    expect(list[0].parts).toHaveLength(1);
    expect(list[0].parts[0]).toMatchObject({
      name: 'Oro (dólares)',
      currency: 'USD',
      debt: 50.25,
      partOfId: main.id,
      limit: null,
    });
    // Los días valen para las dos; el pago planeado es de cada una.
    expect(list[0].parts[0].profile).toMatchObject({
      statementDay: 15,
      dueDay: 4,
      plannedPayment: null,
    });
    const one = await w.cards.getOne('u1', main.id);
    expect(one.parts[0].debt).toBe(50.25);
    expect((await w.cards.getOne('u1', one.parts[0].id)).partOfId).toBe(
      main.id,
    );
  });

  it('una compra en dólares y su pago en pesos mueven solo el saldo en dólares', async () => {
    const w = world();
    await w.rate(4000);
    const main = await w.card();
    const usd = await w.dollars();
    const bank = await w.accounts.create('u1', {
      name: 'Ahorros',
      type: 'PERSONAL',
      kind: 'SAVINGS',
      openingBalance: 1_000_000,
    } as never);
    await w.transactions.create('u1', {
      type: 'EXPENSE',
      accountId: usd.id,
      amount: 10.5,
      date: TODAY,
    } as never);
    const debts = async () => {
      const c = await w.cards.getOne('u1', main.id);
      return [c.debt, c.parts[0].debt];
    };
    expect(await debts()).toEqual([2_000_000, 60.75]);
    await w.transactions.create('u1', {
      type: 'TRANSFER',
      accountId: bank.id,
      toAccountId: usd.id,
      amount: 245_000,
      toAmount: 60.75,
      date: TODAY,
    } as never);
    expect(await debts()).toEqual([2_000_000, 0]);
    expect((await w.accounts.getOne('u1', bank.id)).balance).toBe(755_000);
  });

  it('cada moneda lleva su extracto y no se mezclan', async () => {
    const w = world();
    const main = await w.card();
    const usd = await w.dollars();
    await w.cards.createStatement('u1', usd.id, {
      statementDate: addDaysKey(TODAY, -3),
      dueDate: addDaysKey(TODAY, 15),
      totalDue: 50.25,
      minimumDue: 5,
    } as never);
    const c = await w.cards.getOne('u1', main.id);
    expect(c.statements).toHaveLength(0);
    expect(c.parts[0].next).toMatchObject({
      source: 'STATEMENT',
      total: 50.25,
      minimum: 5,
    });
  });

  it('el cupo, los días y el nombre se cambian solo en la tarjeta', async () => {
    const w = world();
    const main = await w.card();
    const usd = await w.dollars();
    for (const dto of [{ creditLimit: 1000 }, { statementDay: 1, dueDay: 20 }])
      await expect(
        w.cards.saveProfile('u1', usd.id, dto as never),
      ).rejects.toThrow(BadRequestException);
    await expect(
      w.accounts.update('u1', usd.id, { name: 'Otra' } as never),
    ).rejects.toThrow(BadRequestException);
    // Su pago planeado sí es suyo.
    await w.cards.saveProfile('u1', usd.id, { plannedPayment: 20.5 } as never);
    await w.accounts.update('u1', main.id, {
      name: 'Platino',
      color: '#C2185B',
      last4: '2222',
    } as never);
    expect(await w.dollars()).toMatchObject({
      name: 'Platino (dólares)',
      color: '#C2185B',
      last4: '2222',
      balance: -50.25,
    });
    expect(
      (await w.cards.getOne('u1', main.id)).parts[0].profile?.plannedPayment,
    ).toBe(20.5);
  });

  it('a una tarjeta que ya existe se le agregan dólares una sola vez', async () => {
    const w = world();
    const main = await w.card({ foreign: undefined });
    await w.cards.saveProfile('u1', main.id, {
      statementDay: 15,
      dueDay: 4,
    } as never);
    const add = { currency: 'USD', openingBalance: -12.5 };
    await w.accounts.addCurrency('u1', main.id, add);
    const usd = await w.dollars();
    expect(usd).toMatchObject({ balance: -12.5, partOfId: main.id });
    expect((await w.cards.getOne('u1', usd.id)).profile).toMatchObject({
      statementDay: 15,
      dueDay: 4,
    });
    await expect(w.accounts.addCurrency('u1', main.id, add)).rejects.toThrow(
      'ya lleva su saldo en dólares',
    );
    await expect(
      w.accounts.addCurrency('u1', main.id, { currency: 'COP' }),
    ).rejects.toThrow('ya lleva su saldo en pesos');
    await expect(w.accounts.addCurrency('u1', usd.id, add)).rejects.toThrow(
      BadRequestException,
    );
    await expect(w.accounts.addCurrency('u2', main.id, add)).rejects.toThrow();
  });

  it('solo una tarjeta lleva dos monedas, y si algo falla no se crea nada', async () => {
    const w = world();
    await expect(w.card({ kind: 'SAVINGS' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      w.card({ foreign: { currency: 'COP', openingBalance: -1 } }),
    ).rejects.toThrow(BadRequestException);
    expect(await w.accounts.list('u1', true)).toHaveLength(0);
    const main = await w.card();
    await expect(
      w.accounts.update('u1', main.id, { kind: 'SAVINGS' } as never),
    ).rejects.toThrow('tiene que seguir como tarjeta');
  });

  it('se archiva, vuelve y se borra completa', async () => {
    const w = world();
    const main = await w.card();
    const usd = await w.dollars();
    await w.accounts.archive('u1', main.id);
    expect(await w.accounts.list('u1')).toHaveLength(0);
    await expect(w.accounts.restore('u1', usd.id)).rejects.toThrow(
      'vuelve con ella',
    );
    await w.accounts.restore('u1', main.id);
    expect(await w.accounts.list('u1')).toHaveLength(2);
    // Quitar solo los dólares: no vuelven con la tarjeta, sino aparte.
    await w.accounts.archive('u1', usd.id);
    expect((await w.cards.list('u1'))[0].parts).toHaveLength(0);
    await w.accounts.archive('u1', main.id);
    await new Promise((r) => setTimeout(r, 5));
    await w.accounts.restore('u1', main.id);
    await w.accounts.restore('u1', usd.id);
    expect((await w.cards.list('u1'))[0].parts).toHaveLength(1);
    await w.accounts.archive('u1', main.id);
    await w.accounts.purge('u1', main.id);
    expect(await w.accounts.list('u1', true)).toHaveLength(0);
  });

  it('abrir siempre con los dólares es abrir con la tarjeta', async () => {
    const w = world();
    const main = await w.card();
    await w.accounts.setDefault('u1', (await w.dollars()).id);
    expect(
      (await w.accounts.list('u1')).filter((a) => a.isDefault).map((a) => a.id),
    ).toEqual([main.id]);
  });

  it('el respaldo la trae completa y unida', async () => {
    const w = world();
    await w.rate(4000);
    await w.card();
    const file = fromJson(JSON.stringify(await w.backup.exportJson('u1')));
    await w.backup.importJson('u2', file);
    const [card] = await w.cards.list('u2');
    expect(card).toMatchObject({ name: 'Oro', debt: 2_000_000 });
    expect(card.parts.map((p) => [p.currency, p.debt])).toEqual([
      ['USD', 50.25],
    ]);
    // Traerlo otra vez no la repite.
    await w.backup.importJson('u2', file);
    expect(await w.accounts.list('u2', true)).toHaveLength(2);
  });
});

describe('escribir «dólares» al anotar', () => {
  const base = {
    type: 'EXPENSE' as const,
    amount: 20_000,
    assumedThousands: true,
    date: TODAY,
    accountId: 'oro',
    toAccountId: null,
    categoryId: null,
    merchant: null,
    note: null,
    unknown: [],
    hints: [],
  };
  const parts = [{ id: 'oro-usd', partOfId: 'oro' }];

  it('reconoce la moneda', () => {
    expect(currencyInText('20 dólares en libros')).toBe('USD');
    expect(currencyInText('15 usd oro')).toBe('USD');
    expect(currencyInText('8 euros')).toBe('EUR');
    expect(currencyInText('almuerzo 18 lucas')).toBeNull();
    expect(currencyInText('europa 20 mil')).toBeNull();
  });

  it('20 dólares son veinte, no veinte mil', () => {
    const r = inCardCurrency(base, 'USD', parts);
    expect(r).toMatchObject({ accountId: 'oro-usd', amount: 20 });
    expect(
      inCardCurrency({ ...base, accountId: 'nequi' }, 'USD', parts),
    ).toEqual({ ...base, accountId: 'nequi' });
  });

  it('al pagar los dólares, lo que sale de la cuenta se escribe a mano', () => {
    const r = inCardCurrency(
      { ...base, type: 'TRANSFER', accountId: 'banco', toAccountId: 'oro' },
      'USD',
      parts,
    );
    expect(r).toMatchObject({
      accountId: 'banco',
      toAccountId: 'oro-usd',
      amount: null,
    });
  });
});
