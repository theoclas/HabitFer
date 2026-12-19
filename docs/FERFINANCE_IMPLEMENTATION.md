# FerFinance: créditos con intereses — estado de la implementación

FerFinance pasa de registrar créditos como «total dividido en cuotas» a llevar tasas, intereses, seguros, tablas de
amortización y simulaciones. El trabajo va en cinco fases; cada una se muestra terminada y la siguiente arranca solo
con el «arranca» de la persona. Desplegar a producción siempre pide su «sí».

- Motor y fórmulas: [`ferfinance-motor-financiero.md`](ferfinance-motor-financiero.md).
- Cambios de la base de datos, diff en seco y cómo volver atrás: [`ferfinance-esquema-fase1.md`](ferfinance-esquema-fase1.md)
  y [`ferfinance-esquema-fase2.md`](ferfinance-esquema-fase2.md).

## Estado por fase

| Fase | Qué trae | Estado |
|---|---|---|
| 1 | Motor financiero y créditos con intereses | En producción desde el 18 dic 2026 (2c08708) |
| 2 | Pagos de verdad: pagos con reparto, abonos reales, reversar, refinanciar | En producción desde el 19 dic 2026 (2e65759) |
| 3 | Tarjetas, varias monedas, planes de pago y lo recurrente (quincenas) | Espera su «arranca» |
| 4 | Planear: proyección, escenarios, salud financiera, estrategias, objetivos, deslizador de «Tu camino sin deudas» | Espera su «arranca» |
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

## Pendientes y limitaciones conocidas

- **Fase 2:**
  - Solo se reversa el último pago; para corregir uno anterior hay que reversar los que vinieron después.
  - La fecha de un pago con abono no se corrige, porque decide cómo quedó la tabla: se reversa y se registra otra vez.
  - Pagar una cuota antes de que venza la paga tal como está en la tabla. Si el banco cobra menos intereses por
    pagarla antes, se marca «El banco me cobró exactamente este valor» y la diferencia queda como no cobrada.
  - Las cuotas que reemplaza un abono quedan guardadas pero no se ven en la pantalla; vuelven si se reversa el pago.
  - El rastro de cambios (`FinanceAudit`) no va en el respaldo.
  - Los intereses y cargos de los pagos salen aparte en Movimientos, en los totales del mes y en el CSV, pero todavía
    no son una categoría que se pueda escoger en los informes por categoría (fase 4, con la salud financiera).
- Las tarjetas de crédito siguen siendo cuentas; su deuda no entra todavía en «Tu camino sin deudas» (fase 3).
- El deslizador «¿Qué pasa si pagas más?» llega en la fase 4.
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

## Cómo desplegar (cada fase, con el «sí» de la persona)

1. Revisar qué más trae `main` desde el último despliegue.
2. Fusionar `ferfinance` en `main`.
3. Antes de construir, dar nombre a las imágenes que corren (`docker tag <imagen> habitfer-api:<commit>`, igual la
   web), para volver atrás sin reconstruir.
4. Diff en seco del esquema contra producción: solo `ADD COLUMN`, `CREATE TABLE`, `CREATE INDEX` y
   `ADD FOREIGN KEY`, sin `DROP`. Compararlo con el diff local.
5. Conteos y huellas de las tablas de FerFinance, y respaldo de la base justo antes de arrancar la API nueva.
6. Desplegar (la API aplica el esquema con `prisma db push`, sin `--accept-data-loss`) y verificar en producción que
   los conteos y las huellas dan igual y que los créditos de antes se ven igual.
