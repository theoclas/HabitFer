# FerFinance: créditos con intereses — estado de la implementación

FerFinance pasa de registrar créditos como «total dividido en cuotas» a llevar tasas, intereses, seguros, tablas de
amortización y simulaciones. El trabajo va en cinco fases; cada una se muestra terminada y la siguiente arranca solo
con el «arranca» de la persona. Desplegar a producción siempre pide su «sí».

- Motor y fórmulas: [`ferfinance-motor-financiero.md`](ferfinance-motor-financiero.md).
- Cambios de la base de datos, diff en seco y cómo volver atrás: [`ferfinance-esquema-fase1.md`](ferfinance-esquema-fase1.md).

## Estado por fase

| Fase | Qué trae | Estado |
|---|---|---|
| 1 | Motor financiero y créditos con intereses | En producción desde el 18 dic 2026 (2c08708) |
| 2 | Pagos de verdad: pagos con reparto, abonos reales, reversar, refinanciar | Espera su «arranca» |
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

## Ajustes al código de antes

- Recalcular un crédito ya no suma las cuotas reemplazadas (`SKIPPED`); la API las devuelve aparte, para que la lista
  de cuotas no las muestre como vigentes.
- Al cambiar la cuenta de un crédito, sus pagos viejos quedan fijos en la cuenta donde se hicieron: ya no se mueven
  ni reescriben saldos pasados.
- «Rehacer cuotas» queda solo para créditos `SIMPLE`. Los `FINANCIAL` usan el flujo nuevo, que nunca borra.
- Los pagos de créditos `FINANCIAL` aceptan centavos.
- El respaldo pasa a la versión 3 (columnas y tablas nuevas, conserva `SKIPPED`) y sigue aceptando las versiones 1
  y 2.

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

## Pendientes y limitaciones conocidas

- Los abonos de la fase 1 son solo simulación; registrarlos de verdad llega en la fase 2.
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

## Cómo desplegar (cada fase, con el «sí» de la persona)

1. Revisar qué más trae `main` desde el último despliegue.
2. Fusionar `ferfinance` en `main`.
3. Respaldo de la base de producción antes de arrancar la API nueva.
4. Diff en seco del esquema contra producción: solo `ADD COLUMN`, `CREATE TABLE`, `CREATE INDEX` y
   `ADD FOREIGN KEY`, sin `DROP`.
5. Desplegar (la API aplica el esquema con `prisma db push`, sin `--accept-data-loss`) y verificar en producción
   que los créditos de antes se ven igual.
