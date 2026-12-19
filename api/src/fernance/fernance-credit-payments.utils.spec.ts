import { paymentsFromOf } from './fernance-credit-payments.utils';

/** Un día guardado como fecha (@db.Date): medianoche UTC. */
const day = (y: number, m: number, d: number) =>
  new Date(Date.UTC(y, m - 1, d));
/** Un momento del día en la hora del servidor (como createdAt). */
const at = (y: number, m: number, d: number, h: number) =>
  new Date(y, m - 1, d, h, 0, 0);

describe('desde qué día se puede anotar un pago', () => {
  it('si las condiciones ya rigen: desde que rigen', () => {
    expect(
      paymentsFromOf({
        effectiveFrom: day(2026, 11, 29),
        createdAt: at(2026, 12, 19, 10),
      }),
    ).toBe('2026-11-29');
  });

  it('si empiezan más adelante (la cuota del periodo ya estaba pagada): desde el día en que se anotaron', () => {
    expect(
      paymentsFromOf({
        effectiveFrom: day(2026, 12, 29),
        createdAt: at(2026, 12, 19, 23),
      }),
    ).toBe('2026-12-19');
  });

  it('el mismo día: ese día', () => {
    expect(
      paymentsFromOf({
        effectiveFrom: day(2026, 12, 19),
        createdAt: at(2026, 12, 19, 8),
      }),
    ).toBe('2026-12-19');
  });
});
