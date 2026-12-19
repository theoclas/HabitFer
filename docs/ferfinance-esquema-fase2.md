# FerFinance fase 2 — cambios de la base de datos

Este cambio **solo agrega**: cinco columnas (opcionales o con valor por defecto), tres tablas nuevas y sus llaves
foráneas. No borra tablas, columnas ni registros, y no cambia el tipo de ninguna columna existente.

## Qué se agrega

- `CreditPayment` (nueva): cada pago de un crédito con tasa.
  - Tipo (cuota, abono o cancelar todo), fecha, valor, cuenta de la que salió y las condiciones con que se repartió.
  - El abono: cuánto fue a capital, desde qué fecha cuenta y qué hizo (reducir plazo o reducir cuota).
  - Nota, estado (activo o reversado, con fecha y motivo) y la clave contra duplicados, única por persona.
- `CreditPaymentAllocation` (nueva): cómo se repartió cada pago, por cuota (o el abono) y por parte: capital,
  intereses, mora, seguros, cargos, cobrado de más o no cobrado.
- `FinanceAudit` (nueva): el rastro de crear, corregir y reversar pagos y de cambiar condiciones: qué pago, qué cambió
  y por qué. Nunca números de tarjetas ni claves.
- `CreditInstallment`:
  - `coveredAmount`: lo que los pagos ya cubrieron de la cuota.
  - `paidByPayments`: la cuota se pagó con «Registrar pago».
  - `supersededCause` y `supersededPaymentId`: qué pago la reemplazó y por qué (un abono o una cancelación).
- `CreditTerms`: `reason`, por qué cambiaron las condiciones.

Los créditos, cuotas y pagos que ya existen no cambian.

## Diff en seco (contra el esquema de la fase 1, `31b6f39`)

Generado con `prisma migrate diff --from-schema-datamodel <esquema de la fase 1> --to-schema-datamodel prisma/schema.prisma --script`.
Solo trae `ALTER TABLE … ADD COLUMN`, `CREATE TABLE` y `ADD CONSTRAINT … FOREIGN KEY`.

Contra la base de producción (`--from-url`, 19 dic 2026, antes de desplegar) dio el mismo contenido. Solo cambió el
orden de los dos `ALTER TABLE … ADD COLUMN`.

```sql
-- AlterTable
ALTER TABLE `CreditTerms` ADD COLUMN `reason` ENUM('INITIAL', 'REFINANCE', 'RATE_CHANGE', 'CORRECTION', 'OTHER') NULL;

-- AlterTable
ALTER TABLE `CreditInstallment` ADD COLUMN `coveredAmount` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `paidByPayments` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `supersededCause` ENUM('EXTRA_PAYMENT', 'PAYMENT_REVERSED', 'PAID_OFF') NULL,
    ADD COLUMN `supersededPaymentId` VARCHAR(30) NULL;

-- CreateTable
CREATE TABLE `CreditPayment` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `creditId` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `termsId` VARCHAR(191) NULL,
    `kind` ENUM('INSTALLMENT', 'EXTRA', 'PAYOFF') NOT NULL,
    `date` DATE NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `extraAmount` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `extraDate` DATE NULL,
    `extraStrategy` ENUM('REDUCE_TERM', 'REDUCE_INSTALLMENT') NULL,
    `status` ENUM('ACTIVE', 'REVERSED') NOT NULL DEFAULT 'ACTIVE',
    `idempotencyKey` VARCHAR(64) NOT NULL,
    `note` VARCHAR(300) NULL,
    `reversedAt` DATETIME(3) NULL,
    `reversalReason` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CreditPayment_creditId_status_date_idx`(`creditId`, `status`, `date`),
    INDEX `CreditPayment_accountId_date_idx`(`accountId`, `date`),
    INDEX `CreditPayment_termsId_idx`(`termsId`),
    UNIQUE INDEX `CreditPayment_userId_idempotencyKey_key`(`userId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CreditPaymentAllocation` (
    `id` VARCHAR(191) NOT NULL,
    `paymentId` VARCHAR(191) NOT NULL,
    `installmentId` VARCHAR(191) NULL,
    `part` ENUM('LATE_INTEREST', 'INTEREST', 'INSURANCE', 'FEES', 'PRINCIPAL', 'OTHER', 'WAIVED') NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,

    INDEX `CreditPaymentAllocation_paymentId_idx`(`paymentId`),
    INDEX `CreditPaymentAllocation_installmentId_idx`(`installmentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FinanceAudit` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `creditId` VARCHAR(30) NULL,
    `paymentId` VARCHAR(30) NULL,
    `action` ENUM('PAYMENT_CREATED', 'PAYMENT_EDITED', 'PAYMENT_REVERSED', 'TERMS_CHANGED') NOT NULL,
    `detail` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `FinanceAudit_userId_createdAt_idx`(`userId`, `createdAt`),
    INDEX `FinanceAudit_creditId_createdAt_idx`(`creditId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CreditPayment` ADD CONSTRAINT `CreditPayment_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditPayment` ADD CONSTRAINT `CreditPayment_creditId_fkey` FOREIGN KEY (`creditId`) REFERENCES `Credit`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditPayment` ADD CONSTRAINT `CreditPayment_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `FinanceAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditPayment` ADD CONSTRAINT `CreditPayment_termsId_fkey` FOREIGN KEY (`termsId`) REFERENCES `CreditTerms`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditPaymentAllocation` ADD CONSTRAINT `CreditPaymentAllocation_paymentId_fkey` FOREIGN KEY (`paymentId`) REFERENCES `CreditPayment`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditPaymentAllocation` ADD CONSTRAINT `CreditPaymentAllocation_installmentId_fkey` FOREIGN KEY (`installmentId`) REFERENCES `CreditInstallment`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinanceAudit` ADD CONSTRAINT `FinanceAudit_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
```

`CreditPayment_accountId_fkey` borra en cascada, como las demás llaves de cuentas. Por eso borrar una cuenta para
siempre se niega mientras tenga créditos, pagos activos de créditos o cuotas pagadas desde ella, y antes de borrarla
los pagos reversados pasan a la cuenta de su crédito (`purge` en `fernance-accounts.service.ts`).

## Si hay que volver atrás

**Lo recomendado:** desplegar la versión anterior de la API con `PRISMA_DB_PUSH=false` (lo lee
`api/docker-entrypoint.sh`). Las columnas nuevas tienen valor por defecto o aceptan vacío, así que el código de la
fase 1 sigue leyendo y escribiendo sin tocarlas. Esto es lo que vería:

- Una cuota pagada con un pago está `PAID` y tiene llenos sus datos de pago: lo que de verdad salió por ella y la
  cuenta del último pago que la cubrió. Se ve pagada y resta de su cuenta como antes. Si dos pagos de cuentas
  distintas cubrieron la misma cuota, la versión anterior la resta toda de la cuenta del último.
- Lo que la fase 1 no conoce no restaría de las cuentas: los abonos a capital, lo cobrado de más y los pagos en parte.
  Una cuota pagada en parte se vería pendiente completa. Nada se pierde: sigue en `CreditPayment` y vuelve a contar al
  regresar a la fase 2.
- Las cuotas que reemplazó un abono salen en la lista de cuotas reemplazadas, junto a las de un cambio de condiciones.

Esto no se probó corriendo el código de la fase 1 sobre la base nueva: sale de cómo guarda los datos la fase 2.

Las imágenes de la fase 1 quedaron en el servidor con nombre, así que no hay que reconstruir. En `~/apps/HabitFer`:

1. Respaldar `api/.env.prod` (una copia con la fecha en el nombre) y agregarle a `api/.env.prod` la línea
   `PRISMA_DB_PUSH=false`.
2. Volver a apuntar las imágenes: `docker tag habitfer-api:2c08708 habitfer-api:latest` y
   `docker tag habitfer-web:2c08708 habitfer-web:latest`.
3. Encenderlas: `docker compose -f docker-compose.prod.yml up -d --no-deps api web`.

Al regresar a la fase 2, quitar `PRISMA_DB_PUSH=false` y construir de nuevo.

No despliegues la versión anterior con `PRISMA_DB_PUSH=true`: `db push` querría borrar las tablas y columnas nuevas,
se negaría (no lleva `--accept-data-loss`) y la API no arrancaría. Nunca se debe usar `--accept-data-loss` en
producción.

**Solo si de verdad hay que quitar el esquema** se perderían los pagos registrados, su reparto y su rastro, y los
saldos de las cuentas cambiarían. Primero, un respaldo completo (`mysqldump`); después, este SQL. No se ejecuta
automáticamente:

```sql
ALTER TABLE `CreditPaymentAllocation` DROP FOREIGN KEY `CreditPaymentAllocation_installmentId_fkey`;
ALTER TABLE `CreditPaymentAllocation` DROP FOREIGN KEY `CreditPaymentAllocation_paymentId_fkey`;
ALTER TABLE `CreditPayment` DROP FOREIGN KEY `CreditPayment_termsId_fkey`;
ALTER TABLE `CreditPayment` DROP FOREIGN KEY `CreditPayment_accountId_fkey`;
ALTER TABLE `CreditPayment` DROP FOREIGN KEY `CreditPayment_creditId_fkey`;
ALTER TABLE `CreditPayment` DROP FOREIGN KEY `CreditPayment_userId_fkey`;
ALTER TABLE `FinanceAudit` DROP FOREIGN KEY `FinanceAudit_userId_fkey`;
DROP TABLE `CreditPaymentAllocation`;
DROP TABLE `CreditPayment`;
DROP TABLE `FinanceAudit`;
ALTER TABLE `CreditInstallment`
  DROP COLUMN `coveredAmount`, DROP COLUMN `paidByPayments`, DROP COLUMN `supersededCause`,
  DROP COLUMN `supersededPaymentId`;
ALTER TABLE `CreditTerms` DROP COLUMN `reason`;
```
