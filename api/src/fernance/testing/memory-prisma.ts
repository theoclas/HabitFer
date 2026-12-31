import { Prisma } from '@prisma/client';

/**
 * Una base en memoria para las pruebas de los servicios completos: lee las tablas del esquema de Prisma y hace lo que
 * haría MySQL con ellas (centavos, claves únicas, relaciones, borrado en cascada y deshacer si algo falla). Solo para
 * pruebas: no entra en lo que se compila.
 */

export type Row = Record<string, unknown>;
type Args = {
  where?: Row;
  data?: Row | Row[];
  include?: Row;
  create?: unknown;
  update?: unknown;
  select?: Row;
  orderBy?: Row | Row[];
  take?: number;
  skip?: number;
  by?: string[];
  _sum?: Row;
  skipDuplicates?: boolean;
};
const MODELS = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name, m]));
type Field = Prisma.DMMF.Field;

/** Lo que quedaría de pasar algo por JSON (como sale en la respuesta). */
export const fromJson = (text: string) => JSON.parse(text) as Row;
export const isPlain = (v: unknown): v is Row =>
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

export function memoryPrisma() {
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
      if (op === 'notIn') return !(x as unknown[]).map(comparable).includes(v);
      if (op === 'not') return isPlain(x) ? !test(v, x) : v !== comparable(x);
      const other = comparable(x);
      if (v === null || other === null) return false;
      if (op === 'contains')
        return String(v).toLowerCase().includes(String(other).toLowerCase());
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
      if (key === 'AND')
        return (Array.isArray(cond) ? cond : [cond]).every((w) =>
          match(model, row, w as Row),
        );
      if (key === 'NOT') return !match(model, row, cond as Row);
      if (key.includes('_') && isPlain(cond)) return match(model, row, cond);
      const f = field(model, key);
      if (f.kind !== 'object') return test(row[key], cond);
      const rows = related(row, f);
      const c = cond as { some?: Row; none?: Row; is?: Row | null } | null;
      if (c === null || c.is === null) return rows.length === 0;
      if (c.none) return !rows.some((r) => match(f.type, r, c.none));
      return rows.some((r) => match(f.type, r, c.some ?? c.is ?? (c as Row)));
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
      if (name === '_count') {
        const wanted = (sub as { select: Row }).select;
        out._count = Object.fromEntries(
          Object.entries(wanted).map(([k, w]) => {
            const f = field(model, k);
            const where = isPlain(w) ? (w.where as Row) : undefined;
            return [
              k,
              related(row, f).filter((r) => match(f.type, r, where)).length,
            ];
          }),
        );
        continue;
      }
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
      if (f.kind === 'object') {
        const { create, createMany } = data[key] as {
          create?: Row | Row[];
          createMany?: { data: Row[] };
        };
        const list = createMany?.data ?? create ?? [];
        nested.push([f, Array.isArray(list) ? list : [list]]);
      }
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
  /** Borra como la base: en cascada, dejando el enlace vacío o negándose, según el esquema. */
  const remove = (model: string, row: Row) => {
    for (const m of MODELS.values())
      for (const f of m.fields) {
        if (f.type !== model || !f.relationFromFields?.length) continue;
        const linked = rowsOf(m.name).filter((r) =>
          f.relationFromFields!.every(
            (from, k) => r[from] === row[f.relationToFields![k]],
          ),
        );
        for (const r of linked)
          if (f.relationOnDelete === 'Cascade') remove(m.name, r);
          else if (f.relationOnDelete === 'SetNull' || !f.isRequired)
            for (const from of f.relationFromFields) r[from] = null;
          else throw new Error(`${m.name} todavía usa ${model}`);
      }
    const rows = rowsOf(model);
    const at = rows.indexOf(row);
    if (at >= 0) rows.splice(at, 1);
  };
  const delegate = (model: string) => {
    const find = (args: Args) =>
      sorted(
        rowsOf(model).filter((r) => match(model, r, args.where)),
        args.orderBy,
      ).slice(args.skip ?? 0, args.take && (args.skip ?? 0) + args.take);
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
        _sum: Object.fromEntries(
          Object.keys(a._sum ?? {}).map((k) => {
            const values = find(a).flatMap((r) =>
              r[k] === null ? [] : [r[k]],
            );
            return [
              k,
              values.length
                ? values.reduce<Prisma.Decimal>(
                    (s, v) => s.plus(v as Prisma.Decimal),
                    new Prisma.Decimal(0),
                  )
                : null,
            ];
          }),
        ),
      })),
      create: wrap((a) => read(model, insert(model, a.data as Row), a)),
      createMany: wrap((a) => {
        const list = a.data as Row[];
        let count = 0;
        for (const d of list)
          try {
            insert(model, d);
            count++;
          } catch (e) {
            const repeated =
              e instanceof Prisma.PrismaClientKnownRequestError &&
              e.code === 'P2002';
            if (!repeated || !a.skipDuplicates) throw e;
          }
        return { count };
      }),
      update: wrap((a) => {
        const [row] = find({ where: a.where });
        if (!row) throw new Error(`No está: ${model}`);
        change(model, row, a.data as Row);
        return read(model, row, a);
      }),
      upsert: wrap((a) => {
        const [found] = find({ where: a.where });
        if (!found) return read(model, insert(model, a.create as Row), a);
        change(model, found, a.update as Row);
        return read(model, found, a);
      }),
      delete: wrap((a) => {
        const [row] = find({ where: a.where });
        if (!row) throw new Error(`No está: ${model}`);
        remove(model, row);
        return row;
      }),
      deleteMany: wrap((a) => {
        const list = find({ where: a.where });
        list.forEach((r) => remove(model, r));
        return { count: list.length };
      }),
      groupBy: wrap((a) => {
        const groups = new Map<string, Row[]>();
        for (const r of find({ where: a.where })) {
          const k = JSON.stringify(a.by!.map((x) => comparable(r[x])));
          groups.set(k, [...(groups.get(k) ?? []), r]);
        }
        return [...groups.values()].map((rows) => ({
          ...Object.fromEntries(a.by!.map((x) => [x, rows[0][x]])),
          _count: { _all: rows.length },
          _sum: Object.fromEntries(
            Object.keys(a._sum ?? {}).map((x) => [
              x,
              rows
                .filter((r) => r[x] !== null && r[x] !== undefined)
                .reduce(
                  (t, r) => t.plus(r[x] as Prisma.Decimal),
                  new Prisma.Decimal(0),
                ),
            ]),
          ),
        }));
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
    /** Solo se usa para apartar una fila (FOR UPDATE) de un crédito o de una cuenta. */
    $queryRaw: (sql: TemplateStringsArray, id: string, userId: string) =>
      Promise.resolve(
        rowsOf(
          sql.join('').includes('FinanceAccount') ? 'FinanceAccount' : 'Credit',
        ).filter((c) => c.id === id && c.userId === userId),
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
