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
| `payment-plan.ts` | El reparto de un pago de verdad: cuota, abono o cancelar todo (`planPayment`, fase 2) |
| `extra-payment.ts` | Comparación de un abono: reducir plazo, reducir cuota o cancelar |
| `existing-loan.ts` | Créditos en curso: cuadre de la deuda a la fecha, cuotas que faltan y avance del capital |
| `solve.ts` | Recibe lo que la persona sabe y calcula lo que falta (`solveLoan`) |
| `fx.ts` | Monedas: la tasa vigente en una fecha, el paso a pesos, la tasa real de una transferencia y escenarios (fase 3) |
| `recurrence.ts` | Las fechas de lo que se repite, con el corrimiento por fin de semana (fase 3) |
| `card-cycle.ts` | Cortes y fechas límite de una tarjeta (fase 3) |
| `card-purchase.ts` | Las cuotas de una compra diferida, un avance o un rediferido (fase 3) |
| `plan-projection.ts` | Planes de pago: la proyección mes a mes y «al terminar otra deuda» (fase 3) |
| `cashflow.ts` | El flujo de caja día por día: quincenas, punto más bajo y días en rojo (fase 3) |
| `budget.ts` | El presupuesto de un mes (fase 3) |
| `projection.ts` | La proyección de la plata día por día hasta 36 meses, sus vistas y los días en rojo (fase 4) |
| `scenario.ts` | Los cambios de un escenario aplicados a las deudas, sin tocar nada real (fase 4) |
| `strategies.ts` | Las cinco estrategias, su comparación y el deslizador «¿Qué pasa si pagas más?» (fase 4) |
| `health.ts` | Carga financiera y presupuestada, rangos, uso de tarjetas y patrimonio (fase 4) |
| `capacity.ts` | Capacidad de endeudamiento con dos márgenes (fase 4) |
| `goals.ts` | Avance, aporte necesario, fecha estimada, desvío y conflictos de las metas (fase 4) |
| `alerts.ts` | Los avisos: reglas, gravedad, huella, texto completo y texto sin cifras, y el resumen del día (fase 5) |
| `purchase.ts` | «¿Puedo permitirme esta compra?»: costos, las seis opciones como cambios de escenario y la conclusión (fase 5) |
| `credit-charts.ts` | Las series de las seis gráficas de un crédito (fase 5) |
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
el orden tenga cada parte una sola vez. Lo usan la simulación y, desde la fase 2, los pagos de verdad
(`payment-plan.ts`).

## Pagos de verdad (`payment-plan.ts`, fase 2)

`planPayment` reparte un pago sin guardar nada. La API lo usa para la vista previa y lo vuelve a correr al
confirmar, con el crédito bloqueado. Recibe:

- el tipo de pago, la fecha y el valor;
- las cuotas sin pagar del todo de las condiciones vigentes, con lo que falta de cada parte;
- el crédito con sus abonos anteriores;
- dos límites: `notBefore`, la última cuota que ya se tiene por pagada, y `startsOn`, el día en que empiezan las
  condiciones.

**Qué cubre cada tipo:**

| Tipo | Cubre |
|---|---|
| `INSTALLMENT` (cuota) | Lo vencido y la cuota del periodo: la que vence ese día o, si ninguna, la próxima. Lo de más va a capital como abono. Si falta, la última cuota queda pagada en parte |
| `EXTRA` (abono) | Primero lo vencido y lo que ya se empezó a pagar; lo demás es el abono |
| `PAYOFF` (cancelar todo) | Todo lo que se debe hasta el día desde el que cuenta. Lo que sobre queda aparte (`OTHER`). Si falta poco y cabe en los intereses y cargos, se toma como que el banco cobró menos (`WAIVED`); si no alcanza para el capital, responde `PAYOFF_SHORT` con lo que falta |

- Cada cuota se cubre en el orden de `allocation.ts`.
- **Lo que el banco cobró**: con `bankCharged`, lo de más en una cuota son cargos (mora, seguros) y no un abono. Lo
  de menos queda como no cobrado (`WAIVED`) y la cuota pagada, siempre que alcance para su capital; si no alcanza,
  responde `PARTIAL_PAYMENT` y pide revisar las condiciones. Una diferencia de menos de $ 1 se toma como redondeo
  del banco.
- **Desde qué día cuenta lo que va a capital**: el más tardío entre el día del pago, la última cuota que el pago cubre,
  la última cuota ya pagada, el día en que empiezan las condiciones y el último abono registrado. Un abono no puede
  cambiar una cuota pagada, lo que ya incluyen las condiciones ni un abono anterior. Cuando la fecha se corre, los
  supuestos dicen por qué.
- Un abono paga primero los intereses causados hasta ese día y lo demás baja el capital. Después la tabla reduce el
  plazo o reduce la cuota; reducir la cuota solo existe en los sistemas francés, alemán y sin intereses con plazo
  (`supportsReduceInstallment`).
- Con un cronograma del banco (`MANUAL`), un abono no se puede recalcular (`EXTRA_NOT_SUPPORTED`). Para cancelar, ese
  cronograma se calcula como pagos fijos en sus fechas, y sale como supuesto.

**Devuelve:**

- el reparto por cuota y por parte (`allocations`) y lo que el pago le hace a cada cuota;
- los totales por parte, el abono (valor, fecha y estrategia) y lo que hace falta para cancelar;
- si cancela el crédito, lo que sobra y la tabla nueva;
- avisos y supuestos.

**Errores, con su mensaje en español:**

| Código | Cuándo |
|---|---|
| `NOTHING_OWED` | No hay cuotas por pagar |
| `PAYMENT_EXCEEDS_DEBT` | El pago pasa de lo que se debe: mejor cancelar el crédito |
| `EXTRA_AFTER_END` | El abono es después de la última cuota |
| `PAYOFF_SHORT` | El valor no alcanza para cancelar todo |
| `PARTIAL_PAYMENT` | Lo cobrado por el banco no alcanza para el capital de la cuota |
| `EXTRA_NOT_SUPPORTED` | El abono no se puede hacer así con este tipo de crédito |
| `INVALID_DATE`, `INVALID_INPUT`, `INCONSISTENT` | Datos que no sirven o que no cuadran |

**Lo que no es del motor y hace la API** (`fernance-credit-payments.service.ts`):

- la clave contra duplicados y la marca del estado;
- el bloqueo del crédito;
- las fechas permitidas: hasta mañana, y no de antes de las condiciones (o de antes del día en que se anotaron, si
  rigen más adelante);
- guardar el pago con su reparto y rehacer las cuotas que faltan;
- reversar y corregir;
- el rastro en `FinanceAudit`.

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

## Tarjetas, monedas, fijos y planes (fase 3)

**Monedas (`fx.ts`).**

- Una tasa es siempre «pesos por 1 dólar» o «pesos por 1 euro».
- **La tasa vigente** en una fecha es la más reciente en ese día o antes:
  - la de referencia sale de las escritas por la persona y de la TRM; si el mismo día están las dos, gana la escrita;
  - la de presupuesto sale de las de presupuesto, y si no hay ninguna, de la de referencia.
- **A pesos**: valor × tasa, redondeado a centavos, mitad hacia arriba.
- **La tasa real de una transferencia** sale de lo que salió y lo que llegó: pesos ÷ dólares (o euros), con 4
  decimales. Entre dólares y euros no hay pesos de por medio, así que no hay tasa.
- **Rango**: una tasa fuera de $ 100 a $ 100.000 por unidad se rechaza (un cero de más o de menos).
- **Escenarios** (`fxScenarios`): el mismo valor con la tasa de presupuesto, la de referencia y la de referencia ± 5 %
  y ± 10 %. La diferencia de cada uno es frente al primero.
- **Presupuesto contra realidad** (`budgetVsActual`): los pagos ya hechos en otra moneda, con la tasa presupuestada y
  la real. Positivo quiere decir que costó más de lo presupuestado.

**Fijos (`recurrence.ts`).**

- **Repeticiones**: una vez, cada semana, cada 14 días, dos días al mes (la quincena), cada N meses o cada año.
- **Fin de mes**: el día 31 (o el 30 de la quincena) cae el último día de los meses cortos.
- **Fin de semana**: se puede correr al viernes antes o al lunes después.
- **La llave de cada vez** es la fecha que le tocaba, sin correr: con ella se confirma, así un corrimiento no la cambia.
- `timesPerMonth` dice cuánto pesa un fijo en un mes típico (la quincena 2, lo semanal unas 4,33 y la prima 1/12). El
  presupuesto usa las fechas reales de cada mes.

**Tarjetas (`card-cycle.ts` y `card-purchase.ts`).**

- **Corte**: cierra el extracto. Una compra del mismo día del corte entra en ese extracto.
- **Fecha límite**: el primer día de pago después del corte, el mismo mes o el siguiente. Si el mes es más corto, su
  último día.
- **Compras diferidas**: capital fijo por defecto (lo usual en Colombia: la misma parte de capital más los intereses
  del saldo), o cuota fija.
  - A una cuota, o sin intereses, no se cobran intereses.
  - Sin tasa conocida se proyecta solo el capital y se avisa: nunca se inventa una tasa.
  - **Anotada a mitad de camino**: sigue desde el capital que dice el extracto y las cuotas que faltan.
  - **Cómo va una compra**: se dan por pagadas las cuotas con la fecha límite ya pasada (la tarjeta al día) y las que
    se declararon pagadas.
- **La tasa de una tarjeta** es vencida, en E.A., E.M. o N.M.V., y se guarda normalizada como en los créditos.

**Planes (`plan-projection.ts`).** Mes a mes:

1. Intereses sobre lo que se debe, y los cargos.
2. Lo que pide el contrato: la cuota o el mínimo.
3. Lo que presupuesta el plan, sumando los pasos de ese mes:
   - «Cada mes» es el pago total del mes;
   - un abono se suma, y en un crédito (o con pago planeado) se suma a la cuota;
   - liquidar paga todo lo que falte.
4. Se paga lo mayor entre el contrato y el plan, sin pasar de lo que se debe. Si el plan dice menos que el contrato,
   se avisa.
5. Mientras se paga justo lo del contrato, se usan los intereses y cargos de cada cuota guardada: sin plan, la
   proyección es la tabla del crédito.
6. Desde el primer pago de más, los intereses salen del saldo (saldo × tasa del periodo).

«Al terminar otra deuda» se resuelve proyectando todas sin esas reglas. Luego se activan con las fechas en que termina
cada una y se vuelve a proyectar, hasta que nada cambie. Si la otra deuda no termina, el plan lo dice.

**Calendario (`cashflow.ts`) y presupuesto (`budget.ts`).**

- **Calendario**: suma lo real y lo proyectado que la API ya separó, día por día. Agrupa por quincena y busca el punto
  más bajo y los días en rojo, hasta 93 días por pedido.
- **Presupuesto**: suma lo que cae en un mes, lo que entra, los gastos fijos, el ahorro y las deudas, y da lo que queda.

## Planear (fase 4)

**Proyección (`projection.ts`).**

- Va día por día desde hoy hasta 36 meses, solo con las cuentas de plata (no tarjetas ni inversiones), en pesos.
- Cada movimiento proyectado cae en una línea: ingresos, ingresos extraordinarios (fijos anuales o de una vez), gastos
  fijos, gastos variables estimados, cuotas mínimas, pagos adicionales, ahorro, responsabilidades familiares u otros.
- Por periodo (día, semana, quincena, mes o año): con cuánto empieza, cada línea, el dinero disponible al cerrar, lo
  más bajo y su día, y la deuda que queda. Día por día se ve hasta 93 días.
- Los gastos variables del mes se reparten por día y cada mes suma exacto.
- **Días en rojo**: cuenta cada día con saldo negativo y los tramos seguidos, aunque el periodo cierre en positivo.
- Lo que tiene fecha anterior a hoy no entra: ya está en el saldo real.

**Escenarios (`scenario.ts`).**

- Cambios: abono, pago mensual, pagar todo, cambio de tasa, refinanciar, deuda nueva, ingreso o gasto de una vez o
  cada mes. Se aplican sobre una copia de las deudas y de la proyección: nada real cambia.
- Cambio de tasa y refinanciación (`repricing` en una deuda, solo para simular): desde una fecha rige la tasa nueva.
  - Con plazo, la cuota nueva es la anualidad sobre el saldo de ese día.
  - Sin plazo, un crédito recalcula su cuota con el plazo que le queda; una tarjeta solo cambia la tasa.
- Un cambio de una deuda que ya no está se deja fuera con un aviso.

**Estrategias (`strategies.ts`).**

- Todas las deudas juntas, mes a mes, encima de la proyección de hoy (con sus planes).
- Cada deuda paga lo de su plan sin pasarse de lo que se debe. La plata adicional va a la deuda que toca; si la
  termina, lo que sobra pasa a la siguiente.
- Mientras una deuda no recibe plata adicional, usa los intereses de su tabla; desde el primer pago de más, saldo ×
  tasa mensual.
- Al terminar una deuda antes de tiempo, lo que su plan le iba a pagar vuelve al bolsillo de las deudas. Con «al
  terminar una deuda, lo que le pagabas pasa a la siguiente», ese pago sigue yendo a la siguiente hasta terminar todas.
- Con plata adicional 0 y sin pasar pagos, cada estrategia da exactamente la proyección de hoy.
- El orden se fija al empezar:
  - avalancha: la tasa mensual más alta primero;
  - bola de nieve: el saldo más pequeño primero;
  - liberar flujo de caja: la cuota más grande frente a su saldo (cuota ÷ saldo); pesan menos las que terminan solas
    en menos de 6 meses;
  - personalizada: el orden de la persona;
  - combinada: pesos de 0 a 5 para intereses, liquidez, riesgo de moneda, deudas eliminadas y fecha final.
- La recomendada es la de menos intereses; si empatan, la que termina antes.
- **El deslizador**: unos 20 montos de plata adicional, de 0 al máximo, cada uno con la avalancha encima de los
  planes. Cada punto trae la fecha sin deudas y sin tarjetas, los meses antes, los intereses ahorrados y la primera
  deuda en terminar.

**Salud (`health.ts`).**

- Carga financiera = cuotas obligatorias del mes ÷ ingresos fijos × 100. Los ingresos fijos no cuentan los anuales ni
  los de una vez. La carga presupuestada suma los pagos planeados (cuotas y abonos).
- Rangos por defecto: baja < 20 %, moderada 20–30 %, elevada 30–40 % y alta > 40 %. La persona los ajusta, siempre en
  orden. Son referencias personales, no políticas de los bancos.
- Uso de una tarjeta = deuda ÷ cupo (puede pasar de 100 %); «cerca del límite» desde 80 %, ajustable.
- Patrimonio neto = lo que hay en las cuentas − lo que se debe (solo lo propio); estimado si falta información.

**Capacidad (`capacity.ts`).**

- Margen por carga = ingresos fijos × límite (35 % por defecto) − cuotas de hoy.
- Margen por flujo = ingresos fijos − esenciales − familia − cuotas − ahorro mínimo − reserva.
- Se usa el menor, nunca negativo. Con tasa y plazo, el crédito que cabe es el capital de una anualidad con esa cuota.
- Siempre dice que es una estimación personal: no es un puntaje ni una probabilidad de aprobación.

**Metas (`goals.ts`).**

- Avance = lo acumulado ÷ el valor de la meta; falta = valor − acumulado.
- Aporte necesario = lo que falta ÷ los meses completos hasta la fecha. La fecha estimada sale del aporte que la
  persona piensa hacer.
- Desvío = acumulado − lo esperado hoy, en línea recta desde que se creó la meta hasta su fecha.
- Salir de deudas arranca con lo que se debía al crearla. Bajar la carga mide cuánto bajó desde la carga con que
  arrancó y estima la fecha con la carga proyectada.
- Conflictos: aportes que no caben en lo que sobra al mes (por prioridad), dos metas con la misma cuenta y metas que
  no llegan a su fecha.

## Pulir (fase 5)

**Avisos (`alerts.ts`).**

- `buildAlerts` recibe cálculos ya hechos y arma los avisos de hoy. Usa las cuotas, la proyección, el presupuesto de
  la quincena, las tarjetas, los planes, las metas y los abonos ya simulados. No lee la base ni envía nada: el servicio
  junta los datos y decide por dónde sale cada aviso.
- Cada aviso trae:
  - una clave estable (`due:<crédito>:<fecha>`, `card:<cuenta>`…), un código y una gravedad: urgente, atención,
    información o bueno;
  - un título, el texto completo y otro sin cifras ni nombres (`privateText`);
  - el enlace a la pantalla que lo resuelve, su fecha y sus datos estructurados (pensados para una integración futura);
  - una huella: FNV-1a de 32 bits de lo que importa del aviso. Si cambia la fecha o el valor, cambia la huella. En
    los avisos que se recalculan cada día (lo vencido, la quincena, el abono, las metas, lo que se libera y el capital)
    el valor va redondeado a miles; el saldo en rojo cuenta solo el mes, y una tarjeta, la franja de 5 %. Así unos
    pesos de diferencia no la cambian.
- Las reglas (sección 26):

  | Código | Cuándo sale | Gravedad |
  |---|---|---|
  | `OVERDUE` | Una deuda tiene cuotas vencidas sin pagar (todas en un solo aviso) | Urgente |
  | `DUE_SOON` | El próximo pago de una deuda vence dentro de los días de anticipación (5 por defecto, de 1 a 30) | Atención si vence hoy o mañana; si no, información |
  | `NEGATIVE_BALANCE` | El saldo proyectado queda en rojo en los próximos 90 días | Urgente a menos de 30 días; si no, atención |
  | `UNCONFIRMED_EXTRA_INCOME` | Sin los ingresos extraordinarios que no han llegado, el saldo quedaría en rojo antes | Atención |
  | `FORTNIGHT_DEFICIT` | En la quincena de hoy hay presupuestados más gastos que ingresos | Atención |
  | `PLAN_BELOW_MINIMUM` | El pago planeado de una deuda es menor que lo que pide su próximo pago (hasta 45 días) | Atención |
  | `CARD_USAGE` | El uso de una tarjeta llega al % de aviso (80 % por defecto). La huella va por franjas de 5 % | Urgente desde 100 %; si no, atención |
  | `EXTRA_PAYMENT_TIP` | Un abono que hace terminar un crédito al menos un mes antes y que la plata alcanza a cubrir | Información |
  | `GOAL_BEHIND` | Una meta va atrasada, o ya pasó su fecha sin llegar | Información, o atención si ya pasó |
  | `DEBT_ENDING` | Una deuda termina en los próximos 60 días: cuánto se libera al mes | Bueno |
  | `CAPITAL_REDUCED` | Lo que bajó el capital de las deudas este mes | Bueno |

- **El abono sugerido** sale de simular, no de una regla de dedo:
  - se miran hasta 5 créditos propios en pesos con tasa, de la tasa mensual más alta a la más baja;
  - a cada uno se le simula un abono hoy con el escenario de la fase 4. El abono es el 10 % del saldo o la mitad de lo
    más bajo que proyecta la plata, lo que sea menor, redondeado a miles y desde $ 50.000;
  - se muestra el que más meses acorta y, si empatan, el que más intereses ahorra. Solo si la plata alcanza: el abono
    no pasa de lo más bajo que proyecta la plata.
- **Responsabilidades** (el arriendo, los servicios y los demás fijos de gasto): entran como pagos de tipo `bill`, con
  la clave `bill:<fijo>`. Usan `OVERDUE` y `DUE_SOON` con sus propios textos («se pasó la fecha», «N pagos sin marcar»,
  «vence hoy»…) y llevan a `/responsibilities?pagar=<fijo>`.
  - `responsibilityDues` (en `fernance-responsibilities.utils.ts`) arma esos pagos. Toma lo que se pasó sin marcar
    (hasta 62 días atrás) y lo que viene hasta los días de anticipación. Deja fuera lo pagado o saltado, lo pausado,
    lo de una cuenta archivada y los ingresos.
  - Un valor aproximado dice «(aproximado)»; el de una cuota estimada sigue diciendo «(estimado)».
  - En `DUE_SOON` con valor estimado o aproximado, la fecha va antes del valor, para no juntar dos paréntesis. La
    huella no cambia.
- Los avisos se ordenan de urgente a bueno y, dentro de cada gravedad, por fecha.
- **El resumen de afuera** (`alertsForDigest` y `alertDigest`):
  - solo lleva lo que pide atención: lo bueno se queda en la app;
  - sin «con detalle» dice «Tienes N avisos nuevos en FerFinance», si alguno es urgente y que se abran en la app;
  - con «con detalle», el texto de cada aviso.

**«¿Puedo permitirme esta compra?» (`purchase.ts`).**

- `checkPurchase` revisa lo que se escribió:
  - si se financia algo, pide la tasa E.A. y el plazo (de 1 a 120 meses) y nunca los inventa;
  - la cuota inicial no puede pasar del precio.
- `purchaseCosts`, lo que cuesta tenerla:
  - lo financiado = precio − cuota inicial;
  - la tasa mensual = (1 + E.A.)^(1/12) − 1, y la cuota es la de una anualidad (la misma fórmula de los créditos);
  - la tabla se hace mes a mes con centavos, y la última cuota cierra el saldo exacto. De ahí salen los intereses y el
    total de las cuotas;
  - costos de tenerla al mes = seguro + combustible + mantenimiento + parqueadero + otros + (SOAT + impuestos) ÷ 12;
  - lo que cuesta al mes = cuota + costos de tenerla; neto = eso − lo que deja de gastar;
  - total mientras se paga = cuota inicial + cuotas + costos de tenerla × plazo.
- `purchasePlan` convierte cada opción en cambios del simulador de escenarios de la fase 4:
  - **las seis opciones**: ahora, en 3 meses, en 6 meses, con más cuota inicial, de contado y seguir como vas;
  - **la cuota inicial**, o el pago de contado, es un gasto de una vez el día de la compra;
  - **el crédito** es una deuda nueva con la primera cuota un mes después;
  - **los costos de cada mes** empiezan ese día. El SOAT y los impuestos son un gasto ese día y cada año;
  - **lo que se deja de gastar** entra como un ingreso de cada mes;
  - **«con más cuota inicial»** usa la que escribió la persona o, si no, la de siempre más el 10 % del precio.

  La proyección de cada opción la hace el simulador, con los datos de hoy y sin mover plata.
- `purchaseConclusion`, la conclusión, con reglas que se pueden revisar:
  - una opción cuadra si la proyección no deja ningún día en rojo y, si lleva cuota, la cuota cabe en la capacidad de
    endeudamiento prudente (cuando se conoce);
  - las conclusiones se revisan en este orden:

    | Conclusión | Cuándo |
    |---|---|
    | Primero cuadrar lo de hoy | Aun sin comprar, hay días en rojo |
    | Puedes comprar ahora | Comprar ahora cuadra |
    | Con más cuota inicial | Ahora no cuadra, pero con más cuota inicial sí |
    | Mejor esperar | Cuadra en 3 o en 6 meses |
    | Mejor de contado | A crédito no cuadra, de contado sí |
    | Alcanza, pero aprieta | No queda en rojo, pero la cuota pasa la capacidad |
    | Todavía no | Ninguna opción evita el rojo |

  - cada frase sale de los números de la proyección y de los costos, y todo se marca como estimado.

**Gráficas de un crédito (`credit-charts.ts`).** Todo sale de las tablas que arma el motor y de los pagos
registrados; aquí solo se agrupa y se suma con decimales exactos, sin inventar puntos.

- `balanceTimeline`, el saldo en el tiempo:
  - lo real va desde el saldo con que empezaron las condiciones, menos lo que cada pago bajó el capital;
  - lo proyectado son las filas que faltan;
  - el punto de hoy lleva los dos, para que las líneas se unan, y manda el saldo que registró el sistema.
- `yearSplit`: capital, intereses y cargos (seguros, cargos e intereses de mora) de cada año; suma lo mismo que la
  tabla.
- `installmentSplit`: cómo se reparte cada cuota; las filas de abonos no son cuotas.
- `paidVsExpected`, lo pagado frente a lo que tocaba, acumulado por mes hasta el mes de hoy:
  - lo que tocaba son solo las cuotas ya vencidas; una de este mes que todavía no vence no cuenta;
  - lo pagado son las cuotas, los abonos y los pagos de antes, por su fecha.
- `balancesOf` y `mergeSeries` ponen varias tablas en una sola línea de tiempo, con un punto por día. Así se comparan
  el plan original y el actual, o la tabla sin abonos y la de ahora.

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
| `POST /api/fernance/credits/:id/payments/preview` | Reparto de un pago sin guardar, con la marca del estado (fase 2) |
| `POST /api/fernance/credits/:id/payments` | Registra un pago. Pide `idempotencyKey` y la marca `stateToken` de la vista previa: un reintento devuelve el mismo pago; otro valor con la misma clave, o un crédito que cambió, responde 409 |
| `GET /api/fernance/credits/:id/payments` | Historial (también los reversados), cuotas pagadas a la manera de antes y el resumen del periodo |
| `PATCH /api/fernance/credit-payments/:id` | Corrige la cuenta, la nota o la fecha (la fecha solo si el pago no tuvo abono) |
| `POST /api/fernance/credit-payments/:id/reverse` | Reversa el último pago; las cuotas vuelven como estaban |

Las rutas del motor, las simulaciones y la vista previa de un pago admiten 300 pedidos por minuto (el resto de la
API, 100). Son `POST`, así el service worker no las guarda.

Las rutas de las fases 3, 4 y 5 (tarjetas, tasas, fijos, planes, presupuesto, calendario, proyección, salud,
estrategias, escenarios, metas, avisos, compras, gráficas y Excel) están en
[`FERFINANCE_IMPLEMENTATION.md`](FERFINANCE_IMPLEMENTATION.md#archivos).

## Pruebas

- `engine-basics.spec.ts`: tasas, cuota, plazo y capital (también una sola cuota y el máximo de 600), tasa
  implícita (sin solución, exacta en cero y cercana a cero), fechas (fin de mes y años bisiestos), créditos en curso,
  dinero y que el motor no importe nada fuera de `decimal.js` y sus propios archivos.
- `engine-schedule.spec.ts`: tabla del sistema francés con seguros incluidos y aparte, los otros sistemas, créditos
  en curso, qué falta (`solveLoan`) y abonos extraordinarios.
- `engine-payments.spec.ts`: el reparto de pagos de la fase 2. Cubre cuota, abono y cancelar; lo cobrado de más o
  de menos; cuotas en parte; abonos que reducen plazo o cuota, y sus comparaciones; y la fecha desde la que cuenta un
  abono (cuota ya pagada, condiciones que empiezan después, abono anterior), con su explicación. Con 500 pagos al
  azar (semilla fija) revisa que el reparto siempre sume el pago.
- `engine-properties.spec.ts`: 500 créditos al azar con semilla fija. El saldo final es 0, la suma del capital es el
  capital inicial, las partes suman la cuota, no hay cuotas negativas ni intereses después de pagar.
- `engine-fase3.spec.ts`: fijos (fin de mes, quincena, fines de semana, la prima), cortes y fechas límite, compras
  diferidas (capital fijo, cuota fija, sin tasa, a mitad de camino), monedas (tasa vigente, transferencias, escenarios,
  tasas raras), flujo de caja, presupuesto y planes (contrato, abonos, liquidar, «al terminar otra deuda» y avisos).
- `engine-fase4.spec.ts`: proyección (vistas que suman igual, días en rojo, variables por día), escenarios (cambio de
  tasa y refinanciación), las cinco estrategias (con 0 de más dan la proyección de hoy; la avalancha nunca cobra más
  intereses que la bola de nieve), el deslizador (pagar más nunca termina después), salud, capacidad y metas.
- `engine-fase5.spec.ts`:
  - avisos: cada regla con sus límites (90 días para el rojo, urgente a menos de 30, el % del cupo), la huella estable
    que no cambia por unos pesos, el abono sugerido solo si la plata alcanza, lo bueno fuera de los mensajes de afuera y
    el texto sin cifras ni nombres;
  - compras: la cuota y los intereses con la última cuota que cierra, de contado sin cuota, la tasa que se pide (nunca
    se inventa), la cuota inicial más alta, los cambios de cada opción y cada conclusión;
  - gráficas: lo de cada año y lo de cada cuota suman lo mismo que la tabla, el saldo real y el proyectado se unen hoy,
    lo pagado frente a lo vencido y la unión de series.
- `fernance-regression.spec.ts` (en `src/fernance`): las 12 propiedades de la sección 33, una prueba cada una (ver
  [`FERFINANCE_IMPLEMENTATION.md`](FERFINANCE_IMPLEMENTATION.md#informe-final-sección-35)).
- `engine-real-cases.spec.ts`: casos reales de la persona, que viven fuera del repositorio. Solo corre si existe la
  variable `FERFINANCE_REAL_CASES` con la ruta del archivo; si no, se salta. El repositorio no tiene ninguna cifra
  personal.
