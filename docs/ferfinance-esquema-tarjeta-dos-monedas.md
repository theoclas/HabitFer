# FerFinance: base de datos de la tarjeta en pesos y en dólares

Solo agrega una columna, su índice y su llave. No borra nada ni toca ningún registro.

| Tabla | Columna | Para qué |
|---|---|---|
| `FinanceAccount` | `partOfId` | El saldo en otra moneda apunta a su tarjeta. Vacío = una cuenta por sí sola |

## Diff en seco

```sql
ALTER TABLE `FinanceAccount` ADD COLUMN `partOfId` VARCHAR(191) NULL;
CREATE INDEX `FinanceAccount_partOfId_idx` ON `FinanceAccount`(`partOfId`);
ALTER TABLE `FinanceAccount` ADD CONSTRAINT `FinanceAccount_partOfId_fkey`
    FOREIGN KEY (`partOfId`) REFERENCES `FinanceAccount`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
```

## Volver atrás

Con `PRISMA_DB_PUSH=false` y las imágenes anteriores. La versión de antes no conoce `partOfId`: muestra el saldo en dólares
como otra tarjeta, con sus movimientos completos y sin perder nada.
