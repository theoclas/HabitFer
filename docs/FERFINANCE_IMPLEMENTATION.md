# FerFinance: créditos con intereses — estado de la implementación

FerFinance pasa de registrar créditos como «total dividido en cuotas» a llevar tasas, intereses, seguros, tablas de
amortización y simulaciones. El trabajo va en cinco fases; cada una se muestra terminada y la siguiente arranca solo
con el «arranca» de la persona. Desplegar a producción siempre pide su «sí».

- Motor y fórmulas: [`ferfinance-motor-financiero.md`](ferfinance-motor-financiero.md).
- Cambios de la base de datos, diff en seco y cómo volver atrás: [`ferfinance-esquema-fase1.md`](ferfinance-esquema-fase1.md),
  [`ferfinance-esquema-fase2.md`](ferfinance-esquema-fase2.md), [`ferfinance-esquema-fase3.md`](ferfinance-esquema-fase3.md),
  [`ferfinance-esquema-fase4.md`](ferfinance-esquema-fase4.md), [`ferfinance-esquema-fase5.md`](ferfinance-esquema-fase5.md),
  [`ferfinance-esquema-conciliacion.md`](ferfinance-esquema-conciliacion.md),
  [`ferfinance-esquema-integridad.md`](ferfinance-esquema-integridad.md),
  [`ferfinance-esquema-dolares.md`](ferfinance-esquema-dolares.md) y
  [`ferfinance-esquema-salud.md`](ferfinance-esquema-salud.md).
- El informe final que pide la sección 35 de la especificación está justo después del estado por fase.

## Estado por fase

| Fase | Qué trae | Estado |
|---|---|---|
| 1 | Motor financiero y créditos con intereses | En producción desde el 18 dic 2026 (2c08708) |
| 2 | Pagos de verdad: pagos con reparto, abonos reales, reversar, refinanciar | En producción desde el 19 dic 2026 (2e65759) |
| 3 | Tarjetas, varias monedas, planes de pago y lo recurrente (quincenas) | En producción desde el 19 dic 2026 (ea76676) |
| 4 | Planear: proyección, escenarios, salud financiera, estrategias, objetivos, deslizador de «Tu camino sin deudas» | En producción desde el 19 dic 2026 (db9f065) |
| 5 | Pulir: gráficas, Excel y PDF, alertas, «¿Puedo permitirme esta compra?», rendimiento, informe final | En producción desde el 19 dic 2026 (a0ca773) |

Después de las cinco fases llegó un módulo aparte, **Responsabilidades**: el arriendo, los servicios, las suscripciones
y los pasajes, por grupos, con lo pagado y lo que falta del mes. Está en producción desde el 19 dic 2026 (5045807).
El detalle está en [Responsabilidades: qué se puede hacer](#responsabilidades-qué-se-puede-hacer).

Luego llegó la pantalla **Balance**: qué entró, qué salió, cuándo y en qué, con gráficas, para ver el orden de la vida
económica y no solo los créditos. No cambia la base de datos. Está en producción desde el 19 dic 2026 (38ad441). El
detalle está en [Balance: qué se puede hacer](#balance-qué-se-puede-hacer).

Después se arregló el calendario del rango en el teléfono y la tableta: se salía de la pantalla (ver
[Ajustes al código de antes](#ajustes-al-código-de-antes)). Solo cambia la web. Está en producción desde el 19 dic 2026
(3a6598d).

Desde el 20 dic 2026 va una **auditoría de créditos, balance y proyecciones**, en seis fases. La fase 1 (números exactos
de los créditos) está en producción desde el 21 dic 2026 (82c5f16). La fase 2 (conciliar con el banco) está en
producción desde el 28 dic 2026 (79d8239). La fase 3 (integridad del balance) está en producción
desde el 28 dic 2026 (5877aac). La fase 4 (créditos en dólares) está en producción desde el
28 dic 2026 (60dbd88). La fase 5 (salud financiera) está en
producción desde el 28 dic 2026 (b3c8958). La fase 6 (tablero de créditos con gráficas), la última, está en
producción desde el 29 dic 2026 (cddd805). El detalle está en [Auditoría de créditos](#auditoría-de-créditos-desde-el-20-dic-2026).

## Auditoría de créditos (desde el 20 dic 2026)

La persona pidió revisar de punta a punta los créditos, el balance, los movimientos y las proyecciones, porque la tarjeta
de Créditos no cuadraba con sus cuentas. El plan va en seis fases. Cada una arranca con su «arranca» y cada despliegue
pide su «sí».

| Fase | Qué trae | Estado |
|---|---|---|
| 1 | Números exactos de los créditos | En producción desde el 21 dic 2026 (82c5f16) |
| 2 | Conciliar con el banco | En producción desde el 28 dic 2026 (79d8239) |
| 3 | Integridad del balance | En producción desde el 28 dic 2026 (5877aac) |
| 4 | Créditos en dólares | En producción desde el 28 dic 2026 (60dbd88) |
| 5 | Salud financiera | Espera su «arranca» |
| 6 | Tablero de créditos con gráficas | Espera su «arranca» |

**Reglas de la auditoría:**
- No se tocan los datos de la persona: en producción solo se leyó, nada se borró ni se cambió.
- La fase 1 no cambia la base de datos: ni tablas, ni columnas, ni migraciones.
- Sus cifras, sus casos y el informe con sus números viven en su carpeta privada, fuera de git. Este documento no lleva
  cifras de nadie; tampoco la lista de sus registros que conviene revisar (está en el informe privado).
- Las reglas financieras viven en el motor (`api/src/fernance/engine/`), con decimales y redondeo de centavos, mitad
  hacia arriba. La API dice si cada cifra es real, estimada o proyectada, y la web solo muestra.

### Fase 1: errores, causa y arreglo

| # | Error | Causa | Arreglo |
|---|---|---|---|
| 1 | «Debes», «Tu camino» y «Deuda hoy» no eran lo que se debe hoy: sumaban las cuotas pendientes con sus intereses futuros, con tres cálculos distintos (uno en la web) | No existía el concepto de deuda de hoy: cada pantalla sumaba lo que falta de las cuotas | `engine/debt-position.ts`: la deuda de hoy es lo que pide «Cancelar todo»; el resumen la trae por crédito y en total (2e61eb1) |
| 2 | «Cada mes se van» sumaba lo que se libera al terminar cada deuda, no lo que se paga cada mes | `monthlyCommitted` era la suma de `freedMonthly` | Es el compromiso de cada mes desde el próximo mes, sin pagos únicos ni abonos únicos (c5772ef) |
| 3 | Lo que se libera usaba el último pago, que suele ser la cuota parcial | `freed` tomaba el último pago de la proyección | Lo de siempre de los dos últimos pagos, la cuota del contrato si queda uno, y de dónde sale (c5772ef) |
| 4 | Los pagos únicos salían como plata que se recupera «al mes» | No se distinguía una deuda de un solo pago | Tipo de liberación `ONE_TIME`: «pagas $X y queda en cero», nada al mes (c5772ef) |
| 5 | «Capital pendiente» no restaba lo ya abonado a capital de una cuota pagada en parte; Planear heredaba el error | Tomaba el saldo inicial de la primera cuota pendiente, sin mirar los repartos | Saldo inicial de la primera cuota pendiente menos el capital ya cubierto de las cuotas pendientes (2ebf213) |
| 6 | «Cancelar todo» no cobraba los seguros y cargos ya causados | Al calcular el pago no les dejaba lugar | `settlesCharges`: la cancelación paga lo causado; aviso del seguro del periodo en curso (2e61eb1) |
| 7 | «Otros cargos pendientes» podía dejar la primera cuota por encima de la cuota escrita, sin aviso | El motor los suma aparte de la cuota | Aviso `FIRST_ABOVE_INSTALLMENT`, que sugiere anotarlo como causado en el seguro (b961cba) |
| 8 | Un pago planeado menor que la cuota solo avisaba con plan armado; un pago menor que la cuota nunca avisaba | El aviso solo miraba los pasos del plan | `PLAN_BELOW_CONTRACT` también con el pago planeado; `PAYMENT_BELOW_INSTALLMENT` en Registrar pago (c5772ef, b961cba) |
| 9 | El deslizador «¿qué pasa si pagas más?» podía dar otra fecha que «Tu camino» | Usaba otra deuda y otro compromiso | Toma la deuda de hoy y el compromiso de «Tu camino»; una prueba con 300 grupos al azar lo confirma (b961cba) |
| 10 | «Seguros y cargos» se contaba de tres maneras, y la mora iba revuelta con ellos | Cada pantalla sumaba a su modo | Una sola cuenta (`pendingByPart`); la mora va aparte (`pendingLateInterest`) y tiene su columna (b961cba, 1b22384) |
| 11 | La proyección no contaba la mora de las cuotas | Planear tomaba solo intereses, seguros y cargos | Las cuotas entran con lo que de verdad falta de cada concepto, mora incluida (2ebf213) |
| 12 | Los servicios sumaban plata con números de JavaScript y otro redondeo | `roundMoney` con `Math.round` | `roundMoney` con decimales, mitad hacia arriba; el resumen y los totales suman con decimales (b961cba) |
| 13 | «Cuotas del mes» contaba una cuota pagada en parte como pendiente completa | Solo miraba si la cuota estaba pagada | Lo cubierto cuenta como pagado y solo falta el resto, igual que en el compromiso (e8e8c8f) |
| 14 | La «Cuota» de un crédito con mínimo anotado podía pedir más de lo que falta (un mínimo de extracto viejo después de unos abonos) | El mínimo mandaba siempre | La API la calcula (`requiredPayment`) y nunca pide más de lo que falta (1b22384, e8e8c8f) |
| 15 | Borrar un crédito con pagos borraba su historial | No se revisaba | Se bloquea y propone «Cancelar crédito» (b961cba) |
| 16 | El detalle del crédito no se refrescaba al guardar un plan; un pago recargaba dos veces; si el resumen fallaba, la tarjeta desaparecía | Cada parte recargaba por su lado | `dataVersion` en el detalle, un solo aviso por pago y una nota de error con «Reintentar» (1b22384) |
| 17 | El mes en que una deuda termina, «Planificado» mostraba todo lo presupuestado aunque solo quedara la última cuota | El compromiso sumaba lo presupuestado de cada pago | Lo planeado de un pago nunca pasa de lo que se paga (e56beb0) |
| 18 | El deslizador y las estrategias de Planear contaban un pago único como plata libre «al mes» («+$X/mes libres», «Plata libre en 6 y 12 meses», «paga $X/mes») | Usaban lo que se paga hoy a cada deuda, sin saber si era de un solo pago | Cada deuda trae `oneTime` y `freed`, de la misma proyección que «Tu camino»: un pago único dice «pago único» o «un solo pago de $X» y no suma a la plata libre |
| 19 | «Sin tarjetas el…» del deslizador no contaba las tarjetas anotadas como crédito (tipo «Tarjeta de crédito») y salía «—» | Solo miraba las tarjetas del módulo de tarjetas | También cuenta un crédito de tipo tarjeta (`creditCard`) |
| 20 | Con la próxima cuota abonada en parte, las estrategias y el deslizador tomaban como «lo que pagas al mes» solo lo que faltaba de ella («paga $X/mes» con unos pocos pesos) | Usaban lo que pide la próxima fila de la proyección, que es lo que falta de esa cuota | Cuenta la cuota completa, igual que la «Cuota» de Créditos (`nextPaid`); un pago único o una cuota ya vencida piden lo que falta. Cambia lo que se muestra, el orden de «Liberar flujo de caja» y «Combinada» y el alcance del deslizador, no las fechas ni los intereses simulados |

### Fórmulas: antes y ahora

| Cifra | Antes | Ahora |
|---|---|---|
| Capital pendiente | Saldo inicial de la primera cuota pendiente | Saldo inicial de la primera cuota pendiente − capital ya cubierto de las cuotas pendientes |
| Deuda de hoy | Suma de lo que falta de las cuotas (con intereses futuros) | Capital + intereses causados hasta hoy (con la convención de días del crédito) + seguros y cargos causados + mora: lo que pide «Cancelar todo» hoy. Estimada |
| Intereses futuros | — | Intereses de las cuotas pendientes − los ya causados |
| Total proyectado | Era la «deuda» | Suma de lo que falta de las cuotas = deuda de hoy + intereses, seguros, cargos y mora que faltan, al centavo |
| Lo de cada mes («Tu camino») | Suma de lo que libera cada deuda al terminar | Compromiso del mes siguiente: por deuda, lo que de verdad se paga (nunca menos que el contrato), sin pagos únicos ni abonos únicos |
| Mínimo del mes | — | Lo ya pagado de las cuotas que vencen ese mes + lo que la proyección pide ese mes |
| Planeado del mes | — | Lo ya pagado + lo presupuestado (tu plan o tu pago planeado; sin ninguno, el mínimo), nunca más de lo que se paga |
| Adicional | — | Lo que se paga de más que el contrato, sin los abonos únicos |
| Faltante | Solo una alerta en el Resumen | Lo que el plan o el pago planeado no cubre del contrato, con aviso |
| Lo que se libera | El último pago | Lo de siempre de los dos últimos pagos; la cuota del contrato si queda uno; nada al mes en un pago único; nada si otra deuda se lo lleva |
| Plata libre del deslizador y de las estrategias | Lo que se le pagaba cada mes a cada deuda terminada, también a un pago único | Lo que libera cada deuda según «Tu camino»: nada si era de un solo pago |
| «Sin tarjetas el…» | La última fecha de las tarjetas del módulo de tarjetas | También cuentan los créditos de tipo tarjeta |
| Lo que pide al mes cada deuda (estrategias y deslizador) | Lo que pide la próxima fila de la proyección | La próxima cuota completa: lo que falta más lo ya abonado; un pago único o una cuota vencida, lo que falta |
| Cuotas del mes | Pagado = cuotas pagadas; pendiente = valor completo de las pendientes | Pagado también cuenta lo cubierto; pendiente = lo que falta |
| Cuota de cada crédito | La calculaba la web: el mínimo, si no la próxima cuota | La calcula la API: el mínimo (nunca más de lo que falta), si no la próxima cuota completa, si no la de las condiciones |
| Redondeo | `Math.round` sobre números de JavaScript | Decimales, centavos, mitad hacia arriba |

Comprobaciones que siempre se cumplen, con pruebas al azar: deuda de hoy + costo pendiente = total proyectado, crédito por
crédito; la suma de lo que pide cada mes da lo que falta del contrato; sin plata adicional, el deslizador y Planear
terminan cada deuda el mismo día.

### API

- `GET /fernance/credits/overview` trae `debt` (por crédito y en total, de todos y la parte propia, en pesos) y, en
  `path`, la deuda de hoy (`currentDebt`), el total proyectado (`projectedTotal`), el compromiso de este mes y del
  siguiente (`commitment`) y, en cada deuda que termina, de dónde sale lo que se libera (`freedKind`, `redirectedTo`).
  `monthlyCommitted` es lo de cada mes desde el próximo mes.
- `GET /fernance/credits/commitment?month=AAAA-MM` (nueva): el compromiso de un mes por deuda, con las cuotas y los
  pagos de la proyección de donde sale cada valor.
- Cada crédito trae `requiredPayment`; la tabla y la vista previa traen `pendingLateInterest`.
- `GET /fernance/forecast/path` (el deslizador) y `POST /fernance/forecast/strategies`: cada deuda trae `oneTime`;
  `firstFreed` dice si la primera en terminar era de un solo pago, y la simulación trae lo que libera cada deuda
  (`freed`). Lo que pide al mes cada deuda (`obligation`) cuenta la próxima cuota completa, aunque ya tenga un abono.
- Todo se recalcula en el servidor y se filtra por la persona.

### Archivos

- **Motor:** `debt-position.ts` y `monthly-commitment.ts` (nuevos); `plan-projection.ts`, `schedule.ts`,
  `payment-plan.ts`, `charges.ts`, `extra-payment.ts`, `strategies.ts`, `errors.ts`, `types.ts` e `index.ts`.
- **API:** `fernance-credits.service.ts`, `fernance-credit-overview.utils.ts`, `fernance-credit-finance.service.ts`,
  `fernance-credit-payments.service.ts`, `fernance-credit-payments.utils.ts`, `fernance-plans.service.ts`,
  `fernance-forecast.service.ts`, `fernance.controller.ts`, `fernance.utils.ts` y `dto/plan.dto.ts`.
- **Web:** `pages/CreditsPage.tsx`, `pages/CreditDetailPage.tsx`, `components/credit/CommitmentSheet.tsx` (nueva),
  `DebtFreePath.tsx`, `AmortizationTable.tsx`, `RegisterPaymentSheet.tsx`, `CreditPaymentsPanel.tsx`,
  `SolvePreview.tsx`, `components/forecast/PayMoreSlider.tsx`, `components/forecast/StrategiesCard.tsx`,
  `components/FfHelp.tsx`, `credit-facts.ts`, `credit-form.ts`, `money.ts`, `types.ts`, `api.ts` y
  `theme/ferfinance.css`.
- **Pruebas:** `engine-debt-position.spec.ts`, `engine-monthly-commitment.spec.ts`, `engine-path-alignment.spec.ts`,
  `engine-avisos.spec.ts`, `fernance-audit.spec.ts` y `fernance-real-credits.spec.ts` (nuevas); se ajustaron
  `engine-fase3.spec.ts`, `engine-fase4.spec.ts`, `engine-payments.spec.ts`, `fernance-fase5.spec.ts` y
  `fernance-forecast.spec.ts`.

### Pruebas

- **Motor:** la deuda de hoy (con 300 créditos al azar), el compromiso del mes (con 500 deudas al azar: mínimo frente a
  planeado, pagos únicos, cuotas decrecientes, vencimientos en meses distintos y créditos registrados desde un saldo),
  los avisos, «Cancelar todo» con seguros causados, el deslizador frente a Planear (300 grupos al azar), un pago
  único, que no deja plata libre al mes ni en el deslizador ni en las estrategias, y lo que pide al mes una deuda con
  la próxima cuota abonada en parte.
- **Servicios, con Prisma simulado** (`fernance-audit.spec.ts`): el resumen, el compromiso, «Tu camino», el
  deslizador (con un pago único, una tarjeta anotada como crédito y una cuota abonada en parte), la cuota de cada
  crédito, las cuotas del mes y, con una base en memoria, registrar un pago, repetirlo con la misma clave, uno con el
  estado viejo, reversarlo y el aislamiento entre personas.
- **Casos reales (privados):** con `FERFINANCE_REAL_CASES` apuntando a `casos-reales.json` de la carpeta privada,
  `engine-real-cases.spec.ts` corre sus casos y `fernance-real-credits.spec.ts` lee `creditos-reales.json` de la misma
  carpeta (una copia de solo lectura de sus créditos), arma con el código de hoy el resumen, «Tu camino», el
  compromiso de los meses que pide, el deslizador y las estrategias, y compara con lo calculado a mano. Sin la variable, las dos se saltan.
  `FERFINANCE_REAL_PRINT=1` muestra las cifras calculadas, solo en la consola. Cómo refrescar la copia está en el
  `LEEME.md` de la carpeta privada.
- **Resultado (21 dic 2026):** 470 pruebas en `src/fernance` y 830 en toda la API, todas bien, con la carpeta privada;
  sin ella, 827 pasan y 3 se saltan. Web: 176 pruebas con `node:test`. `tsc` no da errores en la API ni en la web, y
  `vite build` arma la web.

### Revisión en el navegador (21 dic 2026)

Con datos de prueba aislados en la base local y números genéricos: un préstamo con seguro y una cuota pagada en parte,
un préstamo de un amigo de un solo pago ya vencido, una tarjeta con cuotas decrecientes y un pago planeado más bajo
que la cuota, una tarjeta con un mínimo viejo, un crédito cancelado con intereses causados y una moto. Se vio a 1280 y
a 375 px, en claro y en oscuro:
- los indicadores, «Tu camino», el deslizador, la hoja «¿De dónde sale?» (con las flechas de mes y las filas que se
  abren), la tabla de amortización, «Registrar pago» con un pago menor que la cuota, «Cancelar todo» con el aviso del
  seguro, el borrado bloqueado y las estrategias de Planear;
- cada cifra cuadró al centavo con la cuenta hecha a mano;
- la página de Créditos no se sale por el lado en ninguno de los dos anchos.

De esta revisión salieron los errores 18 y 19, y el 20 al revisar el deslizador y las estrategias con la copia privada.
Además, en el teléfono los totales y las tarjetas de «¿De dónde sale?» van uno por renglón: en dos o tres columnas la
cifra tapaba el nombre o se partía en dos renglones.

No se pudo ver con datos: la columna «Mora» de la tabla (los datos de prueba no tienen mora) y el aviso de «otros
cargos pendientes» en el formulario («Cambiar condiciones» se bloquea con una cuota pagada en parte). Los dos tienen
pruebas.

### Despliegue

En producción desde el 21 dic 2026 (82c5f16). El detalle está en «Despliegue de la fase 1 de la auditoría de
créditos», más abajo. La fase 1 no tiene nada pendiente.

### Fase 2: conciliar con el banco

**Qué se puede hacer:**
- En el detalle de un crédito, «Conciliar con el banco» pide lo que dice el extracto: la fecha, el capital, los intereses
  corrientes y de mora, los seguros, los otros cargos, el saldo total, la próxima cuota y su fecha. Basta el capital o el
  saldo total; un campo vacío quiere decir «el extracto no lo dice», no cero.
- Mientras se escribe, sale la tabla Concepto | FerFinance | Banco | Diferencia (banco − FerFinance) y de dónde puede salir
  cada diferencia. Hasta un peso se toma como igual.
- «Solo guardar» deja la comparación en el historial y no cambia el crédito.
- «Ver la corrección» muestra el crédito antes y después, y si con ella el extracto cuadra. Solo se aplica al tocar
  «Aplicar la corrección».
- Si el banco cobra otra próxima cuota, se escoge: dejar la de FerFinance, cambiar solo la próxima o cambiar todas. Si la
  diferencia es la forma de contar los días, se puede tomar la del banco.
- El historial está en «Condiciones», con «Deshacer» en la última corrección.

**Cómo salió la comparación:**

| Estado | Qué quiere decir |
|---|---|
| Cuadra | Todo es igual, hasta un peso |
| Diferencias normales | El banco cuenta distinto, pero la deuda es la misma: no hay nada que corregir |
| No cuadra | Hay algo por revisar o corregir |

**De dónde puede salir una diferencia** (`engine/reconcile-causes.ts`). Cada causa dice si da exacto, si es lo más
probable o si hay que revisarla, y qué hacer:
- **Pagos:** uno que no está en FerFinance, uno que el banco todavía no cuenta, uno repetido o un abono con otra fecha.
- **Intereses:** los días contados de otra forma, otra fecha de corte, otra tasa o el interés de la cuota entera.
- **Seguros y cargos:** uno que falta, uno con otro valor, uno que el extracto no muestra o uno que todavía corre.
- **Cuotas:** ya pagada para el banco, vencida, con otra fecha, en fin de semana o con otro valor.
- **El extracto:** partes que no suman el total o un «total» que es solo el capital.
- Si nada lo explica, lo dice. Nunca inventa una causa.

**Reglas:**
- **Nada se corrige solo.** Comparar no guarda; corregir pide ver la vista previa, y la API solo aplica lo mismo que se
  vio (lleva una huella). Si el crédito cambió mientras tanto, responde 409 y hay que verlo otra vez.
- **Una corrección es una versión nueva de las condiciones.** Las cuotas de antes quedan guardadas como reemplazadas.
  Nunca toca pagos, cuentas ni movimientos.
- **Deshacer deja todo como estaba**, mientras no haya pagos ni cambios después. Si los hay, dice cuál lo impide. Las
  correcciones se deshacen de la última a la primera.
- **Lo ya pagado no se pierde:** lo abonado a una cuota reemplazada sigue contando como pagado.
- **Un crédito ya pagado** se puede comparar, pero no corregir: si el banco todavía cobra algo, el camino es el pago.
- **Un crédito cancelado** se reactiva primero, y uno sencillo (sin condiciones) no tiene el botón.

**API:**
- `POST /fernance/credits/:id/reconcile/preview`: compara y, con `correct`, muestra la corrección. No guarda.
- `POST /fernance/credits/:id/reconciliations`: guarda la comparación y, con `apply`, aplica la corrección en la misma
  transacción. Lleva una clave de una sola vez: un doble clic no la repite.
- `GET /fernance/credits/:id/reconciliations`: el historial.
- `POST /fernance/credit-adjustments/:id/undo`: deshace una corrección.
- El respaldo pasó a la versión 8 y trae las conciliaciones. Al importarlo, las correcciones quedan como historia y ya no
  se pueden deshacer.

**Base de datos:** solo agrega: dos tablas y ocho columnas que pueden ir vacías. El detalle, el diff y cómo volver atrás
están en [`ferfinance-esquema-conciliacion.md`](ferfinance-esquema-conciliacion.md).

**Archivos nuevos:**
- **Motor:** `reconcile.ts` (compara), `reconcile-causes.ts` (explica) y `reconcile-correct.ts` (arma la corrección).
- **API:** `fernance-reconcile.service.ts`, `fernance-reconcile.utils.ts`, `dto/credit-reconcile.dto.ts` y
  `finance-backup-reconcile.ts`.
- **Web:** `reconcile.ts` y, en `components/credit/`, `BankReconcileSheet.tsx`, `BankReconcileHistory.tsx` y
  `ReconcileParts.tsx`.

**Errores que salieron al construirla, ya arreglados:**
- Varios textos de antes repetían el número («Hay 1 Hay 1 cuota vencida»).
- Con todo el extracto escrito, una diferencia de intereses sin explicación no dejaba corregir y pedía un dato ya escrito.
- Si faltaba un dato para corregir, la pantalla lo decía, pero no llevaba al campo.

**Pruebas (28 dic 2026):** 940 en la API, con la carpeta privada, y 182 en la web, todas bien. `tsc` y `vite build`, sin
errores.
- **Motor:** cada causa con su caso y extractos armados al azar: la corrección deja el extracto cuadrado, y corregir con los
  mismos valores no cambia nada.
- **Servicio, con una base en memoria:** cuadrar, comparar sin guardar, doble clic, estado viejo, aislamiento entre
  personas, pagar y abonar después de corregir, deshacer, dos correcciones seguidas, seis tipos de crédito y el respaldo de
  ida y vuelta.
- **MySQL local, con datos de prueba:** en cinco créditos distintos, la columna FerFinance es igual a la deuda de hoy; tres
  peticiones a la vez aplican una sola corrección; dos «Deshacer» a la vez dejan el crédito, la tabla, las gráficas y el
  resumen igual que antes.
- **Casos reales (privados):** la columna FerFinance es igual a la deuda de hoy, y la corrección guardada da la misma tabla.
- **Navegador, a 375 y 1280 px, en claro y en oscuro:** comparar, corregir, aplicar, el historial, deshacer, «Solo guardar»,
  un crédito ya pagado al que el banco todavía le cobra y una cuota pagada en parte.

**Límite conocido:** «Cambiar condiciones» no conserva el día 29, 30 o 31 si la próxima cuota cae en un mes más corto. La
corrección con el banco sí lo conserva.

### Fase 3: integridad del balance

**Qué cambia para la persona:**
- **El saldo inicial tiene fecha.** «¿De qué día es ese saldo?» en la cuenta. Es el saldo al empezar ese día: lo anotado de
  antes queda como historia («Antes de tu saldo inicial») y no se resta otra vez. Sin fecha, todo cuenta como antes.
- **Cambiar el saldo inicial pregunta primero.** Dice de cuánto a cuánto pasa el saldo de hoy y si el cuadre con el banco
  dejaría de coincidir. Cada cambio queda en el historial de la cuenta.
- **Un doble toque no duplica** un movimiento, una compra con tarjeta ni un cuadre, tampoco si se cae la señal y se reintenta.
- **Avisa si parece repetido:** un gasto con el mismo valor (hasta 5 días antes o después) que un pago de crédito, una cuota
  o un pago de tarjeta ya registrado. Pregunta y no lo anota solo; con «Es otro, anotarlo» se guarda.
- **Un gasto puede pagar una responsabilidad.** Si la categoría es la de una responsabilidad pendiente, ofrece marcarla. Y al
  marcarla desde Responsabilidades, muestra los gastos que ya la pagan («Es este»). No se resta dos veces. Al deshacer, ese
  gasto se queda.
- **Todas las pantallas suman igual.** El Resumen, el Balance, Movimientos, el Excel, el CSV y el saldo de las cuentas.
- **Borrar una cuenta** ya no convierte una transferencia en ingreso o gasto: queda como ajuste, por lo que de verdad llegó.
- **Datos guardados.** Si no hay señal o el servidor no responde, lo dice: «ves datos guardados de las 3:45 p. m.».

**Errores, causa y arreglo:**

| Error | Causa | Arreglo |
|---|---|---|
| El CSV y las pantallas daban cifras distintas para las cuotas | La regla de «pagada con Pagar» estaba copiada en 6 lugares | Una sola: `fernance-credit-outflows.ts` |
| Los totales de Movimientos se quedaban cortos con mucha historia | Se leían 5.000 filas como máximo | Se suma todo; solo la lista se corta |
| Un pago viejo anotado después bajaba el saldo de hoy | El saldo inicial no tenía fecha | `openingDate` |
| Cambiar el saldo inicial cambiaba toda la historia en silencio | No había aviso ni rastro | Confirmar (409 `OPENING_CHANGE`) e historial |
| Un doble toque duplicaba gastos, compras y ajustes | Solo los pagos de créditos tenían clave | `FinanceRequestKey` |
| Un cuadre desde dos pestañas ajustaba dos veces | Las dos leían el mismo saldo | La cuenta se aparta mientras se cuadra |
| Una responsabilidad pagada a mano seguía pendiente y la proyección la volvía a contar | Un gasto anotado no se podía enlazar | `link` y `matches` |
| Borrar una cuenta en pesos dejaba «ingresos» en la de dólares | La transferencia pasaba a ingreso con el monto de la otra moneda | Ajuste con lo que llegó, en su moneda |
| La web y la API calculaban por su cuenta las cuotas de los créditos sin tasa | Fórmula copiada en la web | La calcula la API |

**El CSV** tiene 15 columnas: fecha, tipo, descripción, categoría, cuenta, cuenta destino, monto (con signo), moneda, llegó,
moneda de llegada, crédito, estado, capital, intereses y cargos, y por pagar. Lo pendiente va solo en «por pagar», así la
columna «monto» se puede sumar.

**API:**
- `idempotencyKey` (opcional) al crear movimientos, ingresos, compras con tarjeta y cuadres. Lo mismo con la misma clave
  devuelve lo que ya se guardó (`duplicate: true`); otra cosa con esa clave responde 409.
- `POST /fernance/transactions` responde 409 `LOOKS_REPEATED` si parece repetido; `confirmDuplicate` lo guarda. Devuelve
  `history` y `responsibility` (la que ese gasto podría pagar).
- `PATCH /fernance/accounts/:id` responde 409 `OPENING_CHANGE` si cambia el saldo; `confirmOpening` lo guarda.
- `GET /fernance/accounts/:id/opening-changes`: el historial.
- `GET /fernance/recurring/:id/matches` y `POST /fernance/recurring/:id/link`: marcar con un gasto ya anotado.
- `POST /fernance/credits/simple/preview` y `POST /fernance/credits/plan/preview`: las cuotas antes de guardar. No guardan.
- El respaldo pasa a la versión 9: fecha del saldo inicial, sus cambios y lo marcado con gastos ya anotados.

**Base de datos:** solo agrega: dos tablas y dos columnas. El detalle, el diff y cómo volver atrás están en
[`ferfinance-esquema-integridad.md`](ferfinance-esquema-integridad.md).

**Archivos nuevos:**
- **API:** `fernance-credit-outflows.ts`, `fernance-recurrence.utils.ts`, `fernance-request-keys.service.ts`,
  `fernance-lookalikes.service.ts`, `fernance-opening.utils.ts`, `fernance-integridad.spec.ts` y
  `testing/memory-prisma.ts` (la base en memoria de las pruebas; no entra en lo que se compila).
- **Web:** `api/savedData.ts` y, en `components/`, `SavedDataNotice.tsx` y `useCreateTransaction.tsx`.

**Pruebas (28 dic 2026):** 972 en la API, con la carpeta privada, y 185 en la web, todas bien. `tsc`, `nest build` y
`vite build`, sin errores.
- **Servicios completos, con una base en memoria:** las seis salidas cuadran al centavo cuenta por cuenta (también en
  dólares); transferencias propias; reversar un pago; más de 5.000 movimientos; la fecha del saldo inicial; el doble envío
  de cada cosa; lo que parece repetido; responsabilidades enlazadas; borrar una cuenta; aislamiento entre personas y el
  respaldo de ida y vuelta.
- **MySQL local, con datos de prueba:** seis envíos a la vez dejan un solo gasto; tres, una sola compra y un solo ajuste;
  dos cuadres distintos a la vez dejan el saldo del banco. Todas las pantallas cuadran en todas las cuentas.
- **Navegador, a 375 y 1280 px, en claro y en oscuro:** la fecha y el aviso del saldo inicial, el historial, la marca en
  Movimientos, el aviso de repetido, marcar y deshacer una responsabilidad, la vista previa del crédito y el aviso de datos
  guardados. El navegador de pruebas no deja instalar service workers: el aviso se vio con el `sw.js` compilado corriendo
  en el servidor de prueba.

**Límites conocidos:**
- El aviso de repetido compara valor, fecha y moneda. Si el banco cobró otro valor, no lo nota.
- Los movimientos en pesos se guardan sin centavos, como siempre; los pagos de créditos sí los llevan.
- Al importar un respaldo, dos movimientos iguales de verdad (misma fecha, cuenta, valor y nota) quedan como uno. Pasaba
  igual antes de esta fase.

### Fase 4: créditos en dólares

**Qué cambia para la persona:**
- **El crédito tiene su moneda.** Se escoge al crearlo («¿En qué moneda está la deuda?»). El saldo, las cuotas, el mínimo y
  el pago planeado van en esa moneda, aunque se pague desde una cuenta en pesos.
- **Cada pago guarda lo que salió de la cuenta.** «El cambio»: se escribe cuánto salió o a qué tasa. Propone la tasa de
  referencia, pero no guarda nada sin que la persona lo diga. La cuenta baja lo que de verdad salió.
- **«Tu deuda en pesos»** en el detalle: cuánto es hoy (estimado, con su tasa y fecha), cuánto era al anotarla, la diferencia
  en cambio, lo pagado por partes y las tasas usadas en cada pago.
- **La diferencia en cambio va aparte** de los intereses y del abono a capital, en el detalle, el Resumen, el Balance y
  Movimientos.
- **Pasar un crédito a otra moneda** (Condiciones › Datos generales). Se escriben los datos de hoy en la moneda nueva: el
  saldo no se convierte solo. El de antes queda cancelado con su historia. Se deshace mientras el nuevo no tenga pagos.

**La regla de las tasas, una sola para todas las pantallas:**

| Qué | Con qué tasa |
|---|---|
| Un pago hecho | La suya, guardada; no cambia después |
| Un pago sin cambio (cuenta y deuda en la misma moneda) | La de referencia de ese día, marcada como estimada |
| Lo que falta y los saldos de hoy | La de referencia más reciente (estimado) |
| Capital pagado y costo de la deuda al empezar | La tasa con que se anotó la deuda |

**Fórmulas** (en pesos; `engine/fx.ts`):
- Diferencia en cambio de un pago = capital pagado × (tasa del pago − tasa con que se anotó la deuda).
- Diferencia en cambio de lo que falta = capital pendiente × (tasa de hoy − tasa con que se anotó).
- Lo que salió = capital a la tasa de cuando se anotó + costos a la tasa del pago + diferencia en cambio.

**Errores, causa y arreglo:**

| Error | Causa | Arreglo |
|---|---|---|
| Un crédito no podía estar en otra moneda que su cuenta | Tomaba la de la cuenta | `currency` propia (`currencySet`) |
| Un pago entre monedas restaba el mismo número en las dos | No se guardaba lo que salió | `accountAmount`, `fxRate` y `fxRateDate` |
| Había tres tasas distintas para lo mismo | Cada pantalla convertía por su cuenta | Una sola regla (arriba) |
| Planear empezaba el mes con otro saldo que el Balance, con cuentas en dólares | Valoraba el saldo con la tasa vieja | Los saldos, siempre con la más reciente |
| «Al terminar X» pasaba el mismo número a una deuda en otra moneda | No convertía | Convierte con la tasa de referencia |

**API:**
- `currency`, `fxBaseRate`, `fxBaseDate` y `replacesCreditId` al crear un crédito; la tasa y su fecha, también al editarlo.
- `accountAmount` o `fxRate` al pagar, al marcar una cuota y al corregir un pago. Si hacen falta y no vienen, responde 400
  `EXCHANGE_NEEDED`. La vista previa trae `exchange` con la propuesta.
- `GET /fernance/credits/:id/fx`: la posición en pesos y el historial de tasas.
- `POST /fernance/credits/:id/undo-currency`: vuelve al crédito de antes.
- El respaldo pasa a la versión 10.

**Base de datos:** solo agrega diez columnas. El detalle, el diff y cómo volver atrás están en
[`ferfinance-esquema-dolares.md`](ferfinance-esquema-dolares.md).

**Archivos nuevos:**
- **API:** `fernance-credit-currency.utils.ts`, `fernance-dolares.spec.ts` y `engine/engine-fx-credits.spec.ts`.
- **Web:** `fx-rates.ts`, `context/CurrencyContext.tsx`, `components/useReferenceRate.ts` y, en `components/credit/`,
  `ExchangeFields.tsx` y `CreditFxCard.tsx`.

**Pruebas (28 dic 2026):** 1.013 en la API, con la carpeta privada, y 193 en la web, todas bien. `tsc` y `vite build`, sin
errores.
- **Servicios completos, con una base en memoria:** pagar desde pesos y desde dólares, variación de la TRM, un abono todo a
  capital, corregir y reversar, el doble envío, pasar a otra moneda y deshacer, las pantallas cuadradas y el respaldo de ida
  y vuelta.
- **MySQL local, con datos de prueba:** 28 comprobaciones de punta a punta. Tres envíos a la vez dejan un solo pago, y al
  cambiar la tasa solo cambia el valor en pesos de lo que falta.
- **Navegador:** en el teléfono (375 px, oscuro), el detalle, el historial, marcar una cuota, editar, y pasar a otra moneda y
  deshacer. En el computador (1280 px, claro), el detalle, registrar un pago, Movimientos, Condiciones y el asistente.
  Cada pantalla se vio en uno de los dos temas, no en los dos.

**Límites conocidos:**
- Un crédito sin tasa de interés no separa capital y costos: toda la diferencia en cambio se mide sobre lo pagado.
- La TRM se trae cuando la persona toca «Actualizar dólar»; no se actualiza sola.
- La primera vez que se abre una cuenta nueva, dos lecturas a la vez de las categorías pueden dar un error 500 pasajero. Es
  de antes de esta fase.

### Fase 5: salud financiera

**Qué cambia para la persona (Planear › Salud):**
- **Se ve el mes de hoy** y, con las flechas, los 12 que siguen. Cada indicador muestra su cuenta con números.
- **«De dónde sale tu dinero libre»:** cada renglón de la cuenta, y las sumas dan. Lo ya pagado va con su valor real.
- **Lo extraordinario va aparte.** Una prima, unas cesantías, un CDT que se vence o un reembolso no suben los porcentajes. Se
  marca solo y se puede cambiar, en los fijos y en «Anotar». Balance y el presupuesto también lo separan.
- **«Cuánto aguantas con lo que tienes»:** mes por mes, hasta cuándo alcanza el dinero líquido.
- **«Cambiar mis límites»:** todos los límites se cambian. Son referencias personales, no las de un banco.
- **Un aviso nuevo** cuando se pasa un límite (uno solo, con todo lo que pasó).
- Sin un ingreso de cada mes anotado, lo dice y no da porcentajes.

**Fórmulas** (`engine/health.ts`):

| Indicador | Cuenta |
|---|---|
| Endeudamiento | Cuotas obligatorias del mes ÷ ingresos de cada mes |
| Esfuerzo planificado | Pagos planeados ÷ ingresos de cada mes |
| Dinero libre | Ingresos de cada mes − día a día − responsabilidades (las tuyas y las de tu familia) − pagos planeados |
| Capacidad de ahorro | Dinero libre ÷ ingresos de cada mes |
| Cobertura de gastos | Meses de obligaciones que paga el dinero líquido, después de lo que falta de este mes |

- Pagos planeados = cuotas obligatorias + lo vencido + lo que se paga de más + lo ya pagado a tarjetas − lo que ya se había
  pagado antes. Los abonos únicos van aparte.
- Límites de fábrica: endeudamiento 20, 30 y 40 %; esfuerzo 50 %; dinero libre 10 %; cobertura 3 meses; tarjeta 80 %.
- La cobertura no cuenta ingresos, inversiones ni cupos de tarjeta.

**Errores, causa y arreglo:**

| Error | Causa | Arreglo |
|---|---|---|
| Había dos fórmulas de «dinero libre» | Salud y el presupuesto la calculaban aparte | Una sola (`freeMoney`); el presupuesto dice «Queda para el día a día» |
| Una deuda compartida contaba completa en la carga | Se sumaba sin tu parte | Usa el mismo compromiso del mes que Créditos |
| No salía el mes actual | Empezaba en el siguiente | `current` |
| Una prima subía el ingreso mensual | No se podía distinguir | `extraordinary`, con regla automática |
| Un fijo pagado a mano contaba otra vez en el día a día | El promedio sumaba todo gasto suelto | `splitVariable` lo reconoce por categoría, fecha y valor |
| Ese fijo pagado a mano también quedaba pendiente en la cobertura | Solo miraba si estaba marcado | Cuenta como pagado |
| Una cuota adelantada se podía descontar en dos meses | El compromiso trae la cuota completa | Se resta lo pagado antes (`prepaid`) y sale en el mes en que se pagó (`paidApart`) |
| Una deuda terminada este mes desaparecía del compromiso del mes | Solo se leían las activas | Sigue en lo ya pagado de este mes, también en Créditos |

**API:**
- `GET /fernance/forecast/health` cambia de forma: `current`, `months`, `coverage`, `flags`, `limits` y `position`.
- `PUT /fernance/forecast/settings`: `effortAlertPct`, `minFreePct` y `minCoverageMonths`.
- `extraordinary` en los movimientos y en los fijos (sin valor: la regla automática).
- El respaldo pasa a la versión 11, y el CSV y el Excel dicen qué ingreso es extraordinario.

**Base de datos:** solo agrega cinco columnas. El detalle, el diff y cómo volver atrás están en
[`ferfinance-esquema-salud.md`](ferfinance-esquema-salud.md).

**Archivos nuevos:**
- **API:** `fernance-income.utils.ts`, `fernance-variable.utils.ts`, `fernance-salud.spec.ts` y `engine/engine-salud.spec.ts`.
- **Web:** `income.ts` e `income.test.ts`.

**Pruebas (28 dic 2026):** 1.044 en la API, con la carpeta privada, y 196 en la web, todas bien. `tsc` y `vite build`, sin
errores.
- **MySQL local, con datos de prueba:** 48 comprobaciones de punta a punta. Las líneas de los 13 meses suman, la cobertura da
  lo mismo que a mano, y una cuota adelantada con un abono se descuenta una sola vez.
- **Contra producción, solo leyendo:** el código nuevo corrió en un contenedor aparte, con las escrituras bloqueadas. Las deudas,
  las metas y el compromiso del mes que viene dieron igual (el de este mes suma ahora las deudas terminadas), y lo que salió en el mes según Salud es lo mismo que dice Balance, al centavo.
- **Navegador:** Salud en el teléfono (375 px) y en el computador (1280 px), en claro y en oscuro. Los fijos, Balance y
  «Anotar», solo en el teléfono y en oscuro.

**Cambios que se notan:**
- «Lo que te queda» en Metas y en «¿Puedo permitirme esta compra?» ya no cuenta los ingresos extraordinarios.
- El promedio del día a día baja si había pagos de deudas o de fijos anotados a mano.

**Límites conocidos:**
- Un ingreso suelto que no es extraordinario ni está en los fijos no se cuenta como de cada mes: la pantalla lo dice.
- Reconocer un fijo pagado a mano pide la misma categoría y un valor parecido (hasta 50 % de diferencia).

### Fase 6: tablero de créditos con gráficas

La pantalla Créditos responde de un vistazo cuánto se debe, cuánto toca este mes, cuándo se termina, qué deuda atacar
primero y cuánto se ahorra abonando. Sin cambios en la base de datos: todo es lectura o proyección, y nada se guarda.

**Qué se ve, en orden** (con botones para saltar a cada parte):

- **Tu camino** y los seis indicadores de la fase 1, como estaban.
- **Tu compromiso del mes** (este o el próximo): cuotas mínimas, pagos planificados, abonos adicionales, pagos
  extraordinarios, pagos realizados, lo que falta, qué parte del ingreso se va en deudas y cuánto queda. Sin ingreso
  mensual anotado no inventa el porcentaje: pide escribirlo.
- **Cómo baja tu deuda:** tres escenarios (solo las cuotas; tu plan; tu plan con abonos y las cuotas liberadas). La
  gráfica cambia entre pendiente, pagado, intereses y abonos, y la tabla compara fecha final, total por pagar, intereses y
  ahorro potencial. Se puede escribir un abono mensual y uno de una sola vez con su fecha.
- **¿Cuál deuda atacar primero?** Las cuatro estrategias de Planear, con su razón, su fecha y su ahorro.
- **¿En qué está repartida tu deuda?** Dona del capital por crédito; al tocar uno sale su detalle. Hasta ocho porciones; las
  demás se juntan en «Otros».
- **Tu flujo de caja:** ingresos, responsabilidades, cuotas y tarjetas, abonos, gastos personales, ahorro y dinero libre.
  Lo real va sólido y sale de los movimientos; lo proyectado va rayado y sale de los fijos y los planes.

Todas las gráficas tienen su tabla.

**Reglas de cálculo:**

- En cada mes de cada escenario: capital de hoy = pendiente + pagado, y lo pagado = capital + intereses + cargos, al centavo.
- Ahorro potencial = intereses y cargos pagando solo las cuotas − los del escenario. Si un escenario no termina, no se
  compara.
- De las deudas compartidas cuenta la parte propia; las de alguien a quien se ayuda no cuentan. La dona, como «Capital
  pendiente», las muestra completas, y la pantalla lo dice.
- Una tarjeta solo informa el mínimo de su último extracto. Desde ahí, «solo las cuotas» usa lo que se planea pagar, que
  cuenta como cuota y no como abono en los tres escenarios.
- Comprar con tarjeta no saca plata ese día: cuenta al pagarla, en «Cuotas y tarjetas». Las transferencias entre cuentas
  propias no son ni ingreso ni gasto.
- Dinero libre = ingresos − lo que sale, con la misma fórmula en lo real y en lo proyectado.
- Las partes de la dona siempre suman 100 % y su total es el capital pendiente del indicador.

**Error que se encontró y se corrigió:** con un paso «al terminar X, pasar a Y», las estrategias contaban dos veces la
cuota que X liberaba: en los pagos de Y y otra vez como plata libre. Ahora la que ya tiene destino no se suma
(`redirectedMonthly` en `plan-projection.ts`, `passedOn` en `strategies.ts`). Solo cambia para quien tenga un paso así.

**API:** `GET /fernance/forecast/dashboard` y `POST /fernance/forecast/evolution` (no guarda nada; valida los datos y tiene
límite de peticiones). `GET /fernance/credits/overview` trae además `distribution`.

**Archivos nuevos:** `engine/debt-evolution.ts`, `fernance-cashflow.utils.ts` y `fernance-dashboard.service.ts` en la API;
`dashboard.ts` y `components/dashboard/` (`CashflowCard`, `DebtDonut`, `DebtEvolutionCard`) en la web.

**Pruebas (29 dic 2026):**

- API: 1.073 pasan. Entre las nuevas: casos hechos a mano, 150 combinaciones al azar que cuadran al centavo, aislamiento
  entre usuarios y que el tablero no escribe nada. Web: 200 pasan. Tipos y construcción, bien.
- Las pruebas privadas con los créditos reales, fuera de git, siguen iguales.
- Base local con datos inventados: 41 comprobaciones entre pantallas, todas bien.
- Navegador, con datos inventados: a 375 y a 1280 px, en claro y en oscuro.
- Contra producción, solo leyendo: ver [el despliegue](#despliegue-de-la-fase-6-de-la-auditoría-de-créditos-29-dic-2026).

## Informe final (sección 35)

Resume las cinco fases. El detalle de cada una está más abajo y en los documentos enlazados. Ningún documento lleva
cifras de la persona.

### 1. Resumen de cambios

FerFinance pasó de registrar créditos como «total dividido en cuotas» a llevarlos como los lleva un banco: con tasas,
intereses, seguros, tablas de amortización y simulaciones. Lo de antes sigue funcionando igual.

| Fase | Lo que se puede hacer ahora |
|---|---|
| 1 | Registrar créditos con tasa, también los que van por la mitad. FerFinance calcula lo que falte: la cuota, el plazo, el capital o la tasa implícita. Completar la información de los créditos de antes, ver la tabla de amortización y simular abonos |
| 2 | Pagos de verdad con su reparto (cuota, abono o cancelar todo), abonos que reducen el plazo o la cuota, corregir y reversar pagos, y refinanciar viendo el ahorro, sin pagos duplicados |
| 3 | Tarjetas con extractos, compras a cuotas y rediferidos; pesos, dólares y euros con la TRM; fijos y quincenas; planes de pago y el calendario |
| 4 | Proyección hasta 36 meses, escenarios, cinco estrategias para salir de deudas, salud financiera, capacidad de endeudamiento, metas y el deslizador de «Tu camino sin deudas» |
| 5 | Créditos y su detalle con seis gráficas, Excel y PDF, avisos en la app y por fuera, «¿Puedo permitirme esta compra?», las metas en el calendario, rendimiento y la regresión de la sección 33 |

### 2. Arquitectura del motor financiero

- **Motor** (`api/src/fernance/engine/`):
  - es TypeScript puro y solo importa `decimal.js`;
  - calcula con 40 dígitos, redondea cada parte a centavos (mitad hacia arriba) y la última cuota cierra el saldo
    exacto;
  - una prueba falla si importa NestJS, Prisma o la base, así se puede sacar a un paquete aparte.
- **Servicios** (NestJS y Prisma): leen la base, le pasan los datos al motor y guardan en transacciones. Cuidan las
  reglas que dependen de los datos:
  - un pago resta una sola vez y lleva una clave contra duplicados;
  - un cambio pide la versión de las condiciones que se vio: si cambió, responde 409;
  - cada persona ve solo lo suyo: lo de otra responde 404.
- **Controladores**: piden sesión, validan todo con class-validator (también lo que ya calculó la web) y limitan los
  pedidos.
- **Web** (React y antd): muestra y pregunta. No repite fórmulas: pide los cálculos a la API.
- El detalle, archivo por archivo, está en [`ferfinance-motor-financiero.md`](ferfinance-motor-financiero.md).

### 3. Entidades modificadas

| Fase | Tablas nuevas | Columnas nuevas |
|---|---|---|
| 1 | `CreditTerms` (condiciones con versión) y `CreditCharge` (seguros y cargos) | En `Credit`: el modo, el tipo de deuda, el desembolso, el saldo a una fecha y los pagos. En `CreditInstallment`: las partes de la cuota, los saldos y el reemplazo |
| 2 | `CreditPayment`, `CreditPaymentAllocation` (el reparto de cada pago) y `FinanceAudit` (el rastro de cambios) | En `CreditInstallment` y `CreditTerms` |
| 3 | `CreditCardProfile`, `CreditCardStatement`, `CreditCardPurchase`, `FinanceFxRate`, `FinanceRecurring`, `FinanceRecurringOccurrence`, `FinancePaymentPlan` y `FinancePaymentPlanStep` | En `FinanceTransaction`: lo que llegó y la tasa real de una transferencia entre monedas |
| 4 | `FinancePlanningSettings`, `FinanceScenario` y `FinanceGoal` | `FinanceRecurring.family` |
| 5 | `FinanceAlertState` y `FinancePurchase` | Siete columnas de avisos en `FinancePlanningSettings` |

El documento del esquema de cada fase dice qué guarda cada tabla y qué reglas sostiene.

### 4. Migraciones necesarias

- No hay carpeta de migraciones. La API aplica el esquema al arrancar, con `prisma db push` y sin
  `--accept-data-loss`: si un cambio fuera a borrar algo, `db push` se niega y la API no arranca.
- Todas las fases solo agregan. Su diff en seco:

  | Fase | Diff en seco |
  |---|---|
  | 1 | 30 `ADD COLUMN`, 2 `CREATE TABLE`, 1 `CREATE INDEX` y 3 llaves foráneas |
  | 2 | 5 `ADD COLUMN`, 3 `CREATE TABLE` y 7 llaves foráneas |
  | 3 | 2 `ADD COLUMN`, 8 `CREATE TABLE`, 21 llaves foráneas y un `MODIFY` que agrega dos valores al final de un enum |
  | 4 | 1 `ADD COLUMN`, 3 `CREATE TABLE` y 4 llaves foráneas |
  | 5 | 7 `ADD COLUMN`, 2 `CREATE TABLE` y 2 llaves foráneas |

- Las cinco fases están en producción, la 5 desde el 19 dic 2026. La API aplicó cada esquema sola al arrancar, con
  los pasos del punto 11. En cada fase, el diff contra producción trajo las mismas sentencias que el local.

### 5. Fórmulas implementadas

Todas están, con sus casos especiales, en [`ferfinance-motor-financiero.md`](ferfinance-motor-financiero.md). Las
principales:

- **Tasas**: E.M. = (1 + E.A.)^(1/12) − 1 y E.A. = (1 + E.M.)^12 − 1 (nunca E.A. ÷ 12). Nominal con m
  capitalizaciones: N ÷ m. Diaria con 365 o 360 días.
- **Cuota fija**: C = P·i·(1 + i)^n ÷ ((1 + i)^n − 1); con tasa 0, P ÷ n.
- **Número de cuotas**: n = −ln(1 − P·i ÷ C) ÷ ln(1 + i), solo si la cuota cubre los intereses.
- **Capital**: P = C·(1 − (1 + i)^−n) ÷ i.
- **Tasa implícita**: Brent con bisección de respaldo (tolerancia 1e-12, hasta 200 vueltas) y TIR para flujos
  irregulares.
- **Intereses por días**: periodos iguales, Actual/365, Actual/360 o 30/360.
- **Reparto de un pago**: mora, intereses causados, seguros, cargos y, por último, capital.
- **Planear**:
  - la proyección va día por día;
  - carga financiera = cuotas obligatorias ÷ ingresos fijos;
  - la capacidad de endeudamiento es el menor de dos márgenes;
  - lo esperado de una meta va en línea recta.
- **Fase 5**:
  - lo que cuesta tener una compra se suma a la cuota de su crédito, y sus opciones se proyectan con el simulador de
    escenarios;
  - los avisos salen de reglas que se pueden revisar.

### 6. Endpoints creados o modificados

- **Creados**, todos con sesión y filtrados por la persona:
  - fases 1 y 2: el motor, los créditos con intereses, sus condiciones, la tabla, las simulaciones y los pagos. La lista
    está en [`ferfinance-motor-financiero.md`](ferfinance-motor-financiero.md);
  - fases 3, 4 y 5: tarjetas, tasas, fijos, planes, presupuesto, calendario, proyección, salud, estrategias,
    escenarios, metas, avisos, compras, gráficas y Excel. Sus tablas están en [Archivos](#archivos).
- **Modificados**, y siguen aceptando lo de antes:
  - `POST /api/fernance/credits` acepta el cuerpo de siempre (crédito `SIMPLE`) o el nuevo (`FINANCIAL`);
  - `PUT /api/fernance/credits/:id/plan` («Rehacer cuotas») queda solo para los créditos `SIMPLE`;
  - el resumen y los movimientos traen los pagos con su reparto, la moneda de los totales y las monedas sin tasa;
  - los movimientos aceptan `categoryId=credit-costs`;
  - el respaldo (`GET /api/fernance/export` y `POST /api/fernance/export/import`) va en la versión 7 y sigue
    aceptando de la 1 a la 6.
- **Límites por minuto**: 100 pedidos en general; 300 en el motor, las simulaciones y las comparaciones; 20 en los
  Excel; 3 en la prueba de avisos.

### 7. Componentes nuevos

En la web (`web/src/apps/fernance/`):

| Fase | Componentes |
|---|---|
| 1 | `CreditWizard`, `CompleteFinancialInfo`, `AmortizationTable`, `ExtraPaymentSimulator`, `DebtFreePath`, `CreditConditions`, `SolvePreview`, `RateInput`, `PercentInput`, `ChargesEditor`, `ManualScheduleEditor` y `FfHelp` |
| 2 | `RegisterPaymentSheet` y `CreditPaymentsPanel` |
| 3 | `PlanPage`, `CashCalendar`, `BudgetCard`, `RecurringList`, `RecurringFormModal`, `ConfirmOccurrenceModal`, `PlansList`, `PlanEditor`, `CardDetailPage`, `CardsSection`, `CardProfileModal`, `StatementModal`, `PurchaseModal`, `RedeferModal`, `FxRatesCard` e `InPesos` |
| 4 | `ProjectionView`, `ScenariosView`, `ScenarioEditor`, `ScenarioCompare`, `StrategiesCard`, `PayMoreSlider`, `HealthView`, `CapacityCard`, `GoalsView` y `GoalFormModal` |
| 5 | `CreditCharts` (las seis gráficas), `CreditPrintPage` y `CreditsPrintPage` (las hojas para imprimir), `AlertsCard` (los avisos y «Cómo te aviso») y `PurchaseView` («Comprar») |

Los servicios nuevos de la API están en [Archivos](#archivos).

### 8. Pruebas realizadas y resultados

| Pruebas | Fase 1 | Fase 2 | Fase 3 | Fase 4 | Fase 5 |
|---|---|---|---|---|---|
| API, en `src/fernance` | 154 | 186 | 240 | 297 | 352 |
| Toda la API | — | 536 | 590 | 647 | 712 |
| Web | 113 | 128 | 137 | 150 | 159 |

- Al cerrar la fase 5 pasan todas: las 712 de la API, con el archivo privado de casos reales, y las 159 de la web.
  Sin el archivo privado, su prueba se salta.
- `tsc` no da errores en la API ni en la web, y `vite build` arma la web.
- La regresión de la sección 33 tiene una prueba por cada una de las 12 propiedades (`fernance-regression.spec.ts`).
- Cada fase se probó de punta a punta en local, con guiones contra la API y la base. También en el navegador, a 375,
  768 y 1280 px, en claro y oscuro. El detalle está en [Pruebas y verificación](#pruebas-y-verificación).

### 9. Limitaciones conocidas

Están todas en [Pendientes y limitaciones conocidas](#pendientes-y-limitaciones-conocidas). Las que más se notan:

- **Intereses de las tarjetas**: la proyección cobra un mes completo sobre lo que se debe. El banco cobra por días y
  por la fecha de cada compra; el valor real llega en el extracto.
- **Estrategias y deslizador**: simulan mes a mes, y el banco cobra por días.
- **Pagos**: solo se reversa el último.
- **La web** es un solo archivo de unos 3,1 MB.
- **Los avisos** tardan unos 0,7 segundos con muchos datos.

### 10. Instrucciones para ejecutar la aplicación

En local, con Node 22 y Docker:

1. La base: `docker compose up -d` en la raíz (MySQL en el puerto 3308).
2. La API, en `api/`:

   ```bash
   cp .env.example .env
   npm install
   npx prisma db push
   npm run start:dev
   ```

   `prisma db push` crea las tablas en la base local (no hay carpeta de migraciones). La API queda en
   `http://localhost:4001/api`.
3. La web, en `web/`:

   ```bash
   cp .env.example .env
   npm install
   npm run dev
   ```

   La web queda en `http://localhost:5174`.
4. Las pruebas: `npm test` en `api/` (Jest) y en `web/` (`node:test`, pide Node 22). Los tipos: `npx tsc --noEmit` en
   cada una. La web de producción se arma con `npm run build`.
5. Los casos reales (opcional): con la variable `FERFINANCE_REAL_CASES` apuntando al archivo privado, `npm test` en
   `api/` también los corre. Sin ella, esa prueba se salta.

En producción corre en el servidor con `docker-compose.prod.yml`. Se despliega con los pasos del punto 11.

### 11. Instrucciones para aplicar las migraciones de forma segura

1. Revisar qué más trae `main` desde el último despliegue y fusionar `ferfinance`.
2. Dar nombre a las imágenes que corren (`habitfer-api:<commit>` y `habitfer-web:<commit>`), para volver atrás sin
   reconstruir.
3. Sacar el diff en seco contra la base de producción (`prisma migrate diff … --script`) y compararlo con el del
   documento del esquema. Solo puede traer `ADD COLUMN`, `CREATE TABLE`, `CREATE INDEX` y llaves foráneas. Si trae un
   `DROP`, no se sigue.
4. Contar las filas y sacar huellas (MD5) de las tablas de FerFinance. Justo antes de encender, respaldar la base con
   `mysqldump` (con el usuario de la app).
5. Desplegar. La API aplica el esquema con `prisma db push`, sin `--accept-data-loss`.
6. Verificar:
   - que los conteos y las huellas dan igual;
   - que las tablas nuevas están vacías;
   - que las rutas nuevas responden 401 sin sesión.

Nunca se usa `--accept-data-loss` ni `prisma migrate reset`, ni `prisma migrate dev` contra una base con datos. Nunca
se borran tablas ni registros. Para volver atrás, el documento del esquema de cada fase explica cómo: la API anterior
con `PRISMA_DB_PUSH=false` y las imágenes con nombre. Los pasos completos están en «Cómo desplegar», al final.

### 12. Recomendaciones futuras

- **Separar la web por apps**, para que FerFinance cargue solo al abrirla. Hoy todo va en un archivo de unos 3,1 MB,
  y es lo que más tarda en el teléfono.
- **Avisos más rápidos**: guardar el cálculo del día, que ya arma el resumen de la mañana, en vez de rehacerlo en cada
  visita.
- **Intereses de las tarjetas por días**, con la fecha de cada compra, para que la proyección se acerque más al
  extracto.
- **Reversar cualquier pago**, no solo el último, recalculando lo que vino después.
- **Leer el extracto del banco** desde un archivo que suba la persona, para cuadrar y anotar las compras sin
  escribirlas.
- **Traer la TRM sola cada día**, si la persona lo quiere.
- **Un respaldo más completo**, con el rastro de cambios y los avisos ocultos.
- **La fase 2 de la propuesta del 9 nov** («Que se anote solo») sigue pendiente.
- **Pruebas del navegador automáticas**: hoy son guiones locales y revisión a mano.
- **Una integración con IA**, si algún día se quiere, puede leer los datos estructurados de los avisos. Solo con la
  autorización de la persona: ningún dato financiero sale a servicios externos sin su permiso.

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
  mientras la cuenta no tenga movimientos, créditos, fijos ni compras. Un crédito nace en la moneda de su cuenta, o
  en la que se escoja (desde la fase 4 de la auditoría).
  - Pasar plata entre monedas es una transferencia que guarda lo que salió, lo que llegó y la tasa real: en Anotar
    aparece «Llegan USD…».
  - Lo que está en dólares o euros muestra también su equivalente en pesos, con la tasa de referencia y su fecha
    («≈ $ 3.024.120 en pesos»), en Cuentas, en el Resumen y en las tarjetas.
  - El Resumen y Movimientos dan los totales en la moneda de lo que se mira, o en pesos si se mezclan monedas. Si falta
    una tasa, lo dicen y no suman esa moneda.
  - **«Dólares y euros»**, en Cuentas:
    - «Actualizar dólar» (antes «Traer la TRM») la descarga de datos.gov.co (no envía nada) y «Escribir una tasa» guarda la de un día o una de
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

## Fase 5: qué se puede hacer

- **Créditos** (sección 23):
  - Cada crédito es una tarjeta con lo esencial a la vista: capital pendiente, cuota, avance del capital, el próximo
    pago y su estado («Al día», vencida…).
  - «Más datos» abre el resto:
    - capital original y capital pendiente, o lo que falta;
    - la tasa (E.A. y M.V.), la cuota obligatoria y el pago presupuestado;
    - las cuotas pagadas y las que faltan, el próximo vencimiento y cuándo terminas.
  - Acciones que funcionan: «Pagar cuota», «Ver detalle» y un menú con:
    - abonar a capital y simular un abono;
    - ver la amortización y el historial de pagos;
    - editar, y refinanciar (o completar la información, en un crédito sin tasa);
    - descargar en Excel e imprimir.

    Cada una abre el detalle en la pestaña, la hoja o la ventana que toca.
  - «Exportar», arriba: todos los créditos en Excel, o la hoja para imprimir.
- **Detalle de un crédito** (sección 24), con seis gráficas. Cada una tiene su leyenda y «Ver tabla» con los mismos
  valores:

  | Gráfica | Dónde está |
  |---|---|
  | El saldo: lo real hasta hoy y lo proyectado desde hoy | Resumen |
  | Capital frente a intereses y cargos, por año (con tasa) | Resumen, «Por año» |
  | Lo pagado frente a lo que tocaba, acumulado por mes | Historial de pagos (en un crédito sin tasa, Resumen, «Pagado») |
  | El impacto de los abonos: la tabla sin ellos frente a la de ahora | Historial de pagos |
  | Cómo se reparte cada cuota: capital, intereses y cargos | Amortización |
  | El plan original frente al actual | Proyección |

  - «Simular abono» sigue con su gráfica del antes y el después.
  - «Exportar»: el crédito en Excel (resumen, tabla de amortización, cuotas y pagos), o su hoja para imprimir.
- **Imprimir o guardar en PDF**: la hoja de un crédito (sus datos, sus gráficas y la tabla con totales) y la de todas
  las deudas. Se imprime con el diálogo del navegador, sin menús ni botones.
- **Excel**: además de los créditos, «Descargar Excel» en Movimientos (con los filtros de la pantalla) y en la
  Proyección. Lo calculado por FerFinance va marcado como estimado, y los supuestos van en su propia hoja.
- **Avisos** (sección 26):
  - La tarjeta «Avisos» del Resumen los muestra de lo urgente a lo bueno:
    - cuotas vencidas o por vencer;
    - el saldo proyectado en rojo, o un plan que depende de un ingreso que no ha llegado;
    - una quincena con más gastos que ingresos;
    - un pago planeado menor que el mínimo y las tarjetas cerca del límite;
    - el abono que más acorta un crédito y las metas atrasadas;
    - las deudas que terminan pronto y el capital que bajó este mes.
  - Cada aviso tiene «Ver», que lleva a donde se resuelve, y «Ocultar». Un aviso oculto vuelve si cambia; «Volver a
    mostrar» lo trae antes.
  - «Cómo te aviso»:
    - notificación, correo o WhatsApp, cada uno por aparte y apagados por defecto;
    - «Con cifras y nombres»: apagado, los mensajes solo dicen cuántos avisos hay;
    - con cuántos días de anticipación avisar y a qué hora llega el resumen del día;
    - «Guardar y enviar una prueba» lo manda ya.
  - Llega un resumen al día como máximo, solo con lo nuevo o lo que cambió. Lo bueno se queda en la app.
- **«¿Puedo permitirme esta compra?»** (sección 21), en la pestaña «Comprar» de Planear:
  - Se escriben el precio y la cuota inicial y, si se financia algo, la tasa y el plazo. Si se quiere, también los
    costos de tenerla (seguro, gasolina, mantenimiento, parqueadero, SOAT, impuestos y otros) y lo que se deja de
    gastar.
  - Calcula:
    - la cuota, los intereses y el total mientras se paga;
    - lo que cuesta tenerla al mes;
    - la carga financiera antes y después, y lo que queda al mes.
  - Compara seis opciones: comprar ahora, en 3 meses, en 6 meses, con más cuota inicial, de contado y seguir como vas.
    De cada una muestra el saldo más bajo, los días en rojo y cómo se termina, con una gráfica y su tabla.
  - Da una conclusión explicada con los números («Puedes comprar ahora», «Mejor de contado», «Alcanza, pero
    aprieta»…), con los supuestos.
  - Las compras se guardan (hasta 30) y se recalculan con los datos de hoy. Nunca mueven plata.
- **Calendario** (sección 25): la fecha de cada meta sale como una marca, con «Ver metas». No suma ni resta plata.
- **Más rápido**: con muchos datos, el Resumen pasa de 0,8 a 0,2 segundos (ver «Pruebas y verificación»).
- **Respaldo versión 7**:
  - lleva las compras guardadas y los días y la hora de los avisos;
  - las vías de los avisos llegan apagadas: se encienden en la cuenta nueva;
  - sigue aceptando las versiones 1 a 6, e importarlo otra vez no duplica nada.

## Responsabilidades: qué se puede hacer

Lo que se paga cada mes sin que sea una deuda: el arriendo, los servicios, las suscripciones, los pasajes. Es un módulo
aparte de las cinco fases. Por dentro son los fijos de gasto de la fase 3 (`FinanceRecurring` de tipo `EXPENSE`), así
que la base de datos no cambia. Lo que ya contaba los fijos las cuenta sin sumarlas dos veces: el calendario, la
proyección, la salud financiera, el presupuesto y «¿Puedo permitirme esta compra?».

- **Dónde está**:
  - en el computador, «Responsabilidades» en el menú, después de Planear;
  - en el teléfono, un botón arriba, antes de Cuentas, porque la barra de abajo ya está llena;
  - la tarjeta «Responsabilidades del mes» en el Resumen;
  - en Planear, el botón «Responsabilidades» y una nota en la pestaña «Fijos».
- **La pantalla** (`/app/fernance/responsibilities`), por mes y por cuentas, con el mismo selector del Resumen:
  - arriba, cuatro cifras:
    - lo del mes, con una barra de lo pagado y lo que falta;
    - lo que se pasó de la fecha sin marcar, también lo de meses anteriores; si no hay nada atrasado, lo que queda por
      pagar;
    - lo de un mes típico (estimado): lo de cada semana × 52 ÷ 12, lo de cada quincena × 2 y lo de cada año ÷ 12;
    - «Tus compromisos del mes» (estimado): las responsabilidades que salen de las cuentas más las cuotas de los
      créditos y las tarjetas, como en el presupuesto;
  - los grupos, cada uno con lo que suma al mes: vivienda, servicios, suscripciones, transporte, educación, salud y
    seguros, mascotas y otras;
  - cada responsabilidad muestra su valor, con «≈» si es aproximado. También muestra su día, la cuenta de donde sale y
    su estado: pagada, por pagar, vence hoy, se pasó la fecha o no aplicó;
  - con las flechas se ven los meses de atrás y de adelante; «Este mes» vuelve al de hoy.
- **Agregar**, con el botón o con una sugerencia de la pantalla vacía:
  - hay 19 sugerencias y «Otra». Cada sugerencia llega con su grupo, su categoría y su frecuencia:
    - vivienda: arriendo, administración y predial;
    - servicios: luz, agua, gas, internet y celular;
    - suscripciones: Netflix, Spotify y gimnasio;
    - transporte: pasajes, gasolina, parqueadero y SOAT;
    - educación: colegio o universidad;
    - salud y seguros: medicina prepagada y seguro;
    - mascotas;
  - el valor y «El valor cambia cada vez», para los que son aproximados (como la luz). Al pagar se escribe el real;
  - para los pasajes hay una ayuda: valor del pasaje × viajes al día × días al mes;
  - la frecuencia:
    - cada mes, en un día;
    - cada quincena, en dos días;
    - cada semana, desde una fecha;
    - cada año, en un mes y un día;
  - si el día de este mes ya pasó, «Contar también la de {mes}» la deja por pagar;
  - la cuenta de donde sale. Si es una tarjeta, el formulario avisa que se paga con la tarjeta;
  - la categoría y si es para la familia;
  - en «Más opciones»: desde, hasta, qué hacer si cae en fin de semana y una nota.
- **Las acciones**, todas con su efecto real:
  - «Pagar» abre la confirmación de los fijos con el valor sugerido, la fecha y la cuenta. Crea el movimiento de verdad
    en la cuenta, una sola vez;
  - «Deshacer el pago» borra ese movimiento, y el pago vuelve a quedar por pagar;
  - «No aplica» deja esa vez saltada, sin plata, y «Volver a contar» lo deshace;
  - «Editar» y «Pausar». Una pausada sale aparte y no suma. «Reanudar» la trae de vuelta: lo que tocaba mientras estuvo
    pausada queda como «no aplicó», para que no salga como atrasado.
- **La tarjeta del Resumen** muestra:
  - lo pagado de lo del mes, y lo que falta o lo que se pasó de la fecha;
  - hasta cuatro pagos, cada uno con «Pagar» ahí mismo;
  - sin responsabilidades, una invitación a agregar la primera.
- **Avisos**: las responsabilidades entran en la tarjeta «Avisos» y en el resumen del día. Salen por las mismas vías y
  con los mismos permisos de la fase 5:
  - «se pasó la fecha», o «N pagos sin marcar», es urgente;
  - «vence hoy», «vence mañana» o «vence en N días» sale según los días de anticipación;
  - el botón del aviso dice «Pagar» y abre la confirmación de ese pago.

## Balance: qué se puede hacer

Un estado de cuenta que se ve: lo que entró y lo que salió, cuándo y de qué. La API hace todas las cuentas con
decimales exactos (`GET /api/fernance/balance`) y la web solo dibuja. No cambia la base de datos: lee los movimientos,
los pagos a créditos, las responsabilidades y los ingresos fijos que ya existen.

- **Dónde está**:
  - en el computador, «Balance» en el menú de arriba, después de Resumen;
  - en el teléfono, «Balance» toma el lugar de «Movimientos» en la barra de abajo. Arriba de las dos pantallas hay dos
    pestañas, «Balance | Movimientos», para pasar de una a otra.
- **El periodo**: el mismo selector de Movimientos, por mes o por rango, y el selector de cuentas. Un periodo llega
  hasta un año (366 días). Por día hasta dos meses, por semana hasta medio año y si no por mes. Un periodo que todavía
  no empieza muestra un aviso con «Ver Planear», porque lo que viene está en Planear.
- **Tres formas de verlo**, con los botones «Gráficas | Día a día | Hoja» (la dirección guarda cuál: `?vista=dias` o
  `?vista=hoja`). Las tres muestran los mismos números. Las dos nuevas empiezan con un renglón de totales: entró, salió,
  te quedó y cuánto tienes, y aparte lo que falta.
  - **Día a día**: cada día con sus movimientos en cuadritos, cada uno con su nombre, su valor y el color de lo que es
    (entró, fijos, deudas, día a día). Al lado, con cuánto quedaste, y arriba en qué se fue («Deudas 80 % · Fijos 20 %»).
    Tocar un cuadrito dice el porqué: la cuenta, la categoría, el comercio, el capital y los intereses, y qué parte fue
    de lo que salió ese día. Lo proyectado va con borde punteado, y los días sin nada van juntos en un renglón. Llega
    hasta dos meses.
  - **Hoja**: cada concepto en su fila y cada fecha con movimientos en su columna, con el total de cada concepto, de cada
    grupo y de cada fecha, y con cuánto quedaste. Dos nombres iguales con otra mayúscula o tilde van en la misma fila. En
    periodos largos las columnas son semanas o meses, y el día a día va por categoría. Tocar un día lo abre en «Día a
    día». Pasar plata entre cuentas propias no sale en la hoja, porque no cambia el total.
- **Así va el mes** (o «Así fue», si ya terminó):
  - tres cifras: «Entró», «Salió» y «Te quedó» (verde si quedó, cobre si salió más de lo que entró). Debajo de cada
    una, lo que falta por entrar o salir (proyectado) o la comparación con el periodo anterior a la misma altura;
  - una franja «Proyectado»: si todo sale como está planeado, con cuánto terminaría el periodo y cuánto más o menos
    que al empezar. Dice siempre que no cuenta el día a día que aún no se anota y cuándo hay valores aproximados;
  - el cuadre: con cuánto empezó, cuánto hay hoy (o con cuánto terminó), y aparte las transferencias con otros libros
    y los cuadres con el banco;
  - «De cada $ 100 que entraron» (o «que salieron», si salió más): una barra con fijos, capital de deudas, intereses y
    seguros, cuotas sin desglose, día a día y lo que quedó.
- **Cuándo entra y cuándo sale**: barras por día, semana o mes. Lo que entró va hacia arriba y lo que salió hacia
  abajo, por grupos; lo proyectado va rayado y la zona de lo que viene, sombreada, con la línea «Hoy». Tocar una barra
  muestra el detalle de ese día (cada movimiento con su cuenta y, en las cuotas, capital e intereses) o de esa semana
  o mes (por grupos), con el saldo al final. Al pasar el mouse por un día salen los nombres de lo más grande, y desde el
  detalle se abre ese día en «Día a día». Se puede recorrer con las flechas del teclado. «Ver tabla» trae todo en
  una tabla.
- **La plata en tus cuentas, día a día** (o semana a semana, o mes a mes): una línea del saldo real y, punteada, la
  proyectada. Marca el punto más bajo, el de hoy, el más bajo que se espera y el del final.
- **De dónde entra**: los ingresos por categoría, con lo que llegó y lo que falta por llegar (rayado), y sus fechas.
  Si todavía no llega nada de una, se ve lo que se espera, atenuado.
- **En qué se va**, por grupos, y cada grupo lleva a sus movimientos:
  - Fijos: cada responsabilidad con lo pagado y lo que falta. Si todavía no se paga, se ve lo que se espera, atenuado.
    Lleva a Responsabilidades;
  - Deudas: cada crédito con su capital y sus intereses y seguros por separado, y «sin desglose» cuando el crédito no
    tiene tasa (nunca se inventa el reparto). Lleva a las cuotas pagadas y a los intereses y cargos en Movimientos, y
    cada crédito a su detalle;
  - Día a día: por categoría, con cuántos movimientos y qué parte del día a día. Cada categoría abre Movimientos con
    ese filtro.
- **El mapa de tu plata** (solo en el computador): de dónde entró cada peso y a dónde se fue, hasta hoy. Si salió más de
  lo que entró, la diferencia sale de «De lo que ya tenías».
- **Mes a mes**: los últimos seis meses, lo que entró y lo que salió por grupos, y lo que quedó. El mes en curso va
  hasta hoy.
- **Lo que te dice tu balance**: hasta cinco frases que salen de los movimientos con reglas fijas, sin inteligencia
  artificial. Por ejemplo: si salió más de lo que entró, si el saldo proyectado baja mucho, en qué categoría se va más
  el día a día (o que no hay gastos anotados), el punto más bajo, lo que quedó frente al periodo anterior, si los
  intereses vienen bajando o subiendo, qué cuotas no tienen desglose y lo que falta antes del final del periodo. Las
  que tienen acción traen su botón (anotar un gasto, ver el crédito, ver Créditos o Responsabilidades).
- **Reglas, para no contar nada dos veces** (las mismas del Resumen):
  - una transferencia solo cuenta si sale o entra de lo que se mira; pagar una tarjeta es pasar plata entre cuentas,
    porque la compra ya contó el día que se hizo;
  - lo pagado a un crédito cuenta el día real del pago, por lo que se pagó y en la cuenta de donde salió, una sola vez;
  - un gasto anotado a mano con la categoría de una responsabilidad activa cuenta como fijo;
  - lo proyectado son las responsabilidades, los ingresos fijos y las cuotas que faltan, de hoy al final del periodo.
    Nunca cambia los saldos reales;
  - lo que está en otra moneda se suma en pesos: cada movimiento con la tasa de su fecha y los saldos con la más
    reciente. Si falta una tasa, eso no se suma y la pantalla lo avisa.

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

**Fase 5, API** (`api/`):

- `prisma/schema.prisma`: las columnas de los avisos en `FinancePlanningSettings` y las tablas `FinanceAlertState` y
  `FinancePurchase` (ver [`ferfinance-esquema-fase5.md`](ferfinance-esquema-fase5.md)).
- `src/fernance/engine/` (nuevos): `alerts.ts` (los avisos), `purchase.ts` (las compras) y `credit-charts.ts` (las
  gráficas). Se ajustan `cashflow.ts`, para la fecha de una meta en el calendario, e `index.ts`.
- `src/common/xlsx.ts` (nuevo): escribe archivos de Excel sin librerías (zip con `zlib` y SpreadsheetML).
- `src/fernance/fernance-xlsx.service.ts` (nuevo): los cuatro Excel.
- `src/fernance/fernance-alerts.service.ts` y `fernance-alerts.controller.ts` (nuevos): los avisos, sus ajustes y el
  resumen del día. El controlador también tiene las rutas de las compras.
- `src/fernance/fernance-purchases.service.ts` (nuevo): las compras guardadas y su comparación.
- `src/fernance/dto/alerts.dto.ts` y `dto/purchase.dto.ts` (nuevos).
- `src/fernance/fernance-credit-finance.service.ts`: las series de las gráficas.
- `src/fernance/fernance-forecast.service.ts`: lo que los avisos y las compras necesitan de la proyección (una sola
  lectura de los datos para las seis opciones y el abono sugerido).
- `src/fernance/fernance-goals.service.ts`, `fernance-planning.service.ts` y `fernance-plans.service.ts`: las metas
  en el calendario y lo que necesitan los avisos.
- `src/fernance/fernance-ledger.service.ts` y `fernance-summary.service.ts`: rendimiento.
- `src/fernance/fernance.controller.ts` y `fernance.module.ts`: las gráficas, los Excel y el módulo.
- `src/fernance/finance-backup-forecast.ts`, `fernance-purchases.service.ts` y `finance-export.service.ts`: el
  respaldo versión 7.
- `src/mail/email-reminders.service.ts` y `mail-templates.ts`, `src/whatsapp/whatsapp-reminders.service.ts` y
  `whatsapp-text.ts`: el resumen de los avisos por correo y por WhatsApp (`financeAlerts`).

Rutas nuevas, todas con sesión y filtradas por la persona:

| Ruta | Para qué |
|---|---|
| `GET /api/fernance/credits/:id/charts` | Las series de las seis gráficas de un crédito, calculadas con el motor |
| `GET /api/fernance/export/xlsx/credit/:id` | Un crédito en Excel: resumen, tabla de amortización, cuotas y pagos |
| `GET /api/fernance/export/xlsx/credits` | Todos los créditos en Excel |
| `GET /api/fernance/export/xlsx/movements?…` | Los movimientos en Excel, con los filtros de la pantalla |
| `GET /api/fernance/export/xlsx/projection?…` | La proyección en Excel, con los filtros de la pantalla (todo estimado) |
| `GET /api/fernance/alerts` | Los avisos de hoy (también los ocultos), los ajustes y qué vías hay |
| `POST /api/fernance/alerts/dismiss` y `/restore` | Ocultar un aviso (vuelve si cambia) o volver a mostrarlo |
| `GET` y `PUT /api/fernance/alerts/settings` | Las vías, el detalle, los días de anticipación y la hora del resumen |
| `POST /api/fernance/alerts/test` | Envía ya el resumen de hoy por las vías encendidas (3 por minuto) |
| `POST /api/fernance/purchases/preview` | Compara una compra sin guardarla |
| `GET` y `POST /api/fernance/purchases`, `PUT` y `DELETE /api/fernance/purchases/:id` | Las compras guardadas (hasta 30) |
| `POST /api/fernance/purchases/:id/preview` | Compara una compra guardada con los datos de hoy |

Los Excel admiten 20 pedidos por minuto y llevan `Cache-Control: no-store`, como el respaldo. Las comparaciones de
compras admiten 300, como las del motor.

**Fase 5, web** (`web/src/apps/fernance/`):

- `components/credit/CreditCharts.tsx` (nuevo): las seis gráficas con su leyenda, «Ver tabla» y los supuestos.
- `credit-facts.ts` (nuevo, con sus pruebas): los datos de cada crédito para «Más datos» y la hoja para imprimir.
- `pages/CreditPrintPage.tsx` (nuevo): las hojas para imprimir de un crédito y de todos, en las rutas
  `/app/fernance/credits/:id/imprimir` y `/app/fernance/credits/imprimir`.
- `components/alerts/AlertsCard.tsx` (nuevo): la tarjeta «Avisos» del Resumen y «Cómo te aviso».
- `components/forecast/PurchaseView.tsx` (nuevo): la pestaña «Comprar» de Planear.
- `pages/CreditsPage.tsx` y `CreditDetailPage.tsx`: las tarjetas, las acciones, «Exportar» y las gráficas de cada
  pestaña.
- Otras pantallas que cambian:
  - `pages/DashboardPage.tsx`: los avisos;
  - `pages/PlanPage.tsx`: la pestaña «Comprar»;
  - `pages/MovementsPage.tsx` y `components/forecast/ProjectionView.tsx`: «Descargar Excel»;
  - `components/plan/CashCalendar.tsx`: las fechas de las metas;
  - `components/credit/CompleteFinancialInfo.tsx`: abre con el motivo elegido («Refinanciar»).
- `money.ts`: `keepMoneyTogether`, para que el signo de pesos no se separe de su número al partir una línea.
- `types.ts`, `api.ts`, `components/BackupCard.tsx`, `theme/ferfinance.css` y `src/router.tsx`.
- `web/sw/sw.template.js`: el service worker no guarda lo que llega con `Cache-Control: no-store`.

**Responsabilidades, API** (`api/src/fernance/`):

- `fernance-responsibilities.utils.ts` (nuevo):
  - los grupos y las 19 sugerencias;
  - el grupo de cada categoría;
  - el estado de cada pago del mes;
  - lo que se pasó de meses anteriores;
  - los pagos para los avisos (`responsibilityDues`).
- `fernance-responsibilities.service.ts` y `fernance-responsibilities.controller.ts` (nuevos): la vista del mes en
  `GET /api/fernance/responsibilities`. Recibe `month` (AAAA-MM), `book` (el selector de cuentas) y `breve=1`; la
  versión breve es la de la tarjeta del Resumen y no calcula los compromisos.
- `dto/responsibilities.dto.ts` (nuevo): la consulta y `RestoreRecurringDto` (`skipPaused`).
- `fernance-recurring.service.ts` y `fernance-planning.controller.ts`: `POST /recurring/:id/restore` acepta
  `{ "skipPaused": true }`.
- `engine/alerts.ts` y `fernance-alerts.service.ts`: los avisos de las responsabilidades (tipo `bill`).
- `fernance.module.ts`: registra lo nuevo.

**Responsabilidades, web** (`web/src/apps/fernance/`):

- `pages/ResponsibilitiesPage.tsx` (nuevo): la pantalla.
- `components/responsibilities/ResponsibilityFormModal.tsx` (nuevo): agregar y editar, con las sugerencias y la ayuda
  de los pasajes.
- `components/responsibilities/ResponsibilitiesCard.tsx` (nuevo): la tarjeta del Resumen.
- `responsibilities.ts` (nuevo, con sus pruebas): textos de estado, fechas, la ayuda de los pasajes y qué pago abre
  «Pagar».
- Otras pantallas que cambian:
  - `pages/DashboardPage.tsx`: la tarjeta;
  - `pages/PlanPage.tsx`: el botón y la nota de «Fijos»;
  - `layouts/FernanceShell.tsx`: el menú y el botón del teléfono;
  - `components/alerts/AlertsCard.tsx`: «Pagar» en los avisos que llevan a pagar.
- `types.ts`, `api.ts`, `theme/ferfinance.css` y `src/router.tsx`.

**Balance, API** (`api/src/fernance/`):

- `fernance-balance.utils.ts` (nuevo, puro y con sus pruebas): todo el cálculo. Los grupos, los tramos por día, semana
  o mes, los saldos día a día (reales y proyectados), de dónde entra, en qué se va, mes a mes, la comparación con el
  periodo anterior, el reparto de cada $ 100, las frases y las notas.
- `fernance-balance-days.utils.ts` (nuevo, puro): `days` («Día a día»), `sheet` («Hoja») y qué parte del día fue cada
  movimiento (`dayPct`). Agrupa lo que el balance ya contó, sin reglas nuevas.
- `fernance-balance.service.ts` y `fernance-balance.controller.ts` (nuevos): `GET /api/fernance/balance` con `from`,
  `to` y el selector de cuentas (`accountId` o `book`), con sesión y siempre filtrado por el usuario. Responde 400 si
  el periodo pasa de un año o si todavía no empieza.
- `fernance.module.ts`: registra lo nuevo.

**Balance, web** (`web/src/apps/fernance/`):

- `pages/BalancePage.tsx` (nuevo): la pantalla, con su carga, sus errores y sus estados vacíos.
- `components/balance/*` (nuevos): `BalanceHero` (las cifras, lo proyectado, el cuadre y cada $ 100),
  `BalanceDays` («Día a día»), `BalanceSheet` («Hoja»), `BalanceStrip` (los totales de esas dos vistas),
  `BalanceFlows` (las barras, la línea del saldo y el detalle del día), `BalanceSources`, `BalanceSpending`,
  `BalanceMap`, `BalanceMonths`, `BalanceInsights`, `BalanceTabs` y `parts.tsx` (muestras de color, barras, «Ver
  tabla»).
- `balance.ts` (nuevo, con sus pruebas): fechas y textos, escalas de las gráficas, montos (también los cortos de los
  ejes) y la forma del mapa. Junta «$» con la cifra para que nunca queden en renglones distintos.
- Otras pantallas que cambian:
  - `layouts/FernanceShell.tsx`: «Balance» en el menú y en la barra del teléfono, y la página empieza arriba al cambiar
    de pantalla;
  - `pages/MovementsPage.tsx`: las pestañas del teléfono y el filtro `?categoria=` en la dirección;
  - `components/PeriodPicker.tsx`: «Diciembre de 2026» en vez de «Diciembre De 2026».
- `types.ts`, `api.ts`, `theme/ferfinance.css` y `src/router.tsx`.

**Calendario del rango** (`web/src/apps/fernance/`):

- `components/PeriodPicker.tsx`: en el teléfono, un solo mes y cuál se ve, sin teclado, y la página se corre si el
  calendario queda cortado por abajo. En cualquier pantalla, el calendario se corre para no salirse por un borde.
- `theme/ferfinance.css`: los atajos arriba por debajo de 960 px, y por debajo de 768 px un solo mes, del ancho de la
  pantalla y con filas un poco más bajas.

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
    manda la última que guardó. Si no se sabe cuál fue, la escrita a mano.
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

**Fase 5:**

- **Excel sin librerías**: un escritor propio en la API (`src/common/xlsx.ts`, zip con `zlib` y un CRC32 propio).
  - El plan decía «una librería que carga solo al usarla». Se cambió por tres razones:
    - las cifras deben salir del servidor, porque la API manda;
    - el CSV ya funciona así;
    - el paquete `xlsx` de npm (0.18.5) está abandonado y tiene avisos de seguridad.
  - Lo calculado por FerFinance va marcado como estimado, y los supuestos van en su propia hoja.
- **PDF con el navegador**: hojas para imprimir con estilos de impresión. «Imprimir o guardar en PDF» abre el diálogo
  del navegador, sin librerías ni servicios externos.
- **Las gráficas salen de la API** (`GET /credits/:id/charts`) y la pantalla solo dibuja.
  - Los colores salen de las variables del tema, en claro y en oscuro, y se revisaron con el validador de paletas.
  - Cada gráfica tiene leyenda y «Ver tabla», así nada depende solo del color.
- **Avisos**:
  - salen de cálculos reales y de reglas que se pueden revisar; nada se adivina;
  - en la app se ven siempre. Por fuera solo salen si la persona enciende cada vía, y sin cifras ni nombres salvo que
    pida «con cifras y nombres»;
  - llega un resumen al día como máximo, a la hora elegida, solo con lo nuevo o lo que cambió. Lo bueno no sale de la
    app;
  - el día se marca antes de enviar: si algo falla, no se reintenta cada 10 minutos (al otro día se vuelve a mirar);
  - no se usa `ReminderLog` ni su enum, porque la versión anterior de la API no sabría leer un valor nuevo. Lo que pasa
    con cada aviso vive en `FinanceAlertState`;
  - los registros del servidor solo llevan conteos.
- **Compras**:
  - usan la comparación de escenarios de la fase 4, con una sola lectura de los datos para las seis opciones;
  - la conclusión mira los días en rojo y la capacidad de endeudamiento prudente;
  - se guardan solo los datos escritos, nunca el resultado, y nunca mueven plata;
  - el campo de la tasa no trae un valor de ejemplo, para no sugerir una tasa.
- **Respaldo versión 7**: lleva las compras guardadas y los días y la hora de los avisos.
  - Las vías de los avisos llegan apagadas: nada sale de una cuenta sin que la persona lo encienda ahí.
  - Los avisos ocultos no viajan.
- **Rendimiento**:
  - los saldos filtran en la base las cuotas pagadas a la manera de antes, y suman en la base los pagos nuevos de cada
    cuenta;
  - el resumen ya no lee las cuotas reemplazadas.
- **Metas en el calendario**: la fecha de una meta es una marca sin plata y no cambia el saldo del día.
- **El signo de pesos va pegado a su número** (con un espacio que no se parte), también en los textos que manda la
  API.

**Responsabilidades:**

- **Son los fijos de gasto**, no una tabla nueva:
  - lo que ya contaba los fijos las cuenta sin que nada se sume dos veces;
  - la base de datos no cambia, y el respaldo las lleva como ya llevaba los fijos;
  - lo que se agrega en Responsabilidades también sale en Planear › Fijos, y al revés.
- **Pagar es confirmar la vez del fijo**: crea el movimiento real en la cuenta, una sola vez por fecha. El valor
  aproximado solo se sugiere; lo que cuenta es lo que se escribe al pagar.
- **Las cifras salen de la API** y la pantalla solo las muestra. El mes típico y los compromisos dicen «estimado».
- **Lo que se carga a una tarjeta** se paga con la tarjeta: en «Tus compromisos del mes» va con lo de las tarjetas, no
  dos veces, y la pantalla lo explica.
- **Varias monedas**: cada valor se pasa a la moneda de la vista con la tasa guardada. Si falta una tasa, ese valor no
  se suma y la pantalla dice cuál falta; nunca se inventa.
- **Lo atrasado** se busca hasta dos meses atrás, igual que en los fijos. Sale en «Se pasó la fecha» hasta que se paga
  o se marca «No aplica».
- **Reanudar** deja como «no aplicó» lo que tocaba mientras estuvo pausada, para que volver de una pausa no llene la
  pantalla de atrasos. En Planear › Fijos, «Reanudar» sigue como antes.
- **Avisos**:
  - usan las mismas reglas de las cuotas (`OVERDUE` y `DUE_SOON`) con sus propios textos;
  - el valor aproximado dice «(aproximado)»;
  - llevan a `/responsibilities?pagar=<id>`, que abre la confirmación de ese pago.
- **En el teléfono** el acceso va arriba, porque la barra de abajo tiene sus cinco lugares ocupados.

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

**Fase 5:**

- Créditos y su detalle cambian de diseño, pero no se quitó ninguna acción. Las de las tarjetas abren el mismo detalle
  con la pestaña, la hoja o la ventana que toca (`?pagar=`, `?tab=` y `?accion=`).
- El service worker ya no guarda respuestas con `Cache-Control: no-store`: los respaldos y los Excel no quedan en la
  caché del navegador.
- El calendario (`cashflow.ts`) acepta una marca de meta (`GOAL`) sin plata.
- El correo y WhatsApp tienen un método nuevo para los avisos (`financeAlerts`).
  - No depende del nivel general de los recordatorios, porque el permiso es el interruptor de FerFinance.
  - Sí exige que la cuenta esté activa, y respeta el tope diario de cada vía.
- El respaldo pasa a la versión 7 y sigue aceptando las versiones 1 a 6.

**Responsabilidades:**

- `POST /recurring/:id/restore` acepta `{ "skipPaused": true }`. Sin eso, reanudar funciona como antes.
- Los avisos tienen un tipo nuevo de pago (`bill`) con sus textos y su enlace.
- En «vence…», cuando el valor es estimado o aproximado, la fecha va antes del valor para no juntar dos paréntesis. Esto
  también cambia el texto de las cuotas con valor estimado, pero no su huella: no se vuelven a enviar.
- La tarjeta «Avisos» dice «Pagar» en vez de «Ver» cuando el aviso abre un pago. Pasa también con las cuotas de los
  créditos, que ya abrían el pago.
- El encabezado del teléfono tiene un botón más. Por debajo de 400 px los botones se achican un poco, y por debajo de
  340 px el nombre «FerFinance» se oculta y queda el logo.

**Balance:**

- En el teléfono, la barra de abajo cambia «Movimientos» por «Balance». Movimientos sigue a un toque, en la pestaña de
  arriba, y la barra marca «Balance» mientras se está en cualquiera de las dos.
- Con siete entradas, el menú del computador va en dos filas hasta 1.359 px (antes, hasta 1.099 px), con un poco menos
  de aire entre ellas para que quepan en 768 px. Con una sola fila ya no cabían «Anotar» y los botones entre 1.100 y
  unos 1.300 px. La columna fija del Resumen baja lo mismo en ese rango.
- Al cambiar de pantalla, la página empieza arriba. Antes conservaba la altura de la pantalla anterior; los filtros de
  la dirección (`?tipo=…`) no la mueven.
- Movimientos lee `?categoria=` de la dirección, como ya leía `?tipo=`, y lo quita al cambiar el filtro a mano.
- Las mayúsculas de los meses: el selector de periodo decía «Diciembre De 2026», y los días de Movimientos y los
  meses de la proyección del Resumen ponían en mayúscula cada palabra. Ahora solo va en mayúscula la primera letra:
  «Diciembre de 2026», «Lunes 2 de noviembre».

**Calendario del rango** (el selector de periodo de Balance, Movimientos y el Resumen):

- Antes medía unos 870 px: los atajos a la izquierda y dos meses al lado. En el teléfono se cortaba la mitad del primer
  mes y la página se corría de lado; en la tableta también se salía.
- Por debajo de 960 px los atajos («Este mes», «Mes anterior», «Últimos 3 meses», «Este año») van arriba, en fichas.
- En el teléfono (hasta 767 px) se ve un solo mes, del ancho de la pantalla, con las flechas a los dos lados:
  - al abrirlo se ve el mes de la fecha que se tocó, la inicial o la final. Sin esto, al abrir por la fecha final de un
    rango de varios meses, la librería dejaba ese mes en el segundo calendario, el que no se ve;
  - las flechas, el mes y el año del encabezado, y la fecha que se marca deciden qué mes sigue a la vista;
  - tocar las fechas no abre el teclado, que taparía medio calendario;
  - si el selector está bajo en la página, como en Movimientos, la página se corre lo justo para ver el calendario
    entero.
- Si el calendario no cabe ni hacia la derecha ni hacia la izquierda del selector (en la tableta o en un computador
  angosto), se corre hasta quedar dentro de la pantalla en vez de cortarse por un borde.
- El valor que recibe el calendario es el mismo mientras no cambie el periodo. Si cambiara en cada dibujo, al escoger
  un rango se perdería la fecha inicial recién marcada.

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

**Fase 5:**

- **API**: 352 pruebas en `src/fernance` y 712 en toda la API, todas bien, con el archivo privado de casos reales.
  - Motor (`engine-fase5.spec.ts`): avisos, compras y gráficas. El detalle está en el
    [documento del motor](ferfinance-motor-financiero.md#pruebas).
  - Servicios con Prisma simulado (`fernance-fase5.spec.ts`):
    - las compras comparan las seis opciones con una sola lectura de los datos y no guardan nada; sin tasa no se
      financia; hay un máximo de 30, y cada persona solo encuentra las suyas;
    - los avisos salen de los cálculos de verdad. Por defecto ninguna vía está encendida, y nada sale con cifras sin
      permiso;
    - un aviso oculto no se ve mientras siga igual y vuelve si cambia;
    - el resumen del día se marca primero, no repite lo ya enviado y no queda como enviado si no salió por ninguna vía;
    - el reloj solo busca cuentas activas a las que ya les llegó la hora;
    - las gráficas de un crédito con tasa y de uno sin tasa;
    - los Excel y el respaldo versión 7: al importar, las vías de los avisos quedan apagadas y solo entran las compras
      que cuadran.
  - Regresión (`fernance-regression.spec.ts`): las 12 propiedades de la sección 33, una prueba cada una.
    1. Una obligación cancelada queda en 0.
    2. El capital que se paga suma lo financiado.
    3. Las partes de cada pago suman su total.
    4. Ningún pago crea movimientos duplicados.
    5. Las simulaciones no alteran los saldos reales.
    6. La historia queda intacta.
    7. No hay cuotas negativas.
    8. Una obligación cancelada no genera intereses.
    9. La última cuota cierra el saldo exacto.
    10. Los resultados son reproducibles.
    11. Los intereses futuros no se suman dos veces.
    12. Lo proyectado nunca modifica el efectivo real.
  - El escritor de Excel (`src/common/xlsx.spec.ts`), el correo y el WhatsApp de los avisos.
- **Web**: 159 pruebas con `node:test`. `tsc` no da errores en la API ni en la web, y `vite build` arma la web.
- **Esquema**: diff en seco contra el de la fase 4, en [`ferfinance-esquema-fase5.md`](ferfinance-esquema-fase5.md).
  Trae 7 `ADD COLUMN`, 2 `CREATE TABLE` y 2 llaves foráneas, sin `DROP` ni `MODIFY`.
- **De punta a punta, en local**: un guion contra la API y la base revisó:
  - en las gráficas, que hoy se unen lo real y lo proyectado; un crédito sin tasa dice qué le falta, y el de otra
    persona responde 404;
  - que las gráficas de los 61 créditos de las dos cuentas de prueba cuadran con sus tablas;
  - que los cinco Excel se arman y abren en Excel: un crédito con tasa, uno sin tasa, todos los créditos, los
    movimientos y la proyección;
  - que una meta sale en el calendario en su fecha, sin plata.
- **Rendimiento**: con un usuario de prueba local de 15.000 movimientos (3 años), 3 cuentas, 33 créditos y 150 abonos.
  Mediana de 5 llamadas, en milisegundos:

  | Pantalla | Antes | Después |
  |---|---|---|
  | Resumen | 836 | 194 |
  | Cuentas | 81 | 65 a 107 |
  | Movimientos del mes | 78 | 83 |
  | Movimientos del año | 302 | 300 |
  | Créditos | 156 | 158 |
  | Créditos: resumen | 350 | 330 |
  | Tabla de un crédito | 74 | 65 |
  | Calendario | 327 | 312 |
  | Presupuesto | 295 | 259 |
  | Proyección a 12 meses | 270 | 259 |
  | Salud | 354 | 373 |
  | Avisos (nuevo) | — | 670 a 790 |
  | Gráficas de un crédito (nuevo) | — | 76 |

- **Navegador**, a 375 px, 768 px y 1280 px, en claro y oscuro:
  - Créditos: las tarjetas, «Más datos», las acciones y «Exportar»;
  - el detalle, con las gráficas de Resumen, Historial de pagos, Amortización y Proyección;
  - las hojas para imprimir, también con la impresión simulada;
  - los avisos del Resumen: «Ver», «Ocultar», «Volver a mostrar» y guardar en «Cómo te aviso»;
  - «Comprar»: calcular, escoger una opción, guardar y borrar, y las opciones como tarjetas en el teléfono;
  - «Descargar Excel» en Movimientos y en la Proyección, y las metas en el calendario.
  - La consola solo muestra un aviso que ya estaba, de una ventana del perfil de HabitFer.

**Responsabilidades:**

- **API**: 376 pruebas en `src/fernance`, con el archivo privado de casos reales, y 736 en toda la API, todas bien.
  `fernance-responsabilidades.spec.ts` trae 24 nuevas:
  - cada categoría cae en su grupo, y las sugerencias usan categorías que existen y no se repiten;
  - el estado de cada pago del mes: pagada (con lo que se pagó de verdad), saltada, se pasó la fecha, vence hoy o por
    pagar. También lo de antes sin pagar y la fecha real cuando cae en fin de semana;
  - los avisos: lo que se pasó y lo que viene, sin lo pagado, lo pausado ni los ingresos; «aproximado»; una o varias
    sin marcar; y los créditos siguen con sus textos;
  - reanudar con `skipPaused` salta lo de la pausa en la misma transacción, y sin la opción no salta nada;
  - la vista del mes:
    - los totales;
    - los compromisos, sin sumar dos veces lo de la tarjeta;
    - el orden de los grupos y de lo que falta;
    - la vista breve;
    - el filtro por cuentas y otro mes;
    - una moneda sin tasa, que no se suma y se avisa;
    - la vista sin responsabilidades.
- **Web**: 170 pruebas con `node:test`; las 11 nuevas, de `responsibilities.test.ts`, revisan las fechas, la ayuda de
  los pasajes y qué pago abre «Pagar». `tsc` no da errores en la API ni en la web, y `vite build` arma la web.
- **Esquema**: no cambia.
- **Navegador, en local**, con datos de prueba:
  - agregar con sugerencias, con la ayuda de los pasajes y con «Contar también la de diciembre»;
  - pagar con el valor real, deshacer el pago, «No aplica», pausar y reanudar. Los totales cuadraron a mano en cada
    paso;
  - cada mes, cada semana y cada año con datos de prueba. La quincena se revisó en el formulario; su cálculo es el de
    los fijos, con las pruebas de la fase 3;
  - otro mes, el enlace de pagar desde un aviso, los avisos y la tarjeta del Resumen;
  - la pantalla vacía y la tarjeta vacía del Resumen, con una cuenta de prueba sin responsabilidades;
  - a 360 px, 375 px, 845 px y 1280 px, en claro y oscuro: nada se desborda y la barra de abajo se ve.

**Balance:**

- **API**: 761 pruebas en toda la API, todas bien (una suite se salta sin el archivo privado de casos reales).
  `fernance-balance.utils.spec.ts` trae 26 nuevas:
  - lo que entró y lo que salió, por grupo y una sola vez; el saldo de hoy es el inicial más lo real, y lo proyectado
    no lo toca;
  - lo proyectado: los fijos, el sueldo y las cuotas que faltan, con lo vencido en hoy;
  - día por día con el punto más bajo; el reparto de cada $ 100 (sobre lo que entró, o sobre lo que salió si salió
    más); de dónde entra; en qué se va (fijos, capital e intereses, día a día); mes a mes; la comparación con el mes
    pasado a la misma altura;
  - las frases: sin inventar, sin comparar un «te quedó» negativo, la invitación a anotar gastos o a ponerles
    categoría, y en pesos sin centavos;
  - los movimientos de cada día (lo real primero, lo vencido del más viejo al más nuevo);
  - una transferencia que sale de un libro o una cuenta va aparte y no es un gasto;
  - un mes que ya terminó no proyecta y cierra con el saldo real del último día;
  - un gasto anotado a mano con la categoría de una responsabilidad activa cuenta como fijo (una pausada, no);
  - otras monedas: cada movimiento con la tasa de su fecha y los saldos con la más reciente;
  - lo ya pagado de una cuota cubrió primero los intereses y cargos;
  - los tramos: por día, semana o mes; semanas de lunes a domingo recortadas al periodo; el periodo anterior y desde
    cuándo se lee para «Mes a mes».
- **Web**: 176 pruebas con `node:test`; las 6 nuevas, de `balance.test.ts`, revisan los textos de fechas, las escalas
  de las barras y de la línea, las etiquetas de los ejes, los montos (también los cortos y el espacio que no parte el
  renglón) y la forma del mapa. `tsc` no da errores en la API ni en la web, y `vite build` arma la web.
- **Esquema**: no cambia.
- **Navegador, en local**, con datos de prueba:
  - el mes en curso, un mes que ya terminó, tres meses (por semana) y el año (por mes), y un mes que no ha empezado;
  - tocar una barra y ver el detalle del día o de la semana; las ayudas al pasar el mouse por las barras y la línea;
  - las pestañas «Balance | Movimientos», y los enlaces de «En qué se va» a Movimientos con su filtro y a
    Responsabilidades;
  - a 375 px, 768 px, 1100 px, 1280 px, 1300 px y 1360 px, en claro y oscuro: nada se desborda, el menú de arriba cabe y
    la barra de abajo se ve;
  - la consola, en una carga limpia, solo muestra el aviso de antd que ya estaba (`destroyOnClose`).

**Balance, «Día a día» y «Hoja»** (en producción desde el 31 dic 2026, 7f592c3; sin cambio de esquema, con respaldo
y conteos y huellas iguales antes y después):

- **API**: 1.089 pruebas bien (4 se saltan sin el archivo privado de casos reales). Las 7 nuevas revisan que:
  - cada día empieza con lo que dejó el anterior y termina en el saldo del balance; lo proyectado de hoy va aparte;
  - cada movimiento trae su nombre corto, su categoría y su parte del día;
  - la hoja suma lo mismo que el balance por grupo y por fecha; junta un concepto escrito distinto, y va por semanas y
    por categoría en periodos largos.
- **Web**: 208 pruebas bien, 5 de ellas nuevas (los días quietos, el orden de los cuadritos, el porqué en palabras y los
  textos de la hoja). `tsc` y `vite build`, sin errores. No cambia el esquema ni se escribe nada en la base.
- **Navegador, en local**, con datos de prueba, a 375 px y 1280 px, en claro y oscuro: un mes, un rango que llega hasta
  enero (proyectado) y tres meses; el detalle de un cuadrito; ir de la hoja y de la gráfica a un día.

**Calendario del rango:**

- **Web**: las 176 pruebas siguen bien, `tsc` no da errores y `vite build` arma la web.
- **Navegador, en local**, en Balance y Movimientos:
  - a 320 px, 375 px, 800 px, 1024 px y 1280 px, en claro y oscuro: el calendario queda dentro de la pantalla y la
    página no se corre de lado;
  - en el teléfono: escoger un rango entre dos meses (el 10 de uno y el 15 del siguiente) y ver el Balance de ese rango,
    abrir por la fecha final y ver su mes, los atajos, y la lista de meses del encabezado;
  - en Movimientos, a 375 × 812 y a 320 × 640, la página se corre y el calendario se ve entero.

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
  - **Planes contra lo real.** Desde la fase 5 hay un aviso cuando el pago planeado no alcanza lo que pide la deuda.
    Lo que se pagó de verdad todavía no se compara con el plan.
  - **Calendario.** Muestra hasta 93 días por pedido; para ver más lejos está la Proyección.
- **Fase 4:**
  - **Estrategias y deslizador** simulan mes a mes: desde el primer pago de más, los intereses salen del saldo por la
    tasa mensual. El banco cobra por días, así que el valor real puede variar un poco.
  - **Lo que se compra con tarjeta** entra en la proyección cuando se paga la tarjeta (por su plan o su pago
    planeado), no el día de la compra.
  - **Gastos variables**: con poca historia, el promedio puede quedar en $ 0 o muy bajo; la persona puede escribir el
    valor en «Cambiar».
  - **Escenarios** se recalculan con los datos de hoy: no guardan cómo se veían el día en que se guardaron.
  - **Metas**: desde la fase 5, una meta atrasada sale en los avisos.
- **Fase 5:**
  - **Avisos.**
    - Con muchos datos tardan unos 0,7 segundos, porque se calculan al abrir el Resumen. La tarjeta carga aparte, así
      el resto del Resumen no los espera.
    - El reloj revisa cada 10 minutos y de a 50 cuentas, así que el resumen puede llegar hasta 10 minutos después de
      la hora elegida.
    - Por notificación, llegan solo a los dispositivos que tienen activas las notificaciones de HabitFer. En iPhone,
      solo con la app instalada en la pantalla de inicio.
  - **Compras.**
    - Comparar una compra tarda alrededor de un segundo, porque proyecta seis opciones.
    - Los costos de tenerla son los que escribe la persona: FerFinance no los estima.
    - El crédito de la compra se simula con cuota fija mensual y la primera cuota un mes después.
  - **PDF.** Depende del diálogo de impresión del navegador («Guardar como PDF»), que decide dónde corta las páginas.
  - **Excel de movimientos.** Lleva hasta 2.000 movimientos y, si hay más, lo dice: se filtra por fechas para sacar el
    resto.
  - **Respaldo versión 7.** No lleva las vías de los avisos encendidas (a propósito) ni los avisos ocultos.
- **Responsabilidades:**
  - Cada pago se marca a mano: FerFinance no sabe si el banco ya hizo un débito automático.
  - Lo atrasado se busca hasta 62 días atrás, como en los fijos.
  - «Reanudar» desde Planear › Fijos sigue como antes: lo que tocaba durante la pausa puede salir como atrasado. Se
    arregla con «No aplica» o reanudando desde Responsabilidades.
  - «Tus compromisos del mes» solo sale si las cuentas y las deudas están en la misma moneda. Si no, una nota lleva a
    Planear.
  - Cambiar el valor de una responsabilidad no cambia los pagos ya hechos, porque son movimientos normales que se
    corrigen en Movimientos.
- **Balance:**
  - Lo proyectado no adivina el día a día: solo cuenta las responsabilidades, los ingresos fijos y las cuotas que
    faltan, y lo dice en la pantalla.
  - El periodo llega hasta un año. Lo que viene después de hoy, mes a mes, está en Planear.
  - «El mapa de tu plata» solo se ve en el computador (desde 860 px): en el teléfono no se lee bien.
  - La comparación con el periodo anterior sale solo para periodos de hasta tres meses.
- **Calendario del rango:** si se toca el nombre del mes en el encabezado, se escoge otro mes y se cierra sin marcar
  días, la casilla de la fecha inicial muestra el día 1 de ese mes aunque el periodo no cambió. Así lo hace la librería
  (antd) y pasaba antes de este arreglo.
- Importar un respaldo crea los créditos con ids nuevos y reconoce uno que ya existe por su id o por su nombre en la
  misma cuenta. Si se importan dos respaldos de fechas distintas en una cuenta nueva de HabitFer y entre uno y otro el
  crédito cambió de cuenta, queda duplicado. Pasaba igual antes de esta fase.
- La web se arma en un solo archivo, que hoy pesa unos 3,1 MB (pasaba antes de estas fases). El trabajo de
  rendimiento de la fase 5 se hizo en la API, donde estaba la demora medida. Separar la web por apps queda como
  recomendación (punto 12 del informe final).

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

## Despliegue de la fase 5 (19 dic 2026)

- Entró solo esta fase. El servidor estaba en db9f065; `main` traía además e1a41e4, que solo cambia documentos.
- Fuera del código y los documentos solo cambian el esquema y el service worker: no hay paquetes ni variables de
  entorno nuevas.
- Diff en seco contra producción idéntico, byte a byte, al local: 7 `ADD COLUMN`, 2 `CREATE TABLE` y 2 llaves
  foráneas, sin `DROP` ni `MODIFY`.
- Respaldo justo antes de encender, en `~/backups/` del servidor (`habitfer-antes-ff-creditos-f5-*.sql`).
- Antes de construir, las imágenes que corrían quedaron con nombre: `habitfer-api:db9f065` y `habitfer-web:db9f065`
  (ver [`ferfinance-esquema-fase5.md`](ferfinance-esquema-fase5.md)).
- La API aplicó el esquema al arrancar, en 0,7 segundos, sin reinicios ni errores.
- Datos:
  - Los conteos dieron igual antes y después: créditos, cuotas, pagos, rastro de cambios, cuentas, movimientos,
    fijos, planes, tasas, ajustes de planear, escenarios, metas y usuarios.
  - Las huellas de 21 tablas también dieron igual: las de antes más las 3 de la fase 4. La de los ajustes de planear
    se sacó sin las columnas nuevas de los avisos.
  - Las tablas nuevas quedaron vacías y ninguna cuenta tiene encendida una vía de avisos: nada sale por fuera hasta
    que la persona lo encienda.
- El reloj de los avisos pasó su primera vuelta sin fallas, y la API siguió sin errores ni reinicios.
- Desde afuera:
  - Sin sesión, las 17 rutas nuevas pasaron de 404 (no existían) a 401 (existen y piden sesión). Ninguna prueba dio un
    error del servidor.
  - Las páginas de HabitFer, también la hoja para imprimir, y los otros proyectos responden.
  - La web publicada trae los textos de las pantallas nuevas (avisos, Excel, PDF y metas en el calendario). El
    service worker nuevo ya no guarda lo que llega con `no-store`.
- Nadie revisó por dentro las pantallas con datos reales: eso lo hace la persona.

## Despliegue de Responsabilidades (19 dic 2026)

- Entró solo este módulo. El servidor estaba en a0ca773; `main` traía además 3320607, que solo cambia documentos.
- Fuera del código y los documentos no cambia nada: ni el esquema, ni el service worker, ni paquetes o variables de
  entorno.
- El diff en seco contra producción salió vacío, como se esperaba: la base ya estaba al día.
- Respaldo justo antes de encender, en `~/backups/` del servidor (`habitfer-antes-ff-responsabilidades-*.sql`).
- Antes de construir, las imágenes que corrían quedaron con nombre: `habitfer-api:a0ca773` y `habitfer-web:a0ca773`.
- La API arrancó con la base «already in sync» y con la ruta nueva registrada, sin reinicios ni errores.
- Datos: los conteos y las huellas de las 21 tablas de FerFinance dieron igual antes y después.
- Desde afuera:
  - sin sesión, `GET /api/fernance/responsibilities` pasó de 404 (no existía) a 401 (existe y pide sesión). Las rutas
    de antes siguen en 401;
  - las páginas de HabitFer y los otros proyectos responden;
  - la web publicada trae los textos de las pantallas nuevas.
- Nadie revisó por dentro las pantallas con datos reales: eso lo hace la persona. Como todavía no tiene fijos, lo
  primero que verá es la pantalla vacía con las sugerencias.

## Despliegue del Balance (19 dic 2026)

- Entró solo el Balance (808a4dc y 38ad441). El servidor estaba en 5045807; `main` traía además 3572a3f, que solo
  cambia documentos. Ninguna otra sesión había subido nada a `main`.
- Fuera del código y los documentos no cambia nada: ni el esquema, ni el service worker, ni paquetes o variables de
  entorno.
- El diff en seco contra producción salió vacío, como se esperaba: la base ya estaba al día.
- Respaldo justo antes de encender, en `~/backups/` del servidor (`habitfer-antes-ff-balance-*.sql`, completo).
- Antes de construir, las imágenes que corrían quedaron con nombre: `habitfer-api:5045807` y `habitfer-web:5045807`.
- La API arrancó con la base «already in sync» y con la ruta nueva registrada, sin reinicios ni errores.
- Datos: los conteos y las huellas de las 21 tablas de FerFinance dieron igual antes y después.
- Desde afuera:
  - sin sesión, `GET /api/fernance/balance` pasó de 404 (no existía) a 401 (existe y pide sesión). Las rutas de antes
    siguen en 401;
  - las páginas de HabitFer, con `/app/fernance/balance`, y los otros proyectos responden;
  - la web publicada trae los textos del Balance.
- Nadie revisó por dentro la pantalla con datos reales: eso lo hace la persona.

## Despliegue del arreglo del calendario (19 dic 2026)

- Entró solo el arreglo (3a6598d). El servidor estaba en 38ad441; `main` traía además a618f2c, que solo cambia
  documentos. Ninguna otra sesión había subido nada a `main`.
- Solo cambian la web y los documentos: ni la API, ni el esquema, ni paquetes o variables de entorno. Por eso se
  construyó y se encendió solo la web. La API siguió con el mismo contenedor, sin reinicios ni errores.
- El diff en seco contra producción, hecho con la imagen de la API que ya corría, salió vacío.
- Respaldo justo antes de encender, en `~/backups/` del servidor (`habitfer-antes-ff-calendario-*.sql`, completo).
- Antes de construir, las imágenes que corrían quedaron con nombre: `habitfer-api:38ad441` y `habitfer-web:38ad441`.
- Datos: los conteos y las huellas de las 21 tablas de FerFinance dieron igual antes y después.
- Desde afuera:
  - las páginas de HabitFer y los otros proyectos responden, y las rutas de FerFinance siguen en 401 sin sesión;
  - la web publicada cambió de archivos (JS, CSS y versión del service worker) y trae el arreglo. El CSS publicado es
    idéntico al del build local.
- Nadie probó el calendario dentro de la app publicada: eso lo hace la persona. La app se actualiza sola la próxima vez
  que se abre.

## Despliegue de la fase 1 de la auditoría de créditos (21 dic 2026)

- Entraron los 8 commits de la fase, de 2ebf213 a 82c5f16. El servidor estaba en 3a6598d; `main` traía además
  b601577, que solo cambia documentos. Ninguna otra sesión había subido nada a `main`.
- Fuera del código y los documentos no cambia nada: ni el esquema, ni el service worker, ni paquetes o variables de
  entorno. La única ruta nueva es `GET /api/fernance/credits/commitment`.
- El diff en seco contra producción salió vacío, como se esperaba: la base ya estaba al día.
- Antes de construir, las imágenes que corrían quedaron con nombre: `habitfer-api:3a6598d` y `habitfer-web:3a6598d`.
- Respaldo justo antes de encender, en `~/backups/` del servidor (`habitfer-antes-ff-auditoria-f1-*.sql`, completo).
- La API arrancó con la base «already in sync» y con la ruta nueva registrada, sin reinicios ni errores.
- Datos: los conteos y las huellas de las 21 tablas de FerFinance dieron igual antes y después de encender, y otra vez
  después de la comparación.
- Desde afuera:
  - sin sesión, la ruta nueva responde 401 igual que antes de desplegar, porque `/credits/:id` ya la atrapaba; por eso
    se confirmó en el registro de la API. Las rutas de antes siguen en 401;
  - las páginas de HabitFer y los otros proyectos responden;
  - la web publicada trae los textos nuevos («pago único», «un solo pago de», «¿De dónde sale?», «Deuda de hoy») y las
    dos reglas del teléfono de la hoja «¿De dónde sale?» (el minificador las escribe como `@media (width<=440px)`).
- **Comparación en producción, solo leyendo:**
  - Un contenedor aparte, con la imagen nueva y la base de producción, armó los servicios como la prueba privada y los
    llamó como el controlador: el resumen de Créditos, el compromiso de 13 meses, el deslizador y las estrategias. La
    base iba envuelta para que solo pudiera leer (cualquier escritura habría lanzado un error) y sin tasas de cambio, así
    que nada salió a internet. No hubo ningún intento de escribir.
  - Se corrió antes de encender, con la imagen recién construida, y otra vez ya encendida: el resultado fue idéntico, y
    la imagen que corre es la misma que se probó.
  - Producción dio 48 de las 72 cifras calculadas a mano. Las otras 24 cambiaron porque, justo después de la copia, la
    persona anotó datos nuevos; con ellos, cada diferencia cuadra al centavo.
  - Con una copia fresca de los mismos datos, la prueba privada dio lo mismo que producción en los 4.788 campos.
  - La copia privada quedó al día: las 24 cifras se rehicieron a mano y se agregaron 13 (85 en total). La prueba
    privada pasa.
- Nadie revisó por dentro las pantallas con la sesión de la persona: eso lo hace ella. La app se actualiza sola la
  próxima vez que se abre.

## Despliegue de la fase 2 de la auditoría de créditos (28 dic 2026)

- Entraron los 4 commits de la fase, de e9c8543 a 79d8239. El servidor estaba en 82c5f16; `main` traía además cd5d8ab,
  que solo cambia documentos. Ninguna otra sesión había subido nada a `main`.
- Las imágenes que corrían quedaron con nombre: `habitfer-api:82c5f16` y `habitfer-web:82c5f16`.
- El diff en seco contra producción salió igual al local: dos tablas, ocho columnas y ocho llaves foráneas. Nada de
  `DROP`, `MODIFY`, `CHANGE` ni `RENAME`.
- Respaldo justo antes de encender, en `~/backups/` del servidor (`habitfer-antes-ff-auditoria-f2-*.sql`, completo).
- La API aplicó el esquema y arrancó sin reinicios ni errores, con las cuatro rutas nuevas registradas. Las dos tablas
  nuevas quedaron vacías.
- Datos: los conteos y las huellas de 22 tablas de FerFinance dieron igual antes y después de encender. En
  `CreditTerms`, la huella no cuenta las ocho columnas nuevas.
- Desde afuera: la portada responde, el historial sin sesión responde 401 y la web publicada trae «Conciliar con el banco»
  y sus estilos.
- **Comparación en producción, solo leyendo** (la base iba envuelta: cualquier escritura habría lanzado un error, y no hubo
  ningún intento):
  - `~/ff-aud1-produccion.js` se corrió el mismo día con la versión anterior y con la nueva. Los 4.515 campos de antes
    dieron igual; lo único distinto son campos nuevos.
  - `~/ff-aud2-conciliar.js` pidió la vista previa de la conciliación y el historial de cada crédito. Todos responden, y en
    los activos la columna FerFinance es igual a la deuda de hoy de la pantalla de Créditos.
- La copia privada no se refrescó: se comparó una versión con la otra sobre los mismos datos.
- Nadie guardó una conciliación ni aplicó una corrección en producción, ni revisó las pantallas con la sesión de la persona:
  eso lo hace ella.

## Despliegue de la fase 3 de la auditoría de créditos (28 dic 2026)

Con el «sí» de la persona. El servidor pasó de 79d8239 a 5877aac; `main` solo traía este cambio.

- **Imágenes de antes, para volver atrás:** `habitfer-api:79d8239` y `habitfer-web:79d8239`.
- **Diff en seco:** dos `CREATE TABLE`, dos `ADD COLUMN` y tres llaves foráneas, sin `DROP` ni `MODIFY`. Igual al diff
  local.
- **Respaldo:** `~/backups/habitfer-antes-ff-auditoria-f3-20261228-234442.sql` (884.458 bytes, completo).
- **Datos:** conteos y huellas de 24 tablas iguales antes y después. Las tablas nuevas quedaron vacías, ninguna cuenta tiene
  fecha de saldo inicial y ninguna responsabilidad está marcada con un gasto ya anotado.
- **Cifras, solo leyendo:** la versión vieja y la nueva, el mismo día, con los mismos datos: 23.640 valores iguales y
  ninguno distinto (saldos, Resumen, Balance, Movimientos, Responsabilidades, Créditos, compromisos y estrategias). Solo
  aparecen los campos nuevos. El neto, las cuotas y los saldos coinciden entre pantallas en todos los periodos.
- **El guion:** `~/ff-aud3-lectura.js` del servidor arma los servicios de verdad por sus dependencias, con la base envuelta
  para que solo pueda leer. Se corre con `bash ~/leer-aud3.sh ff-aud3-lectura.js`, antes de construir y después de
  encender: la versión nueva no puede leer la base hasta que tenga las columnas nuevas.
- **La API** arrancó sin reinicios ni errores, con sus cinco rutas nuevas; sin sesión responden 401. La web publicada trae
  los textos nuevos y el service worker 0e2517f1e85e.
- **No se probó** con la sesión de la persona: las pantallas se revisaron con datos de prueba locales.

## Despliegue de la fase 4 de la auditoría de créditos (28 dic 2026)

Con el «sí» de la persona. El servidor pasó de 5877aac a 60dbd88; `main` solo traía este cambio.

- **Imágenes de antes, para volver atrás:** `habitfer-api:5877aac` y `habitfer-web:5877aac`.
- **Diff en seco:** diez `ADD COLUMN` en tres tablas, sin `DROP` ni `MODIFY`. Igual al diff local.
- **Respaldo:** `~/backups/habitfer-antes-ff-auditoria-f4-20261229-011005.sql` (887.528 bytes, completo).
- **Datos:** conteos y huellas de 26 tablas iguales antes y después. Las columnas nuevas quedaron vacías y todos los créditos
  siguen en pesos.
- **Cifras, solo leyendo:** la versión vieja y la nueva, el mismo día, con los mismos datos: 23.786 valores iguales y ninguno
  distinto. Solo aparecen los campos nuevos. Las pantallas cuadran entre sí en los ocho periodos. Al comparar, «Deudas» del
  Balance incluye también los gastos anotados con la categoría «Intereses y mora»; Movimientos los cuenta como gastos.
- **La API** arrancó sin reinicios ni errores, con sus dos rutas nuevas; sin sesión responden 401. La web publicada trae los
  textos nuevos y el service worker 4c430b1713a8.
- **No se probó** con la sesión de la persona: las pantallas se revisaron con datos de prueba locales.

## Despliegue de la fase 5 de la auditoría de créditos (28 dic 2026)

Con el «sí» de la persona. Producción pasó de 60dbd88 a b3c8958; `main` no traía nada más.

- **Diff en seco:** cinco columnas nuevas y nada más, igual que en la base local.
- **Datos:** conteos y huellas de las 26 tablas iguales antes y después. Nada quedó marcado y los límites son los de fábrica.
- **Cifras, solo leyendo:** 26.649 valores iguales. Lo único distinto es lo esperado: el compromiso de este mes suma ahora
  las deudas terminadas en el mes, y el ingreso extraordinario tiene su propia fila en Balance. Lo que salió en el mes es
  igual en Salud y en Balance.
- **Antes de encender** se agregó un arreglo: sin conexión, una copia guardada de Salud de la versión anterior muestra un
  mensaje en vez de tumbar la pantalla.
- **Respaldo:** `~/backups/habitfer-antes-ff-auditoria-f5-20261229-020534.sql`.
- **Para volver atrás:** imágenes `habitfer-api:60dbd88` y `habitfer-web:60dbd88`, con `PRISMA_DB_PUSH=false`.
- No se revisó con la sesión de la persona.

## Despliegue de la fase 6 de la auditoría de créditos (29 dic 2026)

Con el «sí» de la persona. Producción pasó de b3c8958 a cddd805; `main` no traía nada más.

- **Diff en seco:** vacío; esta fase no cambia la base de datos.
- **Datos:** conteos y huellas de las 26 tablas iguales antes y después.
- **Cifras, solo leyendo:** 27.713 valores iguales y ninguno distinto. Solo aparece el campo nuevo `distribution`.
- **El tablero, con los datos reales y antes de encender:** los tres escenarios cuadran en cada mes, la dona suma el capital
  pendiente y 100 %, y «Tu plan» da los mismos intereses y la misma fecha que antes. Guion: `~/ff-aud6-tablero.js`.
- **La API** arrancó sin reinicios ni errores; sus dos rutas nuevas responden 401 sin sesión. La web publicada trae los textos
  nuevos.
- **Respaldo:** `~/backups/habitfer-antes-ff-auditoria-f6-20261229-154930.sql` (890.915 bytes, completo).
- **Para volver atrás:** imágenes `habitfer-api:b3c8958` y `habitfer-web:b3c8958`.
- No se revisó con la sesión de la persona.

## Actualizar el dólar con un clic (29 dic 2026)

Pedido de la persona. El botón ya existía («Traer la TRM»), pero solo al final de Cuentas y con dos fallas.

- **Dónde está ahora «Actualizar dólar»:** en Créditos, en el Resumen, en el detalle de una deuda en dólares y en Cuentas ›
  Dólares y euros. En Créditos y en el Resumen sale con el valor, de dónde viene y de cuándo es, solo si hay algo en
  dólares.
- **Qué hace:** trae la TRM oficial de datos.gov.co, la guarda, recalcula las pantallas y dice el valor nuevo y el de antes.
  No envía nada de la persona. No toca pagos, movimientos ni lo que se debe en dólares.
- **Fallas corregidas:**
  - traía la última publicada, que desde la tarde es la de mañana. Ahora pide la que ya rige;
  - si ese día había una tasa escrita a mano, esa seguía mandando y el botón parecía no servir. Ahora manda la última que se
    guardó; la otra queda en la lista.
- **Fines de semana y festivos:** sigue rigiendo la del último día hábil, así que queda con la fecha de hoy. Si la
  publicación está atrasada, queda con el último día en que rigió.
- **Si la página no responde:** se intenta dos veces; si no, avisa y la tasa sigue igual.
- **Sin cambios en la base de datos.** Pruebas: `fernance-fx.spec.ts`, `engine-fase3.spec.ts` y `fx-rates.test.ts`. También se
  probó en local contra la fuente real y en el navegador, a 375 y 1280 px.
- **Límite:** el euro se sigue escribiendo a mano, porque la TRM es solo del dólar.
- **En producción desde el 29 dic 2026,** con el «sí» de la persona: de cddd805 a 72f2fb8.
  - Diff en seco vacío; conteos y huellas de las 26 tablas iguales antes y después.
  - La versión vieja y la nueva dan las mismas 26.864 cifras, ninguna distinta.
  - La API arrancó sin errores, la ruta sin sesión responde 401 y la web publicada trae el botón. El servidor alcanza
    datos.gov.co.
  - Respaldo: `~/backups/habitfer-antes-ff-dolar-20261229-225641.sql`. Para volver atrás: `habitfer-api:cddd805` y
    `habitfer-web:cddd805`.
  - No se tocó el botón con la sesión de la persona.

## Deudas sin fecha fija y cuenta por defecto (31 dic 2026)

Pedidos de la persona. **En producción desde el 31 dic 2026,** con su «sí»: de 7f592c3 a 2deb772.

**Deudas sin fecha fija** (`CreditMode.OPEN`): deudas personales que se pagan como se pueda.

- **Se crean** en Créditos › Nuevo crédito › «Sin fecha fija ni cuotas», con a quién se le debe y cuánto. No mueven plata.
- **No tienen** cuotas, intereses, vencimiento ni pago obligatorio. Sí cuentan en lo que se debe.
- **Lo que se debe** = lo que se debía − los abonos activos. Cada abono sale de la cuenta y no puede pasarse de la deuda.
- **Pago sugerido, opcional:** en el compromiso del mes sale como «Opcional», con mínimo 0. Sin él no se dice una fecha de fin.
- **Recordatorio:** cada semana, quincena, mes, dos o tres meses. Avisa ese día y se quita con cualquier abono. Nunca dice
  «vencido» (`engine/debt-reminder.ts`).
- **«Cambiar lo que debo»:** para otro préstamo o una corrección. Queda en la auditoría y no toca los abonos.
- **«Quitar fecha fija»:** pasa un crédito sin intereses a este tipo. Sus cuotas quedan guardadas y se puede volver a ellas
  mientras no haya abonos nuevos. Ninguna deuda se convierte sola.
- **Respaldo:** versión 12. Excel, impresión, planes, avisos y calendario las conocen. No se concilian con un banco.
- **Pruebas:** `fernance-sin-fecha.spec.ts` y `open-credit.test.ts`.

**Cuenta por defecto:** la ★ de cada cuenta, en el selector o en Cuentas, hace que FerFinance abra con ella y no con todas.

- Hay una sola por persona, y solo entre sus cuentas activas. Al archivarla deja de serlo.
- En la misma visita se puede mirar otra cuenta o todas. No cambia saldos ni movimientos.
- `PUT /fernance/accounts/default` con `accountId` (o `null`). Pruebas: `fernance-cuenta-por-defecto.spec.ts`.

**Tarjetas:** «Crear tarjeta» sale en Créditos y en Planear › Salud cuando no hay ninguna.

Base de datos: [`ferfinance-esquema-sin-fecha-fija.md`](ferfinance-esquema-sin-fecha-fija.md).

**Despliegue:**

- Diff en seco: cinco columnas nuevas y el valor `OPEN` al final del enum. Nada más.
- Conteos y huellas de las 26 tablas iguales antes y después.
- Cifras, solo leyendo: 38.601 iguales. Lo único distinto es el campo nuevo `isDefault`.
- La API arrancó sin errores ni reinicios, las rutas nuevas responden 401 sin sesión y la web publicada trae los textos nuevos.
- Respaldo: `~/backups/habitfer-antes-ff-sinfecha-20261231-155739.sql`. Para volver atrás: `habitfer-api:7f592c3` y
  `habitfer-web:7f592c3`, mientras no haya deudas `OPEN`.
- No se revisó con la sesión de la persona.

## Tarjeta en pesos y en dólares (31 dic 2026)

Pedido de la persona: una tarjeta de verdad tiene un solo cupo y puede deber pesos y dólares a la vez. **En producción desde
el 31 dic 2026,** con su «sí»: de 2deb772 a 57a764c.

- **Cómo se guarda:** la tarjeta es una cuenta y el saldo en dólares es otra que apunta a ella (`FinanceAccount.partOfId`).
  Así cada moneda conserva sus movimientos, extractos y plan, y nunca se suman pesos con dólares.
- **De toda la tarjeta:** nombre, banco, color, cupo, corte, día de pago, franquicia y cuenta de pago. Se cambian en la
  tarjeta y pasan a los dólares.
- **De cada moneda:** lo que se debe, la tasa, lo que se piensa pagar, los extractos y las compras a cuotas.
- **Cupo** (`sharedLimit`): cupo − lo que se debe en las dos monedas, con los dólares pasados a pesos con la tasa más reciente.
  Se marca «estimado». Si falta la tasa, lo dice y no inventa cuánto queda.
- **Pagar la tarjeta:** pesos, dólares o los dos. Son transferencias. Los dólares pagados desde una cuenta en pesos guardan
  los pesos que cobró el banco. Si una parte falla, la otra queda anotada y no se repite al reintentar.
- **Comprar o sacar un avance:** se escoge la moneda. Al escribir «20 dólares» en Anotar, va al saldo en dólares.
- **Crear, agregar o quitar los dólares:** en el formulario de la cuenta. Quitarlos los manda a la papelera, no los borra.
- **Pantallas:** es una sola tarjeta en Créditos, Cuentas, Resumen y Planear › Salud. En el calendario, los avisos y los
  planes cada moneda sigue aparte, porque son dos pagos. La segunda se llama «Nombre (dólares)».
- **Mirando una sola cuenta,** Créditos ahora muestra esa tarjeta, o las que se pagan desde esa cuenta. Antes las escondía.
- **Respaldo:** versión 13. Los respaldos de antes se siguen importando.

**Ajustes de paso:**

- Lo que se planea pagar nunca pasa de lo que se debe.
- Una tarjeta que se paga completa de una vez sale como pago único: ya no dice que deja plata libre cada mes.
- El total de Cuentas escribe «$ 100.000 − USD 10,00» y no «+ −USD 10,00».

**API:** `foreign` al crear la cuenta y `POST /fernance/accounts/:id/currencies`. `GET /fernance/cards` trae `parts` y `shared`.

**Pruebas:** `fernance-tarjeta-dos-monedas.spec.ts`, `fernance-forecast.spec.ts`, `fernance-planning.spec.ts`,
`engine-monthly-commitment.spec.ts` y `card-currencies.test.ts`. En el navegador, con datos inventados: crear, pagar las dos
partes, comprar en dólares, agregar y quitar los dólares, a 375 y 1280 px, en claro y en oscuro.

Base de datos: [`ferfinance-esquema-tarjeta-dos-monedas.md`](ferfinance-esquema-tarjeta-dos-monedas.md).

**Despliegue:**

- Diff en seco: una columna, su índice y su llave. Conteos y huellas de las 26 tablas iguales antes y después.
- Cifras, solo leyendo: 38.604 iguales. Lo único distinto es el campo nuevo `partOfId`.
- La API arrancó sin errores ni reinicios, la ruta nueva responde 401 sin sesión y la web publicada trae los textos nuevos.
- Respaldo: `~/backups/habitfer-antes-ff-dosmonedas-20261231-165214.sql`. Para volver atrás: `habitfer-api:2deb772` y
  `habitfer-web:2deb772`.
- Después, con el mismo «sí», se crearon las tarjetas de la persona con los servicios de la app y se cancelaron, sin borrar, los
  créditos que las representaban. Antes se ensayó en una copia temporal. Pagos y movimientos quedaron iguales.
- No se revisó con la sesión de la persona.

## Pagar la tarjeta el día que escojas y el mes por quincenas (31 dic 2026)

**Lo que pidió la persona:** que el pago planeado de una tarjeta salga en el calendario el día en que lo va a hacer, no en la
fecha límite, y ver el mes como en su hoja de cálculo: cuánto entra, cuánto paga y cuánto le queda en cada quincena.

**El día de pago:**

- Un paso «Cada mes» del plan de una tarjeta puede llevar su día (`dayOfMonth`, una columna que ya existía sin uso). Ese día es
  el que cae antes de la fecha límite de cada mes, y es el que se compara con «Desde» y «Hasta».
- Los intereses se siguen contando en la fecha límite: el día solo cambia cuándo sale la plata. Cada fila de la proyección trae
  `cash`, con las partes del pago y su día. `cashRows` las reparte, con una sola regla, para el calendario, el presupuesto, la
  proyección, las quincenas y el compromiso del mes.
- Un abono único y un «pagar todo» también salen en su fecha. Un día que ya pasó sin pagar cuenta hoy.
- En un crédito también, desde «Escoger el día en que pagas la cuota de un crédito».

**Error corregido:** lo pagado a una tarjeta después del corte bajaba el saldo, pero el próximo pago se seguía proyectando
completo hasta la fecha límite, así que contaba dos veces. Ahora `alreadyPaid` lo descuenta:

- Cuenta lo que entró después del corte, igual que en los extractos. Con un día propio también lo que entró entre la fecha
  límite anterior y el corte, sin lo que aún pedía el extracto de antes.
- Las devoluciones no son pagos. Un abono único ya hecho no se come el pago de siempre.
- El próximo pago de la tarjeta sigue el plan: cuánto falta, qué día y cuánto ya se pagó.

**Quincenas** (Planear › Quincenas, `GET /fernance/fortnights?month=AAAA-MM&months=1..3`):

- `engine/fortnights.ts` no calcula plata nueva: reparte los eventos del calendario. Una prueba revisa que las filas sumen los
  totales y que los totales sean los del calendario.
- Una fila por cosa. Lo planeado y lo pagado van juntos: un fijo con su movimiento confirmado, una tarjeta con sus pagos y un
  crédito con sus cuotas. Lo demás va por categoría.
- Arriba, una tarjeta por quincena con lo que queda y dos barras con la misma escala. Lo pagado va lleno y lo que falta, claro.
- Verde con un chulo: ya pasó. Borde punteado: falta. Cobre: le tocaba antes. Nunca solo por color.
- Tocar un valor muestra sus días y deja confirmarlo o abrir la deuda.

**Base de datos:** sin cambios. La copia de seguridad lleva el día.

**Pruebas:** `engine-dia-de-pago.spec.ts`, `fernance-quincenas.spec.ts` y `planning.test.ts`. En el navegador, con datos
inventados, a 375 y 1280 px, en claro y en oscuro.

**Despliegue (31 dic 2026, 397cbe4):**

- Diff en seco: vacío. Conteos y huellas de las 26 tablas iguales antes y después.
- Cifras, solo leyendo: 51.915 iguales y 18 distintas. Las 18 son el mismo abono, que pasa del mes de la fecha límite al mes en
  que se paga.
- La API arrancó sin errores ni reinicios, la ruta nueva responde 401 sin sesión y la web publicada trae la pantalla nueva.
- Respaldo: `~/backups/habitfer-antes-ff-quincenas-20261231-174851.sql`. Para volver atrás: `habitfer-api:57a764c` y
  `habitfer-web:57a764c`.
- No se revisó con la sesión de la persona.

## Tarjeta a cuotas: lo pagado cuenta una vez y lo de más baja la deuda (31 dic 2026)

**Lo que estaba mal** en una tarjeta con compras a cuotas (`DETAILED`):

1. Al registrar el pago, la app volvía a pedir la cuota hasta que pasaba la fecha límite.
2. Lo pagado de más no bajaba las cuotas que seguían: conservaban los intereses del principio.
3. Si se difería después de un corte, el próximo pago salía en cero, en una fecha sin cuota.

**Causa:** `cardDues` entregaba la tabla original de cada compra, sin mirar los pagos.

**Ahora:**

- `engine/card-extra.ts` tiene la regla, una sola para la tabla de cuotas y para la proyección. El pago cubre primero lo que
  pidió el mes (el extracto, si se anotó; si no, las cuotas y el cargo) y lo comprado de contado. Lo que sobra baja el capital.
- Nunca baja más de lo que dice el saldo de la tarjeta. Entre varias compras se reparte según lo que falta de cada una.
- Después del abono hay dos opciones, y la persona escoge en «Compras» lo que hace su banco:

| Opción | Capital de cada cuota | Resultado |
|---|---|---|
| Baja la cuota | Capital de la tabla × lo que falta ÷ lo que faltaba | Misma fecha final |
| Deja la cuota | El de la tabla; en cuota fija, más lo que baja de intereses | Termina antes |

- En las dos, los intereses bajan en la misma proporción que el capital. Sin escoger, se cuenta con que la cuota no baja: así la
  app no promete un pago menor del que puede llegar. Se dice que es un estimado.
- Los intereses de las cuotas que ya pasaron no están en el saldo hasta que se cuadra con el banco. La tarjeta lo explica y ya
  no muestra el aviso de que las compras suman más que la deuda.
- Sin pagos de más, las cuotas dan lo mismo que antes. Los créditos no cambian.

**Base de datos:** una columna nueva, [`ferfinance-esquema-tarjeta-a-cuotas.md`](ferfinance-esquema-tarjeta-a-cuotas.md). Va en
la copia de seguridad.

**Pruebas:** `fernance-tarjeta-a-cuotas.spec.ts` (planear, pagar, que pase la fecha, las dos opciones, pago incompleto, antes del
primer corte, compras de contado, extracto, cuota fija y quincenas). En el navegador, con datos inventados, a 375 px en oscuro y
a 1280 px en claro.

**Despliegue (31 dic 2026, 693b7bc):**

- Diff en seco: solo `ADD COLUMN`. Conteos y huellas de las 26 tablas iguales antes y después (sin contar la columna nueva).
- Cifras, solo leyendo: 51.935 iguales y ninguna distinta.
- La API arrancó sin errores ni reinicios, responde 401 sin sesión y la web publicada trae la opción nueva.
- Respaldo: `~/backups/habitfer-antes-ff-cuotas-20261231-182930.sql`. Para volver atrás: `habitfer-api:397cbe4` y
  `habitfer-web:397cbe4`.
- No se revisó con la sesión de la persona.

## Fijos cada cierto número de días (31 dic 2026)

Hay gastos que no van por meses: un bulto de comida para la mascota dura lo que dura. Ahora un fijo o una responsabilidad se
puede repetir «Cada cierto número de días» (de 1 a 365), contados desde la fecha que se escoja.

- **Motor:** `DAYS` en `engine/recurrence.ts`. El calendario, la proyección, las quincenas y las responsabilidades lo toman de
  ahí. Para el promedio del mes pesa 365 ÷ 12 ÷ días. El tope es 365 en días y sigue en 24 en meses y años.
- **La cuenta de cuánto dura:** se escriben los kilos del bulto y los gramos al día, y los días se llenan solos (días completos).
  Solo llena el campo: se guarda el número de días.
- **Al cambiar de frecuencia** no se hereda el número: de «cada 40 días» a «cada mes» queda en cada mes.
- **Formularios:** `EveryDaysFields.tsx`, el mismo en Responsabilidades y en Planear.
- **Error de antes, corregido:** en Planear › Fijos, editar un fijo no se podía guardar («property type should not exist»),
  porque la web mandaba el tipo y la API no lo acepta al editar. Ahora no lo manda y el tipo sale fijo al editar.

**Base de datos:** un valor nuevo al final de una lista, [`ferfinance-esquema-cada-dias.md`](ferfinance-esquema-cada-dias.md).

**Pruebas:** las fechas aunque cambien el mes y el año, el tope, el promedio, confirmar sin restar dos veces, el cambio de
frecuencia y la cuenta de los días. En el navegador, con datos inventados, a 375 px en oscuro y a 1280 px en claro.

**Despliegue (31 dic 2026, 2753547):**

- Diff en seco: un solo `MODIFY` que agrega `DAYS` al final de la lista. Conteos y huellas de las 26 tablas iguales antes y después.
- Cifras, solo leyendo: 52.974 iguales y ninguna distinta.
- La API arrancó sin errores ni reinicios, responde 401 sin sesión y la web publicada trae la opción nueva.
- Respaldo: `~/backups/habitfer-antes-ff-dias-20261231-211858.sql`. Imágenes de antes: `habitfer-api:693b7bc` y
  `habitfer-web:693b7bc`. Para volver atrás, primero pasar los fijos con `DAYS` a otra frecuencia.
- No se revisó con la sesión de la persona.

## Cómo desplegar (cada fase, con el «sí» de la persona)

1. Revisar qué más trae `main` desde el último despliegue.
2. Fusionar `ferfinance` en `main`.
3. Antes de construir, dar nombre a las imágenes que corren (`docker tag <imagen> habitfer-api:<commit>`, igual la
   web), para volver atrás sin reconstruir.
4. Diff en seco del esquema contra producción: solo `ADD COLUMN`, `CREATE TABLE`, `CREATE INDEX` y
   `ADD FOREIGN KEY`, sin `DROP`. Compararlo con el diff local. La fase 3 trae además un `MODIFY` que solo agrega dos
   valores al final del enum de `FinanceAudit` (ver [`ferfinance-esquema-fase3.md`](ferfinance-esquema-fase3.md)).
   Si lo que se despliega no cambia el esquema, como Responsabilidades o el Balance, el diff debe salir vacío.
5. Conteos y huellas de las tablas de FerFinance, y respaldo de la base justo antes de arrancar la API nueva.
6. Desplegar (la API aplica el esquema con `prisma db push`, sin `--accept-data-loss`) y verificar en producción que
   los conteos y las huellas dan igual y que los créditos de antes se ven igual.
7. Si solo cambia la web, como el arreglo del calendario, se construye y se enciende solo la web
   (`docker compose -f docker-compose.prod.yml build web` y `up -d --no-deps web`). La API sigue con su contenedor.
8. Para comprobar en producción las cifras de Créditos de una persona sin su sesión, solo leyendo: `~/ff-aud1-produccion.js`
   del servidor corre en un contenedor aparte de la imagen nueva (`docker compose … run --rm --no-deps -T -v` del guion
   a `/app` y `--entrypoint node`, para que no corra `db push`), con la base envuelta para que solo pueda leer. Sirve
   antes de encender, con la imagen recién construida. Se compara con la prueba privada corrida sobre una copia fresca
   de los mismos datos y del mismo día (el guion se detiene si el día del servidor no es el de la copia): si la persona
   anotó algo después de la copia, las cifras cambian.

## Escoger el día en que pagas la cuota de un crédito (31 dic 2026)

**Lo que pidió la persona:** ver en la proyección los pagos que va a hacer antes de la fecha límite, también en sus créditos, para
no tener la plata guardada sin necesidad. Antes solo se podía en las tarjetas.

- **Un paso solo con el día.** En un crédito con cuotas, un paso «Cada mes» con `dayOfMonth` puede ir sin valor (`amount` null):
  ese día sale la cuota de siempre, o el pago planeado si es mayor. No hay que escribir cuánto y sirve con cuotas distintas.
- **Solo cambia el día.** Cuotas, intereses, avisos, fecha en que terminas y lo que se libera quedan iguales. Los intereses se
  cuentan hasta la fecha de la cuota, y la pantalla lo dice.
- **Qué día es.** El último día así antes de la fecha límite, como en las tarjetas. Uno que ya pasó sin pagar cuenta hoy.
- **Con otros pasos.** Un abono único sale aparte, en su fecha. Si otro paso trae el valor de cada mes sin día, sale en el día
  escogido. En una simulación de pago mensual el día se conserva.
- **En el calendario** se sigue llamando «Cuota» si el plan paga justo la cuota; «Plan» queda para cuando paga otro valor.
- **No se acepta** en una deuda sin fecha fija (ya se escoge en «Desde») ni sin valor en una tarjeta.
- **En la web:** botón «Escoger el día de pago» en la pestaña Proyección del crédito.
- **Base de datos:** no cambia; `dayOfMonth` ya existía y `amount` ya aceptaba vacío. La copia de seguridad lo lleva y lo devuelve.
- **Límite conocido:** si el día es mayor que el de la cuota, se paga el mes anterior. Mientras es proyección cuenta en el mes en
  que sale la plata; ya pagada, el compromiso del mes la cuenta en el mes de la cuota.

Pruebas: `engine-dia-de-la-cuota.spec.ts` y `fernance-dia-de-la-cuota.spec.ts`. API 840 de FerFinance y 360 del resto, web 225,
tipos y construcción sin errores. Revisado en el navegador con datos genéricos a 375 px en oscuro y a 1280 px en claro.

**Despliegue (31 dic 2026, 28de4f7):**

- Diff en seco vacío. Conteos y huellas de las 26 tablas iguales antes y después.
- Cifras, solo leyendo: 52.787 comparadas; cambian 2 textos esperados (una cuota con plan que pasa de «Plan» a «Cuota»).
- La API arrancó sin errores ni reinicios, responde 401 sin sesión y la web publicada trae la opción nueva.
- Respaldo: `~/backups/habitfer-antes-ff-cuotadia-20261231-220504.sql`. Imágenes de antes: `habitfer-api:2753547` y
  `habitfer-web:2753547`. Para volver atrás, primero quitar los pasos sin valor (`amount` null) de los planes de créditos: la
  versión anterior no los acepta.
- No se revisó con la sesión de la persona.

## Avisos que insisten hasta que lo marcas (31 dic 2026)

**Lo que pidió la persona:** que las notificaciones le insistan cuando haya que marcar algo como pagado o recibido. Antes, los
pagos avisaban una sola vez y los ingresos por confirmar no avisaban.

- **Un ingreso que ya tocaba** (`TO_CONFIRM`): desde su fecha, «¿Ya llegó X?». Uno por fijo, con cuántas veces faltan (de los
  últimos dos meses). También las transferencias fijas. «Marcar» abre la confirmación de la vez más antigua
  (`/plan?tab=fijos&confirmar=<id>`).
- **Un pago planeado antes de la fecha límite** (`PLANNED_DUE`): sale el día que escogiste y sigue hasta que lo registras. Ese día
  reemplaza al «vence en N días» de la misma deuda; si ya vence hoy o está vencida, queda solo el aviso de siempre.
- **Insistir:** ajuste nuevo «Insistir hasta que lo marque» en «Cómo te aviso», apagado por defecto. Encendido, el resumen del día
  repite lo de `needsMark`: ingresos y transferencias por confirmar, pagos planeados que ya tocan, lo que vence hoy y lo vencido.
  Lo demás sigue llegando una sola vez. Se calla al marcarlo, saltarlo u ocultarlo.
- **Un mensaje al día**, a la hora escogida, por las vías encendidas. Sin «Con cifras y nombres» solo dice cuántas cosas faltan y
  de qué tipo.
- **Nada se anota solo:** los avisos preguntan; el movimiento se crea cuando la persona confirma.
- **Base de datos:** una columna nueva, `FinancePlanningSettings.alertsInsist` (booleano, falso por defecto). Nada se borra ni cambia.
  La copia de seguridad la lleva y la devuelve; los canales siguen volviendo apagados.

Pruebas: `fernance-avisos-por-marcar.spec.ts`. API 851 de FerFinance y 360 del resto, web 225, tipos y construcción sin errores.
Revisado en el navegador con datos genéricos a 375 px en oscuro y a 1280 px en claro. Falta ver el mensaje real en el teléfono:
en local no hay notificaciones ni WhatsApp.

**Despliegue (31 dic 2026, e19eec5):**

- Diff en seco: una sola columna nueva. Conteos y huellas de las 26 tablas iguales antes y después (sin contar esa columna).
- Ensayo en una copia temporal: 53.418 cifras comparadas entre la versión de antes y la nueva, ninguna distinta.
- La API arrancó sin errores ni reinicios, responde 401 sin sesión y la web publicada trae la opción nueva.
- Respaldo: `~/backups/habitfer-antes-ff-avisos-20270101-001928.sql`. Imágenes de antes: `habitfer-api:28de4f7` y
  `habitfer-web:28de4f7`. La versión anterior funciona con la columna nueva puesta.
- No se revisó con la sesión de la persona ni se ha visto todavía un mensaje real.
