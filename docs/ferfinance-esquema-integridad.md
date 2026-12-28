# FerFinance, integridad del balance — cambios de la base de datos

Es la fase 3 de la auditoría de créditos. Este cambio **solo agrega**: dos tablas nuevas, dos columnas y sus llaves
foráneas. No borra tablas, columnas ni registros, y no cambia el tipo de ninguna columna.

## Qué se agrega

- **`FinanceAccount.openingDate`** (puede ir vacía): de qué día es el saldo inicial. Es el saldo al empezar ese día. Las
  cuentas que ya existen quedan **sin fecha**, y sin fecha todo cuenta como antes: ningún saldo cambia al desplegar.
- **`FinanceRecurringOccurrence.linked`** (`false` por defecto): esa vez se marcó con un gasto que ya estaba anotado. Al
  deshacer, el gasto se queda. Las que ya existen quedan en `false` y se deshacen como antes.
- **`FinanceOpeningChange`** (nueva): el historial de los cambios del saldo inicial: de cuánto a cuánto, con qué fechas, y
  el saldo de ese día antes y después.
- **`FinanceRequestKey`** (nueva): las claves de una sola vez de los movimientos, las compras con tarjeta y los cuadres.
  Guarda la clave, una huella de lo enviado y el id de lo que se creó. No guarda montos ni descripciones.

## Reglas que el esquema sostiene

- **Lo mismo enviado dos veces se guarda una sola vez:** la clave es única por persona (`userId` + `key`).
- **Borrar una cuenta** borra su historial de cambios; borrar a una persona, sus claves (`CASCADE`).

## Diff en seco (contra el esquema de la fase 2, `79d8239`)

Generado con `prisma migrate diff --from-schema-datamodel <esquema de la fase 2> --to-schema-datamodel prisma/schema.prisma --script`.
No trae `DROP` ni `MODIFY`. Al desplegar se compara con el diff contra la base de producción: tienen que ser iguales.

```sql
-- AlterTable
ALTER TABLE `FinanceAccount` ADD COLUMN `openingDate` DATE NULL;

-- AlterTable
ALTER TABLE `FinanceRecurringOccurrence` ADD COLUMN `linked` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `FinanceOpeningChange` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `previousBalance` DECIMAL(14, 2) NOT NULL,
    `previousDate` DATE NULL,
    `newBalance` DECIMAL(14, 2) NOT NULL,
    `newDate` DATE NULL,
    `todayBefore` DECIMAL(14, 2) NOT NULL,
    `todayAfter` DECIMAL(14, 2) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `FinanceOpeningChange_accountId_createdAt_idx`(`accountId`, `createdAt`),
    INDEX `FinanceOpeningChange_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FinanceRequestKey` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `key` VARCHAR(64) NOT NULL,
    `kind` VARCHAR(20) NOT NULL,
    `fingerprint` VARCHAR(64) NOT NULL,
    `resultId` VARCHAR(30) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `FinanceRequestKey_userId_key_key`(`userId`, `key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `FinanceOpeningChange` ADD CONSTRAINT `FinanceOpeningChange_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinanceOpeningChange` ADD CONSTRAINT `FinanceOpeningChange_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `FinanceAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinanceRequestKey` ADD CONSTRAINT `FinanceRequestKey_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
```

## Si hay que volver atrás

**Lo recomendado:** desplegar la versión anterior de la API con `PRISMA_DB_PUSH=false` (lo lee
`api/docker-entrypoint.sh`). Esa versión no lee lo nuevo, y todo puede ir vacío o tiene un valor por defecto.

- **Si ya se le puso fecha a un saldo inicial,** la versión anterior vuelve a restar lo de antes de esa fecha: el saldo de
  esa cuenta se vería distinto. Al regresar a esta versión, se ve bien otra vez.
- **Si ya se marcó una responsabilidad con un gasto anotado,** no se debe deshacer desde la versión anterior: borraría ese
  gasto.
- Un respaldo de la versión 9 no se puede importar en la anterior, que acepta hasta la versión 8.

Los pasos son los mismos de [`ferfinance-esquema-conciliacion.md`](ferfinance-esquema-conciliacion.md), con las imágenes de
la fase 2 (`habitfer-api:79d8239` y `habitfer-web:79d8239`).

No despliegues la versión anterior con `PRISMA_DB_PUSH=true`: `db push` querría borrar lo nuevo, se negaría (no lleva
`--accept-data-loss`) y la API no arrancaría. Nunca se debe usar `--accept-data-loss` en producción.

**Solo si de verdad hay que quitar el esquema**, se perderían las fechas de los saldos y su historial. Primero, un respaldo
completo (`mysqldump`); después, este SQL. No se ejecuta automáticamente.

```sql
DROP TABLE `FinanceOpeningChange`;
DROP TABLE `FinanceRequestKey`;
ALTER TABLE `FinanceAccount` DROP COLUMN `openingDate`;
ALTER TABLE `FinanceRecurringOccurrence` DROP COLUMN `linked`;
```
