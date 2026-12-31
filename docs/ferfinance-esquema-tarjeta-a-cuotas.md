# FerFinance: base de datos de los abonos en una tarjeta a cuotas

Solo agrega una columna que puede quedar vacía. No borra nada ni toca ningún registro.

| Tabla | Columna | Para qué |
|---|---|---|
| `CreditCardProfile` | `extraEffect` | Qué hace el banco con lo que pagas de más: `REDUCE_TERM` (terminas antes) o `REDUCE_INSTALLMENT` (baja la cuota). Vacío = no se sabe |

## Diff en seco

```sql
ALTER TABLE `CreditCardProfile` ADD COLUMN `extraEffect` ENUM('REDUCE_TERM', 'REDUCE_INSTALLMENT') NULL;
```

## Volver atrás

Con `PRISMA_DB_PUSH=false` y las imágenes anteriores. La versión de antes no conoce la columna y no la usa.
