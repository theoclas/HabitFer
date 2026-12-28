import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { FinanceExportService } from './finance-export.service';
import { FernanceCreditFinanceService } from './fernance-credit-finance.service';
import { FernanceCreditPaymentsService } from './fernance-credit-payments.service';
import { FernanceCreditsService } from './fernance-credits.service';
import { FernanceReconcileService } from './fernance-reconcile.service';

/**
 * «Conciliar con el banco», el servicio completo sobre una base en memoria: comparar, guardar, corregir y deshacer.
 * Números genéricos: nada de los datos reales de nadie. Hoy es el 20 de diciembre de 2026.
 */

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 11, 20, 10, 0, 0) });
});
afterEach(() => {
  jest.useRealTimers();
});

// ---------------------------------------------------------------- una base en memoria, con las tablas del esquema

type Row = Record<string, unknown>;
type Args = {
  where?: Row;
  data?: Row | Row[];
  include?: Row;
  select?: Row;
  orderBy?: Row | Row[];
  take?: number;
};
const MODELS = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name, m]));
type Field = Prisma.DMMF.Field;

/** Lo que quedaría de pasar algo por JSON (como sale en la respuesta). */
const fromJson = (text: string) => JSON.parse(text) as Row;
const isPlain = (v: unknown): v is Row =>
  typeof v === 'object' &&
  v !== null &&
  !Array.isArray(v) &&
  !(v instanceof Date) &&
  !Prisma.Decimal.isDecimal(v);
const comparable = (v: unknown): string | number | boolean | null => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.getTime();
  if (Prisma.Decimal.isDecimal(v)) return v.toNumber();
  return v as string | number | boolean;
};

/** Hace lo que haría MySQL con estas tablas: centavos, claves únicas, relaciones y deshacer si algo falla. */
function memoryPrisma() {
  let tables = new Map<string, Row[]>();
  let made = 0;
  const rowsOf = (model: string) => {
    if (!tables.has(model)) tables.set(model, []);
    return tables.get(model)!;
  };
  const fieldsOf = (model: string) => MODELS.get(model)!.fields;
  const field = (model: string, name: string): Field => {
    const f = fieldsOf(model).find((x) => x.name === name);
    if (!f) throw new Error(`${model} no tiene «${name}»`);
    return f;
  };
  const store = (f: Field, v: unknown): unknown => {
    if (v === undefined || v === null) return null;
    if (f.type === 'Json')
      return v === Prisma.JsonNull ? null : fromJson(JSON.stringify(v));
    if (f.type === 'Decimal') {
      const scale = Number((f.nativeType?.[1] as string[] | undefined)?.[1]);
      const d = new Prisma.Decimal((v as { toString(): string }).toString());
      return Number.isFinite(scale) ? d.toDecimalPlaces(scale) : d;
    }
    return v;
  };
  const related = (row: Row, f: Field): Row[] => {
    if (f.relationFromFields?.length)
      return rowsOf(f.type).filter((r) =>
        f.relationFromFields!.every(
          (from, k) =>
            row[from] !== null && row[from] === r[f.relationToFields![k]],
        ),
      );
    const back = fieldsOf(f.type).find(
      (x) => x.relationName === f.relationName && x.relationFromFields?.length,
    )!;
    return rowsOf(f.type).filter((r) =>
      back.relationFromFields!.every(
        (from, k) => r[from] === row[back.relationToFields![k]],
      ),
    );
  };
  const test = (value: unknown, cond: unknown): boolean => {
    const v = comparable(value);
    if (!isPlain(cond)) return v === comparable(cond);
    return Object.entries(cond).every(([op, x]) => {
      if (op === 'in') return (x as unknown[]).map(comparable).includes(v);
      if (op === 'not') return isPlain(x) ? !test(v, x) : v !== comparable(x);
      const other = comparable(x);
      if (v === null || other === null) return false;
      if (op === 'gt') return v > other;
      if (op === 'gte') return v >= other;
      if (op === 'lt') return v < other;
      if (op === 'lte') return v <= other;
      throw new Error(`Filtro sin soporte: ${op}`);
    });
  };
  const match = (model: string, row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([key, cond]) => {
      if (cond === undefined) return true;
      if (key === 'OR')
        return (cond as Row[]).some((w) => match(model, row, w));
      if (key === 'NOT') return !match(model, row, cond as Row);
      if (key.includes('_') && isPlain(cond)) return match(model, row, cond);
      const f = field(model, key);
      if (f.kind !== 'object') return test(row[key], cond);
      const rows = related(row, f);
      const { some, is } = cond as { some?: Row; is?: Row };
      return rows.some((r) => match(f.type, r, some ?? is));
    });
  const sorted = (rows: Row[], orderBy?: Row | Row[]) => {
    const keys = (
      Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []
    ).map((o) => Object.entries(o)[0] as [string, 'asc' | 'desc']);
    return [...rows].sort((a, b) => {
      for (const [k, dir] of keys) {
        const x = comparable(a[k]) ?? -Infinity;
        const y = comparable(b[k]) ?? -Infinity;
        if (x !== y) return (x < y ? -1 : 1) * (dir === 'asc' ? 1 : -1);
      }
      return 0;
    });
  };
  const read = (model: string, row: Row, args: Args): Row => {
    const own = fieldsOf(model).filter((f) => f.kind !== 'object');
    const pick = args.select ?? args.include ?? {};
    const out: Row = {};
    for (const f of own)
      if (!args.select || args.select[f.name]) out[f.name] = row[f.name];
    for (const [name, sub] of Object.entries(pick)) {
      const f = field(model, name);
      if (f.kind !== 'object' || !sub) continue;
      const a: Args = isPlain(sub) ? sub : {};
      const list = sorted(
        related(row, f).filter((r) => match(f.type, r, a.where)),
        a.orderBy,
      )
        .slice(0, a.take)
        .map((r) => read(f.type, r, a));
      out[name] = f.isList ? list : (list[0] ?? null);
    }
    return out;
  };
  const insert = (model: string, data: Row): Row => {
    made++;
    const row: Row = {};
    const nested: [Field, Row[]][] = [];
    for (const key of Object.keys(data)) {
      const f = field(model, key);
      if (f.kind === 'object')
        nested.push([f, (data[key] as { create: Row[] }).create]);
    }
    for (const f of fieldsOf(model)) {
      if (f.kind === 'object') continue;
      let v = data[f.name];
      if (v === undefined) {
        if (f.isId) v = `${model}-${made}`;
        else if (f.type === 'DateTime' && (f.isUpdatedAt || f.hasDefaultValue))
          v = new Date(Date.now() + made);
        else if (f.hasDefaultValue) v = f.default;
      }
      row[f.name] = store(f, v);
      if (row[f.name] === null && f.isRequired)
        throw new Error(`Falta ${model}.${f.name}`);
    }
    const uniques = [
      ...MODELS.get(model)!.uniqueFields,
      ...fieldsOf(model)
        .filter((f) => f.isUnique)
        .map((f) => [f.name]),
    ];
    for (const keys of uniques)
      if (
        keys.every((k) => row[k] !== null) &&
        rowsOf(model).some((r) => keys.every((k) => r[k] === row[k]))
      )
        throw new Prisma.PrismaClientKnownRequestError('repetido', {
          code: 'P2002',
          clientVersion: 'test',
        });
    rowsOf(model).push(row);
    for (const [f, list] of nested) {
      const back = fieldsOf(f.type).find(
        (x) =>
          x.relationName === f.relationName && x.relationFromFields?.length,
      )!;
      for (const child of list)
        insert(f.type, { ...child, [back.relationFromFields![0]]: row.id });
    }
    return row;
  };
  const change = (model: string, row: Row, data: Row) => {
    for (const [k, v] of Object.entries(data))
      if (v !== undefined) row[k] = store(field(model, k), v);
  };
  const delegate = (model: string) => {
    const find = (args: Args) =>
      sorted(
        rowsOf(model).filter((r) => match(model, r, args.where)),
        args.orderBy,
      ).slice(0, args.take);
    const one = (args: Args) => {
      const [row] = find(args);
      return row ? read(model, row, args) : null;
    };
    const must = (args: Args) => {
      const row = one(args);
      if (!row) throw new Error(`No está: ${model}`);
      return row;
    };
    const wrap =
      <T>(fn: (args: Args) => T) =>
      (args: Args = {}) =>
        new Promise<T>((resolve) => resolve(fn(args)));
    return {
      findFirst: wrap(one),
      findUnique: wrap(one),
      findFirstOrThrow: wrap(must),
      findUniqueOrThrow: wrap(must),
      findMany: wrap((a) => find(a).map((r) => read(model, r, a))),
      count: wrap((a) => find(a).length),
      aggregate: wrap((a) => ({
        _max: {
          version: find(a).reduce<number | null>(
            (m, r) => Math.max(m ?? 0, r.version as number),
            null,
          ),
        },
      })),
      create: wrap((a) => read(model, insert(model, a.data as Row), a)),
      createMany: wrap((a) => {
        const list = a.data as Row[];
        list.forEach((d) => insert(model, d));
        return { count: list.length };
      }),
      update: wrap((a) => {
        const [row] = find({ where: a.where });
        if (!row) throw new Error(`No está: ${model}`);
        change(model, row, a.data as Row);
        return read(model, row, a);
      }),
      updateMany: wrap((a) => {
        const list = find({ where: a.where });
        list.forEach((r) => change(model, r, a.data as Row));
        return { count: list.length };
      }),
    };
  };
  const delegates = Object.fromEntries(
    [...MODELS.keys()].map((m) => [
      m[0].toLowerCase() + m.slice(1),
      delegate(m),
    ]),
  );
  const client = {
    ...delegates,
    $queryRaw: (_sql: TemplateStringsArray, id: string, userId: string) =>
      Promise.resolve(
        rowsOf('Credit').filter((c) => c.id === id && c.userId === userId),
      ),
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const before = new Map(
        [...tables].map(([k, rows]) => [k, rows.map((r) => ({ ...r }))]),
      );
      try {
        return await fn(client);
      } catch (e) {
        tables = before;
        throw e;
      }
    },
  };
  return { client, rowsOf, insert };
}

// ---------------------------------------------------------------- un crédito de mentiras

type Terms = Record<string, unknown>;
/** 6 millones al 24 % E.A. en 12 cuotas: desembolso el 5 de noviembre, primera cuota el 5 de diciembre. */
const LOAN: Terms = {
  system: 'FRENCH',
  principal: 6_000_000,
  rate: { percent: 24, kind: 'EA' },
  startDate: '2026-11-05',
  firstDueDate: '2026-12-05',
  periods: 12,
};

async function setup(terms: Terms = {}, general: Row = {}) {
  const { client, rowsOf, insert } = memoryPrisma();
  insert('FinanceAccount', {
    id: 'ahorros',
    userId: 'u1',
    name: 'Ahorros',
    color: '#336699',
  });
  const accounts = { assertActiveAccount: jest.fn(() => Promise.resolve()) };
  const args = [client as never, accounts as never] as const;
  const credits = new FernanceCreditsService(...args);
  const finance = new FernanceCreditFinanceService(
    client as never,
    credits,
    accounts as never,
    {} as never,
  );
  const payments = new FernanceCreditPaymentsService(
    client as never,
    credits,
    accounts as never,
  );
  const reconciles = new FernanceReconcileService(client as never, credits);
  // El crédito se anota el día del desembolso, para que diciembre todavía esté por pagar.
  jest.setSystemTime(new Date(2026, 10, 5, 10, 0, 0));
  const { id } = await finance.createFinancial('u1', {
    mode: 'FINANCIAL',
    accountId: 'ahorros',
    name: 'Crédito de prueba',
    ...general,
    terms: { ...LOAN, ...terms },
  } as never);
  jest.setSystemTime(new Date(2026, 11, 20, 10, 0, 0));
  const get = () => credits.getOne('u1', id);
  let keys = 0;
  const pay = (date: string, amount: number, kind = 'INSTALLMENT') =>
    payments.create('u1', id, {
      kind,
      date,
      amount,
      idempotencyKey: `pago-clave-${++keys}`,
      ...(kind === 'INSTALLMENT' ? {} : { strategy: 'REDUCE_TERM' }),
    } as never);
  const preview = (statement: Row, correct?: Row) =>
    reconciles.preview('u1', id, { statement, correct } as never);
  /** Ve la corrección y la aplica, como la pantalla. */
  const correct = async (statement: Row, options: Row = {}) => {
    const seen = await preview(statement, options);
    if (!seen.correction) throw new Error(seen.blocked?.text ?? 'sin corregir');
    const saved = await reconciles.save('u1', id, {
      statement,
      stateToken: seen.stateToken,
      idempotencyKey: `conciliar-${++keys}`,
      apply: { ...options, token: seen.correction.token },
    } as never);
    return { seen, saved, adjustment: saved.reconciliation.adjustment! };
  };
  /** Todo lo que se ve del crédito, para saber si algo cambió. */
  const picture = async () => {
    const [credit, schedule, charts, list] = await Promise.all([
      get(),
      finance.creditSchedule('u1', id),
      finance.creditCharts('u1', id),
      payments.list('u1', id),
    ]);
    return fromJson(JSON.stringify({ credit, schedule, charts, list }));
  };
  return {
    client,
    rowsOf,
    credits,
    finance,
    payments,
    reconciles,
    id,
    get,
    pay,
    preview,
    correct,
    picture,
  };
}
type World = Awaited<ReturnType<typeof setup>>;

/** El extracto que diría lo mismo que FerFinance ese día. */
async function agreeing(w: World, date: string): Promise<Row> {
  const { result } = await w.preview({ date, total: 1 });
  const ours = (concept: string) =>
    result.rows.find((r) => r.concept === concept)?.ours ?? null;
  return {
    date,
    principal: Number(ours('PRINCIPAL')),
    interest: Number(ours('INTEREST')),
    total: Number(ours('TOTAL')),
    nextPayment: Number(ours('NEXT_PAYMENT')),
    nextDueDate: ours('NEXT_DUE_DATE'),
  };
}

const sum = (list: { amount: unknown }[]) =>
  list.reduce((s, x) => s + Number(x.amount), 0);

// ---------------------------------------------------------------- pruebas

describe('Conciliar con el banco: comparar y guardar', () => {
  it('lo que dice FerFinance es la «Deuda actual» del crédito; si el banco dice lo mismo, cuadra', async () => {
    const w = await setup();
    await w.pay('2026-12-05', (await w.get()).installments[0].amount);
    const s = await agreeing(w, '2026-12-20');
    const seen = await w.preview(s);
    expect(seen.status).toBe('MATCH');
    expect(seen.correction).toBeNull();
    const credit = await w.get();
    expect(s.principal).toBe(credit.principalOutstanding);
  });

  it('comparar no guarda nada; guardar deja historial y no cambia el crédito', async () => {
    const w = await setup();
    const before = await w.picture();
    const s = { date: '2026-12-20', principal: 6_050_000, total: 6_200_000 };
    const seen = await w.preview(s, {});
    expect(seen.status).toBe('DIFFERENT');
    expect(w.rowsOf('CreditReconciliation')).toHaveLength(0);
    expect(await w.picture()).toEqual(before);

    const saved = await w.reconciles.save('u1', w.id, {
      statement: s,
      note: '  El de diciembre ',
      idempotencyKey: 'clave-uno',
    });
    expect(saved.duplicate).toBe(false);
    expect(saved.reconciliation).toMatchObject({
      status: 'DIFFERENT',
      note: 'El de diciembre',
      adjustment: null,
      statement: { principal: 6_050_000, interest: null, total: 6_200_000 },
    });
    expect(await w.picture()).toEqual(before);
    const { reconciliations } = await w.reconciles.list('u1', w.id);
    expect(reconciliations.map((r) => r.id)).toEqual([saved.reconciliation.id]);
  });

  it('lo mismo enviado dos veces se guarda una vez; la misma clave con otros datos se rechaza', async () => {
    const w = await setup();
    const dto = {
      statement: { date: '2026-12-20', principal: 6_050_000 },
      idempotencyKey: 'clave-dos',
    };
    const first = await w.reconciles.save('u1', w.id, dto);
    const again = await w.reconciles.save('u1', w.id, dto);
    expect(again.duplicate).toBe(true);
    expect(again.reconciliation.id).toBe(first.reconciliation.id);
    expect(w.rowsOf('CreditReconciliation')).toHaveLength(1);
    await expect(
      w.reconciles.save('u1', w.id, {
        ...dto,
        statement: { ...dto.statement, principal: 6_050_001 },
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('una fecha futura, un crédito cancelado o uno sin tabla no se comparan', async () => {
    const w = await setup();
    const s = { date: '2026-12-20', total: 6_000_000 };
    await expect(
      w.preview({ ...s, date: '2026-12-25' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const [credit] = w.rowsOf('Credit');
    credit.status = 'CANCELLED';
    await expect(w.preview(s)).rejects.toThrow('reactívalo');
    credit.status = 'ACTIVE';
    credit.mode = 'SIMPLE';
    await expect(w.preview(s)).rejects.toThrow('no tiene tasa ni tabla');
  });

  it('nadie más ve ni cambia tus conciliaciones', async () => {
    const w = await setup();
    const { adjustment } = await w.correct({
      date: '2026-12-20',
      principal: 6_050_000,
    });
    const before = await w.picture();
    const statement = { date: '2026-12-20', total: 1_000 };
    const other = [
      () => w.reconciles.preview('u2', w.id, { statement }),
      () => w.reconciles.list('u2', w.id),
      () => w.reconciles.undo('u2', adjustment.id, {}),
      () =>
        w.reconciles.save('u2', w.id, {
          statement,
          idempotencyKey: 'clave-de-otro',
        }),
    ];
    for (const attempt of other)
      await expect(attempt()).rejects.toBeInstanceOf(NotFoundException);
    expect(await w.picture()).toEqual(before);
  });
});

describe('Conciliar con el banco: corregir', () => {
  const STATEMENT = {
    date: '2026-12-20',
    principal: 5_600_000,
    interest: 50_000,
    total: 5_650_000,
  };

  it('el crédito queda con el saldo del banco y las cuotas de antes quedan guardadas', async () => {
    const w = await setup();
    await w.pay('2026-12-05', (await w.get()).installments[0].amount);
    const money = JSON.stringify(w.rowsOf('CreditPayment'));
    const { seen, saved, adjustment } = await w.correct(STATEMENT);
    expect(seen.correction!.after.currentDebt).toBe('5650000.00');
    const [old, next] = w.rowsOf('CreditTerms');
    expect(old.supersededAt).not.toBeNull();
    expect(next).toMatchObject({ version: 2, reason: 'CORRECTION' });
    expect(next.supersededAt).toBeNull();
    // Ahora el mismo extracto cuadra.
    expect((await w.preview(STATEMENT)).status).not.toBe('DIFFERENT');
    expect(saved.credit.principalOutstanding).toBe(5_600_000);
    expect(adjustment).toMatchObject({
      status: 'APPLIED',
      canUndo: true,
      fromVersion: 1,
      toVersion: 2,
    });
    // Ni un pago cambió, y no se borró ninguna cuota.
    expect(JSON.stringify(w.rowsOf('CreditPayment'))).toBe(money);
    expect(
      w.rowsOf('CreditInstallment').filter((i) => i.termsId === old.id),
    ).toHaveLength(12);
    expect(w.rowsOf('FinanceAudit').at(-1)).toMatchObject({
      action: 'TERMS_CHANGED',
    });
  });

  it('si algo cambió después de verla, responde 409 y no cambia nada', async () => {
    const w = await setup();
    const seen = await w.preview(STATEMENT, {});
    const save = (over: Row) =>
      w.reconciles.save('u1', w.id, {
        statement: STATEMENT,
        idempotencyKey: 'clave-tarde',
        ...over,
      });
    const token = seen.correction!.token;
    // Otros datos que los que se vieron.
    await expect(
      save({
        statement: { ...STATEMENT, principal: 5_500_000, total: 5_550_000 },
        apply: { token },
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await w.pay('2026-12-20', 100_000);
    const before = await w.picture();
    await expect(
      save({ stateToken: seen.stateToken, apply: { token } }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(save({ apply: { token } })).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(w.rowsOf('CreditReconciliation')).toHaveLength(0);
    expect(await w.picture()).toEqual(before);
  });

  it('aplicarla dos veces (doble clic) la aplica una sola vez', async () => {
    const w = await setup();
    const seen = await w.preview(STATEMENT, {});
    const dto = {
      statement: STATEMENT,
      stateToken: seen.stateToken,
      idempotencyKey: 'clave-doble',
      apply: { token: seen.correction!.token },
    } as never;
    await w.reconciles.save('u1', w.id, dto);
    const again = await w.reconciles.save('u1', w.id, dto);
    expect(again.duplicate).toBe(true);
    expect(w.rowsOf('CreditTerms')).toHaveLength(2);
    expect(w.rowsOf('CreditAdjustment')).toHaveLength(1);
  });

  it('después se puede seguir pagando: cuota, abono y reversar', async () => {
    const w = await setup();
    await w.pay('2026-12-05', (await w.get()).installments[0].amount);
    await w.correct(STATEMENT);
    const next = (await w.get()).installments.find(
      (i) => i.status === 'PENDING',
    )!;
    const paid = await w.pay('2026-12-20', next.amount);
    const after = await w.get();
    expect(after.installments.find((i) => i.id === next.id)?.status).toBe(
      'PAID',
    );
    expect(after.principalOutstanding!).toBeLessThan(5_600_000);
    await w.payments.reverse('u1', paid.payment.id, {});
    const extra = await w.pay('2026-12-20', 1_000_000, 'EXTRA');
    expect((await w.get()).principalOutstanding!).toBeLessThan(4_700_000);
    await w.payments.reverse('u1', extra.payment.id, {});
    expect((await w.get()).principalOutstanding).toBe(5_600_000);
  });
});

describe('Conciliar con el banco: deshacer', () => {
  const STATEMENT = {
    date: '2026-12-20',
    principal: 5_600_000,
    interest: 50_000,
    total: 5_650_000,
  };

  it('deja todo igual que antes, y hacerlo dos veces no cambia nada más', async () => {
    const w = await setup({
      charges: [
        {
          name: 'Seguro de vida',
          type: 'LIFE_INSURANCE',
          calc: 'PCT_BALANCE',
          value: 0.1,
          frequency: 'EVERY_PERIOD',
          included: false,
        },
      ],
    });
    await w.pay('2026-12-05', (await w.get()).installments[0].amount);
    await w.pay('2026-12-15', 200_000);
    const before = await w.picture();
    const { adjustment } = await w.correct({
      ...STATEMENT,
      nextDueDate: '2027-01-05',
    });
    expect(await w.picture()).not.toEqual(before);
    await w.reconciles.undo('u1', adjustment.id, { reason: 'Era otro' });
    expect(await w.picture()).toEqual(before);
    const audits = w.rowsOf('FinanceAudit').length;
    await w.reconciles.undo('u1', adjustment.id, {});
    expect(await w.picture()).toEqual(before);
    expect(w.rowsOf('FinanceAudit')).toHaveLength(audits);
    const [r] = (await w.reconciles.list('u1', w.id)).reconciliations;
    expect(r.adjustment).toMatchObject({
      status: 'UNDONE',
      undoReason: 'Era otro',
      canUndo: false,
    });
    // Se puede volver a corregir: es una versión nueva, no la deshecha.
    await w.correct({
      ...STATEMENT,
      nextDueDate: '2027-01-05',
    });
    expect(w.rowsOf('CreditTerms').map((t) => t.version)).toEqual([1, 2, 3]);
  });

  it('con pagos encima no se puede; al reversarlos, sí', async () => {
    const w = await setup();
    await w.pay('2026-12-05', (await w.get()).installments[0].amount);
    const before = await w.picture();
    const { adjustment } = await w.correct(STATEMENT);
    const paid = await w.pay('2026-12-20', 100_000);
    await expect(w.reconciles.undo('u1', adjustment.id, {})).rejects.toThrow(
      'Reversa primero',
    );
    await w.payments.reverse('u1', paid.payment.id, {});
    await w.reconciles.undo('u1', adjustment.id, {});
    const after = await w.picture();
    expect(after.credit).toEqual(before.credit);
    expect(after.schedule).toEqual(before.schedule);
  });

  it('dos correcciones seguidas se deshacen de la última a la primera', async () => {
    const w = await setup();
    const before = await w.picture();
    const one = await w.correct(STATEMENT);
    const middle = await w.picture();
    const two = await w.correct({
      ...STATEMENT,
      principal: 5_500_000,
      total: 5_550_000,
    });
    await expect(
      w.reconciles.undo('u1', one.adjustment.id, {}),
    ).rejects.toThrow('más reciente');
    await w.reconciles.undo('u1', two.adjustment.id, {});
    expect(await w.picture()).toEqual(middle);
    await w.reconciles.undo('u1', one.adjustment.id, {});
    expect(await w.picture()).toEqual(before);
  });
});

describe('Lo ya pagado de una cuota que se corrige', () => {
  it('si sigue por pagar, la plata pagada no se pierde ni se cuenta dos veces', async () => {
    const w = await setup();
    await w.pay('2026-12-05', 400_000);
    const before = await w.get();
    const s = await agreeing(w, '2026-12-20');
    const { credit } = (
      await w.correct({
        date: '2026-12-20',
        principal: Number(s.principal) + 20_000,
      })
    ).saved;
    expect(credit.carriedInstallments.map((i) => i.amount)).toEqual([400_000]);
    expect(credit.paidTotal).toBe(before.paidTotal);
    expect(credit.totalAmount).toBeCloseTo(
      400_000 + sum(credit.installments),
      2,
    );
    const { stats } = await w.finance.creditSchedule('u1', w.id);
    expect(stats.paidInterest + stats.paidPrincipal).toBe(400_000);
    // El pago de antes ya está en el saldo: para reversarlo hay que deshacer la corrección.
    const [p] = w.rowsOf('CreditPayment');
    await expect(w.payments.reverse('u1', p.id as string, {})).rejects.toThrow(
      'primero deshaz la corrección',
    );
  });

  it('si el banco ya la da por pagada, queda como pagada con lo que se pagó', async () => {
    const w = await setup();
    await w.pay('2026-12-05', (await w.get()).installments[0].amount);
    // Casi toda la de enero, adelantada; el banco ya cobra la de febrero.
    await w.pay('2026-12-15', 500_000);
    const before = await w.get();
    const s = await agreeing(w, '2026-12-20');
    const { credit } = (
      await w.correct({
        date: '2026-12-20',
        principal: Number(s.principal) - 20_000,
        nextDueDate: '2027-02-05',
      })
    ).saved;
    const first = credit.installments[1];
    expect(first).toMatchObject({
      dueDate: '2027-01-05',
      status: 'PAID',
      amount: 500_000,
      paidDate: '2026-12-15',
    });
    expect(first.notCharged).toBeCloseTo(
      before.installments[1].amount - 500_000,
      2,
    );
    expect(credit.carriedInstallments).toEqual([]);
    expect(credit.overdueCount).toBe(0);
    expect(credit.paidTotal).toBe(before.paidTotal);
    expect(credit.replacedInstallments.map((i) => i.id)).not.toContain(
      first.id,
    );
  });
});

describe('Aplicar y deshacer con créditos distintos', () => {
  const cases: [string, Terms][] = [
    ['cuota fija', {}],
    ['cuota decreciente', { system: 'GERMAN' }],
    [
      'sin intereses',
      { system: 'ZERO_INTEREST', rate: undefined, noInterest: true },
    ],
    ['al vencimiento', { system: 'AMERICAN' }],
    ['días reales sobre 365', { dayCount: 'ACT_365' }],
    [
      'fin de mes',
      { startDate: '2026-10-31', firstDueDate: '2026-11-30', periods: 24 },
    ],
  ];
  it.each(cases)('%s', async (_name, terms) => {
    const w = await setup(terms);
    const s = await agreeing(w, '2026-12-20');
    for (const delta of [-130_000, 47_321.55]) {
      const before = await w.picture();
      const principal = Number((Number(s.principal) + delta).toFixed(2));
      const { seen, adjustment } = await w.correct({
        date: '2026-12-20',
        principal,
      });
      const credit = await w.get();
      expect(credit.principalOutstanding).toBe(principal);
      const pending = credit.installments.filter((i) => i.status !== 'PAID');
      expect(sum(pending)).toBeCloseTo(
        Number(seen.correction!.after.projectedTotal),
        2,
      );
      await w.reconciles.undo('u1', adjustment.id, {});
      expect(await w.picture()).toEqual(before);
    }
  });
});

describe('Respaldo de las conciliaciones (v8)', () => {
  /** Lo mismo sin los datos que cambian al importar: los ids y cuándo se guardó. */
  const plain = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(plain);
    if (!isPlain(v)) return v;
    return Object.fromEntries(
      Object.entries(v)
        .filter(
          ([key]) =>
            !/^id$|Id$|^(created|updated|superseded|undone|paid)At$|^dayCount$/.test(
              key,
            ),
        )
        .map(([key, x]) => [key, plain(x)]),
    );
  };

  it('exportar e importar deja el mismo crédito, con su corrección vigente y la deshecha', async () => {
    const w = await setup();
    await w.pay('2026-12-05', 400_000);
    const s = await agreeing(w, '2026-12-20');
    const base = Number(s.principal);
    const one = await w.correct({
      date: '2026-12-20',
      principal: base + 5_000,
    });
    await w.reconciles.undo('u1', one.adjustment.id, { reason: 'Era otro' });
    await w.correct({ date: '2026-12-20', principal: base + 20_000 });
    const service = (client: unknown) =>
      new FinanceExportService(
        client as never,
        { ensureDefaults: () => Promise.resolve() } as never,
      );
    const file = fromJson(
      JSON.stringify(await service(w.client).exportJson('u1')),
    );
    expect(file.version).toBe(8);

    const { client } = memoryPrisma();
    const report = await service(client).importJson('u1', file);
    expect(report).toMatchObject({ credits: 1, reconciliations: 2 });
    const credits = new FernanceCreditsService(client as never, {} as never);
    const [copy] = (await credits.list('u1')) as { id: string }[];
    expect(plain(await credits.getOne('u1', copy.id))).toEqual(
      plain(await w.get()),
    );
    const list = await new FernanceReconcileService(
      client as never,
      credits,
    ).list('u1', copy.id);
    const mine = await w.reconciles.list('u1', w.id);
    expect(list.reconciliations.map((r) => r.adjustment?.status)).toEqual([
      'APPLIED',
      'UNDONE',
    ]);
    list.reconciliations.forEach((r, i) => {
      const before = mine.reconciliations[i];
      expect(r.statement).toEqual(before.statement);
      expect(plain((r.result as Row).rows)).toEqual(
        plain((before.result as Row).rows),
      );
      expect(plain((r.result as Row).causes)).toEqual(
        plain((before.result as Row).causes),
      );
      const [a, b] = [r, before].map(
        (x) => x.adjustment!.summary as unknown as Row,
      );
      expect([a.before, a.after]).toEqual([b.before, b.after]);
      // Lo importado es historia: ya no se deshace.
      expect(r.adjustment!.canUndo).toBe(false);
    });
  });
});
