# FerFinance: créditos con intereses — estado de la implementación

FerFinance pasa de registrar créditos como «total dividido en cuotas» a llevar tasas, intereses, seguros, tablas de
amortización y simulaciones. El trabajo va en cinco fases; cada una se muestra terminada y la siguiente arranca solo
con el «arranca» de la persona. Desplegar a producción siempre pide su «sí».

- Motor y fórmulas: [`ferfinance-motor-financiero.md`](ferfinance-motor-financiero.md).
- Cambios de la base de datos, diff en seco y cómo volver atrás: [`ferfinance-esquema-fase1.md`](ferfinance-esquema-fase1.md),
  [`ferfinance-esquema-fase2.md`](ferfinance-esquema-fase2.md), [`ferfinance-esquema-fase3.md`](ferfinance-esquema-fase3.md)
  y [`ferfinance-esquema-fase4.md`](ferfinance-esquema-fase4.md).

## Estado por fase

| Fase | Qué trae | Estado |
|---|---|---|
| 1 | Motor financiero y créditos con intereses | En producción desde el 18 dic 2026 (2c08708) |
| 2 | Pagos de verdad: pagos con reparto, abonos reales, reversar, refinanciar | En producción desde el 19 dic 2026 (2e65759) |
| 3 | Tarjetas, varias monedas, planes de pago y lo recurrente (quincenas) | En producción desde el 19 dic 2026 (ea76676) |
| 4 | Planear: proyección, escenarios, salud financiera, estrategias, objetivos, deslizador de «Tu camino sin deudas» | En producción desde el 19 dic 2026 (db9f065) |
| 5 | Pulir: gráficas, Excel y PDF, alertas, «¿Puedo permitirme esta compra?», rendimiento, informe final | Espera su «arranca» |

## Fase 1: qué se puede hacer

- **Registrar un crédito** con un asistente de tres pasos: tipo de deuda, «Lo que sabes» y Revisar. En el teléfono es
  una hoja desde abajo; en el computador, un panel a la derecha.
  - Modo rápido por defecto: nombre, valor, cuota, número de cuotas, primera fecha, cuenta y tasa opcional.
    FerFinance calcula lo que falte: la cuota, el plazo y la última cuota, el capital o la tasa implícita.
  - «Más detalles» abre lo avanzado: sistema de amortización, periodicidad, convención de días, desembolso, saldo a
    una fecha con intereses causados, seguros y cargos, cronograma del banco y datos generales (entidad, a nombre de
    quién, de quién es la deuda).
  - «Intereses incluidos en el total» o «Sin intereses» guarda el crédito como antes (modo `SIMPLE`).
- **Créditos que ya van por la mitad**: se registran con el saldo de hoy, sin inventar historia ni movimientos.
- **Completar información financiera** de un crédito de antes: qué era su «total», los datos de hoy, una comparación
  antes y después y qué pasa con cada cuota. Las pagadas se quedan como están; las vencidas sin marcar se eligen como
  «La pagué» o «El saldo de hoy ya la incluye».
- **Cambiar condiciones** (por ejemplo, una tasa nueva): crea una versión nueva de las condiciones; la anterior queda
  en el historial.
- **Detalle del crédito** con pestañas Resumen, Amortización, Condiciones y Simular abono.
  - Amortización: tabla en el computador y tarjetas en el teléfono, con filtros por año y estado, búsqueda,
    acumulados y la opción de ver el contrato o el plan de pago.
  - Simular abono: compara reducir plazo con reducir cuota, con los intereses ahorrados, la fecha nueva y una gráfica
    del saldo con «Ver tabla». No guarda nada.
- **Lista de créditos** con indicadores (deuda hoy, capital pendiente, cuotas e intereses del mes, próximo
  vencimiento, activos y terminados), etiquetas («Tasa estimada», «De un familiar», «Compartida 50 %», «Falta
  información») y la tarjeta «Tu camino hacia una vida sin deudas»: deuda actual, la próxima deuda en terminar, la
  plata mensual que se recupera y la fecha sin deudas. Esa fecha dice «Pendiente» y explica qué falta mientras haya
  créditos sin información financiera o tarjetas llevadas como cuentas.
- Un «?» junto a cada término (E.A., M.V., capital, seguros, tasa implícita…) con su explicación.

## Fase 2: qué se puede hacer

- **Registrar pago**, en un crédito con tasa: el botón del detalle, «Pagar» en la primera cuota pendiente o «Pagar» en
  una de sus cuotas del Resumen. Abre una hoja (abajo en el teléfono, a la derecha en el computador) con tres opciones:
  - **Cuota**: paga lo vencido y la cuota del periodo, y sugiere lo que falta de ellas. Si se paga más, lo de más va
    como abono a capital; si se paga menos, la cuota queda pagada en parte. «El banco me cobró exactamente este
    valor por la cuota» acepta la diferencia: lo de más son cargos y lo de menos queda como no cobrado.
  - **Abono**: plata aparte de la cuota. Primero cubre lo vencido; lo demás baja el capital. Se escoge reducir el
    plazo o reducir la cuota, con la comparación de la fase 1 como confirmación: cuota, cuotas que faltan, última
    cuota, intereses que faltan y lo que se ahorra.
  - **Cancelar todo**: calcula lo que hay que pagar ese día y deja el crédito en cero.
  - Antes de guardar se ve el reparto: capital de las cuotas, abono a capital, intereses, seguros y cargos, lo cobrado
    de más, qué cuotas quedan pagadas y cuánto falta de las demás, con los supuestos.
- **Pestaña Pagos**, en el detalle:
  - Por separado: lo de este periodo («Para ponerte al día» si hay vencidas), el pago mínimo del banco, lo que
    planeas pagar, lo pagado este mes y lo abonado a capital.
  - Historial con el reparto de cada pago, «Corregir» (cuenta, nota y fecha si el pago no tuvo abono) y «Reversar»
    (solo el último pago). Las cuotas pagadas a la manera de antes salen aparte.
- **Movimientos**: cada pago es un movimiento con su capital y sus intereses y cargos por separado, y los totales del
  mes dicen cuánto fue a capital y cuánto a intereses y cargos. Tocar un pago abre la pestaña Pagos de su crédito.
- **Cambiar condiciones** pide el motivo (refinanciación, cambio de tasa, corrección de datos u otro) y compara el
  ahorro: cuánto menos (o más) se paga en intereses y cargos y cuánto cambia la cuota. Condiciones muestra cada
  versión con su motivo.
- **Amortización**: una cuota con parte pagada dice «Pagada en parte», los abonos salen como filas «Abono» y una nota
  dice cuánto se ahorra con ellos frente a la tabla sin abonos.
- **Simular abono** ofrece «Registrar este abono» cuando la fecha ya pasó.
- **Respaldo versión 4**: lleva los pagos (también los reversados) con su reparto. El CSV trae las columnas «capital»
  e «intereses y cargos».

## Fase 3: qué se puede hacer

- **Varias monedas**: cada cuenta lleva la suya (pesos, dólares o euros). Se escoge al crearla, y solo se cambia
  mientras la cuenta no tenga movimientos, créditos, fijos ni compras. Un crédito toma la moneda de su cuenta.
  - Pasar plata entre monedas es una transferencia que guarda lo que salió, lo que llegó y la tasa real: en Anotar
    aparece «Llegan USD…».
  - Lo que está en dólares o euros muestra también su equivalente en pesos, con la tasa de referencia y su fecha
    («≈ $ 3.024.120 en pesos»), en Cuentas, en el Resumen y en las tarjetas.
  - El Resumen y Movimientos dan los totales en la moneda de lo que se mira, o en pesos si se mezclan monedas. Si falta
    una tasa, lo dicen y no suman esa moneda.
  - **«Dólares y euros»**, en Cuentas:
    - «Traer la TRM» la descarga de datos.gov.co (no envía nada) y «Escribir una tasa» guarda la de un día o una de
      presupuesto.
    - Muestra la lista de tasas y la calculadora «¿Cuánto son en pesos?»: el mismo valor con la tasa de presupuesto,
      la de hoy y si sube o baja 5 % o 10 %.
- **Tarjetas de crédito**: la sección «Tarjetas de crédito» en Créditos y «Ver tarjeta» en Cuentas llevan al detalle.
  La deuda es el saldo de la cuenta tipo tarjeta.
  - **Datos de la tarjeta**:
    - lo del banco: cupo, día de corte y de pago, tasa (E.A., E.M. o N.M.V.) y cuota de manejo;
    - lo de la persona: cuánto piensa pagar cada mes y de qué cuenta;
    - cómo se lleva: simplificada (solo el saldo) o detallada (compra por compra).
  - **Próximo pago**: dice de dónde sale el valor (del extracto, estimado o lo que planeas) y el mínimo con «ya lo
    cubriste» o «te falta…». El estado del extracto es uno de: nada que pagar, pagado, mínimo pagado, pendiente o
    vencido.
  - **Extractos**: se anotan como los da el banco (corte, fecha límite, total, mínimo, intereses y cargos). Su estado
    sale de lo que entró a la tarjeta después del corte.
  - **Compras a cuotas, avances y rediferidos**:
    - vista previa de las cuotas, con capital fijo o cuota fija;
    - cómo quedan en el saldo: anotar el gasto, enlazar uno que ya estaba o «ya estaba en el saldo».
  - **Rediferir**: pasa compras a un plazo y una tasa nuevos y compara los intereses.
  - «Pagar la tarjeta» abre Anotar con la transferencia lista. «Cuadrar con el banco» también está en la tarjeta.
- **Planear**, una página nueva. En el teléfono va en la barra de abajo, y Cuentas pasa a un ícono arriba.
  - **Calendario**, por mes o por quincena:
    - lo que entra y sale cada día, con el saldo real hasta ayer y el proyectado desde hoy;
    - el día más bajo y los días en rojo;
    - cuotas, corte y fecha límite de las tarjetas, fijos y pagos de los planes;
    - un ingreso que no ha llegado sale «Sin confirmar» y no suma hasta que se confirma.
  - **Fijos y tu mes**:
    - la quincena, la prima, el arriendo, los servicios o el ahorro, con su repetición: una vez, cada semana, cada
      14 días, dos días al mes, cada mes o cada año;
    - si cae en fin de semana, se corre al viernes antes o al lunes después;
    - «¿Te llegó…?» lo confirma y lo anota como un movimiento normal; también se puede omitir una vez;
    - el presupuesto del mes suma lo que entra, los gastos fijos, el ahorro y las deudas, y dice cuánto queda.
  - **Salir de deudas**: cada crédito y tarjeta con su plan, la fecha sin deudas y la línea de tiempo con la plata que
    se libera cada vez que termina una deuda.
- **Planes de pago**, en la pestaña «Plan» del crédito y de la tarjeta.
  - Pasos: «Cada mes», «Un abono» («Un pago» en una tarjeta sin pago planeado), «Pagar todo» y «Al terminar otra
    deuda» (pasarle lo que se pagaba a la que termina).
  - Muestra cuándo se termina, los intereses que faltan, el total y lo que se libera.
  - Solo proyecta: nunca mueve plata ni cambia cuotas.
- **«Tu camino sin deudas»** cuenta una tarjeta cuando se sabe cómo se paga (un pago planeado, un plan o un
  extracto) y, si está en otra moneda, cuánto es en pesos. Usa las fechas de los planes.
- **Cuotas personalizadas**: «Agregar varias» en el cronograma del banco crea de una vez varias cuotas mensuales del
  mismo valor.
- **Respaldo versión 5**:
  - lleva tarjetas, extractos, compras, tasas de cambio, fijos con lo confirmado y planes;
  - sigue aceptando las versiones 1 a 4;
  - importarlo otra vez no duplica nada.

## Fase 4: qué se puede hacer

- **Planear** tiene siete pestañas: Calendario, Proyección, Fijos y tu mes, Deudas, Simular, Salud y Metas. En el
  teléfono se deslizan.
- **Proyección**:
  - a 1, 3, 6, 12, 24 o 36 meses, o hasta una fecha; se ve por día (hasta 93 días), semana, quincena, mes o año;
  - cada periodo trae con cuánto empieza, los ingresos (y los extraordinarios, como la prima), los gastos fijos, los
    variables estimados, las cuotas mínimas, los pagos adicionales, el ahorro, las responsabilidades familiares, el
    dinero disponible al cerrar y la deuda que queda;
  - dice el día más bajo y los días en rojo, aunque el periodo cierre en positivo;
  - los gastos variables son un promedio de los últimos meses (estimado) y se pueden cambiar;
  - se puede ver con un escenario guardado. Lo proyectado nunca toca el saldo real.
- **Simular**: escenarios con nombre, horizonte y cambios.
  - Cambios: abono, pago mensual, pagar todo, cambio de tasa, refinanciar, deuda nueva, ingreso o gasto de una vez o
    cada mes; y, si se quiere, una estrategia con plata adicional.
  - La vista previa se calcula mientras se escribe. «Comparar» pone lo de hoy frente al escenario: fecha sin deudas,
    intereses, total que se paga, plata al final, lo más bajo, días en rojo y deuda al final, con una gráfica y su
    tabla mes a mes.
  - Un cambio con fecha pasada, o de una deuda que no existe, no se guarda. Si un escenario guardado tiene un cambio
    que ya pasó, no se cuenta y se avisa.
  - Guardar o comparar nunca mueve plata.
- **Deudas**, además de los planes:
  - **«¿Qué pasa si aumentas tus pagos mensuales?»**: un deslizador con unos 20 montos ya calculados por la API.
    Responde al instante con la fecha sin deudas, la fecha sin tarjetas, la primera deuda en terminar y los intereses.
    También está en Créditos, bajo «Tu camino».
  - **Estrategias**: avalancha, bola de nieve, liberar flujo de caja, personalizada (el orden de la persona) y
    combinada (pesos de 0 a 5), todas con el mismo presupuesto y frente a como se va hoy.
    - Cada una explica con números por qué ese orden, cuándo termina cada deuda y cuánta plata queda libre a 6 y 12
      meses.
    - La recomendada es la de menos intereses. La que se usa se puede guardar.
- **Salud**:
  - carga financiera (cuotas obligatorias ÷ ingresos fijos) y carga presupuestada, con rangos que se ajustan (20, 30 y
    40 % por defecto) y el aviso de que son solo una referencia personal;
  - lo que queda al mes, la tasa de ahorro, la deuda total (capital más los intereses que faltan, estimados), el
    patrimonio neto (estimado si falta información) y la fecha sin deudas;
  - la carga de los próximos 12 meses y el uso de cada tarjeta (cerca del límite, o pasada del cupo);
  - **capacidad de endeudamiento**: dos márgenes, por carga y por flujo de caja, y se usa el más prudente. Con una tasa
    y un plazo dice de cuánto sería el crédito. No es un puntaje ni una probabilidad de aprobación.
- **Metas**: ahorro, fondo de emergencia, compra, salir de deudas, bajar la carga a un %, u otra.
  - Lo acumulado se escribe a mano o es el saldo de una cuenta.
  - Muestra el avance, lo que falta, cuánto aportar al mes, cuándo se llega y si se va adelante o atrás.
  - Avisa los conflictos: aportes que no caben en lo que sobra al mes, dos metas con la misma cuenta y metas que no
    llegan a su fecha.
  - Se archivan, se restauran y se borran. Nunca crean movimientos.
- **Fijos de la familia**: un gasto fijo se puede marcar «responsabilidad familiar» y cuenta aparte en la proyección
  y en la salud. Un ingreso nunca lo es.
- **Créditos en otra moneda**: los indicadores de Créditos los suman en pesos con la tasa (estimado) y sus pantallas
  los muestran con su signo. Sin tasa no se suman y se avisa.
- **Movimientos**: la categoría «Intereses y cargos de tus créditos» muestra los pagos de créditos y cuánto costaron
  las deudas.
- **Respaldo versión 6**:
  - lleva los ajustes de planear, los escenarios y las metas, enlazados a las deudas nuevas al importarlos;
  - si la cuenta ya tiene sus ajustes de planear, no se cambian;
  - sigue aceptando las versiones 1 a 5, e importarlo otra vez no duplica nada.

## Archivos

**API** (`api/`):

- `prisma/schema.prisma`: solo agrega (ver el documento del esquema).
- `package.json`: `decimal.js` con versión exacta, la misma librería que usa Prisma por dentro.
- `src/fernance/engine/*`: el motor (nuevo).
- `src/fernance/fernance-credit-finance.service.ts` y `fernance-credit-finance.utils.ts`: crear créditos con
  intereses, vista previa y aplicación de condiciones, tabla y simulación (nuevos).
- `src/fernance/fernance-credit-overview.utils.ts`: indicadores y «Tu camino sin deudas» (nuevo).
- `src/fernance/finance-import-credit.utils.ts` y `finance-export.service.ts`: respaldo versión 3.
- `src/fernance/dto/credit-finance.dto.ts` y `dto/validators.ts`: validación de todo lo nuevo.
- `src/fernance/fernance-credits.service.ts`, `fernance.controller.ts`, `fernance.module.ts` y `fernance.utils.ts`:
  rutas y ajustes al código de antes.

**Web** (`web/src/apps/fernance/`):

- `components/credit/`: `CreditWizard`, `CompleteFinancialInfo`, `AmortizationTable`, `ExtraPaymentSimulator`,
  `DebtFreePath`, `CreditConditions`, `SolvePreview` y las piezas del formulario (`RateInput`, `PercentInput`,
  `ChargesEditor`, `ManualScheduleEditor`, `TermsFields`, `GeneralFields`, `Field`, `useLiveApi`).
- `components/FfHelp.tsx`: el glosario con «?».
- `pages/CreditsPage.tsx` y `pages/CreditDetailPage.tsx`: la lista y el detalle con pestañas.
- `components/MoneyInput.tsx`, `Money.tsx`, `PayInstallmentModal.tsx` y `CreditFormModal.tsx`: centavos, cero y
  edición de datos generales.
- `money.ts`, `credit-form.ts`, `types.ts` y `api.ts`: formatos de Colombia, lógica de los formularios, tipos y
  llamadas a la API.
- `theme/tumbagaTheme.ts` y `theme/ferfinance.css`: estilos de tablas, tooltips y de todas las pantallas nuevas, en
  claro y oscuro, con prefijo `ff-`.

**Fase 2, API** (`api/`):

- `prisma/schema.prisma`: solo agrega (ver el documento del esquema de la fase 2).
- `src/fernance/engine/payment-plan.ts`: el reparto de un pago (nuevo); `extra-payment.ts` e `index.ts`, ajustes.
- `src/fernance/fernance-credit-payments.service.ts` y `fernance-credit-payments.utils.ts`: registrar, corregir y
  reversar pagos, historial y resumen (nuevos).
- `src/fernance/dto/credit-payment.dto.ts` (nuevo), `dto/credit-finance.dto.ts` y `dto/validators.ts`.
- `src/fernance/fernance-ledger.ts`, `fernance-movements.utils.ts`, `fernance-summary.service.ts`,
  `fernance-summary.utils.ts` y `fernance-transactions.service.ts`: los pagos en saldos, movimientos y resumen.
- `src/fernance/fernance-accounts.service.ts`: borrar una cuenta ya no se lleva los créditos.
- `src/fernance/fernance-credits.service.ts`, `fernance-credit-finance.service.ts`, `fernance.controller.ts` y
  `fernance.module.ts`: rutas, motivo de las condiciones y ahorro al refinanciar.
- `src/fernance/finance-export.service.ts` y `finance-import-credit.utils.ts`: respaldo versión 4 y CSV.

**Fase 2, web** (`web/src/apps/fernance/`):

- `components/credit/RegisterPaymentSheet.tsx` y `CreditPaymentsPanel.tsx`: la hoja de pago y la pestaña Pagos
  (nuevos).
- `credit-payments.ts`: lo que falta del periodo, títulos y partes de un pago y la clave contra duplicados (nuevo, con
  sus pruebas).
- `pages/CreditDetailPage.tsx`, `MovementsPage.tsx` y `DashboardPage.tsx`; `components/MovementRow.tsx`,
  `BackupCard.tsx`, `FfHelp.tsx` y en `components/credit/`: `AmortizationTable`, `CompleteFinancialInfo`,
  `CreditConditions` y `ExtraPaymentSimulator`.
- `types.ts`, `api.ts` y `theme/ferfinance.css`.

**Fase 3, API** (`api/`):

- `prisma/schema.prisma`: solo agrega (ver el documento del esquema de la fase 3).
- `src/fernance/engine/` (nuevos):
  - `fx.ts`: tasas y escenarios;
  - `recurrence.ts`: fechas de los fijos;
  - `card-cycle.ts`: cortes y fechas límite;
  - `card-purchase.ts`: cuotas de compras y rediferidos;
  - `plan-projection.ts`: planes, con «al terminar otra deuda»;
  - `cashflow.ts`: el calendario;
  - `budget.ts`: el presupuesto del mes.
  - `errors.ts` e `index.ts` se ajustan.
- `src/fernance/fernance-cards.service.ts` y `fernance-cards.utils.ts`: tarjetas, extractos, compras y rediferidos.
- `src/fernance/fernance-fx.service.ts`: tasas, TRM y escenarios.
- `src/fernance/fernance-recurring.service.ts`: fijos; confirmar, omitir y deshacer.
- `src/fernance/fernance-plans.service.ts`: planes y su proyección, y las tarjetas en «Tu camino».
- `src/fernance/fernance-planning.service.ts` y `fernance-planning.controller.ts`: presupuesto, calendario y las
  rutas nuevas.
- `src/fernance/dto/card.dto.ts`, `fx.dto.ts`, `plan.dto.ts` y `recurring.dto.ts` (nuevos). `dto/account.dto.ts` y
  `dto/transaction.dto.ts` agregan la moneda y las transferencias entre monedas.
- `src/fernance/fernance-ledger.service.ts`, `fernance-accounts.service.ts`, `fernance-transactions.service.ts`,
  `fernance-movements.utils.ts`, `fernance-summary.service.ts`, `fernance-summary.utils.ts` y `fernance.utils.ts`:
  monedas en saldos, movimientos y resumen.
- `src/fernance/fernance-credit-finance.service.ts`, `fernance-credit-overview.utils.ts`, `fernance.controller.ts` y
  `fernance.module.ts`: tarjetas y planes en «Tu camino».
- `src/fernance/finance-export.service.ts`, `finance-backup-planning.ts` y `finance-backup.utils.ts`: respaldo
  versión 5.

Rutas nuevas, todas con sesión y filtradas por la persona:

| Ruta | Para qué |
|---|---|
| `GET /api/fernance/cards`, `GET /api/fernance/cards/:accountId` | Las tarjetas y el detalle de una (próximo pago, compras, extractos) |
| `PUT /api/fernance/cards/:accountId/profile` | Los datos de una tarjeta |
| `POST /api/fernance/cards/:accountId/statements`, `PATCH` y `DELETE /api/fernance/cards/statements/:id` | Extractos (el mismo corte dos veces responde 409) |
| `POST /api/fernance/cards/purchases/preview`, `POST /api/fernance/cards/:accountId/purchases` | Vista previa y registro de una compra a cuotas |
| `PATCH` y `DELETE /api/fernance/cards/purchases/:id`, `POST /api/fernance/cards/purchases/:id/cancel` | Corregir, borrar o anular una compra |
| `POST /api/fernance/cards/:accountId/redefer/preview` y `/redefer` | Rediferir, con la comparación de intereses |
| `GET` y `POST /api/fernance/fx/rates`, `DELETE /api/fernance/fx/rates/:id` | Tasas de cambio |
| `POST /api/fernance/fx/trm` | Trae la TRM de datos.gov.co (10 por minuto) |
| `POST /api/fernance/fx/scenarios` | ¿Cuánto son en pesos con distintas tasas? |
| `GET` y `POST /api/fernance/recurring`, `GET`, `PATCH` y `DELETE /api/fernance/recurring/:id`, `POST …/:id/restore` | Fijos |
| `POST /api/fernance/recurring/:id/confirm`, `/skip` y `/unconfirm` | Confirmar, omitir o deshacer una vez de un fijo |
| `GET /api/fernance/plans`, `POST /api/fernance/plans/preview` | Las deudas con sus planes proyectados, y la vista previa de un plan |
| `PUT /api/fernance/plans/credit/:creditId`, `PUT /api/fernance/plans/card/:accountId`, `DELETE /api/fernance/plans/:id` | Guardar o quitar un plan |
| `GET /api/fernance/budget?month=` | El presupuesto de un mes (de todos los libros o de uno, con `book`) |
| `GET /api/fernance/calendar?from=&to=` | El calendario, hasta 93 días por pedido (de un libro o una cuenta, con `book` o `accountId`) |

Las vistas previas y los escenarios admiten 300 pedidos por minuto, como las del motor.

**Fase 3, web** (`web/src/apps/fernance/`):

- `pages/PlanPage.tsx`, `components/plan/` y `planning.ts`, este con sus pruebas: la página Planear (`CashCalendar`,
  `BudgetCard`, `RecurringList`, `RecurringFormModal`, `ConfirmOccurrenceModal`, `PlansList` y `PlanEditor`).
- `pages/CardDetailPage.tsx` y `components/card/`: las tarjetas (`CardsSection`, `CardProfileModal`,
  `StatementModal`, `PurchaseModal` y `RedeferModal`).
- `components/FxRatesCard.tsx` («Dólares y euros») e `InPesos.tsx` (el equivalente en pesos).
- Monedas en `pages/AccountsPage.tsx`, `MovementsPage.tsx` y `DashboardPage.tsx`; en `components/AccountFormModal`,
  `QuickAddSheet`, `Keypad`, `ReconcileModal`, `Money` y `MovementRow`; y en `money.ts` y `movements.ts`, con sus
  pruebas.
- `pages/CreditsPage.tsx` y `CreditDetailPage.tsx`, y `components/credit/DebtFreePath.tsx` y
  `ManualScheduleEditor.tsx`: la sección de tarjetas, la pestaña Plan, las tarjetas en «Tu camino» y «Agregar
  varias».
- `layouts/FernanceShell.tsx` y `src/router.tsx`: Planear en el menú y en la barra del teléfono, Cuentas como ícono
  arriba en el teléfono, y las rutas `/app/fernance/plan` y `/app/fernance/cards/:accountId`.
- `components/FfHelp.tsx`, `BackupCard.tsx`, `types.ts`, `api.ts` y `theme/ferfinance.css`.

**Fase 4, API** (`api/`):

- `prisma/schema.prisma`: `FinanceRecurring.family` y las tablas `FinancePlanningSettings`, `FinanceScenario` y
  `FinanceGoal` (ver [`ferfinance-esquema-fase4.md`](ferfinance-esquema-fase4.md)).
- `src/fernance/engine/`:
  - `projection.ts`: la proyección día por día y sus vistas;
  - `scenario.ts`: los cambios de un escenario sobre las deudas;
  - `strategies.ts`: las cinco estrategias, su comparación y el deslizador;
  - `health.ts`: carga, rangos, uso de tarjetas y patrimonio;
  - `capacity.ts`: capacidad de endeudamiento;
  - `goals.ts`: avance y conflictos de las metas;
  - `plan-projection.ts` (cambios de tasa y refinanciación para simular), `dates.ts` e `index.ts` se ajustan.
- `src/fernance/fernance-forecast.service.ts` y `fernance-forecast.controller.ts`: proyección, salud, ajustes,
  capacidad, estrategias, deslizador y escenarios (nuevos).
- `src/fernance/fernance-goals.service.ts`: las metas (nuevo).
- `src/fernance/dto/forecast.dto.ts` (nuevo) y `dto/recurring.dto.ts` (la familia).
- `src/fernance/fernance-transactions.service.ts`: el filtro `categoryId=credit-costs`.
- `src/fernance/fernance-credit-overview.utils.ts` y `fernance-credit-finance.service.ts`: los créditos en otra
  moneda en los indicadores.
- `src/fernance/fernance-plans.service.ts`, `fernance-planning.service.ts` y `fernance-recurring.service.ts`: lo
  que la proyección necesita de los planes y de los fijos, y la familia.
- `src/fernance/fernance.module.ts`, `finance-backup-forecast.ts` (nuevo), `finance-backup-planning.ts` y
  `finance-export.service.ts`: el módulo y el respaldo versión 6.

Rutas nuevas, todas con sesión y filtradas por la persona:

| Ruta | Para qué |
|---|---|
| `GET /api/fernance/forecast/projection?months=&to=&view=&scenarioId=` | La proyección (hasta 36 meses), con o sin un escenario; también de un libro o una cuenta |
| `GET /api/fernance/forecast/health` | Salud financiera, la carga de 12 meses y el uso de las tarjetas |
| `GET` y `PUT /api/fernance/forecast/settings` | Ajustes de planear: rangos, gastos variables y esenciales, familia, ahorro, reserva y la estrategia |
| `POST /api/fernance/forecast/capacity` | Capacidad de endeudamiento (con otros valores, sin guardarlos) |
| `POST /api/fernance/forecast/strategies` | Las cinco estrategias con el mismo presupuesto |
| `GET /api/fernance/forecast/path` | Los puntos del deslizador «¿Qué pasa si pagas más?» |
| `GET` y `POST /api/fernance/scenarios`, `GET`, `PUT` y `DELETE /api/fernance/scenarios/:id` | Escenarios guardados (hasta 30) |
| `POST /api/fernance/scenarios/preview` y `POST /api/fernance/scenarios/:id/preview` | Comparar un escenario sin guardar o uno guardado |
| `GET` y `POST /api/fernance/goals`, `PATCH` y `DELETE /api/fernance/goals/:id`, `POST …/:id/archive` y `/restore` | Metas (hasta 50) |
| `GET /api/fernance/movements?categoryId=credit-costs` | Los pagos de créditos con sus intereses y cargos |

La capacidad, las estrategias y las comparaciones admiten 300 pedidos por minuto, como las del motor.

**Fase 4, web** (`web/src/apps/fernance/`):

- `pages/PlanPage.tsx`: las pestañas Proyección, Deudas, Simular, Salud y Metas (se deslizan en el teléfono).
- `components/forecast/` (nuevo): `ProjectionView`, `ScenariosView`, `ScenarioEditor`, `ScenarioCompare`,
  `StrategiesCard`, `PayMoreSlider`, `HealthView` (con los rangos), `CapacityCard`, `GoalsView` y
  `GoalFormModal`.
- `forecast.ts`, con sus pruebas: textos, vistas, orden personalizado y validación de metas y escenarios.
- `pages/CreditsPage.tsx` y `CreditDetailPage.tsx`: el deslizador y los créditos en otra moneda.
- `pages/MovementsPage.tsx`: «Intereses y cargos de tus créditos».
- `components/plan/RecurringFormModal.tsx` y `RecurringList.tsx`: la familia.
- `components/BackupCard.tsx`, `types.ts`, `api.ts` y `theme/ferfinance.css`.

## Decisiones

- **El motor va dentro de la API**, sin NestJS ni Prisma, para poder sacarlo a un paquete después.
- **La API manda**: la web pide los cálculos con una espera corta al teclear y nunca repite fórmulas. Todo lo que
  llega se valida y se recalcula en el servidor.
- **El esquema solo agrega.** Los créditos de antes quedan en modo `SIMPLE` y funcionan igual hasta que la persona
  completa su información.
- **Nada se borra**: las cuotas reemplazadas quedan como `SKIPPED` con fecha y motivo, y los pagos confirmados no se
  tocan nunca.
- **Un doble clic no aplica dos veces**: cambiar condiciones pide la versión que se vio (`expectedVersion`) y responde
  409 si ya cambió.
- **Honestidad con los datos**: una tasa calculada dice «Tasa implícita estimada a partir de los datos ingresados»,
  siempre se muestran los supuestos y si falta un dato se pide solo ese. Nunca se inventan tasas, seguros ni fechas.
- **Privacidad**: el número de la obligación rechaza 13 a 19 dígitos seguidos para que nunca quede el número de una
  tarjeta; no se piden CVV ni claves; ningún dato financiero sale a servicios externos; los logs solo llevan conteos.
- **Lo que se ve en «Revisar» es lo que se guarda**: con una tasa implícita, la vista previa usa la tasa redondeada
  tal como se guarda, así los centavos coinciden.
- **Avance del capital**: en un crédito pasado a modo financiero sin capital original, el avance cuenta desde que
  empezaron las condiciones y lo dice («Capital pagado desde…»), porque los pagos de antes no separan capital de
  intereses.

**Fase 2:**

- **Cada pago resta una sola vez.** El saldo de una cuenta cuenta sus movimientos, las cuotas pagadas a la manera de
  antes y los pagos activos; una cuota pagada con un pago no se cuenta otra vez.
- **El pago es el movimiento**: no se crea un gasto aparte. Sale en Movimientos con su reparto, una sola vez, en la
  cuenta de la que salió.
- **Contra pagos duplicados** (doble clic, reintentos de red, dos pedidos a la vez):
  - Cada pago lleva una clave, la misma en los reintentos. Si llega otra vez, se devuelve el mismo pago; con la misma
    clave y otro valor, la API responde 409.
  - El crédito se bloquea mientras se guarda (`SELECT … FOR UPDATE`, dentro de una transacción).
  - La vista previa lleva una marca del estado del crédito: si algo cambió antes de confirmar, la API responde 409 y
    la pantalla vuelve a mostrar el reparto.
- **No se supone que todo abono va a capital**: primero se cobra lo vencido y los intereses causados hasta ese día, y
  lo demás va a capital. El reparto queda guardado por cuota y por parte (`CreditPaymentAllocation`).
- **Un abono rehace solo lo que falta**: las cuotas pendientes se reemplazan desde el abono. Las reemplazadas quedan
  guardadas como `SKIPPED`, con la causa y el pago que las reemplazó; las pagadas no se tocan.
- **Reversar es solo para el último pago**, así las cuotas vuelven exactamente como estaban. El pago queda en el
  historial como reversado y deja de contar en saldos y en la deuda.
- **Rastro de cada cambio**: cada acción deja una línea en `FinanceAudit`.
  - Crear un pago: tipo, fecha, valor, cuenta, abono y estrategia, y lo no cobrado o cobrado de más.
  - Corregirlo: la fecha, la cuenta y la nota de antes y de después.
  - Reversarlo: el pago, el motivo y cómo quedaron las cuotas.
  - Cambiar condiciones: la versión de antes y la nueva, el motivo y cuántas cuotas se reemplazaron.
- **Un abono voluntario que no se hizo no vence nada**: «Lo de este periodo» es lo vencido más la cuota del periodo.
  Lo planeado se muestra aparte y no marca cuotas como vencidas.
- **La fecha de un pago** no puede pasar de mañana ni ser de antes de las condiciones vigentes, porque lo de antes ya
  está incluido en ellas. Hay una excepción: si las condiciones se cambian con la cuota del periodo ya pagada, rigen desde
  que vence esa cuota. Un pago desde el día en que se anotaron sí se puede, y lo que va a capital cuenta desde que
  rigen.
- **Los pagos de antes no se convierten**: las cuotas pagadas con «Pagar» antes de esta fase se ven en el historial
  como pagos de antes y siguen contando como siempre. En un crédito con tasa, «Pagar» de antes solo corrige esas
  cuotas; los pagos nuevos van por «Registrar pago».
- **Borrar una cuenta no se lleva los créditos**: desde la papelera, una cuenta con créditos, con pagos de créditos o
  con cuotas pagadas desde ella no se borra para siempre. Se pide pasarlos antes a otra cuenta.

**Fase 3:**

- **Una sola fuente para la deuda de una tarjeta: el saldo de su cuenta.** Las compras no suman deuda, la explican.
  - Cada compra dice cómo está en el saldo: FerFinance anotó el gasto, enlazó uno que ya estaba, o ya estaba dentro
    del saldo.
  - Un gasto explica a lo sumo una compra. Así nada se cuenta dos veces.
- **Pagar la tarjeta es una transferencia** de la cuenta de la que sale la plata a la tarjeta: un solo movimiento.
- **El mínimo no se inventa** (sección 12):
  - en una tarjeta simplificada solo se usa el del extracto;
  - en una detallada sin extracto se estima con las cuotas del ciclo más la cuota de manejo, y se marca «estimado».
- **Pagar el mínimo no es mora** (sección 14): el extracto queda «Mínimo pagado», no vencido, y se dice que lo que
  falta genera intereses.
- **Monedas** (sección 13):
  - Una cuenta, una moneda. Entre monedas solo se pasa con una transferencia, que guarda lo que salió, lo que llegó y
    la tasa real.
  - Los totales en pesos usan la tasa de cada movimiento si la tiene; si no, la de referencia vigente en su fecha. Una
    tasa nueva no cambia lo que ya pasó.
  - **La tasa de referencia** es la más reciente: la escrita por la persona o la TRM; si el mismo día están las dos,
    gana la de la persona.
  - **La de presupuesto** va aparte y solo sirve para planear.
  - **Una tasa con un cero de más o de menos se rechaza.**
  - **Nunca se suman monedas distintas como si fueran una**:
    - los totales de cada libro en Cuentas van por moneda («$ … + USD …»);
    - una moneda sin tasa no entra en los totales en pesos, y se avisa.
  - Lo que está en otra moneda muestra también su valor en pesos.
- **La TRM es opcional** y solo se descarga con el botón. FerFinance pide el número a datos.gov.co y no envía nada de
  la persona; si no responde, la tasa se escribe a mano.
- **Lo proyectado no toca el saldo real** (secciones 15, 17 y 33):
  - Un fijo solo anota plata al confirmarlo, y entonces es un movimiento normal.
  - Un ingreso que no ha llegado no suma, tampoco en el calendario: sale «Sin confirmar» con lo que se esperaba.
  - Un gasto fijo que ya pasó sin confirmar cuenta hoy como pendiente, por prudencia.
  - **Confirmar dos veces no anota dos veces**: cada vez de un fijo es única por fijo y fecha, también con dos clics a
    la vez. Si se borra su movimiento, esa vez vuelve a quedar por confirmar.
- **Los planes solo proyectan**: nunca mueven plata ni cambian cuotas.
  - Lo que pide el contrato siempre se paga: si un plan dice menos que la cuota o el mínimo, se cuenta lo del contrato
    y se avisa.
  - En un crédito, o en una deuda con pago planeado, «Un abono» es plata aparte y se suma a la cuota de ese mes.
  - En una tarjeta sin pago planeado, «Un pago» es lo de ese mes; así se lee «un pago de USD 500».
  - «Al terminar otra deuda» empieza en el primer pago después del día en que termina la otra. Una cadena (A → B → C)
    se resuelve por vueltas, hasta que nada cambie.
  - Sin plan, la proyección de un crédito es su tabla; desde el primer pago de más, los intereses salen del saldo.
- **El presupuesto no cuenta dos veces**:
  - si un fijo ya paga una tarjeta, el pago de esa tarjeta no se suma otra vez;
  - lo que se compra con la tarjeta va como deuda de la tarjeta, no como gasto de la cuenta.
- **El calendario** es de las cuentas con efectivo (no tarjetas ni inversiones), en pesos.
- **El menú**:
  - Con Planear son seis destinos, y la barra del teléfono tiene cinco lugares.
  - Por eso Planear entra a la barra, y Cuentas pasa a un ícono del encabezado en el teléfono; en el computador sigue
    en el menú.
  - Entre 768 y 1099 px el menú de arriba baja a una segunda fila.

**Fase 4:**

- **Todo se suma en pesos**: lo de otra moneda pasa con la tasa de referencia y se marca estimado; sin tasa, se aparta
  con su aviso. Nunca se suma una obligación dos veces por estar en dos monedas.
- **La proyección** es de las cuentas de plata (no tarjetas ni inversiones), día por día y hasta 36 meses:
  - lo de las tarjetas entra cuando se paga la tarjeta, y una tarjeta que se paga con un fijo no se cuenta dos veces;
  - los gastos variables son lo que escriba la persona o, si no, el promedio de hasta los últimos 3 meses completos de
    gastos que no vienen de un fijo; se reparten por día y cada mes suma exacto;
  - un ingreso que no ha llegado no toca el saldo real; en la proyección cuenta desde su fecha.
- **Las estrategias** simulan todas las deudas juntas, mes a mes, encima de los planes de hoy:
  - primero se cubren los pagos de todas; la plata adicional va a la deuda que toca y, si la termina, lo que sobra
    pasa a la siguiente;
  - con «al terminar una deuda, lo que le pagabas pasa a la siguiente», ese pago sigue en el bolsillo de las deudas;
  - con plata adicional 0 y sin pasar pagos, cada estrategia da exactamente la proyección de hoy (hay una prueba);
  - la recomendada es la de menos intereses; si empatan, la que termina antes;
  - no se recomienda usar la plata de lo esencial: la plata adicional la escribe la persona.
- **El deslizador** usa la avalancha encima de los planes. La API manda todos los puntos y la pantalla solo escoge uno.
- **Escenarios**: se guardan los cambios, no los resultados, y se calculan cada vez con los datos de hoy.
  - Uno nuevo mira de hoy en adelante: una fecha pasada o una deuda que no existe responden 400.
  - Uno guardado hace días deja fuera, con un aviso, los cambios que ya pasaron.
  - Ver, guardar o comparar un escenario nunca escribe movimientos (sección 11).
- **Salud** (sección 18):
  - la carga son las cuotas obligatorias del mes que viene ÷ los ingresos fijos, sin los anuales ni los de una vez;
  - los rangos son referencias para planear, no las políticas de los bancos;
  - el uso de una tarjeta puede pasar de 100 %.
- **Capacidad** (sección 19): margen por carga = ingresos fijos × límite − cuotas; margen por flujo = ingresos fijos −
  esenciales − familia − cuotas − ahorro − reserva. Se usa el menor; si es negativo, no hay margen. Nunca un puntaje
  ni una probabilidad.
- **Metas** (sección 22): lo esperado hoy va en línea recta desde que se creó la meta hasta su fecha. La fecha de una
  meta va después de hoy; una vieja con la fecha vencida se puede cambiar sin tocar su fecha.
- **Responsabilidades familiares**: los créditos de alguien a quien se ayuda y los gastos fijos marcados. Las
  estrategias no cuentan las deudas de otros.

## Ajustes al código de antes

- Recalcular un crédito ya no suma las cuotas reemplazadas (`SKIPPED`); la API las devuelve aparte, para que la lista
  de cuotas no las muestre como vigentes.
- Al cambiar la cuenta de un crédito, sus pagos viejos quedan fijos en la cuenta donde se hicieron: ya no se mueven
  ni reescriben saldos pasados.
- «Rehacer cuotas» queda solo para créditos `SIMPLE`. Los `FINANCIAL` usan el flujo nuevo, que nunca borra.
- Los pagos de créditos `FINANCIAL` aceptan centavos.
- El respaldo pasa a la versión 3 (columnas y tablas nuevas, conserva `SKIPPED`) y sigue aceptando las versiones 1
  y 2.

**Fase 2:**

- En un crédito con tasa, «Pagar» y «Revertir» de antes solo sirven para las cuotas ya pagadas así. Una cuota pagada
  con un pago se cambia desde ese pago.
- En el Resumen, «Pagar» en una cuota de un crédito con tasa abre «Registrar pago» en su crédito (el resumen marca esas
  cuotas con `financial`). En los créditos sin tasa sigue abriendo «Marcar la cuota pagada», como antes.
- No se cambian las condiciones mientras haya una cuota pagada en parte: primero se termina de pagar o se reversa ese
  pago.
- Borrar una cuenta para siempre ya no borra en cascada sus créditos (ver Decisiones).
- El respaldo pasa a la versión 4 y sigue aceptando las versiones 1, 2 y 3.

**Fase 3:**

- El saldo de una cuenta suma lo que llegó en una transferencia entre monedas (`toAmount`), no lo que salió. Entre
  cuentas de la misma moneda todo sigue igual.
- El Resumen y Movimientos dicen en qué moneda van sus totales (`currency`) y qué monedas no tienen tasa
  (`missingRates`).
- «Tu camino sin deudas» recibe las tarjetas y los planes. Si su proyección falla, se arma como antes.
- Cuadrar una cuenta en dólares o euros trabaja en su moneda.
- El detalle de una tarjeta marca «Créditos» en el menú; las categorías siguen marcando «Cuentas».
- El respaldo pasa a la versión 5 y sigue aceptando las versiones 1 a 4.

## Pruebas y verificación

- **API**: 154 pruebas en `src/fernance` (motor, propiedades con 500 créditos al azar, servicios con Prisma simulado:
  crear, completar información, cambiar condiciones, el 409, aislamiento entre usuarios, cambio de cuenta y lo que
  trae un respaldo).
  La de casos reales se salta si no existe su archivo privado.
- **Web**: 113 pruebas con `node:test` (formatos de plata, tasas y fechas, y la lógica de los formularios).
- `tsc` sin errores en la API y la web, y `vite build` correcto.
- **Base local**: se creó con el esquema de antes y créditos a la manera vieja, y se aplicó el esquema nuevo encima;
  con el código anterior, saldos, resumen, movimientos y CSV dieron lo mismo.
- **De punta a punta, en local**: un guion contra la API y la base crea créditos de cada tipo, completa información,
  cambia condiciones y revisa en MySQL que las pagadas siguen igual y las reemplazadas quedan `SKIPPED`.
- **Navegador**, a 375 px y 1280 px, en claro y oscuro: asistente rápido y avanzado, completar información, pagar
  con centavos, editar, cambiar condiciones, tabla con filtros, simulador y «Tu camino sin deudas», sin
  desbordes y con la barra de abajo visible.

**Fase 2:**

- **API**: 186 pruebas en `src/fernance` y 536 en toda la API. Cubren:
  - el reparto en el motor: cuota, abono, cancelar, lo cobrado de más o de menos, cuotas en parte, y las fechas desde
    las que cuenta un abono con su explicación;
  - los pagos en saldos, resumen y movimientos;
  - que las cuotas guardadas coincidan con la tabla recalculada.
- **Casos reales** de la persona: pasan (el archivo vive fuera del repositorio).
- **Web**: 128 pruebas con `node:test`; `tsc` sin errores en la API y la web; `vite build` correcto.
- **Esquema**: diff en seco contra el de la fase 1, solo con `ADD COLUMN`, `CREATE TABLE` y llaves foráneas, sin
  `DROP`.
- **De punta a punta, en local**: tres guiones contra la API y la base.
  - Pagar la cuota. El mismo pedido otra vez da el mismo pago; dos pedidos a la vez con la misma clave dan uno solo;
    la misma clave con otro valor da 409.
  - Abonos que reducen el plazo o la cuota, y un pago en parte.
  - Corregir y reversar: las cuotas vuelven exactas. Una marca de estado vieja da 409.
  - Refinanciar con su ahorro. Cancelar todo y reversar la cancelación.
  - El saldo de la cuenta es el saldo inicial menos los pagos activos.
  - Borrar una cuenta que tiene créditos no se puede; después de pasarlos a otra cuenta, sí.
  - Respaldo versión 4: se exporta y se importa en otra cuenta de HabitFer, y las cuotas quedan iguales y sin
    duplicar.
  - Cambiar las condiciones con la cuota del periodo ya pagada y pagar ese mismo día.
- **El guion de la fase 1** también pasa sobre el código final, con un usuario nuevo y datos a la manera de antes.
  - Su paso de pagar con centavos en un crédito con tabla ahora comprueba la regla nueva: el «Pagar» de antes responde
    que se usa «Registrar pago».
  - Después paga con centavos por «Registrar pago» y lo reversa.
- **Navegador**:
  - Registrar, corregir y reversar desde la pantalla.
  - La hoja de pago en el teléfono (375 px, oscuro) y en el computador (claro).
  - Movimientos con el reparto, y Cambiar condiciones con motivo y ahorro.
  - «Pagada en parte» en la tabla y en las cuotas.
  - «Pagar» en el Resumen abre «Registrar pago» en los créditos con tasa, y «Marcar la cuota pagada» en los demás.
  - La consola no muestra errores nuevos.

**Fase 3:**

- **API**: 240 pruebas en `src/fernance` y 590 en toda la API. Una más se salta cuando no está el archivo privado.
  - Motor (`engine-fase3.spec.ts`):
    - fijos: fin de mes, la quincena en febrero, cada 14 días, la prima, fines de semana y la fecha final;
    - tarjetas: corte y fecha límite, también en meses cortos;
    - compras: capital fijo y cuota fija, sin intereses, sin tasa conocida (solo capital y un aviso, nunca una tasa
      inventada) y anotadas a mitad de camino;
    - monedas: la tasa vigente en una fecha, la tasa real de una transferencia, escenarios, tasas raras y presupuesto
      contra realidad;
    - calendario, presupuesto del mes y planes (ver Decisiones).
  - Servicios con Prisma simulado (`fernance-planning.spec.ts`):
    - el mínimo pagado nunca deja vencido un extracto;
    - una tarjeta simple no inventa un mínimo, y una detallada estima y lo dice;
    - a la cuenta destino entra lo que llegó;
    - confirmar un fijo dos veces, o con dos clics a la vez, deja un solo movimiento;
    - una tarjeta en otra moneda sin tasa no se suma a ciegas en «Tu camino»;
    - el respaldo enlaza compras y fijos con sus movimientos.
- **Casos reales** de la persona: pasan, también los nuevos de tarjeta en dólares y presupuesto. El archivo vive fuera
  del repositorio.
- **Web**: 137 pruebas con `node:test`; `tsc` sin errores en la API y la web; `vite build` correcto.
- **Esquema**: diff en seco contra el de la fase 2. Trae `CREATE TABLE`, `ADD COLUMN` y llaves foráneas, más un
  `MODIFY` que agrega dos valores al final de un enum. No trae `DROP`.
- **De punta a punta, en local**: dos guiones contra la API y la base.
  - Cuentas en pesos y en dólares, tasas, y una transferencia de pesos a dólares.
  - Tarjeta: datos, extracto, el mismo corte dos veces (409), compras a cuotas, rediferir y pagar el mínimo.
  - Fijos: confirmar, omitir y deshacer.
  - Planes: con la prima termina antes; el abono se suma a la cuota; «al terminar otra deuda»; errores con 400.
  - Presupuesto del mes que viene, calendario y «Tu camino» con la tarjeta.
  - Respaldo versión 5, exportado e importado en otra cuenta de HabitFer:
    - la tarjeta, sus compras y su extracto quedan enlazados a los movimientos nuevos;
    - el fijo trae lo confirmado y lo omitido, y el plan queda en su crédito nuevo;
    - importarlo otra vez no suma nada;
    - lo de otra persona responde 404.
- **Navegador**, a 375 px, 768 px y 1280 px, en claro y oscuro:
  - Planear: calendario por mes y por quincena, confirmar un ingreso, fijos, presupuesto y salir de deudas.
  - Una tarjeta: próximo pago, compras con su vista previa, extractos y plan; «Pagar la tarjeta».
  - La pestaña Plan de un crédito.
  - «Dólares y euros»: traer la TRM, borrar una tasa y la calculadora.
  - Los valores en dólares con su equivalente en pesos.
  - El menú y la barra del teléfono sin desbordes.

**Fase 4:**

- **API**: 297 pruebas en `src/fernance` y 647 en toda la API, con el archivo privado de casos reales.
  - Motor (`engine-fase4.spec.ts`):
    - proyección: las vistas suman lo mismo, los días en rojo dentro de un mes que cierra bien y los variables por día;
    - escenarios, cambio de tasa y refinanciación;
    - estrategias: con 0 de más dan la proyección de hoy, y la avalancha nunca cobra más intereses que la bola de
      nieve;
    - el deslizador: pagar más nunca termina después;
    - salud, capacidad y metas.
  - Servicios con Prisma simulado (`fernance-forecast.spec.ts`):
    - proyectar y comparar no escriben nada;
    - un escenario nuevo con fecha pasada o con una deuda que no existe responde 400, y uno guardado con un cambio
      vencido solo avisa;
    - el máximo de escenarios, la fecha de las metas, los fijos de la familia y el respaldo versión 6.
- **Web**: 150 pruebas con `node:test`; `tsc` sin errores en la API y la web; `vite build` correcto.
- **Esquema**: diff en seco contra el de la fase 3, en [`ferfinance-esquema-fase4.md`](ferfinance-esquema-fase4.md).
- **De punta a punta, en local**: dos guiones contra la API y la base, con 69 y 13 comprobaciones.
  - Proyección: el día en rojo aunque el mes cierre bien; las vistas por día, semana y quincena suman lo mismo que por
    mes; día por día a 12 meses responde 400.
  - Escenarios: proyectar y guardar no crean movimientos ni cambian saldos; con un escenario, la proyección cambia
    justo lo del escenario; fechas pasadas y deudas que no existen responden 400.
  - Estrategias, deslizador, salud (carga, familia, patrimonio y tarjetas pasadas del cupo) y capacidad.
  - Metas: un fondo con el saldo de una cuenta, salir de una deuda, bajar la carga, conflictos, archivar y restaurar.
  - Movimientos con «Intereses y cargos»; un crédito en dólares sumado en pesos y uno en euros sin tasa, apartado.
  - Respaldo versión 6, importado en otra cuenta de HabitFer: escenarios y metas quedan enlazados a sus deudas nuevas;
    la segunda vez no suma nada; lo de otra persona responde 404.
- **Navegador**, a 375 px, 768 px y 1280 px, en claro y oscuro: las pestañas de Planear, el deslizador en Créditos y
  el filtro de Movimientos, sin desbordes. La consola no muestra errores nuevos.

## Pendientes y limitaciones conocidas

- **Fase 2:**
  - Solo se reversa el último pago; para corregir uno anterior hay que reversar los que vinieron después.
  - La fecha de un pago con abono no se corrige, porque decide cómo quedó la tabla: se reversa y se registra otra vez.
  - Pagar una cuota antes de que venza la paga tal como está en la tabla. Si el banco cobra menos intereses por
    pagarla antes, se marca «El banco me cobró exactamente este valor» y la diferencia queda como no cobrada.
  - Las cuotas que reemplaza un abono quedan guardadas pero no se ven en la pantalla; vuelven si se reversa el pago.
  - El rastro de cambios (`FinanceAudit`) no va en el respaldo.
- **Fase 3:**
  - **Intereses de las tarjetas.** Cuando un plan paga más de lo del banco, la proyección cobra un mes completo de
    intereses sobre lo que se debe, y lo dice como supuesto. El banco cobra por días y por la fecha de cada compra: el
    valor real llega en el extracto.
  - **La TRM** se trae con el botón; no se descarga sola cada día.
  - **Fijos.** Cambiar un fijo no cambia las veces ya confirmadas, porque esas son movimientos normales que se corrigen
    en Movimientos.
  - **Tarjetas en «Tu camino».** Entran las que tienen un pago planeado, un plan o un extracto (y, en otra moneda,
    una tasa). Las demás dejan la fecha sin deudas «Pendiente» y dicen qué falta.
  - **Planes contra lo real.** Los planes no avisan cuando lo pagado se aparta del plan: eso llega con las alertas de
    la fase 5.
  - **Calendario.** Muestra hasta 93 días por pedido; para ver más lejos está la Proyección.
- **Fase 4:**
  - **Estrategias y deslizador** simulan mes a mes: desde el primer pago de más, los intereses salen del saldo por la
    tasa mensual. El banco cobra por días, así que el valor real puede variar un poco.
  - **Lo que se compra con tarjeta** entra en la proyección cuando se paga la tarjeta (por su plan o su pago
    planeado), no el día de la compra.
  - **Gastos variables**: con poca historia, el promedio puede quedar en $ 0 o muy bajo; la persona puede escribir el
    valor en «Cambiar».
  - **Escenarios** se recalculan con los datos de hoy: no guardan cómo se veían el día en que se guardaron.
  - **Metas** no envían avisos: las alertas llegan en la fase 5.
- Importar un respaldo crea los créditos con ids nuevos y reconoce uno que ya existe por su id o por su nombre en la
  misma cuenta. Si se importan dos respaldos de fechas distintas en una cuenta nueva de HabitFer y entre uno y otro el
  crédito cambió de cuenta, queda duplicado. Pasaba igual antes de esta fase.
- La web se arma en un solo archivo de unos 2,7 MB (pasaba antes de esta fase); separarlo por apps queda para la
  fase 5 (rendimiento).

## Despliegue de la fase 1 (18 dic 2026)

- Entró solo esta fase (el servidor estaba en f2eecbc, igual que `main`).
- Diff en seco contra producción idéntico al de local: 30 `ADD COLUMN`, 2 `CREATE TABLE`, 1 `CREATE INDEX` y 3 llaves
  foráneas; ninguna sentencia peligrosa.
- Respaldo justo antes de encender, en `~/backups/` del servidor (`habitfer-antes-ff-creditos-f1-*.sql`).
- La API aplicó el esquema al arrancar, sin reinicios ni errores. Los conteos de créditos, cuotas, cuentas,
  movimientos y usuarios dieron igual antes y después, y los créditos de antes quedaron en modo `SIMPLE`.
- Lecciones para el próximo despliegue:
  - Un guion que se manda por `ssh … 'bash -s' < guion.sh` se corta si adentro corre `docker compose run` o
    `exec`, porque esos comandos se comen la entrada. Hay que copiar el guion al servidor y correrlo con
    `< /dev/null`.
  - El respaldo con `mysqldump` se hace con el usuario de la app (`MYSQL_USER` del contenedor `db`): la clave de
    `root` que guarda el contenedor ya no sirve.

## Despliegue de la fase 2 (19 dic 2026)

- Entró solo esta fase. El servidor estaba en 2c08708; `main` traía además 31b6f39, que solo cambia documentos.
- Diff en seco contra producción con el mismo contenido que el local: 5 `ADD COLUMN`, 3 `CREATE TABLE` y 7 llaves
  foráneas, ninguna sentencia peligrosa. Solo cambió el orden de dos `ALTER TABLE`.
- Respaldo justo antes de encender, en `~/backups/` del servidor (`habitfer-antes-ff-creditos-f2-*.sql`).
- Antes de construir, las imágenes que corrían quedaron con nombre: `habitfer-api:2c08708` y `habitfer-web:2c08708`.
  Sirven para volver atrás sin reconstruir (ver [`ferfinance-esquema-fase2.md`](ferfinance-esquema-fase2.md)).
- La API aplicó el esquema al arrancar, en menos de un segundo, sin reinicios ni errores.
- Datos:
  - Los conteos de créditos, cuotas, cuentas, movimientos y usuarios dieron igual antes y después.
  - Las huellas también dieron igual. Son un MD5 de todas las columnas de antes de las tablas de créditos, condiciones,
    cargos, cuotas, cuentas y movimientos: los datos que ya había quedaron idénticos, sin mostrar ninguno.
  - Las tablas nuevas quedaron vacías y las columnas nuevas con su valor por defecto. Todos los créditos siguen en
    modo `SIMPLE`.
- Desde afuera:
  - Sin sesión, las rutas de pagos pasaron de 404 (no existían) a 401 (existen y piden sesión).
  - Las páginas de HabitFer y los otros proyectos responden.
  - La web publicada trae las pantallas nuevas.

## Despliegue de la fase 3 (19 dic 2026)

- Entró solo esta fase. El servidor estaba en 2e65759; `main` traía además 70a50aa, que solo cambia documentos.
- Diff en seco contra producción con el mismo contenido que el local: 2 `ADD COLUMN`, 8 `CREATE TABLE`, 21 llaves
  foráneas y el `MODIFY` del enum de `FinanceAudit`. El enum tenía los cuatro valores de antes en el mismo orden, y el
  `MODIFY` solo agrega `CARD_UPDATED` y `CARD_REDEFERRED` al final. Solo cambió el orden de dos `ALTER TABLE`.
- Respaldo justo antes de encender, en `~/backups/` del servidor (`habitfer-antes-ff-creditos-f3-*.sql`).
- Antes de construir, las imágenes que corrían quedaron con nombre: `habitfer-api:2e65759` y `habitfer-web:2e65759`
  (ver [`ferfinance-esquema-fase3.md`](ferfinance-esquema-fase3.md)).
- La API aplicó el esquema al arrancar, en unos dos segundos, sin reinicios ni errores.
- Datos:
  - Los conteos de créditos, cuotas, pagos, rastro de cambios, cuentas, movimientos y usuarios dieron igual antes y
    después.
  - Las huellas también dieron igual. Esta vez cubren además los pagos, su reparto, el rastro de cambios y las
    categorías.
  - Las tablas nuevas quedaron vacías y ningún movimiento tiene `toAmount` ni `fxRate`.
  - Desde el servidor, la API alcanza datos.gov.co, así que «Traer la TRM» funciona en producción.
- Desde afuera:
  - Sin sesión, las 12 rutas nuevas que se probaron pasaron de 404 (no existían) a 401 (existen y piden sesión).
  - Las páginas de HabitFer y los otros proyectos responden.
  - La web publicada trae las pantallas nuevas: «Traer la TRM», «Pagar la tarjeta», «Salir de deudas» y «Agregar
    varias».
- Nadie revisó por dentro las pantallas con datos reales: eso lo hace la persona.

## Despliegue de la fase 4 (19 dic 2026)

- Entró solo esta fase. El servidor estaba en ea76676; `main` traía además ad1c756, que solo cambia documentos.
- Diff en seco contra producción idéntico, byte a byte, al local: 1 `ADD COLUMN`, 3 `CREATE TABLE` y 4 llaves
  foráneas, sin `DROP` ni `MODIFY`.
- Respaldo justo antes de encender, en `~/backups/` del servidor (`habitfer-antes-ff-creditos-f4-*.sql`).
- Antes de construir, las imágenes que corrían quedaron con nombre: `habitfer-api:ea76676` y `habitfer-web:ea76676`
  (ver [`ferfinance-esquema-fase4.md`](ferfinance-esquema-fase4.md)).
- La API aplicó el esquema al arrancar, en medio segundo, sin reinicios, errores ni respuestas 5xx.
- Datos:
  - Los conteos de créditos, cuotas, pagos, rastro de cambios, cuentas, movimientos, fijos, planes, tasas y usuarios
    dieron igual antes y después.
  - Las huellas también dieron igual. Esta vez cubren además las tablas de la fase 3 (tarjetas, compras, extractos,
    tasas, fijos y planes); la de los fijos, sin la columna nueva.
  - Las tablas nuevas quedaron vacías y ningún fijo quedó marcado como responsabilidad familiar.
- Desde afuera:
  - Sin sesión, las 12 rutas nuevas que se probaron pasaron de 404 (no existían) a 401 (existen y piden sesión).
  - Las páginas de HabitFer y los otros proyectos responden.
  - La web publicada trae los textos de las pantallas nuevas: el deslizador, las estrategias, las metas y el filtro
    de Movimientos.
- Nadie revisó por dentro las pantallas con datos reales: eso lo hace la persona.

## Cómo desplegar (cada fase, con el «sí» de la persona)

1. Revisar qué más trae `main` desde el último despliegue.
2. Fusionar `ferfinance` en `main`.
3. Antes de construir, dar nombre a las imágenes que corren (`docker tag <imagen> habitfer-api:<commit>`, igual la
   web), para volver atrás sin reconstruir.
4. Diff en seco del esquema contra producción: solo `ADD COLUMN`, `CREATE TABLE`, `CREATE INDEX` y
   `ADD FOREIGN KEY`, sin `DROP`. Compararlo con el diff local. La fase 3 trae además un `MODIFY` que solo agrega dos
   valores al final del enum de `FinanceAudit` (ver [`ferfinance-esquema-fase3.md`](ferfinance-esquema-fase3.md)).
5. Conteos y huellas de las tablas de FerFinance, y respaldo de la base justo antes de arrancar la API nueva.
6. Desplegar (la API aplica el esquema con `prisma db push`, sin `--accept-data-loss`) y verificar en producción que
   los conteos y las huellas dan igual y que los créditos de antes se ven igual.
