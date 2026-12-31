import { inflateRawSync } from 'node:zlib';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { FinanceExportService } from './finance-export.service';
import { FernanceAccountsService } from './fernance-accounts.service';
import { FernanceBalanceService } from './fernance-balance.service';
import { FernanceCardsService } from './fernance-cards.service';
import { FernanceCategoriesService } from './fernance-categories.service';
import { FernanceCreditFinanceService } from './fernance-credit-finance.service';
import { FernanceCreditPaymentsService } from './fernance-credit-payments.service';
import { FernanceCreditsService } from './fernance-credits.service';
import { FernanceFxService } from './fernance-fx.service';
import { FernanceIncomesService } from './fernance-incomes.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { FernanceLookalikesService } from './fernance-lookalikes.service';
import { FernanceRecurringService } from './fernance-recurring.service';
import {
  FernanceRequestKeysService,
  fingerprintOf,
} from './fernance-request-keys.service';
import { FernanceSummaryService } from './fernance-summary.service';
import { FernanceTransactionsService } from './fernance-transactions.service';
import { FernanceXlsxService } from './fernance-xlsx.service';
import { fromJson, memoryPrisma, type Row } from './testing/memory-prisma';

/**
 * Integridad del balance: los servicios completos sobre una base en memoria. Que el Resumen, el Balance, Movimientos,
 * el Excel, el CSV y el saldo de las cuentas digan lo mismo, que nada se cuente dos veces y que nada cambie solo.
 * Números genéricos: nada de los datos reales de nadie. Hoy es el 20 de diciembre de 2026.
 */

const TODAY = '2026-12-20';
const DEC = { from: '2026-12-01', to: '2026-12-31' };

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 11, 20, 10, 0, 0) });
});
afterEach(() => {
  jest.useRealTimers();
});

/** Las filas de la primera hoja de un Excel, con texto y números. */
function sheetRows(file: Buffer): (string | number)[][] {
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = file.readUInt32LE(end + 16);
  for (let n = file.readUInt16LE(end + 10); n > 0; n--) {
    const size = file.readUInt32LE(at + 20);
    const nameLength = file.readUInt16LE(at + 28);
    const name = file.toString('utf8', at + 46, at + 46 + nameLength);
    const local = file.readUInt32LE(at + 42);
    if (name === 'xl/worksheets/sheet1.xml') {
      const start =
        local +
        30 +
        file.readUInt16LE(local + 26) +
        file.readUInt16LE(local + 28);
      const data = file.subarray(start, start + size);
      const xml = (
        file.readUInt16LE(at + 10) === 0 ? data : inflateRawSync(data)
      ).toString('utf8');
      return [...xml.matchAll(/<row[^>]*>(.*?)<\/row>/gs)].map((row) => {
        const cells: (string | number)[] = [];
        for (const c of row[1].matchAll(
          /<c r="([A-Z]+)\d+"[^>]*?(?:\/>|>(.*?)<\/c>)/gs,
        )) {
          const col =
            [...c[1]].reduce((t, x) => t * 26 + x.charCodeAt(0) - 64, 0) - 1;
          const text = /<t[^>]*>(.*?)<\/t>/s.exec(c[2] ?? '');
          const value = /<v>(.*?)<\/v>/s.exec(c[2] ?? '');
          cells[col] = text ? text[1] : value ? Number(value[1]) : '';
        }
        return cells;
      });
    }
    at +=
      46 + nameLength + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
  }
  throw new Error('El Excel no tiene hoja');
}

/** El CSV como una lista de filas con sus columnas por nombre. */
function csvRows(csv: string): Record<string, string>[] {
  const lines = csv
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/)
    .map((line) =>
      [...line.matchAll(/(?:^|[;,])(?:"((?:[^"]|"")*)"|([^;,]*))/g)].map((m) =>
        (m[1] ?? m[2] ?? '').replace(/""/g, '"'),
      ),
    );
  const [head, ...rows] = lines;
  return rows.map((r) => Object.fromEntries(head.map((h, k) => [h, r[k]])));
}

const sum = (list: number[]) =>
  Math.round(list.reduce((t, x) => t + x, 0) * 100) / 100;

function world() {
  const { client, rowsOf, insert } = memoryPrisma();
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
  const credits = new FernanceCreditsService(db, accounts);
  const finance = new FernanceCreditFinanceService(
    db,
    credits,
    accounts,
    {} as never,
  );
  const none = {} as never;
  const w = {
    db: { rowsOf, insert, client },
    ledger,
    accounts,
    transactions,
    credits,
    finance,
    payments: new FernanceCreditPaymentsService(db, credits, accounts),
    recurring: new FernanceRecurringService(db, accounts, transactions),
    incomes: new FernanceIncomesService(db, accounts, keys),
    cards: new FernanceCardsService(db, accounts, ledger, transactions, keys),
    summary: new FernanceSummaryService(db, ledger, fx),
    balance: new FernanceBalanceService(db, ledger, fx),
    xlsx: new FernanceXlsxService(none, none, none, transactions, none),
    backup: new FinanceExportService(db, {
      ensureDefaults: () => Promise.resolve(),
    } as never),
    account: async (name: string, over: Row = {}, user = 'u1') =>
      accounts.create(user, {
        name,
        type: 'PERSONAL',
        kind: 'SAVINGS',
        ...over,
      } as never),
    note: (dto: Row, user = 'u1') =>
      transactions.create(user, { date: TODAY, ...dto } as never),
    today: async (id: string, user = 'u1') =>
      (await accounts.getOne(user, id)).balance as number,
  };
  return w;
}

/** Un mes con de todo: historia, gastos, transferencias (también a dólares), cuotas, pagos y uno reversado. */
async function busyMonth() {
  const w = world();
  jest.setSystemTime(new Date(2026, 10, 5, 10, 0, 0));
  const main = await w.account('Ahorros', {
    openingBalance: 5_000_000,
    openingDate: '2026-11-01',
  });
  const pocket = await w.account('Bolsillo', { openingBalance: 80_000 });
  const usd = await w.account('Dólares', { currency: 'USD' });
  // Con «Pagar» (la manera de antes): una por su valor y otra por un valor distinto.
  const simple = await w.credits.create('u1', {
    accountId: main.id,
    name: 'Nevera',
    totalAmount: 1_000_000,
    installmentAmount: 250_000,
    firstDueDate: '2026-11-15',
  });
  // Con tasa y «Registrar pago».
  const loan = await w.finance.createFinancial('u1', {
    mode: 'FINANCIAL',
    accountId: main.id,
    name: 'Préstamo de prueba',
    terms: {
      system: 'FRENCH',
      principal: 6_000_000,
      rate: { percent: 24, kind: 'EA' },
      startDate: '2026-11-05',
      firstDueDate: '2026-12-05',
      periods: 12,
    },
  } as never);
  jest.setSystemTime(new Date(2026, 11, 20, 10, 0, 0));
  // Historia: de antes del saldo inicial. No lo cambia.
  await w.note({
    type: 'EXPENSE',
    accountId: main.id,
    amount: 90_000,
    date: '2026-10-20',
  });
  await w.note({
    type: 'INCOME',
    accountId: main.id,
    amount: 2_000_000,
    date: '2026-12-01',
  });
  await w.note({
    type: 'EXPENSE',
    accountId: main.id,
    amount: 150_000,
    date: '2026-12-03',
  });
  await w.note({
    type: 'EXPENSE',
    accountId: pocket.id,
    amount: 20_000,
    date: '2026-12-04',
  });
  await w.note({
    type: 'TRANSFER',
    accountId: main.id,
    toAccountId: pocket.id,
    amount: 300_000,
    date: '2026-12-06',
  });
  await w.note({
    type: 'TRANSFER',
    accountId: main.id,
    toAccountId: usd.id,
    amount: 400_000,
    toAmount: 100,
    date: '2026-12-07',
  });
  const [first, second] = simple.installments;
  await w.credits.payInstallment('u1', first.id, { paidDate: '2026-12-01' });
  await w.credits.payInstallment('u1', second.id, {
    paidDate: '2026-12-15',
    paidAmount: 260_500,
  });
  const pay = (amount: number, date: string, key: string) =>
    w.payments.create('u1', loan.id, {
      kind: 'INSTALLMENT',
      date,
      amount,
      idempotencyKey: key,
    } as never);
  await pay(560_000.55, '2026-12-05', 'pago-uno-1');
  const wrong = await pay(100_000, '2026-12-10', 'pago-dos-2');
  return { ...w, main, pocket, usd, simple, loan, wrong };
}

describe('Todas las pantallas dicen lo mismo', () => {
  it('Resumen, Balance, Movimientos, Excel, CSV y el saldo cuadran al centavo, cuenta por cuenta', async () => {
    const w = await busyMonth();
    const csv = csvRows(await w.backup.exportCsv('u1'));
    for (const a of [w.main, w.pocket, w.usd]) {
      const q = { accountId: a.id };
      const m = await w.transactions.movements('u1', { ...q, ...DEC });
      const s = await w.summary.getSummary('u1', a.id, DEC.from, DEC.to);
      const b = await w.balance.view('u1', { ...q, ...DEC });
      expect(s.totals.net).toBe(m.totals.net);
      expect(s.totals.income).toBe(m.totals.income);
      expect(s.totals.expense).toBe(m.totals.expense);
      expect(s.totals.paidInstallments).toBe(m.totals.installments);
      expect(s.totals.creditPrincipal).toBe(m.totals.creditPrincipal);
      expect(s.totals.creditCost).toBe(m.totals.creditCost);
      expect(b.totals.income).toBe(m.totals.income);
      expect(b.outflows.debts.total).toBe(m.totals.installments);
      expect(b.outflows.debts.capital).toBe(m.totals.creditPrincipal);
      expect(b.outflows.debts.costs).toBe(m.totals.creditCost);
      expect(b.totals.today).toBe(sum([b.totals.opening, m.totals.net]));

      const sheet = sheetRows((await w.xlsx.movements('u1', q)).buffer);
      const at = sheet.findIndex((r) => r[0] === 'Fecha');
      const column = sheet[at].indexOf('Efecto');
      const all = await w.transactions.movements('u1', q);
      expect(sum(sheet.slice(at + 1).map((r) => Number(r[column] || 0)))).toBe(
        all.totals.net,
      );

      // CSV: lo que salió y entró de la cuenta, en su moneda. La historia y lo que falta por pagar no suman.
      const own = csv.filter(
        (r) => !r.estado.includes('antes del saldo inicial'),
      );
      const moved = sum([
        ...own
          .filter((r) => r.cuenta === a.name)
          .map((r) => Number(r.monto || 0)),
        ...own
          .filter((r) => r['cuenta destino'] === a.name)
          .map((r) => Number(r['llegó'] || 0)),
      ]);
      const balance = await w.today(a.id);
      expect(sum([a.openingBalance, moved])).toBe(balance);
      expect(b.totals.today).toBe(balance);
      expect(s.balances.total).toBe(balance);
    }
  });

  it('el saldo es el que da la cuenta a mano', async () => {
    const w = await busyMonth();
    // 5.000.000 + 2.000.000 − 150.000 − 300.000 − 400.000 − 250.000 − 260.500 − 560.000,55 − 100.000
    expect(await w.today(w.main.id)).toBe(4_979_499.45);
    expect(await w.today(w.pocket.id)).toBe(360_000);
    expect(await w.today(w.usd.id)).toBe(100);
  });

  it('en el CSV, lo que falta por pagar va aparte y las monedas se dicen', async () => {
    const w = await busyMonth();
    const csv = csvRows(await w.backup.exportCsv('u1'));
    const pending = csv.filter(
      (r) => r.tipo === 'cuota pendiente' && r['crédito'] === 'Nevera',
    );
    expect(pending.map((r) => [r.monto, r['por pagar'], r.estado])).toEqual([
      ['', '250000', 'pendiente'],
      ['', '250000', 'pendiente'],
    ]);
    expect(csv.find((r) => r['cuenta destino'] === 'Dólares')).toMatchObject({
      monto: '-400000',
      moneda: 'COP',
      llegó: '100',
      'moneda de llegada': 'USD',
    });
  });

  it('reversar un pago devuelve la plata en todas partes', async () => {
    const w = await busyMonth();
    const before = await w.today(w.main.id);
    await w.payments.reverse('u1', w.wrong.payment.id, {} as never);
    expect(await w.today(w.main.id)).toBe(sum([before, 100_000]));
    const q = { accountId: w.main.id, ...DEC };
    const m = await w.transactions.movements('u1', q);
    const s = await w.summary.getSummary('u1', w.main.id, DEC.from, DEC.to);
    const b = await w.balance.view('u1', q);
    expect(m.totals.installments).toBe(250_000 + 260_500 + 560_000.55);
    expect(s.totals.paidInstallments).toBe(m.totals.installments);
    expect(b.outflows.debts.total).toBe(m.totals.installments);
    const csv = csvRows(await w.backup.exportCsv('u1'));
    expect(csv.filter((r) => r.tipo === 'pago de crédito')).toHaveLength(1);
  });

  it('pasar plata entre cuentas propias no es ingreso ni gasto', async () => {
    const w = world();
    const a = await w.account('Ahorros', { openingBalance: 500_000 });
    const b = await w.account('Bolsillo');
    await w.note({
      type: 'TRANSFER',
      accountId: a.id,
      toAccountId: b.id,
      amount: 200_000,
    });
    const s = await w.summary.getSummary('u1', undefined, DEC.from, DEC.to);
    expect(s.totals).toMatchObject({ income: 0, expense: 0, net: 0 });
    expect(s.balances.total).toBe(500_000);
    const view = await w.balance.view('u1', DEC);
    expect(view.totals).toMatchObject({ income: 0, left: 0 });
  });

  it('los totales de Movimientos son de todo, aunque haya más de 5.000', async () => {
    const w = world();
    const a = await w.account('Ahorros');
    for (let k = 0; k < 5_200; k++)
      w.db.insert('FinanceTransaction', {
        userId: 'u1',
        type: 'INCOME',
        accountId: a.id,
        amount: 10.01,
        date: new Date('2026-12-10T00:00:00.000Z'),
      });
    const m = await w.transactions.movements('u1', {});
    expect(m.totals).toMatchObject({ count: 5_200, net: 52_052 });
    expect(m.truncated).toBe(true);
    expect(await w.today(a.id)).toBe(52_052);
  });
});

describe('Saldo inicial con fecha', () => {
  it('lo de antes queda como historia y no se resta otra vez', async () => {
    const w = world();
    const a = await w.account('Ahorros', {
      openingBalance: 1_000_000,
      openingDate: '2026-12-10',
    });
    const old = await w.note({
      type: 'EXPENSE',
      accountId: a.id,
      amount: 70_000,
      date: '2026-12-09',
    });
    expect(old.history).toBe(true);
    expect(await w.today(a.id)).toBe(1_000_000);
    // El saldo es el de empezar ese día: lo de ese mismo día sí cuenta.
    const same = await w.note({
      type: 'EXPENSE',
      accountId: a.id,
      amount: 30_000,
      date: '2026-12-10',
    });
    expect(same.history).toBe(false);
    expect(await w.today(a.id)).toBe(970_000);
    // Hacia atrás, el saldo se arma desde el inicial: antes de ese gasto había 70.000 más.
    const past = await w.ledger.balances('u1', '2026-12-08', [a.id]);
    expect(past.get(a.id)).toBe(1_070_000);
    // Y el periodo que cruza esa fecha sigue cuadrando.
    const b = await w.balance.view('u1', { accountId: a.id, ...DEC });
    expect(b.totals.opening).toBe(1_070_000);
    expect(b.totals.today).toBe(970_000);
  });

  it('sin fecha, todo cuenta (como antes)', async () => {
    const w = world();
    const a = await w.account('Ahorros', { openingBalance: 1_000_000 });
    const old = await w.note({
      type: 'EXPENSE',
      accountId: a.id,
      amount: 70_000,
      date: '2020-01-01',
    });
    expect(old.history).toBe(false);
    expect(await w.today(a.id)).toBe(930_000);
  });

  it('una transferencia solo es historia si lo es para las dos cuentas', async () => {
    const w = world();
    const a = await w.account('Ahorros', {
      openingBalance: 1_000_000,
      openingDate: '2026-12-10',
    });
    const b = await w.account('Bolsillo');
    const t = await w.note({
      type: 'TRANSFER',
      accountId: a.id,
      toAccountId: b.id,
      amount: 50_000,
      date: '2026-12-01',
    });
    expect(t.history).toBe(false);
    expect(await w.today(a.id)).toBe(1_000_000);
    expect(await w.today(b.id)).toBe(50_000);
  });

  it('cambiarlo con movimientos pide confirmar, y queda en el historial', async () => {
    const w = world();
    const a = await w.account('Ahorros', { openingBalance: 1_000_000 });
    await w.note({ type: 'EXPENSE', accountId: a.id, amount: 100_000 });
    const change = { openingBalance: 1_500_000 } as never;
    const error = await w.accounts
      .update('u1', a.id, change)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'OPENING_CHANGE',
      before: 900_000,
      after: 1_400_000,
      breaksReconcile: false,
    });
    // No se guardó nada.
    expect(await w.today(a.id)).toBe(900_000);
    expect(w.db.rowsOf('FinanceOpeningChange')).toHaveLength(0);

    await w.accounts.update('u1', a.id, {
      openingBalance: 1_500_000,
      confirmOpening: true,
    });
    expect(await w.today(a.id)).toBe(1_400_000);
    expect(await w.accounts.openingChanges('u1', a.id)).toMatchObject([
      {
        previousBalance: 1_000_000,
        newBalance: 1_500_000,
        todayBefore: 900_000,
        todayAfter: 1_400_000,
      },
    ]);
  });

  it('avisa si el cuadre con el banco deja de coincidir', async () => {
    const w = world();
    const a = await w.account('Ahorros', { openingBalance: 1_000_000 });
    await w.note({
      type: 'EXPENSE',
      accountId: a.id,
      amount: 40_000,
      date: '2026-12-02',
    });
    await w.accounts.reconcile('u1', a.id, { balance: 950_000 });
    const error = (await w.accounts
      .update('u1', a.id, { openingDate: '2026-12-05' })
      .catch((e: unknown) => e)) as ConflictException;
    expect(error.getResponse()).toMatchObject({ breaksReconcile: true });
    expect((error.getResponse() as Row).message).toMatch(
      /dejaría de coincidir/,
    );
  });

  it('cambiar otros datos no toca el saldo ni pregunta', async () => {
    const w = world();
    const a = await w.account('Ahorros', {
      openingBalance: 1_000_000,
      openingDate: '2026-12-01',
    });
    await w.note({ type: 'EXPENSE', accountId: a.id, amount: 100_000 });
    const r = await w.accounts.update('u1', a.id, {
      name: 'Otro nombre',
      openingBalance: 1_000_000,
      openingDate: '2026-12-01',
    });
    expect(r).toMatchObject({ name: 'Otro nombre', balance: 900_000 });
    expect(w.db.rowsOf('FinanceOpeningChange')).toHaveLength(0);
  });

  it('no se cuadra con un saldo de antes, ni se pone una fecha que no ha llegado', async () => {
    const w = world();
    const a = await w.account('Ahorros', { openingDate: '2026-12-10' });
    await expect(
      w.accounts.reconcile('u1', a.id, { balance: 1, date: '2026-12-09' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      w.accounts.update('u1', a.id, { openingDate: '2026-12-21' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('el respaldo lleva la marca de extraordinario (en el movimiento y en el fijo)', async () => {
    const w = world();
    const a = await w.account('Ahorros');
    const income = { type: 'INCOME', accountId: a.id };
    const marked = await w.note({
      ...income,
      amount: 900_000,
      extraordinary: true,
    });
    await w.note({ ...income, amount: 100_000 });
    // En un gasto no se guarda, y al pasar de ingreso a gasto se quita.
    const spent = await w.note({
      type: 'EXPENSE',
      accountId: a.id,
      amount: 5_000,
      extraordinary: true,
    });
    expect([marked.extraordinary, spent.extraordinary]).toEqual([true, false]);
    await w.recurring.create('u1', {
      type: 'INCOME',
      name: 'Bono',
      amount: 500_000,
      accountId: a.id,
      frequency: 'MONTHLY',
      startDate: '2026-12-05',
      extraordinary: true,
    } as never);
    const file = fromJson(JSON.stringify(await w.backup.exportJson('u1')));
    const copy = world();
    await copy.backup.importJson('u1', file);
    const marks = (x: ReturnType<typeof world>, model: string) =>
      x.db
        .rowsOf(model)
        .map((r) => [Number(r.amount), r.extraordinary ?? null])
        .sort();
    expect(marks(copy, 'FinanceTransaction')).toEqual(
      marks(w, 'FinanceTransaction'),
    );
    expect(marks(copy, 'FinanceTransaction')).toContainEqual([900_000, true]);
    expect(marks(copy, 'FinanceRecurring')).toEqual([[500_000, true]]);

    const changed = await w.transactions.update('u1', marked.id, {
      type: 'EXPENSE',
    } as never);
    expect(changed.extraordinaryChoice).toBeNull();
  });

  it('el respaldo lleva la fecha y los cambios, y al importarlo el saldo es el mismo', async () => {
    const w = await busyMonth();
    await w.accounts.update('u1', w.main.id, {
      openingBalance: 5_100_000,
      confirmOpening: true,
    });
    const file = fromJson(JSON.stringify(await w.backup.exportJson('u1')));
    expect(file.version).toBe(13);
    const copy = world();
    await copy.backup.importJson('u1', file);
    const byName = async (x: ReturnType<typeof world>) =>
      Object.fromEntries(
        (await x.accounts.list('u1')).map((a) => [
          a.name,
          [a.openingDate, a.balance],
        ]),
      );
    expect(await byName(copy)).toEqual(await byName(w));
    expect(copy.db.rowsOf('FinanceOpeningChange')).toHaveLength(1);
  });
});

describe('Lo mismo enviado dos veces se guarda una sola vez', () => {
  const KEY = 'clave-de-prueba-1';

  it('un movimiento', async () => {
    const w = world();
    const a = await w.account('Ahorros', { openingBalance: 100_000 });
    const dto = {
      type: 'EXPENSE',
      accountId: a.id,
      amount: 10_000,
      idempotencyKey: KEY,
    };
    const one = await w.note(dto);
    const two = await w.note(dto);
    expect(one.duplicate).toBe(false);
    expect(two).toMatchObject({ id: one.id, duplicate: true });
    expect(await w.today(a.id)).toBe(90_000);
    // La misma clave con otra cosa no guarda nada; otra clave (otro gasto igual, de verdad) sí.
    await expect(w.note({ ...dto, amount: 11_000 })).rejects.toBeInstanceOf(
      ConflictException,
    );
    await w.note({ ...dto, idempotencyKey: 'clave-de-prueba-2' });
    expect(await w.today(a.id)).toBe(80_000);
  });

  it('la clave de una persona no choca con la de otra', async () => {
    const w = world();
    const a = await w.account('Ahorros');
    const b = await w.account('Ahorros', {}, 'u2');
    const body = { type: 'INCOME', amount: 5_000, idempotencyKey: KEY };
    await w.note({ ...body, accountId: a.id });
    const other = await w.note({ ...body, accountId: b.id }, 'u2');
    expect(other.duplicate).toBe(false);
    expect(await w.today(b.id, 'u2')).toBe(5_000);
  });

  it('un movimiento ya borrado no revive: se dice', async () => {
    const w = world();
    const a = await w.account('Ahorros');
    const dto = {
      type: 'INCOME',
      accountId: a.id,
      amount: 5_000,
      idempotencyKey: KEY,
    };
    const one = await w.note(dto);
    await w.transactions.remove('u1', one.id);
    await expect(w.note(dto)).rejects.toThrow(/después se borró/);
    expect(await w.today(a.id)).toBe(0);
  });

  it('un cuadre con el banco (aunque el saldo ya haya cambiado)', async () => {
    const w = world();
    const a = await w.account('Ahorros', { openingBalance: 100_000 });
    const dto = { balance: 130_000, idempotencyKey: KEY };
    const one = await w.accounts.reconcile('u1', a.id, dto);
    expect(one).toMatchObject({ adjustment: 30_000, previousBalance: 100_000 });
    await w.note({ type: 'EXPENSE', accountId: a.id, amount: 20_000 });
    const two = await w.accounts.reconcile('u1', a.id, dto);
    expect(two).toMatchObject({ adjustment: 30_000, duplicate: true });
    expect(await w.today(a.id)).toBe(110_000);
  });

  it('un ingreso por la ruta de antes', async () => {
    const w = world();
    const a = await w.account('Ahorros');
    const dto = {
      accountId: a.id,
      amount: 5_000,
      date: TODAY,
      idempotencyKey: KEY,
    };
    const one = await w.incomes.create('u1', dto);
    expect((await w.incomes.create('u1', dto)).id).toBe(one.id);
    expect(await w.today(a.id)).toBe(5_000);
  });

  it('una compra con tarjeta (con su gasto)', async () => {
    const w = world();
    const card = await w.account('Tarjeta', { kind: 'CREDIT_CARD' });
    const dto = {
      ledger: 'NEW_MOVEMENT',
      description: 'Audífonos',
      date: TODAY,
      amount: 240_000,
      installments: 6,
      hasInterest: false,
      firstDueDate: '2027-01-15',
      idempotencyKey: KEY,
    } as never;
    const one = await w.cards.createPurchase('u1', card.id, dto);
    const two = await w.cards.createPurchase('u1', card.id, dto);
    expect(two?.id).toBe(one?.id);
    expect(w.db.rowsOf('CreditCardPurchase')).toHaveLength(1);
    expect(await w.today(card.id)).toBe(-240_000);
  });

  it('la huella no depende del orden de los campos', () => {
    expect(fingerprintOf({ a: 1, b: { c: 2, d: undefined } })).toBe(
      fingerprintOf({ b: { c: 2 }, a: 1 }),
    );
    expect(fingerprintOf({ a: 1 })).not.toBe(fingerprintOf({ a: 2 }));
  });
});

describe('Lo que parece repetido se avisa y no se cambia solo', () => {
  const refused = async (p: Promise<unknown>) => {
    const e = (await p.catch((x: unknown) => x)) as ConflictException;
    expect(e).toBeInstanceOf(ConflictException);
    return e.getResponse() as Row & { matches: Row[] };
  };

  it('un gasto igual a un pago de un crédito ya registrado', async () => {
    const w = await busyMonth();
    const dto = {
      type: 'EXPENSE',
      accountId: w.main.id,
      amount: 100_000,
      date: '2026-12-12',
    };
    const before = await w.today(w.main.id);
    const r = await refused(w.note(dto));
    expect(r).toMatchObject({ code: 'LOOKS_REPEATED' });
    expect(r.matches[0]).toMatchObject({ kind: 'payment', amount: 100_000 });
    expect(await w.today(w.main.id)).toBe(before);
    // Si la persona dice que es otro, se anota.
    await w.note({ ...dto, confirmDuplicate: true });
    expect(await w.today(w.main.id)).toBe(sum([before, -100_000]));
  });

  it('un gasto igual a una cuota pagada con «Pagar»', async () => {
    const w = await busyMonth();
    const r = await refused(
      w.note({ type: 'EXPENSE', accountId: w.pocket.id, amount: 260_500 }),
    );
    expect(r.matches[0]).toMatchObject({ kind: 'installment' });
  });

  it('un gasto, o el mismo pago, igual a un pago de la tarjeta', async () => {
    const w = world();
    const a = await w.account('Ahorros', { openingBalance: 900_000 });
    const card = await w.account('Tarjeta', { kind: 'CREDIT_CARD' });
    const pay = {
      type: 'TRANSFER',
      accountId: a.id,
      toAccountId: card.id,
      amount: 180_000,
    };
    await w.note(pay);
    const expense = { type: 'EXPENSE', accountId: a.id, amount: 180_000 };
    expect((await refused(w.note(expense))).matches[0].kind).toBe('card');
    await refused(w.note(pay));
    // Una compra con la tarjeta por ese valor no es ese pago; otro valor u otra semana, tampoco.
    await w.note({ ...expense, accountId: card.id });
    await w.note({ ...expense, amount: 180_001 });
    await w.note({ ...expense, date: '2026-12-10' });
    // Una transferencia entre cuentas de ahorros nunca se frena.
    const b = await w.account('Bolsillo');
    await w.note({ ...pay, toAccountId: b.id });
    await w.note({ ...pay, toAccountId: b.id });
  });

  it('no mira lo de otra persona', async () => {
    const w = await busyMonth();
    const b = await w.account('Ahorros', {}, 'u2');
    const item = await w.note(
      { type: 'EXPENSE', accountId: b.id, amount: 100_000 },
      'u2',
    );
    expect(item.duplicate).toBe(false);
  });
});

describe('Responsabilidades pagadas con un gasto ya anotado', () => {
  const setup = async () => {
    const w = world();
    const a = await w.account('Ahorros', { openingBalance: 3_000_000 });
    const { id: categoryId } = w.db.insert('FinanceCategory', {
      userId: 'u1',
      kind: 'EXPENSE',
      name: 'Arriendo',
    }) as { id: string };
    jest.setSystemTime(new Date(2026, 10, 25, 10, 0, 0));
    const rent = await w.recurring.create('u1', {
      type: 'EXPENSE',
      name: 'Arriendo del apartamento',
      amount: 900_000,
      accountId: a.id,
      categoryId,
      frequency: 'MONTHLY',
      startDate: '2026-12-05',
      dayOfMonth: 5,
    } as never);
    jest.setSystemTime(new Date(2026, 11, 20, 10, 0, 0));
    const pay = (over: Row = {}) =>
      w.note({
        type: 'EXPENSE',
        accountId: a.id,
        amount: 905_000,
        date: '2026-12-06',
        categoryId,
        ...over,
      });
    return { ...w, a, rent, pay, categoryId };
  };

  it('el gasto ofrece marcarla; al marcarla no se resta otra vez y deja de salir pendiente', async () => {
    const w = await setup();
    const item = await w.pay();
    expect(item.responsibility).toMatchObject({
      recurringId: w.rent.id,
      dueDate: '2026-12-05',
    });
    const before = await w.today(w.a.id);
    const r = await w.recurring.link('u1', w.rent.id, {
      dueDate: '2026-12-05',
      transactionId: item.id,
    });
    expect(r.alreadyConfirmed).toBe(false);
    expect(r.recurring.pending).toHaveLength(0);
    expect(await w.today(w.a.id)).toBe(before);
    expect(w.db.rowsOf('FinanceTransaction')).toHaveLength(1);
    // Otro gasto de la misma categoría ese mes ya no la ofrece como la de diciembre.
    const other = await w.pay({ amount: 30_000 });
    expect(other.responsibility?.dueDate).not.toBe('2026-12-05');
    // Repetirlo no hace nada.
    const again = await w.recurring.link('u1', w.rent.id, {
      dueDate: '2026-12-05',
      transactionId: other.id,
    });
    expect(again.alreadyConfirmed).toBe(true);
  });

  it('deshacer lo marcado deja el gasto; deshacer lo confirmado borra el que se creó', async () => {
    const w = await setup();
    const item = await w.pay();
    const due = { dueDate: '2026-12-05' };
    await w.recurring.link('u1', w.rent.id, { ...due, transactionId: item.id });
    await w.recurring.unconfirm('u1', w.rent.id, due);
    expect(w.db.rowsOf('FinanceTransaction')).toHaveLength(1);
    await w.transactions.remove('u1', item.id);
    await w.recurring.confirm('u1', w.rent.id, due);
    expect(await w.today(w.a.id)).toBe(2_100_000);
    await w.recurring.unconfirm('u1', w.rent.id, due);
    expect(w.db.rowsOf('FinanceTransaction')).toHaveLength(0);
    expect(await w.today(w.a.id)).toBe(3_000_000);
  });

  it('al confirmarla ofrece los gastos que ya estaban anotados', async () => {
    const w = await setup();
    const item = await w.pay();
    await w.pay({ amount: 12_000, categoryId: null });
    const found = await w.recurring.matches('u1', w.rent.id, '2026-12-05');
    expect(found.map((m) => m.id)).toEqual([item.id]);
  });

  it('solo con un gasto propio, del mismo tipo y que no pague otra vez', async () => {
    const w = await setup();
    const link = (transactionId: string, dueDate = '2026-12-05') =>
      w.recurring.link('u1', w.rent.id, { dueDate, transactionId });
    const income = await w.note({
      type: 'INCOME',
      accountId: w.a.id,
      amount: 900_000,
    });
    await expect(link(income.id)).rejects.toBeInstanceOf(BadRequestException);
    const foreign = await w.account('Ahorros', {}, 'u2');
    const theirs = await w.note(
      { type: 'EXPENSE', accountId: foreign.id, amount: 900_000 },
      'u2',
    );
    await expect(link(theirs.id)).rejects.toBeInstanceOf(NotFoundException);
    const item = await w.pay();
    await link(item.id);
    await expect(link(item.id, '2027-01-05')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});

describe('Un gasto cada cierto número de días', () => {
  const setup = async () => {
    const w = world();
    const a = await w.account('Ahorros', { openingBalance: 3_000_000 });
    jest.setSystemTime(new Date(2026, 11, 1, 10, 0, 0));
    const food = await w.recurring.create('u1', {
      type: 'EXPENSE',
      name: 'Comida del gato',
      amount: 120_000,
      accountId: a.id,
      frequency: 'DAYS',
      intervalCount: 40,
      startDate: '2026-12-10',
    } as never);
    return { ...w, a, food };
  };

  it('toca cada 40 días, pesa menos de una vez al mes y al confirmarlo se resta una sola vez', async () => {
    const w = await setup();
    expect(w.food).toMatchObject({
      frequency: 'DAYS',
      intervalCount: 40,
      monthly: 91_250,
      next: { dueDate: '2026-12-10' },
    });
    jest.setSystemTime(new Date(2026, 11, 20, 10, 0, 0));
    await w.recurring.confirm('u1', w.food.id, { dueDate: '2026-12-10' });
    expect(await w.today(w.a.id)).toBe(2_880_000);
    const after = await w.recurring.getOne('u1', w.food.id);
    expect(after.pending).toHaveLength(0);
    expect(after.next?.dueDate).toBe('2027-01-19');
    await expect(
      w.recurring.confirm('u1', w.food.id, { dueDate: '2026-12-15' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('al pasarlo a cada mes no hereda los 40, y no acepta más de 365 días', async () => {
    const w = await setup();
    const update = (dto: Row) =>
      w.recurring.update('u1', w.food.id, dto as never);
    await expect(update({ intervalCount: 366 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(await update({ amount: 130_000 })).toMatchObject({
      intervalCount: 40,
    });
    expect(await update({ frequency: 'MONTHLY' })).toMatchObject({
      frequency: 'MONTHLY',
      intervalCount: 1,
      monthly: 130_000,
    });
    // Y un fijo de cada mes no acepta «cada 40 meses».
    await expect(update({ intervalCount: 40 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('Borrar una cuenta para siempre', () => {
  it('las transferencias quedan como ajuste, por lo que de verdad entró o salió', async () => {
    const w = world();
    const cop = await w.account('Ahorros', { openingBalance: 1_000_000 });
    const usd = await w.account('Dólares', { currency: 'USD' });
    await w.note({
      type: 'TRANSFER',
      accountId: cop.id,
      toAccountId: usd.id,
      amount: 400_000,
      toAmount: 100,
    });
    await w.accounts.archive('u1', cop.id);
    await w.accounts.purge('u1', cop.id);
    expect(await w.today(usd.id)).toBe(100);
    const m = await w.transactions.movements('u1', { accountId: usd.id });
    expect(m.totals).toMatchObject({ income: 0, adjustments: 100 });
    const [left] = w.db.rowsOf('FinanceTransaction');
    expect(left).toMatchObject({ toAccountId: null, toAmount: null });
  });

  it('en la que mandó la plata, el saldo tampoco cambia ni sale un gasto', async () => {
    const w = world();
    const a = await w.account('Ahorros', { openingBalance: 1_000_000 });
    const b = await w.account('Bolsillo');
    await w.note({
      type: 'TRANSFER',
      accountId: a.id,
      toAccountId: b.id,
      amount: 250_000,
    });
    await w.accounts.archive('u1', b.id);
    await w.accounts.purge('u1', b.id);
    expect(await w.today(a.id)).toBe(750_000);
    const m = await w.transactions.movements('u1', { accountId: a.id });
    expect(m.totals).toMatchObject({ expense: 0, adjustments: -250_000 });
  });
});

describe('Vistas previas de un crédito sin tasa', () => {
  it('dan las mismas cuotas que se guardan', async () => {
    const w = world();
    const a = await w.account('Ahorros');
    const dto = {
      totalAmount: 1_000_000,
      installmentAmount: 333_333,
      firstDueDate: '2027-01-31',
    };
    const p = w.credits.previewSimple(dto);
    expect(p).toEqual({
      count: 4,
      amount: 333_333,
      last: 1,
      firstKey: '2027-01-31',
      lastKey: '2027-04-30',
      total: 1_000_000,
    });
    const c = await w.credits.create('u1', {
      ...dto,
      accountId: a.id,
      name: 'Nevera',
    });
    expect(c.installments.map((i) => i.dueDate)).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      p.lastKey,
    ]);
    const replan = { count: 3, amount: 100_000, firstDueDate: '2027-02-10' };
    const q = w.credits.previewReplan({ ...replan, lastAmount: 50_000 });
    expect(q).toMatchObject({ count: 3, last: 50_000, total: 250_000 });
    const after = await w.credits.replan('u1', c.id, {
      ...replan,
      lastAmount: 50_000,
    });
    expect(
      sum(after.installments.map((i: { amount: number }) => i.amount)),
    ).toBe(q.total);
    expect(after.installments.at(-1)?.dueDate).toBe(q.lastKey);
  });
});
