# FerFinance fase 4 — cambios de la base de datos

Este cambio **solo agrega**: tres tablas nuevas, una columna con valor por defecto en `FinanceRecurring` y sus llaves
foráneas. No borra tablas, columnas ni registros, y no cambia el tipo de ninguna columna.

## Qué se agrega

- `FinancePlanningSettings` (nueva): los ajustes de planear de cada persona, uno por persona.
  - Los rangos de la carga financiera (bajo, moderado y elevado; por defecto 20 %, 30 % y 40 %), desde qué uso del
    cupo avisa una tarjeta (80 %) y el límite de la capacidad de endeudamiento (35 %).
  - Lo que FerFinance no puede saber solo y la persona escribe si quiere: gastos variables, gastos esenciales,
    responsabilidades familiares, ahorro mínimo y reserva de seguridad de cada mes. Vacíos, FerFinance los estima y
    lo dice.
  - La estrategia de pagos elegida (método, orden propio, pesos de la combinada y plata adicional), en JSON.
- `FinanceScenario` (nueva): los escenarios del simulador con su nombre, una nota, el horizonte y los cambios
  (abonos, pagos mensuales, liquidar, cambio de tasa, refinanciar, una deuda nueva, ingresos y gastos), en JSON.
- `FinanceGoal` (nueva): las metas.
  - Nombre, tipo (ahorro, fondo de emergencia, compra, salir de deudas, bajar la carga u otra), valor, lo ahorrado,
    con qué arrancó, la carga de inicio y la de la meta, fecha, prioridad y aporte mensual.
  - Una cuenta asociada (si se borra la cuenta, la meta se queda sin ella) y si su saldo es lo ahorrado.
  - Las deudas que sigue (salir de deudas), una nota, cuándo se logró y cuándo se archivó.
- `FinanceRecurring.family`: el fijo es una responsabilidad familiar (lo que das a tu familia). Por defecto `false`.

Las cuentas, movimientos, créditos, cuotas, pagos, tarjetas, fijos y planes que ya existen no cambian.

## Reglas que el esquema sostiene

- **Simular nunca mueve plata.** Un escenario solo guarda cambios para proyectar: guardarlo, abrirlo o borrarlo no
  crea movimientos ni toca créditos, cuotas, tarjetas o planes.
- **Las metas no mueven plata.** Lo ahorrado se escribe o se lee del saldo de la cuenta asociada; aportar a una meta
  es un movimiento normal que la persona anota.
- **Los ajustes solo cambian cálculos.** Los rangos de la carga son referencias para planear, no las políticas de un
  banco.
- **Borrar una cuenta** deja sus metas sin cuenta (`SET NULL`); no las borra.
- **Borrar a una persona** borra sus ajustes, escenarios y metas (`CASCADE`), como el resto de sus finanzas.

## Diff en seco (contra el esquema de la fase 3, `ea76676`)

Generado con `prisma migrate diff --from-schema-datamodel <esquema de la fase 3> --to-schema-datamodel prisma/schema.prisma --script`.
Solo trae `CREATE TABLE`, `ALTER TABLE … ADD COLUMN` y `ADD CONSTRAINT … FOREIGN KEY`. Contra la base de producción
(19 dic 2026, antes de encender) salió exactamente el mismo diff, byte a byte:

```sql
-- AlterTable
ALTER TABLE `FinanceRecurring` ADD COLUMN `family` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `FinancePlanningSettings` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `loadLow` DECIMAL(5, 2) NOT NULL DEFAULT 20,
    `loadModerate` DECIMAL(5, 2) NOT NULL DEFAULT 30,
    `loadHigh` DECIMAL(5, 2) NOT NULL DEFAULT 40,
    `cardAlertPct` DECIMAL(5, 2) NOT NULL DEFAULT 80,
    `capacityLimitPct` DECIMAL(5, 2) NOT NULL DEFAULT 35,
    `variableMonthly` DECIMAL(14, 2) NULL,
    `essentialMonthly` DECIMAL(14, 2) NULL,
    `familyMonthly` DECIMAL(14, 2) NULL,
    `minSavingsMonthly` DECIMAL(14, 2) NULL,
    `reserveMonthly` DECIMAL(14, 2) NULL,
    `strategy` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `FinancePlanningSettings_userId_key`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FinanceScenario` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `note` VARCHAR(300) NULL,
    `horizonMonths` INTEGER NOT NULL DEFAULT 12,
    `changes` JSON NOT NULL,
    `strategy` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `FinanceScenario_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FinanceGoal` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `kind` ENUM('SAVINGS', 'EMERGENCY_FUND', 'PURCHASE', 'DEBT_PAYOFF', 'DEBT_LOAD', 'OTHER') NOT NULL,
    `targetAmount` DECIMAL(14, 2) NULL,
    `savedAmount` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `startAmount` DECIMAL(14, 2) NULL,
    `startPct` DECIMAL(5, 2) NULL,
    `targetPct` DECIMAL(5, 2) NULL,
    `targetDate` DATE NULL,
    `priority` INTEGER NOT NULL DEFAULT 3,
    `monthlyContribution` DECIMAL(14, 2) NULL,
    `accountId` VARCHAR(191) NULL,
    `useAccountBalance` BOOLEAN NOT NULL DEFAULT false,
    `debtKeys` JSON NULL,
    `note` VARCHAR(300) NULL,
    `achievedAt` DATETIME(3) NULL,
    `archivedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `FinanceGoal_userId_idx`(`userId`),
    INDEX `FinanceGoal_accountId_idx`(`accountId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `FinancePlanningSettings` ADD CONSTRAINT `FinancePlanningSettings_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinanceScenario` ADD CONSTRAINT `FinanceScenario_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinanceGoal` ADD CONSTRAINT `FinanceGoal_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinanceGoal` ADD CONSTRAINT `FinanceGoal_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `FinanceAccount`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
```

## Si hay que volver atrás

**Lo recomendado:** desplegar la versión anterior de la API con `PRISMA_DB_PUSH=false` (lo lee
`api/docker-entrypoint.sh`). La versión de la fase 3 no lee las tablas nuevas ni la columna nueva, así que sigue
funcionando igual. Los ajustes, escenarios y metas no se ven, pero no se pierden: vuelven al regresar a la fase 4. La
columna `family` tiene valor por defecto, así que la versión anterior crea fijos sin problema.

Las imágenes de la fase 3 quedaron en el servidor con nombre (`habitfer-api:ea76676` y `habitfer-web:ea76676`),
así que no hay que reconstruir. En `~/apps/HabitFer`:

1. Respaldar `api/.env.prod` (una copia con la fecha en el nombre) y agregarle a `api/.env.prod` la línea
   `PRISMA_DB_PUSH=false`.
2. Volver a apuntar las imágenes: `docker tag habitfer-api:ea76676 habitfer-api:latest` y
   `docker tag habitfer-web:ea76676 habitfer-web:latest`.
3. Encenderlas: `docker compose -f docker-compose.prod.yml up -d --no-deps api web`.

Al regresar a la fase 4, quitar `PRISMA_DB_PUSH=false` y construir de nuevo.

No despliegues la versión anterior con `PRISMA_DB_PUSH=true`: `db push` querría borrar las tablas y la columna
nuevas, se negaría (no lleva `--accept-data-loss`) y la API no arrancaría. Nunca se debe usar `--accept-data-loss`
en producción.

**Solo si de verdad hay que quitar el esquema** se perderían los ajustes, los escenarios, las metas y la marca de
responsabilidad familiar de los fijos. Primero, un respaldo completo (`mysqldump`); después, este SQL. No se ejecuta
automáticamente.

```sql
ALTER TABLE `FinanceGoal` DROP FOREIGN KEY `FinanceGoal_accountId_fkey`;
ALTER TABLE `FinanceGoal` DROP FOREIGN KEY `FinanceGoal_userId_fkey`;
ALTER TABLE `FinanceScenario` DROP FOREIGN KEY `FinanceScenario_userId_fkey`;
ALTER TABLE `FinancePlanningSettings` DROP FOREIGN KEY `FinancePlanningSettings_userId_fkey`;
DROP TABLE `FinanceGoal`;
DROP TABLE `FinanceScenario`;
DROP TABLE `FinancePlanningSettings`;
ALTER TABLE `FinanceRecurring` DROP COLUMN `family`;
```
