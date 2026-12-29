# FerFinance, créditos en dólares — cambios de la base de datos

Es la fase 4 de la auditoría de créditos. Este cambio **solo agrega**: diez columnas en tres tablas. No crea ni borra
tablas, no borra columnas ni registros, y no cambia el tipo de ninguna columna.

## Qué se agrega

- **`Credit`:**
  - `currencySet` (`false` por defecto): la moneda se escogió para el crédito. En `false`, el crédito sigue en la moneda
    de su cuenta, como siempre: los que ya existen no cambian.
  - `fxBaseRate` y `fxBaseDate` (pueden ir vacías): a cuántos pesos se anotó cada dólar o euro de la deuda, y de qué día es
    esa tasa. Desde ella se mide la diferencia en cambio.
  - `replacesCreditId` (puede ir vacía): el crédito que este reemplazó al pasarlo a otra moneda.
- **`CreditPayment`:** `accountAmount` (lo que salió de la cuenta, en la moneda de la cuenta), `fxRate` y `fxRateDate` (la tasa
  del pago y su fecha).
- **`CreditInstallment`:** `paidAccountAmount`, `paidFxRate` y `paidFxRateDate`: lo mismo para las cuotas marcadas con «Pagar».

Las columnas vacías quieren decir «la misma moneda»: salió de la cuenta lo mismo que se pagó.

## Diff en seco (contra el esquema de la fase 3, `5877aac`)

No trae `DROP` ni `MODIFY`. Al desplegar se compara con el diff contra la base de producción: tienen que ser iguales.

```sql
-- AlterTable
ALTER TABLE `Credit` ADD COLUMN `currencySet` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `fxBaseDate` DATE NULL,
    ADD COLUMN `fxBaseRate` DECIMAL(14, 4) NULL,
    ADD COLUMN `replacesCreditId` VARCHAR(30) NULL;

-- AlterTable
ALTER TABLE `CreditInstallment` ADD COLUMN `paidAccountAmount` DECIMAL(14, 2) NULL,
    ADD COLUMN `paidFxRate` DECIMAL(14, 4) NULL,
    ADD COLUMN `paidFxRateDate` DATE NULL;

-- AlterTable
ALTER TABLE `CreditPayment` ADD COLUMN `accountAmount` DECIMAL(14, 2) NULL,
    ADD COLUMN `fxRate` DECIMAL(14, 4) NULL,
    ADD COLUMN `fxRateDate` DATE NULL;
```

## Si hay que volver atrás

**Lo recomendado:** desplegar la versión anterior de la API con `PRISMA_DB_PUSH=false` (lo lee `api/docker-entrypoint.sh`),
con las imágenes de la fase 3 (`habitfer-api:5877aac` y `habitfer-web:5877aac`). Los pasos son los mismos de
[`ferfinance-esquema-conciliacion.md`](ferfinance-esquema-conciliacion.md).

- **Si todos los créditos están en la moneda de su cuenta,** la versión anterior muestra lo mismo.
- **Si ya hay un crédito en una moneda distinta a la de su cuenta,** la versión anterior no lee lo que salió de la cuenta:
  restaría 100 pesos por un pago de 100 dólares. Los datos no se dañan y al regresar se ven bien, pero mientras tanto no se
  deben anotar pagos ni hacer cuadres en esas cuentas.
- Un respaldo de la versión 10 no se puede importar en la anterior, que acepta hasta la versión 9.

No despliegues la versión anterior con `PRISMA_DB_PUSH=true`, ni uses `--accept-data-loss` en producción.

**Solo si de verdad hay que quitar el esquema**, se perderían las tasas y lo que salió de cada cuenta. Primero, un respaldo
completo (`mysqldump`); después, este SQL. No se ejecuta automáticamente.

```sql
ALTER TABLE `Credit` DROP COLUMN `currencySet`, DROP COLUMN `fxBaseRate`, DROP COLUMN `fxBaseDate`, DROP COLUMN `replacesCreditId`;
ALTER TABLE `CreditPayment` DROP COLUMN `accountAmount`, DROP COLUMN `fxRate`, DROP COLUMN `fxRateDate`;
ALTER TABLE `CreditInstallment` DROP COLUMN `paidAccountAmount`, DROP COLUMN `paidFxRate`, DROP COLUMN `paidFxRateDate`;
```
