# FerFinance fase 1 — cambios de la base de datos

Este cambio **solo agrega**: columnas opcionales o con valor por defecto, dos tablas nuevas, un índice y tres llaves
foráneas. No borra tablas, columnas ni registros, y no cambia el tipo de ninguna columna existente.

## Qué se agrega

- `Credit`: el modo (`SIMPLE` por defecto, o `FINANCIAL`), el tipo de obligación, quién presta, de quién es la deuda
  (propia, de un tercero o compartida, con tu porcentaje), entidad, número de la obligación, descripción, a nombre de
  quién, moneda, datos del desembolso, cuotas pagadas según la persona, pago mínimo, pago planeado, día de pago, qué
  era el «total» de un crédito de antes y desde cuándo tiene información financiera.
- `CreditTerms` (nueva): las condiciones financieras por versiones. Cada cambio crea una versión nueva y la anterior
  queda con `supersededAt`. Guarda la tasa como la escribió la persona y normalizada, de dónde sale (contrato,
  implícita o supuesta), el sistema de amortización, la periodicidad, la convención de días y el punto de partida
  (capital, intereses causados, mora y otros a una fecha).
- `CreditCharge` (nueva): seguros y cargos, incluidos en la cuota o aparte.
- `CreditInstallment`: número de cuota, las condiciones que la generaron, sus partes (capital, intereses, seguros,
  cargos y mora), los saldos antes y después, y `supersededAt` con `supersededReason` para las cuotas reemplazadas.
  Una cuota reemplazada queda como `SKIPPED`: nunca se borra.

Los créditos que ya existen quedan en modo `SIMPLE` y funcionan igual que antes.

## Diff en seco (contra el esquema de `main` antes del cambio)

Generado con `prisma migrate diff --from-schema-datamodel <esquema anterior> --to-schema-datamodel prisma/schema.prisma --script`.
Solo trae `ALTER TABLE … ADD COLUMN`, `CREATE TABLE`, `CREATE INDEX` y `ADD CONSTRAINT … FOREIGN KEY`.

```sql
-- AlterTable
ALTER TABLE `Credit` ADD COLUMN `currency` VARCHAR(3) NOT NULL DEFAULT 'COP',
    ADD COLUMN `description` VARCHAR(300) NULL,
    ADD COLUMN `disbursementDate` DATE NULL,
    ADD COLUMN `financialSince` DATETIME(3) NULL,
    ADD COLUMN `holderName` VARCHAR(120) NULL,
    ADD COLUMN `installmentsPaidDeclared` INTEGER NULL,
    ADD COLUMN `institution` VARCHAR(80) NULL,
    ADD COLUMN `kind` ENUM('PERSONAL_LOAN', 'CONSUMER', 'MORTGAGE', 'VEHICLE', 'MOTORCYCLE', 'EDUCATION', 'CREDIT_CARD', 'FINANCED_PURCHASE', 'STORE_CREDIT', 'PRIVATE_LOAN', 'FAMILY_LOAN', 'NO_INTEREST', 'FOREIGN_CURRENCY', 'INFORMAL', 'OTHER') NULL,
    ADD COLUMN `legacyTotalMeaning` ENUM('PRINCIPAL', 'TOTAL_TO_PAY', 'CURRENT_BALANCE', 'UNKNOWN') NULL,
    ADD COLUMN `lenderType` ENUM('FINANCIAL_ENTITY', 'PERSON', 'FAMILY', 'MERCHANT', 'PLATFORM', 'OTHER') NULL,
    ADD COLUMN `minimumPayment` DECIMAL(14, 2) NULL,
    ADD COLUMN `mode` ENUM('SIMPLE', 'FINANCIAL') NOT NULL DEFAULT 'SIMPLE',
    ADD COLUMN `originalPrincipal` DECIMAL(14, 2) NULL,
    ADD COLUMN `originalTermPeriods` INTEGER NULL,
    ADD COLUMN `ownSharePct` DECIMAL(5, 2) NULL,
    ADD COLUMN `ownership` ENUM('OWN', 'THIRD_PARTY', 'SHARED') NOT NULL DEFAULT 'OWN',
    ADD COLUMN `paymentDay` INTEGER NULL,
    ADD COLUMN `plannedPayment` DECIMAL(14, 2) NULL,
    ADD COLUMN `reference` VARCHAR(40) NULL;

-- AlterTable
ALTER TABLE `CreditInstallment` ADD COLUMN `closingBalance` DECIMAL(14, 2) NULL,
    ADD COLUMN `feesPart` DECIMAL(14, 2) NULL,
    ADD COLUMN `insurancePart` DECIMAL(14, 2) NULL,
    ADD COLUMN `interestPart` DECIMAL(14, 2) NULL,
    ADD COLUMN `lateInterestPart` DECIMAL(14, 2) NULL,
    ADD COLUMN `openingBalance` DECIMAL(14, 2) NULL,
    ADD COLUMN `principalPart` DECIMAL(14, 2) NULL,
    ADD COLUMN `seq` INTEGER NULL,
    ADD COLUMN `supersededAt` DATETIME(3) NULL,
    ADD COLUMN `supersededReason` ENUM('REPLACED_BY_TERMS', 'INCLUDED_IN_BALANCE') NULL,
    ADD COLUMN `termsId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `CreditTerms` (
    `id` VARCHAR(191) NOT NULL,
    `creditId` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL,
    `effectiveFrom` DATE NOT NULL,
    `system` ENUM('FRENCH', 'GERMAN', 'AMERICAN', 'ZERO_INTEREST', 'CUSTOM', 'MANUAL') NOT NULL DEFAULT 'FRENCH',
    `periodMonths` INTEGER NOT NULL DEFAULT 1,
    `dayCount` ENUM('MONTHLY_UNIFORM', 'ACT_365', 'ACT_360', 'D30_360') NOT NULL DEFAULT 'MONTHLY_UNIFORM',
    `hasInterest` BOOLEAN NOT NULL DEFAULT true,
    `rateType` ENUM('FIXED', 'VARIABLE') NOT NULL DEFAULT 'FIXED',
    `rateInput` DECIMAL(12, 6) NULL,
    `rateKind` ENUM('EA', 'EM', 'NOMINAL') NULL,
    `compoundingPerYear` INTEGER NULL,
    `rateTiming` ENUM('VENCIDA', 'ANTICIPADA') NULL,
    `eaRate` DECIMAL(20, 16) NULL,
    `periodicRate` DECIMAL(20, 16) NULL,
    `rateSource` ENUM('CONTRACT', 'IMPLIED', 'USER_ESTIMATE', 'NONE') NOT NULL DEFAULT 'NONE',
    `startDate` DATE NULL,
    `principal` DECIMAL(14, 2) NOT NULL,
    `accruedInterest` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `lateInterest` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `otherAccrued` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `declaredDebt` DECIMAL(14, 2) NULL,
    `periods` INTEGER NULL,
    `installment` DECIMAL(14, 2) NULL,
    `firstDueDate` DATE NOT NULL,
    `customPlan` JSON NULL,
    `manualRows` JSON NULL,
    `note` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `supersededAt` DATETIME(3) NULL,

    UNIQUE INDEX `CreditTerms_creditId_version_key`(`creditId`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CreditCharge` (
    `id` VARCHAR(191) NOT NULL,
    `creditId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `type` ENUM('LIFE_INSURANCE', 'UNEMPLOYMENT_INSURANCE', 'VEHICLE_INSURANCE', 'HANDLING_FEE', 'ADMIN_FEE', 'OTHER') NOT NULL DEFAULT 'OTHER',
    `calc` ENUM('FIXED', 'PCT_BALANCE', 'PCT_ORIGINAL') NOT NULL DEFAULT 'FIXED',
    `value` DECIMAL(16, 6) NOT NULL,
    `frequency` ENUM('EVERY_PERIOD', 'ANNUAL', 'ONCE') NOT NULL DEFAULT 'EVERY_PERIOD',
    `startDate` DATE NULL,
    `endDate` DATE NULL,
    `includedInInstallment` BOOLEAN NOT NULL DEFAULT true,
    `accruedAtBalance` DECIMAL(14, 2) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `archivedAt` DATETIME(3) NULL,

    INDEX `CreditCharge_creditId_idx`(`creditId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `CreditInstallment_termsId_idx` ON `CreditInstallment`(`termsId`);

-- AddForeignKey
ALTER TABLE `CreditTerms` ADD CONSTRAINT `CreditTerms_creditId_fkey` FOREIGN KEY (`creditId`) REFERENCES `Credit`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditCharge` ADD CONSTRAINT `CreditCharge_creditId_fkey` FOREIGN KEY (`creditId`) REFERENCES `Credit`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditInstallment` ADD CONSTRAINT `CreditInstallment_termsId_fkey` FOREIGN KEY (`termsId`) REFERENCES `CreditTerms`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

```

## Verificación hecha en local

1. Base MySQL 8.4 creada con el esquema anterior y créditos a la manera vieja: cuotas pagadas, una pagada con otro
   valor y desde otra cuenta, vencidas y pendientes, y movimientos.
2. Se aplicó el esquema nuevo encima con `prisma db push`, sin `--accept-data-loss`.
3. Con el **código anterior** sobre la base nueva, saldos, créditos, resumen, movimientos y CSV dieron exactamente lo
   mismo que antes del cambio. Por eso volver al código anterior no necesita tocar la base.

## Si hay que volver atrás

**Lo recomendado:** desplegar la versión anterior de la API con `PRISMA_DB_PUSH=false` (lo lee
`api/docker-entrypoint.sh`). El código anterior funciona sobre la base nueva y las columnas y tablas nuevas quedan
quietas.

No despliegues la versión anterior con `PRISMA_DB_PUSH=true`: `db push` querría borrar las columnas nuevas, se negaría
(no lleva `--accept-data-loss`) y la API no arrancaría. Nunca se debe usar `--accept-data-loss` en producción.

**Solo si de verdad hay que quitar el esquema** (perdería la información financiera de los créditos `FINANCIAL`),
primero un respaldo completo (`mysqldump`) y después este SQL. No se ejecuta automáticamente:

```sql
ALTER TABLE `CreditInstallment` DROP FOREIGN KEY `CreditInstallment_termsId_fkey`;
ALTER TABLE `CreditCharge` DROP FOREIGN KEY `CreditCharge_creditId_fkey`;
ALTER TABLE `CreditTerms` DROP FOREIGN KEY `CreditTerms_creditId_fkey`;
DROP INDEX `CreditInstallment_termsId_idx` ON `CreditInstallment`;
DROP TABLE `CreditCharge`;
DROP TABLE `CreditTerms`;
ALTER TABLE `CreditInstallment`
  DROP COLUMN `closingBalance`, DROP COLUMN `feesPart`, DROP COLUMN `insurancePart`, DROP COLUMN `interestPart`,
  DROP COLUMN `lateInterestPart`, DROP COLUMN `openingBalance`, DROP COLUMN `principalPart`, DROP COLUMN `seq`,
  DROP COLUMN `supersededAt`, DROP COLUMN `supersededReason`, DROP COLUMN `termsId`;
ALTER TABLE `Credit`
  DROP COLUMN `currency`, DROP COLUMN `description`, DROP COLUMN `disbursementDate`, DROP COLUMN `financialSince`,
  DROP COLUMN `holderName`, DROP COLUMN `installmentsPaidDeclared`, DROP COLUMN `institution`, DROP COLUMN `kind`,
  DROP COLUMN `legacyTotalMeaning`, DROP COLUMN `lenderType`, DROP COLUMN `minimumPayment`, DROP COLUMN `mode`,
  DROP COLUMN `originalPrincipal`, DROP COLUMN `originalTermPeriods`, DROP COLUMN `ownSharePct`, DROP COLUMN `ownership`,
  DROP COLUMN `paymentDay`, DROP COLUMN `plannedPayment`, DROP COLUMN `reference`;
```

Después de quitarlo, las cuotas que quedaron `SKIPPED` (reemplazadas) siguen guardadas. El código anterior las suma
en el total del crédito al recalcularlo, así que conviene revisarlas a mano antes.
