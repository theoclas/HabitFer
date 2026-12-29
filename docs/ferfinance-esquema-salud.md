# FerFinance: base de datos de la salud financiera (fase 5 de la auditoría)

Solo agrega columnas. No borra, no cambia tipos y no toca ningún registro.

| Tabla | Columna | Para qué |
|---|---|---|
| `FinanceTransaction` | `extraordinary` (sí, no o vacío) | Si un ingreso es extraordinario. Vacío: la regla automática |
| `FinanceRecurring` | `extraordinary` (sí, no o vacío) | Lo mismo, en un fijo |
| `FinancePlanningSettings` | `effortAlertPct` (50) | Desde qué porcentaje avisan los pagos planeados |
| `FinancePlanningSettings` | `minFreePct` (10) | El dinero libre mínimo, en porcentaje del ingreso |
| `FinancePlanningSettings` | `minCoverageMonths` (3) | Los meses que debe cubrir el dinero líquido |

## Diff en seco

```sql
ALTER TABLE `FinancePlanningSettings` ADD COLUMN `effortAlertPct` DECIMAL(5, 2) NOT NULL DEFAULT 50,
    ADD COLUMN `minCoverageMonths` DECIMAL(4, 1) NOT NULL DEFAULT 3,
    ADD COLUMN `minFreePct` DECIMAL(5, 2) NOT NULL DEFAULT 10;
ALTER TABLE `FinanceRecurring` ADD COLUMN `extraordinary` BOOLEAN NULL;
ALTER TABLE `FinanceTransaction` ADD COLUMN `extraordinary` BOOLEAN NULL;
```

## La regla automática

- **En un movimiento:** es extraordinario si su categoría es prima, cesantías, reembolsos o regalos recibidos.
- **En un fijo:** si llega una sola vez, cada año, o su categoría es prima o cesantías.
- Lo que marque la persona manda, menos en lo que llega una sola vez: eso siempre es extraordinario.

## Volver atrás

La versión de antes no conoce estas columnas y funciona con ellas puestas. Basta con volver a las imágenes anteriores con
`PRISMA_DB_PUSH=false`, como en las otras fases. No hace falta quitarlas.
