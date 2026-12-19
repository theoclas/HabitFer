# FerFinance: motor financiero

El motor calcula tasas, cuotas, tablas de amortización, tasas implícitas y abonos. Vive en `api/src/fernance/engine/`
y es TypeScript puro: solo importa `decimal.js`, nada de NestJS, Prisma ni la base de datos. La prueba
`engine-basics.spec.ts` revisa los `import` y falla si eso cambia, así el motor se puede sacar a un paquete aparte.

La web nunca repite fórmulas: pide los cálculos a la API, y la API recalcula todo lo que guarda.

## Archivos

| Archivo | Hace |
|---|---|
| `decimal.ts` | `Decimal` con 40 dígitos y redondeo mitad hacia arriba; dinero a 2 decimales, tasas a 16 |
| `types.ts` | Tipos del crédito (`LoanSpec`), sistemas, convenciones de días y límites (`MAX_PERIODS` = 600) |
| `errors.ts` | `EngineError` con código, mensaje en español y el campo que falla; avisos (`warning`, `info`) |
| `dates.ts` | Fechas `YYYY-MM-DD` de calendario, meses con tope de fin de mes (`addMonthsClamped`), días entre fechas |
| `rates.ts` | Equivalencias de tasas: E.A., E.M. (M.V.), nominal con N capitalizaciones, vencida o anticipada |
| `annuity.ts` | Cuota fija, capital desde la cuota y número de cuotas |
| `implied-rate.ts` | Tasa implícita (Brent con bisección de respaldo) y TIR de flujos irregulares (`xirr`) |
| `charges.ts` | Seguros y cargos por periodo |
| `schedule.ts` | La tabla periodo a periodo, con abonos (`buildSchedule`) |
| `allocation.ts` | Orden en que se reparte un pago |
| `extra-payment.ts` | Comparación de un abono: reducir plazo, reducir cuota o cancelar |
| `existing-loan.ts` | Créditos en curso: cuadre de la deuda a la fecha, cuotas que faltan y avance del capital |
| `solve.ts` | Recibe lo que la persona sabe y calcula lo que falta (`solveLoan`) |
| `format.ts` | Textos con formato de Colombia para los mensajes del motor |
| `index.ts` | Lo público del motor |

## Exactitud

- Todo se calcula con `Decimal` (40 dígitos), nunca con `number`.
- Cada parte de cada periodo (intereses, seguros, cargos y capital) se redondea a centavos, mitad hacia arriba.
- La última cuota se ajusta para que el saldo cierre exacto en cero.
- La misma entrada siempre da la misma tabla: no hay azar ni fecha del sistema dentro del motor.
- Las tasas normalizadas se guardan con 16 decimales. Una tasa implícita se guarda redondeada a 6 decimales (en %),
  y la vista previa de «Revisar» se arma con esa misma tasa redondeada: lo que se ve es lo que se guarda, centavo a
  centavo (`asSaved` en `fernance-credit-finance.service.ts`).

## Fórmulas

**Tasas** (`rates.ts`):

- EM = (1 + EA)^(1/12) − 1 y EA = (1 + EM)^12 − 1. Nunca EA / 12.
- Nominal con m capitalizaciones al año: la tasa periódica es N / m.
- Tasa de un periodo de p meses: (1 + EA)^(p/12) − 1.
- Tasa anticipada a vencida: i = d / (1 − d).

**Cuota fija, sistema francés** (`annuity.ts`):

- C = P · i · (1 + i)^n / ((1 + i)^n − 1). Con tasa 0, C = P / n.
- Número de cuotas: n = −ln(1 − P · i / C) / ln(1 + i). Solo existe si C > P · i; si no, el motor responde
  «Con este valor de cuota, tu deuda no disminuirá porque los intereses y cargos consumen la totalidad del pago.».
  Con tasa 0, n = P / C. Si n sale con decimales, la última cuota sale de simular periodo a periodo.
- Capital: P = C · (1 − (1 + i)^−n) / i.

**Tasa implícita** (`implied-rate.ts`):

- Resuelve f(i) = P · i / (1 − (1 + i)^−n) − C = 0 con el método de Brent dentro de límites; si no converge, usa
  bisección. Tolerancia 1e-12 y máximo 200 vueltas.
- Si C · n < P no hay tasa posible; si C · n = P, la tasa es 0.
- Antes de resolver se descuentan de la cuota los seguros y cargos incluidos que la persona conoce.
- La tasa queda marcada como «Tasa implícita estimada a partir de los datos ingresados» (`rateSource = IMPLIED`).
- Para flujos irregulares (`xirr`), si hay más de un cambio de signo avisa que puede haber varias tasas.

**Intereses de un tramo** (`accrualFactor` en `schedule.ts`), según la convención de días:

| Convención | Factor de intereses entre dos fechas |
|---|---|
| `MONTHLY_UNIFORM` (por defecto) | Un periodo completo cobra la tasa periódica i; un tramo parcial, (1 + i)^f − 1, con f la fracción del periodo |
| `ACT_365` | (1 + EA)^(días / 365) − 1 |
| `ACT_360` | (1 + EA)^(días / 360) − 1 |
| `D30_360` | (1 + EA)^(días 30E/360 / 360) − 1 |

Se usa para el primer periodo partido (desembolso a mitad de periodo) y para abonos entre dos fechas de cuota.

## Sistemas de amortización (`schedule.ts`)

- `FRENCH`: cuota fija (financiera); los seguros y cargos van encima o incluidos.
- `GERMAN`: capital fijo, cuota que baja.
- `AMERICAN`: solo intereses y todo el capital en la última cuota.
- `ZERO_INTEREST`: capital dividido en cuotas iguales.
- `CUSTOM`: pagos personalizados: un valor para fechas puntuales y uno por defecto para las demás.
- `MANUAL`: el cronograma del banco, escrito o pegado fila por fila.

Los abonos se aplican en cualquier fecha: primero se cobran los intereses causados hasta ese día y lo demás va a
capital. Después la tabla sigue reduciendo el plazo (misma cuota) o reduciendo la cuota (mismo plazo).

## Seguros y cargos (`charges.ts`)

- Cálculo: valor fijo (`FIXED`), porcentaje del saldo (`PCT_BALANCE`) o del capital original (`PCT_ORIGINAL`).
- Periodicidad: cada periodo, cada año o una sola vez, con fecha de inicio y de fin opcionales.
- Incluidos en la cuota o aparte. Los seguros (vida, desempleo, vehículo) y las comisiones se muestran por separado.

## Reparto de un pago (`allocation.ts`)

Orden por defecto: mora, intereses causados, seguros, comisiones y al final capital. Es configurable y se valida que
el orden tenga cada parte una sola vez. En la fase 1 lo usa la simulación; los pagos reales lo usarán en la fase 2.

## Créditos en curso (`existing-loan.ts` y `schedule.ts`)

- El saldo de hoy es el punto de partida: no se inventa historia ni movimientos pasados.
- Los intereses, la mora y otros cargos ya causados hacen parte de la próxima cuota y no se suman otra vez (sale como
  supuesto). Con intereses causados hace falta la fecha del saldo; sin ella el motor la pide.
- Si la persona escribe la deuda a la fecha que da el banco, se revisa contra capital + intereses + seguros + mora +
  otros, con un peso de diferencia aceptada por redondeos.
- Las cuotas que faltan según el plazo original son una estimación que la persona confirma.

## Simular un abono (`extra-payment.ts`)

`compareExtraPayment` arma tres escenarios sin guardar nada: sin abono, reducir plazo y reducir cuota. Si el abono
alcanza para cancelar todo, devuelve el valor para cancelar en esa fecha. Por cada escenario da capital pendiente,
cuota, intereses futuros, cuotas pendientes, fecha de fin, total futuro, intereses ahorrados y la plata mensual que
se libera. Un abono no puede ser antes de que empiecen las condiciones vigentes.

## Qué calcula `solveLoan` (`solve.ts`)

| Sabe | Calcula |
|---|---|
| Capital, tasa y plazo | La cuota |
| Capital, tasa y cuota | El plazo y la última cuota |
| Cuota, tasa y plazo | El capital |
| Capital, cuota y plazo | La tasa implícita |

Responde con `status`: `OK` (con la tabla, el resumen y los supuestos), `MISSING` (dice qué dato falta, uno solo) o
`INCONSISTENT` (los datos no cuadran y explica por qué). Nunca inventa tasas, seguros ni fechas.

## Rutas de la API (con la sesión, siempre filtradas por la persona)

| Ruta | Para qué |
|---|---|
| `POST /api/fernance/engine/rates` | Equivalencias de una tasa |
| `POST /api/fernance/engine/solve` | Calcula lo que falta, o dice qué dato falta, con resumen y supuestos |
| `POST /api/fernance/engine/schedule` | Tabla completa sin guardar, para la vista previa |
| `GET /api/fernance/credits/overview` | Indicadores de créditos y la tarjeta «Tu camino hacia una vida sin deudas» |
| `POST /api/fernance/credits` | Crea un crédito `SIMPLE` (el cuerpo de siempre) o `FINANCIAL` (el nuevo) |
| `PATCH /api/fernance/credits/:id` | Datos generales; no recalcula |
| `POST /api/fernance/credits/:id/financial/preview` | Antes y después de completar la información o cambiar condiciones |
| `PUT /api/fernance/credits/:id/financial` | Aplica; pide `expectedVersion` y responde 409 si la versión cambió |
| `GET /api/fernance/credits/:id/schedule` | Tabla con lo pagado, el contrato y el plan de pago |
| `POST /api/fernance/credits/:id/simulate/extra-payment` | Compara un abono; no guarda nada |

Las rutas del motor y las simulaciones admiten 300 pedidos por minuto (el resto de la API, 100). Son `POST`, así el
service worker no las guarda.

## Pruebas

- `engine-basics.spec.ts`: tasas, cuota, plazo y capital (también una sola cuota y el máximo de 600), tasa
  implícita (sin solución, exacta en cero y cercana a cero), fechas (fin de mes y años bisiestos), créditos en curso,
  dinero y que el motor no importe nada fuera de `decimal.js` y sus propios archivos.
- `engine-schedule.spec.ts`: tabla del sistema francés con seguros incluidos y aparte, los otros sistemas, créditos
  en curso, qué falta (`solveLoan`) y abonos extraordinarios.
- `engine-properties.spec.ts`: 500 créditos al azar con semilla fija. El saldo final es 0, la suma del capital es el
  capital inicial, las partes suman la cuota, no hay cuotas negativas ni intereses después de pagar.
- `engine-real-cases.spec.ts`: casos reales de la persona, que viven fuera del repositorio. Solo corre si existe la
  variable `FERFINANCE_REAL_CASES` con la ruta del archivo; si no, se salta. El repositorio no tiene ninguna cifra
  personal.
