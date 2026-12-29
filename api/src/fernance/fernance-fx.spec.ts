import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { FernanceFxService, readTrm, trmUrl } from './fernance-fx.service';

/** Actualizar el dólar con un clic. Números genéricos. Hoy es el domingo 20 de diciembre de 2026. */
const TODAY = '2026-12-20';
const trm = (valor: string, from: string, until = from) => [
  {
    valor,
    vigenciadesde: `${from}T00:00:00.000`,
    vigenciahasta: `${until}T00:00:00.000`,
  },
];

type Rate = {
  id: string;
  userId: string;
  currency: string;
  date: Date;
  rate: number;
  source: string;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function setup(rows: Rate[] = []) {
  const db = {
    financeFxRate: {
      findMany: ({ where }: { where: { userId: string } }) =>
        Promise.resolve(rows.filter((r) => r.userId === where.userId)),
      upsert: ({
        where,
        create,
        update,
      }: {
        where: { userId_currency_source_date: Omit<Rate, 'id'> };
        create: Rate;
        update: Partial<Rate>;
      }) => {
        const k = where.userId_currency_source_date;
        let row = rows.find(
          (r) =>
            r.userId === k.userId &&
            r.currency === k.currency &&
            r.source === k.source &&
            r.date.getTime() === k.date.getTime(),
        );
        const now = new Date();
        if (row) Object.assign(row, update, { updatedAt: now });
        else {
          row = {
            ...create,
            id: `r${rows.length + 1}`,
            createdAt: now,
            updatedAt: now,
          };
          rows.push(row);
        }
        return Promise.resolve(row);
      },
    },
  };
  return { rows, fx: new FernanceFxService(db as never) };
}
const manual = (date: string, rate: number, userId = 'u1'): Rate => ({
  id: `m-${date}-${userId}`,
  userId,
  currency: 'USD',
  date: new Date(`${date}T00:00:00Z`),
  rate,
  source: 'MANUAL',
  note: null,
  createdAt: new Date(2026, 11, 20, 8),
  updatedAt: new Date(2026, 11, 20, 8),
});
const answer = (body: unknown, ok = true) =>
  ({ ok, status: ok ? 200 : 503, json: () => Promise.resolve(body) }) as never;

let fetchSpy: jest.SpiedFunction<typeof fetch>;
beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 11, 20, 10) });
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  fetchSpy = jest.spyOn(globalThis, 'fetch');
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('La TRM de datos abiertos', () => {
  it('pide la que ya rige, no la de mañana, y no envía nada de la persona', () => {
    const url = new URL(trmUrl(TODAY));
    expect(url.host).toBe('www.datos.gov.co');
    expect([...url.searchParams.keys()]).toEqual([
      '$where',
      '$order',
      '$limit',
    ]);
    expect(url.searchParams.get('$where')).toBe(
      "vigenciadesde <= '2026-12-20T00:00:00.000'",
    );
  });

  it('un fin de semana sigue rigiendo la del viernes: queda con la fecha de hoy', () => {
    expect(readTrm(trm('4000.55', '2026-12-19', '2026-12-21'), TODAY)).toEqual({
      rate: 4000.55,
      date: TODAY,
    });
  });

  it('si la publicación está atrasada, queda con el último día en que rigió', () => {
    expect(readTrm(trm('4000', '2026-12-17', '2026-12-18'), TODAY).date).toBe(
      '2026-12-18',
    );
  });

  it('rechaza respuestas raras, la de mañana y un valor imposible', () => {
    for (const bad of [
      null,
      [],
      {},
      [{ valor: 'x' }],
      trm('4000', '2026-12-21'),
      trm('4', TODAY),
    ])
      expect(() => readTrm(bad, TODAY)).toThrow();
  });
});

describe('Actualizar el dólar con un clic', () => {
  it('manda sobre la que se escribió ese mismo día, dice la de antes y no toca las demás', async () => {
    const { rows, fx } = setup([
      manual(TODAY, 4100),
      manual(TODAY, 4300, 'u2'),
    ]);
    fetchSpy.mockResolvedValue(answer(trm('4000.55', TODAY)));
    expect(await fx.fetchTrm('u1')).toMatchObject({
      rate: 4000.55,
      date: TODAY,
      source: 'TRM',
      previous: { rate: 4100, source: 'MANUAL' },
    });
    expect((await fx.converter('u1')).latestToBase(100, 'USD')).toBe(400055);
    expect((await fx.converter('u2')).latestToBase(100, 'USD')).toBe(430000);
    expect(rows.filter((r) => r.source === 'MANUAL')).toHaveLength(2);
  });

  it('dos clics el mismo día no repiten la tasa', async () => {
    const { rows, fx } = setup();
    fetchSpy.mockResolvedValue(answer(trm('4000', TODAY)));
    expect((await fx.fetchTrm('u1')).previous).toBeNull();
    expect((await fx.fetchTrm('u1')).previous).toMatchObject({ rate: 4000 });
    expect(rows).toHaveLength(1);
  });

  it('si la página falla una vez, lo intenta de nuevo', async () => {
    const { fx } = setup();
    fetchSpy
      .mockRejectedValueOnce(new Error('sin red'))
      .mockResolvedValueOnce(answer(trm('4000', TODAY)));
    expect((await fx.fetchTrm('u1')).rate).toBe(4000);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('si no responde, avisa y la tasa sigue igual', async () => {
    const { rows, fx } = setup([manual(TODAY, 4100)]);
    fetchSpy.mockResolvedValue(answer(null, false));
    await expect(fx.fetchTrm('u1')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(rows).toHaveLength(1);
    expect((await fx.converter('u1')).latestToBase(1, 'USD')).toBe(4100);
  });
});
