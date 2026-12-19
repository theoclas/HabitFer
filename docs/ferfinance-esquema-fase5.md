# FerFinance fase 5 — cambios de la base de datos

Este cambio **solo agrega**: dos tablas nuevas, siete columnas con valor por defecto (o vacías) en
`FinancePlanningSettings` y sus llaves foráneas. No borra tablas, columnas ni registros, y no cambia el tipo de ninguna
columna.

## Qué se agrega

- **Columnas nuevas de `FinancePlanningSettings`**, para los avisos que salen de la app:
  - `alertsPush`, `alertsEmail` y `alertsWhatsapp`: cada vía se enciende a propósito. Por defecto, ninguna.
  - `alertsDetail`: los mensajes de afuera llevan cifras y nombres. Por defecto no: solo dicen «Tienes N avisos
    nuevos en FerFinance».
  - `alertsDaysBefore`: con cuántos días de anticipación avisar que algo vence. Por defecto 5, de 1 a 30.
  - `alertsTime`: la hora del resumen del día (`HH:mm`, hora de Colombia). Por defecto `08:00`.
  - `alertsSentOn`: el último día en que se revisó el resumen. Sirve para no enviar dos veces el mismo día.
- **`FinanceAlertState`** (nueva): lo que la persona hizo con un aviso. Hay una fila por persona y por clave del aviso
  (`due:<crédito>:<fecha>`, `card:<cuenta>`…).
  - `dismissedPrint` y `dismissedAt`: el aviso está oculto. Si el aviso cambia, su huella es otra y vuelve a salir.
  - `notifiedPrint` y `notifiedAt`: el aviso ya salió por fuera. No se repite mientras siga igual.
- **`FinancePurchase`** (nueva): las compras que se están pensando («¿Puedo permitirme esta compra?»), hasta 30 por
  persona. Guarda el nombre y lo que se escribió, en JSON:
  - el precio, la cuota inicial, la tasa y el plazo;
  - los costos de tenerla y lo que deja de gastar.

  El resultado no se guarda: se calcula cada vez con los datos de hoy.

Las cuentas, movimientos, créditos, cuotas, pagos, tarjetas, fijos, planes, escenarios y metas que ya existen no
cambian. Las filas de `FinancePlanningSettings` que ya existen toman los valores por defecto: los avisos de afuera
quedan apagados.

## Reglas que el esquema sostiene

- **Una compra pensada nunca mueve plata.** Guardarla, abrirla o borrarla no crea movimientos ni toca créditos,
  cuotas, tarjetas o planes.
- **Ocultar un aviso no borra nada.** Solo guarda su huella. Si el asunto cambia (otra fecha, otro valor), el aviso
  vuelve.
- **Nada sale de la app sin permiso.** Las tres vías empiezan apagadas. Con «con detalle» apagado, los mensajes no
  llevan cifras ni nombres.
- **Un resumen al día como máximo.** `alertsSentOn` se marca antes de enviar. Si el envío falla, no se reintenta ese
  día, así un error nunca manda dos veces.
- **Borrar a una persona** borra sus avisos y sus compras (`CASCADE`), como el resto de sus finanzas.

## Diff en seco (contra el esquema de la fase 4, `e1a41e4`)

Generado con `prisma migrate diff --from-schema-datamodel <esquema de la fase 4> --to-schema-datamodel prisma/schema.prisma --script`.
Solo trae `ALTER TABLE … ADD COLUMN`, `CREATE TABLE` y `ADD CONSTRAINT … FOREIGN KEY`. No trae `DROP` ni `MODIFY`.
Al desplegar hay que sacar el mismo diff contra la base de producción y compararlo con este:

```sql
-- AlterTable
ALTER TABLE `FinancePlanningSettings` ADD COLUMN `alertsDaysBefore` INTEGER NOT NULL DEFAULT 5,
    ADD COLUMN `alertsDetail` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `alertsEmail` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `alertsPush` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `alertsSentOn` DATE NULL,
    ADD COLUMN `alertsTime` VARCHAR(5) NOT NULL DEFAULT '08:00',
    ADD COLUMN `alertsWhatsapp` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `FinanceAlertState` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `key` VARCHAR(160) NOT NULL,
    `dismissedPrint` VARCHAR(16) NULL,
    `dismissedAt` DATETIME(3) NULL,
    `notifiedPrint` VARCHAR(16) NULL,
    `notifiedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `FinanceAlertState_userId_key_key`(`userId`, `key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FinancePurchase` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `inputs` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `FinancePurchase_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `FinanceAlertState` ADD CONSTRAINT `FinanceAlertState_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FinancePurchase` ADD CONSTRAINT `FinancePurchase_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
```

## Si hay que volver atrás

**Lo recomendado:** desplegar la versión anterior de la API con `PRISMA_DB_PUSH=false` (lo lee
`api/docker-entrypoint.sh`). La versión de la fase 4 no lee las tablas ni las columnas nuevas, así que sigue
funcionando igual.

- Los avisos ocultos y las compras guardadas no se ven, pero no se pierden: vuelven al regresar a la fase 5.
- Las columnas nuevas tienen valor por defecto, así que la versión anterior guarda los ajustes de planear sin
  problema.
- Un respaldo de la versión 7 no se puede importar en la fase 4, que acepta hasta la versión 6.

Antes de construir la fase 5, las imágenes que corren se dejan con el nombre de su commit (`habitfer-api:<commit>` y
`habitfer-web:<commit>`), como en las fases anteriores. Así no hay que reconstruir para volver. En `~/apps/HabitFer`:

1. Respaldar `api/.env.prod` (una copia con la fecha en el nombre) y agregarle a `api/.env.prod` la línea
   `PRISMA_DB_PUSH=false`.
2. Volver a apuntar las imágenes: `docker tag habitfer-api:<commit> habitfer-api:latest` y
   `docker tag habitfer-web:<commit> habitfer-web:latest`.
3. Encenderlas: `docker compose -f docker-compose.prod.yml up -d --no-deps api web`.

Al regresar a la fase 5, quitar `PRISMA_DB_PUSH=false` y construir de nuevo.

No despliegues la versión anterior con `PRISMA_DB_PUSH=true`: `db push` querría borrar las tablas y las columnas
nuevas, se negaría (no lleva `--accept-data-loss`) y la API no arrancaría. Nunca se debe usar `--accept-data-loss`
en producción.

**Solo si de verdad hay que quitar el esquema**, se perderían:

- los avisos ocultos;
- las compras guardadas;
- los ajustes de los avisos.

Primero, un respaldo completo (`mysqldump`); después, este SQL. No se ejecuta automáticamente.

```sql
ALTER TABLE `FinancePurchase` DROP FOREIGN KEY `FinancePurchase_userId_fkey`;
ALTER TABLE `FinanceAlertState` DROP FOREIGN KEY `FinanceAlertState_userId_fkey`;
DROP TABLE `FinancePurchase`;
DROP TABLE `FinanceAlertState`;
ALTER TABLE `FinancePlanningSettings`
    DROP COLUMN `alertsPush`,
    DROP COLUMN `alertsEmail`,
    DROP COLUMN `alertsWhatsapp`,
    DROP COLUMN `alertsDetail`,
    DROP COLUMN `alertsDaysBefore`,
    DROP COLUMN `alertsTime`,
    DROP COLUMN `alertsSentOn`;
```
