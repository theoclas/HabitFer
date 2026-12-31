# FerFinance: base de datos de las deudas sin fecha fija y la cuenta por defecto

Solo agrega columnas y un valor al final de un enum. No borra nada ni toca ningún registro.

| Tabla | Columna | Para qué |
|---|---|---|
| `Credit` | `mode` (valor nuevo `OPEN`) | Una deuda sin fecha fija |
| `Credit` | `openBase` | Lo que se debía al empezar, o al último cambio |
| `Credit` | `openSince` | Desde cuándo cuentan los abonos |
| `Credit` | `reminderEvery`, `reminderFrom` | Cada cuánto recordar el abono y desde qué día |
| `FinanceAccount` | `defaultSince` | La cuenta con que abre FerFinance |

## Diff en seco

```sql
ALTER TABLE `FinanceAccount` ADD COLUMN `defaultSince` DATETIME(3) NULL;
ALTER TABLE `Credit` ADD COLUMN `openBase` DECIMAL(14, 2) NULL,
    ADD COLUMN `openSince` DATETIME(3) NULL,
    ADD COLUMN `reminderEvery` ENUM('WEEKLY', 'SEMIMONTHLY', 'MONTHLY', 'BIMONTHLY', 'QUARTERLY') NULL,
    ADD COLUMN `reminderFrom` DATE NULL,
    MODIFY `mode` ENUM('SIMPLE', 'FINANCIAL', 'OPEN') NOT NULL DEFAULT 'SIMPLE';
```

El `MODIFY` solo agrega `OPEN` al final: los créditos que hay conservan su tipo.

## Volver atrás

Con `PRISMA_DB_PUSH=false` y las imágenes anteriores, como en las otras fases. **Ojo:** la versión de antes no sabe leer un
crédito `OPEN`. Si ya hay alguno, primero hay que devolverlo a sus cuotas o arreglar hacia adelante.
