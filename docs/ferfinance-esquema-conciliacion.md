# FerFinance, conciliar con el banco — cambios de la base de datos

Es la fase 2 de la auditoría de créditos. Este cambio **solo agrega**: dos tablas nuevas, ocho columnas que pueden ir
vacías en `CreditTerms` y sus llaves foráneas. No borra tablas, columnas ni registros, y no cambia el tipo de ninguna
columna.

## Qué se agrega

- **`CreditReconciliation`** (nueva): el historial. Guarda lo que decía el extracto, la comparación como se vio ese día y
  la nota. No se edita.
- **`CreditAdjustment`** (nueva): las correcciones aplicadas y las deshechas. Guarda de qué condiciones a cuáles, el antes y
  el después, y lo que hace falta para deshacer. Nunca se borra.
- **Columnas nuevas de `CreditTerms`.** Solo las llena una corrección; en las condiciones que ya existen quedan vacías:
  - `balanceDate`: la fecha del extracto;
  - `accruedSince`: desde qué día corren los intereses causados;
  - `arrears`: las cuotas de antes que siguen sin pagar;
  - `firstInstallment`: la próxima cuota, si el banco cobra otra solo esa vez;
  - `principalPart`: el abono fijo a capital de una cuota decreciente;
  - `referencePrincipal`: el capital del que salen el avance y los cargos en porcentaje;
  - `dueDay`: el día de pago (29 a 31), cuando la próxima cuota cae en un mes más corto;
  - `undoneAt`: cuándo se deshizo.

Los créditos, cuotas, pagos, cuentas y movimientos que ya existen no cambian.

## Reglas que el esquema sostiene

- **Guardar dos veces lo mismo deja una sola conciliación:** la clave es única por persona
  (`userId` + `idempotencyKey`).
- **Una conciliación tiene como máximo una corrección** (`reconciliationId` es único).
- **Una corrección no borra nada:** es una versión nueva de las condiciones. Las cuotas de antes quedan como reemplazadas y,
  al deshacer, vuelven.
- **Borrar a una persona o un crédito** borra sus conciliaciones y correcciones (`CASCADE`), como el resto. Un crédito con
  pagos no se puede borrar.

## Diff en seco (contra el esquema de la fase 1, `82c5f16`)

Generado con `prisma migrate diff --from-schema-datamodel <esquema de la fase 1> --to-schema-datamodel prisma/schema.prisma --script`.
Solo trae `ALTER TABLE … ADD COLUMN`, `CREATE TABLE` y `ADD CONSTRAINT … FOREIGN KEY`. No trae `DROP` ni `MODIFY`.
Al desplegar se compara con el diff contra la base de producción: tienen que ser iguales.

```sql
-- AlterTable
ALTER TABLE `CreditTerms` ADD COLUMN `accruedSince` DATE NULL,
    ADD COLUMN `arrears` JSON NULL,
    ADD COLUMN `balanceDate` DATE NULL,
    ADD COLUMN `dueDay` INTEGER NULL,
    ADD COLUMN `firstInstallment` DECIMAL(14, 2) NULL,
    ADD COLUMN `principalPart` DECIMAL(14, 2) NULL,
    ADD COLUMN `referencePrincipal` DECIMAL(14, 2) NULL,
    ADD COLUMN `undoneAt` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `CreditReconciliation` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `creditId` VARCHAR(191) NOT NULL,
    `termsId` VARCHAR(191) NULL,
    `statementDate` DATE NOT NULL,
    `bankPrincipal` DECIMAL(14, 2) NULL,
    `bankInterest` DECIMAL(14, 2) NULL,
    `bankLateInterest` DECIMAL(14, 2) NULL,
    `bankInsurance` DECIMAL(14, 2) NULL,
    `bankFees` DECIMAL(14, 2) NULL,
    `bankTotal` DECIMAL(14, 2) NULL,
    `bankNextPayment` DECIMAL(14, 2) NULL,
    `bankNextDueDate` DATE NULL,
    `status` ENUM('MATCH', 'EXPECTED', 'DIFFERENT') NOT NULL,
    `result` JSON NOT NULL,
    `note` VARCHAR(300) NULL,
    `idempotencyKey` VARCHAR(64) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CreditReconciliation_creditId_statementDate_idx`(`creditId`, `statementDate`),
    INDEX `CreditReconciliation_termsId_idx`(`termsId`),
    UNIQUE INDEX `CreditReconciliation_userId_idempotencyKey_key`(`userId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CreditAdjustment` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `creditId` VARCHAR(191) NOT NULL,
    `reconciliationId` VARCHAR(191) NULL,
    `fromTermsId` VARCHAR(191) NULL,
    `toTermsId` VARCHAR(191) NULL,
    `status` ENUM('APPLIED', 'UNDONE') NOT NULL DEFAULT 'APPLIED',
    `options` JSON NULL,
    `summary` JSON NOT NULL,
    `snapshot` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `undoneAt` DATETIME(3) NULL,
    `undoReason` VARCHAR(300) NULL,

    UNIQUE INDEX `CreditAdjustment_reconciliationId_key`(`reconciliationId`),
    INDEX `CreditAdjustment_creditId_createdAt_idx`(`creditId`, `createdAt`),
    INDEX `CreditAdjustment_userId_idx`(`userId`),
    INDEX `CreditAdjustment_fromTermsId_idx`(`fromTermsId`),
    INDEX `CreditAdjustment_toTermsId_idx`(`toTermsId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CreditReconciliation` ADD CONSTRAINT `CreditReconciliation_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditReconciliation` ADD CONSTRAINT `CreditReconciliation_creditId_fkey` FOREIGN KEY (`creditId`) REFERENCES `Credit`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditReconciliation` ADD CONSTRAINT `CreditReconciliation_termsId_fkey` FOREIGN KEY (`termsId`) REFERENCES `CreditTerms`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditAdjustment` ADD CONSTRAINT `CreditAdjustment_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditAdjustment` ADD CONSTRAINT `CreditAdjustment_creditId_fkey` FOREIGN KEY (`creditId`) REFERENCES `Credit`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditAdjustment` ADD CONSTRAINT `CreditAdjustment_reconciliationId_fkey` FOREIGN KEY (`reconciliationId`) REFERENCES `CreditReconciliation`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditAdjustment` ADD CONSTRAINT `CreditAdjustment_fromTermsId_fkey` FOREIGN KEY (`fromTermsId`) REFERENCES `CreditTerms`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditAdjustment` ADD CONSTRAINT `CreditAdjustment_toTermsId_fkey` FOREIGN KEY (`toTermsId`) REFERENCES `CreditTerms`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
```

## Si hay que volver atrás

**Antes de volver, deshacer las correcciones aplicadas.** La versión anterior no lee las columnas nuevas, así que un
crédito corregido podría mostrar otros intereses causados u otra tabla al recalcularse. Deshecha la corrección, el crédito
queda como antes; sus cuotas de la corrección se verían en la lista de reemplazadas.

**Lo recomendado:** desplegar la versión anterior de la API con `PRISMA_DB_PUSH=false` (lo lee
`api/docker-entrypoint.sh`).

- Las conciliaciones no se ven, pero no se pierden: vuelven al regresar a esta versión.
- Un respaldo de la versión 8 no se puede importar en la anterior, que acepta hasta la versión 7.

Al desplegar, las imágenes de la fase 1 se guardan con nombre (`habitfer-api:82c5f16` y `habitfer-web:82c5f16`), así que
no hay que reconstruir. En `~/apps/HabitFer`:

1. Respaldar `api/.env.prod` (una copia con la fecha en el nombre) y agregarle a `api/.env.prod` la línea
   `PRISMA_DB_PUSH=false`.
2. Volver a apuntar las imágenes: `docker tag habitfer-api:82c5f16 habitfer-api:latest` y
   `docker tag habitfer-web:82c5f16 habitfer-web:latest`.
3. Encenderlas: `docker compose -f docker-compose.prod.yml up -d --no-deps api web`.

Al regresar a esta versión, quitar `PRISMA_DB_PUSH=false` y construir de nuevo.

No despliegues la versión anterior con `PRISMA_DB_PUSH=true`: `db push` querría borrar las tablas y las columnas nuevas,
se negaría (no lleva `--accept-data-loss`) y la API no arrancaría. Nunca se debe usar `--accept-data-loss` en
producción.

**Solo si de verdad hay que quitar el esquema**, se perderían el historial de conciliaciones y la forma de deshacer las
correcciones. Primero, un respaldo completo (`mysqldump`); después, este SQL. No se ejecuta automáticamente.

```sql
DROP TABLE `CreditAdjustment`;
DROP TABLE `CreditReconciliation`;
ALTER TABLE `CreditTerms`
    DROP COLUMN `accruedSince`,
    DROP COLUMN `arrears`,
    DROP COLUMN `balanceDate`,
    DROP COLUMN `dueDay`,
    DROP COLUMN `firstInstallment`,
    DROP COLUMN `principalPart`,
    DROP COLUMN `referencePrincipal`,
    DROP COLUMN `undoneAt`;
```
