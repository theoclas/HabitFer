import { NotFoundException } from '@nestjs/common';
import { FinanceExportService } from './finance-export.service';
import { FernanceAccountsService } from './fernance-accounts.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { FernanceRequestKeysService } from './fernance-request-keys.service';
import { fromJson, memoryPrisma } from './testing/memory-prisma';

/**
 * La cuenta con que abre FerFinance: una sola por persona, solo entre sus cuentas activas, y no mueve ningún saldo.
 * Números genéricos: nada de los datos reales de nadie.
 */
function world() {
  const { client } = memoryPrisma();
  const db = client as never;
  const accounts = new FernanceAccountsService(
    db,
    new FernanceLedgerService(db),
    new FernanceRequestKeysService(db),
  );
  const backup = new FinanceExportService(db, {
    ensureDefaults: () => Promise.resolve([]),
  } as never);
  const create = (userId: string, name: string) =>
    accounts.create(userId, {
      name,
      type: 'PERSONAL',
      openingBalance: 100_000,
    } as never);
  const defaults = async (userId: string) =>
    (await accounts.list(userId)).filter((a) => a.isDefault).map((a) => a.name);
  return { accounts, backup, create, defaults };
}

describe('cuenta por defecto', () => {
  it('al principio no hay ninguna: abre con todas', async () => {
    const w = world();
    await w.create('u1', 'Diaria');
    expect(await w.defaults('u1')).toEqual([]);
  });

  it('solo hay una a la vez y se puede quitar, sin tocar saldos', async () => {
    const w = world();
    const a = await w.create('u1', 'Diaria');
    const b = await w.create('u1', 'Ahorros');
    const before = (await w.accounts.list('u1')).map((x) => x.balance);
    await w.accounts.setDefault('u1', a.id);
    expect(await w.defaults('u1')).toEqual(['Diaria']);
    await w.accounts.setDefault('u1', b.id);
    expect(await w.defaults('u1')).toEqual(['Ahorros']);
    await w.accounts.setDefault('u1', null);
    expect(await w.defaults('u1')).toEqual([]);
    expect((await w.accounts.list('u1')).map((x) => x.balance)).toEqual(before);
  });

  it('nadie marca la cuenta de otra persona ni le quita la suya', async () => {
    const w = world();
    const mine = await w.create('u1', 'Diaria');
    const other = await w.create('u2', 'Diaria');
    await w.accounts.setDefault('u2', other.id);
    await expect(w.accounts.setDefault('u1', other.id)).rejects.toThrow(
      NotFoundException,
    );
    await w.accounts.setDefault('u1', mine.id);
    await w.accounts.setDefault('u1', null);
    expect(await w.defaults('u2')).toEqual(['Diaria']);
  });

  it('una cuenta archivada deja de serlo y no se puede marcar', async () => {
    const w = world();
    const a = await w.create('u1', 'Diaria');
    await w.accounts.setDefault('u1', a.id);
    await w.accounts.archive('u1', a.id);
    await expect(w.accounts.setDefault('u1', a.id)).rejects.toThrow();
    await w.accounts.restore('u1', a.id);
    expect(await w.defaults('u1')).toEqual([]);
  });

  it('va en el respaldo; al traerlo no cambia la que ya se escogió', async () => {
    const w = world();
    const a = await w.create('u1', 'Diaria');
    await w.accounts.setDefault('u1', a.id);
    const json = fromJson(JSON.stringify(await w.backup.exportJson('u1')));
    await w.backup.importJson('u2', json);
    expect(await w.defaults('u2')).toEqual(['Diaria']);

    const own = await w.create('u3', 'Propia');
    await w.accounts.setDefault('u3', own.id);
    await w.backup.importJson('u3', json);
    expect(await w.defaults('u3')).toEqual(['Propia']);
  });
});
