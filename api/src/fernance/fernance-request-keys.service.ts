import { createHash } from 'node:crypto';
import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type RequestKind =
  'TRANSACTION' | 'CARD_PURCHASE' | 'RECONCILE' | 'INCOME';

type Tx = Prisma.TransactionClient;
type Request = {
  userId: string;
  kind: RequestKind;
  /** La clave que puso la app. Sin clave (una app vieja) se guarda como siempre. */
  key?: string;
  /** Lo que se envió: con la misma clave no se puede guardar algo distinto. */
  body: Record<string, unknown>;
};

export const isUniqueViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/** Huella de lo enviado, sin importar el orden de los campos ni los que van vacíos. */
export function fingerprintOf(body: Record<string, unknown>): string {
  const sorted = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sorted);
    if (v && typeof v === 'object')
      return Object.fromEntries(
        Object.entries(v)
          .filter(([, x]) => x !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([k, x]) => [k, sorted(x)]),
      );
    return v;
  };
  return createHash('sha256')
    .update(JSON.stringify(sorted(body)))
    .digest('hex');
}

/**
 * Lo mismo enviado dos veces (doble toque, reintento porque se cayó la señal) se guarda una sola vez. La app pone una
 * clave por cada cosa que guarda; aquí queda anotada en la misma transacción que la crea, y la segunda vez se devuelve
 * lo que ya existe.
 */
@Injectable()
export class FernanceRequestKeysService {
  constructor(private prisma: PrismaService) {}

  /** ¿Ya se guardó con esta clave? Con otros datos responde 409. */
  async prior(r: Request): Promise<{ id: string | null } | null> {
    if (!r.key) return null;
    const row = await this.prisma.financeRequestKey.findUnique({
      where: { userId_key: { userId: r.userId, key: r.key } },
    });
    if (!row) return null;
    if (row.kind !== r.kind || row.fingerprint !== fingerprintOf(r.body))
      throw new ConflictException(
        'Esa clave ya se usó para guardar otra cosa. Vuelve a intentarlo.',
      );
    return { id: row.resultId };
  }

  /**
   * Guarda una sola vez. `run` crea lo que se pide y devuelve su id. `lock` aparta lo que haga falta antes de leer
   * cualquier saldo (así el segundo que espera ve lo que guardó el primero).
   */
  async once(
    r: Request,
    run: (tx: Tx) => Promise<string | null>,
    lock?: (tx: Tx) => Promise<void>,
  ): Promise<{ id: string | null; duplicate: boolean }> {
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        await lock?.(tx);
        if (!r.key) return run(tx);
        // Primero la clave: si otro pedido igual va en camino, este espera aquí y no guarda nada.
        const row = await tx.financeRequestKey.create({
          data: {
            userId: r.userId,
            key: r.key,
            kind: r.kind,
            fingerprint: fingerprintOf(r.body),
          },
        });
        const resultId = await run(tx);
        await tx.financeRequestKey.update({
          where: { id: row.id },
          data: { resultId },
        });
        return resultId;
      });
      return { id, duplicate: false };
    } catch (e) {
      if (isUniqueViolation(e)) {
        const prior = await this.prior(r);
        if (prior) return { id: prior.id, duplicate: true };
      }
      throw e;
    }
  }
}
