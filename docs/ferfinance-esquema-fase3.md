# FerFinance fase 3 — cambios de la base de datos

Este cambio **solo agrega**: ocho tablas nuevas, dos columnas opcionales en `FinanceTransaction`, sus llaves foráneas y
dos valores al final de un enum que solo se escribe. No borra tablas, columnas ni registros, y no cambia el tipo de
ninguna columna que el código lea.

## Qué se agrega

- `CreditCardProfile` (nueva): los datos de una tarjeta de crédito (una cuenta de tipo tarjeta), uno por tarjeta.
  - Cómo se lleva: simplificada (solo el saldo) o detallada (además, compra por compra), y desde cuándo.
  - Franquicia, cupo total, cupo disponible que dice el banco (y de qué día), día de corte y día límite de pago.
  - La tasa como la escribió la persona, normalizada (E.A. y M.V.) y de dónde sale (contrato, supuesta o sin tasa).
  - Cuota de manejo, lo que piensas pagarle cada mes, a cuántas cuotas difieres casi siempre y de qué cuenta sale el
    pago.
  - Nunca el número de la tarjeta, el CVV ni claves: la cuenta ya guarda solo los últimos cuatro dígitos.
- `CreditCardStatement` (nueva): los extractos como los da el banco: corte, fecha límite, pago total, pago mínimo
  real, intereses y cargos cobrados.
- `CreditCardPurchase` (nueva): compras diferidas, avances y rediferidos de una tarjeta detallada.
  - Valor (y, si fue en otra moneda, el valor y la moneda de la compra), cuotas, sistema (capital fijo o cuota fija),
    si tiene intereses y su tasa.
  - Si se anotó a mitad de camino: cuotas ya pagadas y el capital que faltaba a una fecha.
  - Estado (activa, rediferida o anulada) y cómo está en el saldo de la tarjeta (ver «Reglas»).
  - En un rediferido: la tasa, el sistema y el plazo de antes, para comparar el ahorro.
- `FinanceFxRate` (nueva): tasas de cambio por día y por moneda: escritas por la persona, la TRM oficial o la de
  presupuesto.
- `FinanceRecurring` (nueva): ingresos, gastos y transferencias que se repiten (la quincena, la prima, el arriendo).
- `FinanceRecurringOccurrence` (nueva): qué pasó con cada vez de un fijo: confirmada (con su movimiento real) u
  omitida.
- `FinancePaymentPlan` y `FinancePaymentPlanStep` (nuevas): cómo piensas pagar un crédito o una tarjeta, por pasos:
  un valor cada mes, un abono, liquidar en una fecha o «al terminar otra deuda, pasarle lo que pagaba».
- `FinanceTransaction`:
  - `toAmount`: en una transferencia entre monedas distintas, lo que llegó a la cuenta destino, en su moneda.
  - `fxRate`: la tasa real de esa transferencia.
- `FinanceAuditAction`: `CARD_UPDATED` y `CARD_REDEFERRED`, al final.

Las cuentas, movimientos, créditos, cuotas y pagos que ya existen no cambian.

## Reglas que el esquema sostiene

- **La deuda de una tarjeta es el saldo de su cuenta.** Es una sola fuente: las compras no suman deuda, la explican.
  Cada compra dice cómo está en ese saldo:
  - `NEW_MOVEMENT`: FerFinance anotó el gasto en la tarjeta al guardarla.
  - `LINKED`: es un gasto que ya estaba anotado.
  - `IN_BALANCE`: ya estaba dentro del saldo (el saldo inicial o un cuadre); no se anota nada.
  Por eso una compra no se puede contar dos veces. `transactionId` es único: un gasto explica a lo sumo una compra.
- **Pagar la tarjeta es una transferencia** de la cuenta de la que sale la plata a la tarjeta: un solo movimiento.
- **Lo proyectado no toca el saldo real.** Un fijo solo mueve plata cuando se confirma, y entonces se anota como un
  movimiento normal. `FinanceRecurringOccurrence` es única por fijo y fecha (un doble clic no anota dos veces) y su
  `transactionId` es único y borra en cascada: si se borra el movimiento, esa vez vuelve a quedar por confirmar.
- **Los planes de pago solo proyectan.** Nunca mueven plata ni cambian cuotas.
- **Monedas.** Una cuenta y sus créditos llevan una sola moneda (COP, USD o EUR). Entre monedas solo se pasa con una
  transferencia, que guarda lo que salió (`amount`, en la moneda de origen), lo que llegó (`toAmount`, en la de
  destino) y la tasa real (`fxRate`). Los totales en pesos usan la tasa de cada movimiento si la tiene, y si no la
  tasa de referencia más reciente. Cambiar la tasa de referencia no cambia ningún movimiento confirmado.

## Diff en seco (contra el esquema de la fase 2, `70a50aa`)

Generado con `prisma migrate diff --from-schema-datamodel <esquema de la fase 2> --to-schema-datamodel prisma/schema.prisma --script`.
Solo trae `CREATE TABLE`, `ALTER TABLE … ADD COLUMN`, `ADD CONSTRAINT … FOREIGN KEY` y un `MODIFY`:

- `ALTER TABLE FinanceAudit MODIFY action ENUM(…)` agrega `CARD_UPDATED` y `CARD_REDEFERRED` **al final** de la lista.
  MySQL lo hace sin copiar la tabla, y ninguna versión de la API lee esa tabla (solo la escribe), así que la versión
  anterior no se encuentra nunca con un valor que no conoce.

Contra la base de producción (19 dic 2026, antes de encender) salió el mismo contenido; solo cambió el orden de dos
`ALTER TABLE`. El enum tenía los cuatro valores de antes en este mismo orden.

```sql
-- AlterTable
ALTER TABLE `FinanceTransaction` ADD COLUMN `fxRate` DECIMAL(14, 4) NULL,
    ADD COLUMN `toAmount` DECIMAL(14, 2) NULL;

-- AlterTable
ALTER TABLE `FinanceAudit` MODIFY `action` ENUM('PAYMENT_CREATED', 'PAYMENT_EDITED', 'PAYMENT_REVERSED', 'TERMS_CHANGED', 'CARD_UPDATED', 'CARD_REDEFERRED') NOT NULL;

-- CreateTable
CREATE TABLE `CreditCardProfile` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `detailMode` ENUM('SIMPLE', 'DETAILED') NOT NULL DEFAULT 'SIMPLE',
    `detailSince` DATE NULL,
    `franchise` VARCHAR(20) NULL,
    `creditLimit` DECIMAL(14, 2) NULL,
    `availableReported` DECIMAL(14, 2) NULL,
    `availableReportedAt` DATE NULL,
    `statementDay` INTEGER NULL,
    `dueDay` INTEGER NULL,
    `rateInput` DECIMAL(12, 6) NULL,
    `rateKind` ENUM('EA', 'EM', 'NOMINAL') NULL,
    `eaRate` DECIMAL(20, 16) NULL,
    `monthlyRate` DECIMAL(20, 16) NULL,
    `rateSource` ENUM('CONTRACT', 'IMPLIED', 'USER_ESTIMATE', 'NONE') NOT NULL DEFAULT 'NONE',
    `handlingFee` DECIMAL(14, 2) NULL,
    `plannedPayment` DECIMAL(14, 2) NULL,
    `defaultInstallments` INTEGER NULL,
    `payFromAccountId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CreditCardProfile_accountId_key`(`accountId`),
    INDEX `CreditCardProfile_userId_idx`(`userId`),
    INDEX `CreditCardProfile_payFromAccountId_idx`(`payFromAccountId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CreditCardStatement` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `statementDate` DATE NOT NULL,
    `dueDate` DATE NOT NULL,
    `totalDue` DECIMAL(14, 2) NOT NULL,
    `minimumDue` DECIMAL(14, 2) NULL,
    `interestCharged` DECIMAL(14, 2) NULL,
    `feesCharged` DECIMAL(14, 2) NULL,
    `note` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CreditCardStatement_userId_dueDate_idx`(`userId`, `dueDate`),
    UNIQUE INDEX `CreditCardStatement_accountId_statementDate_key`(`accountId`, `statementDate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CreditCardPurchase` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `kind` ENUM('PURCHASE', 'CASH_ADVANCE', 'REDEFERRED') NOT NULL DEFAULT 'PURCHASE',
    `description` VARCHAR(120) NOT NULL,
    `date` DATE NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `originalAmount` DECIMAL(14, 2) NULL,
    `originalCurrency` VARCHAR(3) NULL,
    `installments` INTEGER NOT NULL DEFAULT 1,
    `system` ENUM('FRENCH', 'GERMAN', 'AMERICAN', 'ZERO_INTEREST', 'CUSTOM', 'MANUAL') NOT NULL DEFAULT 'GERMAN',
    `hasInterest` BOOLEAN NOT NULL DEFAULT true,
    `rateInput` DECIMAL(12, 6) NULL,
    `rateKind` ENUM('EA', 'EM', 'NOMINAL') NULL,
    `monthlyRate` DECIMAL(20, 16) NULL,
    `rateSource` ENUM('CONTRACT', 'IMPLIED', 'USER_ESTIMATE', 'NONE') NOT NULL DEFAULT 'NONE',
    `paidInstallmentsDeclared` INTEGER NULL,
    `balanceDate` DATE NULL,
    `balanceDeclared` DECIMAL(14, 2) NULL,
    `firstDueDate` DATE NULL,
    `status` ENUM('ACTIVE', 'REDEFERRED', 'CANCELLED') NOT NULL DEFAULT 'ACTIVE',
    `closedAt` DATETIME(3) NULL,
    `redeferredIntoId` VARCHAR(30) NULL,
    `ledger` ENUM('NEW_MOVEMENT', 'LINKED', 'IN_BALANCE') NOT NULL,
    `transactionId` VARCHAR(191) NULL,
    `previousMonthlyRate` DECIMAL(20, 16) NULL,
    `previousSystem` ENUM('FRENCH', 'GERMAN', 'AMERICAN', 'ZERO_INTEREST', 'CUSTOM', 'MANUAL') NULL,
    `previousInstallments` INTEGER NULL,
    `note` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CreditCardPurchase_transactionId_key`(`transactionId`),
    INDEX `CreditCardPurchase_accountId_status_idx`(`accountId`, `status`),
    INDEX `CreditCardPurchase_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FinanceFxRate` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `currency` VARCHAR(3) NOT NULL,
    `date` DATE NOT NULL,
    `rate` DECIMAL(14, 4) NOT NULL,
    `source` ENUM('MANUAL', 'TRM', 'BUDGET') NOT NULL,
    `note` VARCHAR(120) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `FinanceFxRate_userId_currency_date_idx`(`userId`, `currency`, `date`),
    UNIQUE INDEX `FinanceFxRate_userId_currency_source_date_key`(`userId`, `currency`, `source`, `date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FinanceRecurring` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `type` ENUM('INCOME', 'EXPENSE', 'TRANSFER', 'ADJUSTMENT') NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `estimated` BOOLEAN NOT NULL DEFAULT false,
    `accountId` VARCHAR(191) NOT NULL,
    `toAccountId` VARCHAR(191) NULL,
    `categoryId` VARCHAR(191) NULL,
    `frequency` ENUM('ONCE', 'WEEKLY', 'BIWEEKLY', 'SEMIMONTHLY', 'MONTHLY', 'YEARLY') NOT NULL,
    `intervalCount` INTEGER NOT NULL DEFAULT 1,
    `dayOfMonth` INTEGER NULL,
    `secondDay` INTEGER NULL,
    `month` INTEGER NULL,
    `startDate` DATE NOT NULL,
    `endDate` DATE NULL,
    `weekendShift` ENUM('NONE', 'BEFORE', 'AFTER') NOT NULL DEFAULT 'NONE',
    `note` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `archivedAt` DATETIME(3) NULL,

    INDEX `FinanceRecurring_userId_idx`(`userId`),
    INDEX `FinanceRecurring_accountId_idx`(`accountId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FinanceRecurringOccurrence` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `recurringId` VARCHAR(191) NOT NULL,
    `dueDate` DATE NOT NULL,
    `status` ENUM('CONFIRMED', 'SKIPPED') NOT NULL,
    `transactionId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `FinanceRecurringOccurrence_transactionId_key`(`transactionId`),
    INDEX `FinanceRecurringOccurrence_userId_idx`(`userId`),
    UNIQUE INDEX `FinanceRecurringOccurrence_recurringId_dueDate_key`(`recurringId`, `dueDate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FinancePaymentPlan` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `creditId` VARCHAR(191) NULL,
    `cardAccountId` VARCHAR(191) NULL,
    `fromAccountId` VARCHAR(191) NULL,
    `note` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `FinancePaymentPlan_creditId_key`(`creditId`),
    UNIQUE INDEX `FinancePaymentPlan_cardAccountId_key`(`cardAccountId`),
    INDEX `FinancePaymentPlan_userId_idx`(`userId`),
    INDEX `FinancePaymentPlan_fromAccountId_idx`(`fromAccountId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FinancePaymentPlanStep` (
    `id` VARCHAR(191) NOT NULL,
    `planId` VARCHAR(191) NOT NULL,
    `kind` ENUM('RECURRING', 'ONE_TIME', 'PAYOFF', 'ROLLOVER') NOT NULL,
    `amount` DECIMAL(14, 2) NULL,
    `startDate` DATE NULL,
    `endDate` DATE NULL,
    `repetitions` INTEGER NULL,
    `dayOfMonth` INTEGER NULL,
    `afterCreditId` VARCHAR(30) NULL,
    `afterCardAccountId` VARCHAR(30) NULL,
    `label` VARCHAR(80) NULL,
    `sort` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `FinancePaymentPlanStep_planId_idx`(`planId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CreditCardProfile` ADD CONSTRAINT `CreditCardProfile_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditCardProfile` ADD CONSTRAINT `CreditCardProfile_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `FinanceAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditCardProfile` ADD CONSTRAINT `CreditCardProfile_payFromAccountId_fkey` FOREIGN KEY (`payFromAccountId`) REFERENCES `FinanceAccount`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditCardStatement` ADD CONSTRAINT `CreditCardStatement_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditCardStatement` ADD CONSTRAINT `CreditCardStatement_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `FinanceAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditCardPurchase` ADD CONSTRAINT `CreditCardPurchase_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditCardPurchase` ADD CONSTRAINT `CreditCardPurchase_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `FinanceAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditCardPurchase` ADD CONSTRAINT `CreditCardPurchase_transactionId_fkey` FOREIGN KEY (`transactionId`) REFERENCES `FinanceTransaction`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinanceFxRate` ADD CONSTRAINT `FinanceFxRate_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinanceRecurring` ADD CONSTRAINT `FinanceRecurring_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinanceRecurring` ADD CONSTRAINT `FinanceRecurring_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `FinanceAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinanceRecurring` ADD CONSTRAINT `FinanceRecurring_toAccountId_fkey` FOREIGN KEY (`toAccountId`) REFERENCES `FinanceAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinanceRecurring` ADD CONSTRAINT `FinanceRecurring_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `FinanceCategory`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinanceRecurringOccurrence` ADD CONSTRAINT `FinanceRecurringOccurrence_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinanceRecurringOccurrence` ADD CONSTRAINT `FinanceRecurringOccurrence_recurringId_fkey` FOREIGN KEY (`recurringId`) REFERENCES `FinanceRecurring`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinanceRecurringOccurrence` ADD CONSTRAINT `FinanceRecurringOccurrence_transactionId_fkey` FOREIGN KEY (`transactionId`) REFERENCES `FinanceTransaction`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinancePaymentPlan` ADD CONSTRAINT `FinancePaymentPlan_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinancePaymentPlan` ADD CONSTRAINT `FinancePaymentPlan_creditId_fkey` FOREIGN KEY (`creditId`) REFERENCES `Credit`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinancePaymentPlan` ADD CONSTRAINT `FinancePaymentPlan_cardAccountId_fkey` FOREIGN KEY (`cardAccountId`) REFERENCES `FinanceAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinancePaymentPlan` ADD CONSTRAINT `FinancePaymentPlan_fromAccountId_fkey` FOREIGN KEY (`fromAccountId`) REFERENCES `FinanceAccount`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinancePaymentPlanStep` ADD CONSTRAINT `FinancePaymentPlanStep_planId_fkey` FOREIGN KEY (`planId`) REFERENCES `FinancePaymentPlan`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
```

## Si hay que volver atrás

**Lo recomendado:** desplegar la versión anterior de la API con `PRISMA_DB_PUSH=false` (lo lee
`api/docker-entrypoint.sh`). La versión de la fase 2 no lee las tablas nuevas ni las columnas nuevas, así que sigue
funcionando. Esto es lo que vería:

- Lo confirmado de los fijos y las compras anotadas en las tarjetas son movimientos normales: se ven y cuentan igual.
- Los datos de las tarjetas, los extractos, las compras, los fijos, los planes y las tasas no se ven, pero no se
  pierden: vuelven al regresar a la fase 3.
- **Una transferencia entre monedas distintas** sumaría en la cuenta destino lo que salió, en la moneda de origen
  (la versión anterior no conoce `toAmount`). Si hay cuentas en dólares o euros, sus saldos se verían mal hasta volver
  a la fase 3. Las cuentas en pesos no cambian.
- Las cuentas en otra moneda se sumarían al total sin convertir, como en la fase 2.

Las imágenes de la fase 2 quedaron en el servidor con nombre (`habitfer-api:2e65759` y `habitfer-web:2e65759`),
así que no hay que reconstruir. En `~/apps/HabitFer`:

1. Respaldar `api/.env.prod` (una copia con la fecha en el nombre) y agregarle a `api/.env.prod` la línea
   `PRISMA_DB_PUSH=false`.
2. Volver a apuntar las imágenes: `docker tag habitfer-api:2e65759 habitfer-api:latest` y
   `docker tag habitfer-web:2e65759 habitfer-web:latest`.
3. Encenderlas: `docker compose -f docker-compose.prod.yml up -d --no-deps api web`.

Al regresar a la fase 3, quitar `PRISMA_DB_PUSH=false` y construir de nuevo.

No despliegues la versión anterior con `PRISMA_DB_PUSH=true`: `db push` querría borrar las tablas y columnas nuevas,
se negaría (no lleva `--accept-data-loss`) y la API no arrancaría. Nunca se debe usar `--accept-data-loss` en
producción.

**Solo si de verdad hay que quitar el esquema** se perderían los datos de las tarjetas, los extractos, las compras,
los fijos, los planes y las tasas, y las transferencias entre monedas perderían lo que llegó. Primero, un respaldo
completo (`mysqldump`); después, este SQL. No se ejecuta automáticamente. El enum de `FinanceAudit` se deja como
está: quitarle valores fallaría si ya hay filas con ellos, y la versión anterior no lo lee.

```sql
ALTER TABLE `FinancePaymentPlanStep` DROP FOREIGN KEY `FinancePaymentPlanStep_planId_fkey`;
ALTER TABLE `FinancePaymentPlan` DROP FOREIGN KEY `FinancePaymentPlan_userId_fkey`;
ALTER TABLE `FinancePaymentPlan` DROP FOREIGN KEY `FinancePaymentPlan_creditId_fkey`;
ALTER TABLE `FinancePaymentPlan` DROP FOREIGN KEY `FinancePaymentPlan_cardAccountId_fkey`;
ALTER TABLE `FinancePaymentPlan` DROP FOREIGN KEY `FinancePaymentPlan_fromAccountId_fkey`;
ALTER TABLE `FinanceRecurringOccurrence` DROP FOREIGN KEY `FinanceRecurringOccurrence_userId_fkey`;
ALTER TABLE `FinanceRecurringOccurrence` DROP FOREIGN KEY `FinanceRecurringOccurrence_recurringId_fkey`;
ALTER TABLE `FinanceRecurringOccurrence` DROP FOREIGN KEY `FinanceRecurringOccurrence_transactionId_fkey`;
ALTER TABLE `FinanceRecurring` DROP FOREIGN KEY `FinanceRecurring_userId_fkey`;
ALTER TABLE `FinanceRecurring` DROP FOREIGN KEY `FinanceRecurring_accountId_fkey`;
ALTER TABLE `FinanceRecurring` DROP FOREIGN KEY `FinanceRecurring_toAccountId_fkey`;
ALTER TABLE `FinanceRecurring` DROP FOREIGN KEY `FinanceRecurring_categoryId_fkey`;
ALTER TABLE `FinanceFxRate` DROP FOREIGN KEY `FinanceFxRate_userId_fkey`;
ALTER TABLE `CreditCardPurchase` DROP FOREIGN KEY `CreditCardPurchase_userId_fkey`;
ALTER TABLE `CreditCardPurchase` DROP FOREIGN KEY `CreditCardPurchase_accountId_fkey`;
ALTER TABLE `CreditCardPurchase` DROP FOREIGN KEY `CreditCardPurchase_transactionId_fkey`;
ALTER TABLE `CreditCardStatement` DROP FOREIGN KEY `CreditCardStatement_userId_fkey`;
ALTER TABLE `CreditCardStatement` DROP FOREIGN KEY `CreditCardStatement_accountId_fkey`;
ALTER TABLE `CreditCardProfile` DROP FOREIGN KEY `CreditCardProfile_userId_fkey`;
ALTER TABLE `CreditCardProfile` DROP FOREIGN KEY `CreditCardProfile_accountId_fkey`;
ALTER TABLE `CreditCardProfile` DROP FOREIGN KEY `CreditCardProfile_payFromAccountId_fkey`;
DROP TABLE `FinancePaymentPlanStep`;
DROP TABLE `FinancePaymentPlan`;
DROP TABLE `FinanceRecurringOccurrence`;
DROP TABLE `FinanceRecurring`;
DROP TABLE `FinanceFxRate`;
DROP TABLE `CreditCardPurchase`;
DROP TABLE `CreditCardStatement`;
DROP TABLE `CreditCardProfile`;
ALTER TABLE `FinanceTransaction` DROP COLUMN `toAmount`, DROP COLUMN `fxRate`;
```
