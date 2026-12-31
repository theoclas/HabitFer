# FerFinance: base de datos de «cada cierto número de días»

Solo agrega un valor al final de una lista. No borra nada ni toca ningún registro.

| Tabla | Columna | Cambio |
|---|---|---|
| `FinanceRecurring` | `frequency` | Un valor nuevo, `DAYS`: se repite cada `intervalCount` días, contados desde `startDate` |

## Diff en seco

```sql
ALTER TABLE `FinanceRecurring` MODIFY `frequency` ENUM('ONCE', 'WEEKLY', 'BIWEEKLY', 'SEMIMONTHLY', 'MONTHLY', 'YEARLY', 'DAYS') NOT NULL;
```

## Volver atrás

Con `PRISMA_DB_PUSH=false` y las imágenes anteriores. La versión de antes no sabe leer `DAYS`: primero hay que pasar esos
fijos a otra frecuencia (por ejemplo, cada mes).
