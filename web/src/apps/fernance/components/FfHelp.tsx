import { QuestionCircleOutlined } from "@ant-design/icons";
import { Popover } from "antd";

/** El glosario: cada término financiero explicado para quien no es experto (sección 31 de la propuesta). */
export const GLOSSARY = {
  capital: {
    title: "Capital",
    text: "La plata que te prestaron, o la que todavía debes de ella, sin contar intereses ni seguros. Cada cuota abona una parte al capital.",
  },
  ea: {
    title: "Tasa efectiva anual (E.A.)",
    text: "Lo que cuesta el crédito en un año, ya con el interés sobre el interés. Es la tasa que los bancos deben mostrar en Colombia y la que sirve para comparar créditos.",
  },
  em: {
    title: "Tasa mensual (M.V.)",
    text: "La tasa de un mes. No es la E.A. dividida entre 12: 29,25% E.A. equivale a 2,16% mensual, porque cada mes se cobra interés sobre el saldo.",
  },
  nominal: {
    title: "Tasa nominal",
    text: "Una tasa anual que se reparte en partes iguales por periodo (por ejemplo, 24% N.M.V. son 2% cada mes). Su efectiva anual es mayor.",
  },
  implied: {
    title: "Tasa implícita",
    text: "La tasa que sale de tus datos (lo que debes, la cuota y cuántas cuotas faltan) cuando no conoces la del contrato. Es una estimación: si cambias un dato, cambia.",
  },
  amortizacion: {
    title: "Amortización",
    text: "Cómo se va pagando la deuda cuota a cuota: qué parte de cada pago es interés, qué parte baja el capital y cuánto queda debiendo.",
  },
  intereses: {
    title: "Intereses",
    text: "Lo que cobra quien presta por usar su plata. Se calculan sobre lo que debes: entre menos debas, menos intereses pagas.",
  },
  conciliar: {
    title: "Conciliar",
    text: "Comparar lo que dice FerFinance con lo que dice el extracto del banco el mismo día. Si algo no cuadra, ves de dónde puede salir y, si quieres, corriges el crédito. Siempre se puede deshacer.",
  },
  pagoMinimo: {
    title: "Pago mínimo",
    text: "Lo menos que puedes pagar en un periodo sin quedar en mora. Pagar solo el mínimo alarga la deuda y suele costar mucho más en intereses.",
  },
  abono: {
    title: "Abono extraordinario",
    text: "Un pago aparte de la cuota que va a capital. Baja lo que debes y, con eso, los intereses futuros.",
  },
  reducirPlazo: {
    title: "Reducir el plazo",
    text: "Con el abono sigues pagando la misma cuota, pero terminas antes. Suele ahorrar más intereses.",
  },
  reducirCuota: {
    title: "Reducir la cuota",
    text: "Con el abono terminas en la misma fecha, pero cada cuota queda más baja. Te deja más plata libre cada mes.",
  },
  costoTotal: {
    title: "Costo total del crédito",
    text: "Todo lo que pagas además del capital: intereses, seguros y cargos. Es lo que de verdad te cuesta la deuda.",
  },
  seguroIncluido: {
    title: "Seguro incluido en la cuota",
    text: "Si el seguro ya viene dentro del valor de la cuota, no se suma otra vez. Si se cobra aparte, la cuota real es la cuota más el seguro.",
  },
  causados: {
    title: "Intereses ya causados",
    text: "Los intereses que se han ido acumulando desde tu último pago hasta hoy. Van en la próxima cuota: no se cobran dos veces.",
  },
  cancelar: {
    title: "Cancelar el crédito",
    text: "Pagar todo lo que debes en un día: lo vencido, el capital y los intereses causados hasta ese día. El crédito queda en cero y no hay más cuotas.",
  },
  cobroBanco: {
    title: "Lo que cobró el banco",
    text: "A veces el banco cobra unos pesos más o menos que la cuota (un redondeo, un seguro que cambió). Si marcas que te cobró ese valor, la cuota queda pagada y la diferencia queda anotada aparte, sin tocar el capital.",
  },
  reversar: {
    title: "Reversar un pago",
    text: "Deshacer un pago anotado por error: la plata vuelve a la cuenta y las cuotas vuelven a como estaban, y queda el rastro de lo que pasó. Se reversa del último pago hacia atrás.",
  },
  minimo: {
    title: "Lo mínimo de este periodo",
    text: "Lo que falta de las cuotas vencidas y de la cuota de este periodo: lo que debes pagar para no quedar en mora. Los abonos que planeas son voluntarios: si un mes no abonas, nada queda vencido mientras pagues la cuota.",
  },
  corte: {
    title: "Fecha de corte",
    text: "El día en que el banco cierra las compras del mes de la tarjeta y saca el extracto. Lo que compras después del corte llega en el extracto siguiente.",
  },
  fechaLimite: {
    title: "Fecha límite de pago",
    text: "Hasta ese día puedes pagar lo del extracto sin quedar en mora. Si pagas al menos el mínimo, el extracto no queda vencido aunque falte el resto.",
  },
  minimoTarjeta: {
    title: "Pago mínimo de la tarjeta",
    text: "Lo menos que pide el banco en el extracto. FerFinance no lo inventa: lo toma de tu extracto. En una tarjeta detallada lo estima con las cuotas de tus compras y lo marca como estimado.",
  },
  cupo: {
    title: "Cupo",
    text: "Lo máximo que te presta la tarjeta. El disponible es el cupo menos lo que debes. Usar mucho del cupo (más de la mitad) suele salir caro.",
  },
  rediferir: {
    title: "Rediferir",
    text: "Pasar lo que falta de una o varias compras a un plazo nuevo (con la tasa que te den). La cuota baja, pero casi siempre pagas más intereses en total: FerFinance te muestra el antes y el después.",
  },
  trm: {
    title: "TRM",
    text: "La tasa representativa del mercado: el valor oficial del dólar en pesos de cada día, que publica el Gobierno. FerFinance la puede traer de datos.gov.co (solo descarga el número; no envía nada tuyo).",
  },
  tasaPago: {
    title: "La tasa del pago",
    text: "A cuántos pesos te salió cada dólar (o euro) ese día. Queda guardada con el pago y no cambia aunque la TRM suba o baje después: así el saldo de tu cuenta baja lo que de verdad salió.",
  },
  diferenciaCambio: {
    title: "Diferencia en cambio",
    text: "Los pesos de más o de menos que te cuesta la deuda solo porque el dólar subió o bajó desde que la anotaste. No es interés ni es un abono: la deuda en dólares sigue siendo la misma.",
  },
  tasaPresupuesto: {
    title: "Tasa de presupuesto",
    text: "La tasa del dólar o del euro con la que tú decides planear (por ejemplo, un poco más alta que la de hoy, para no quedarte corto). No cambia lo ya anotado: cada movimiento guarda su propia tasa.",
  },
  proyectado: {
    title: "Proyectado",
    text: "Lo que va a pasar si todo sigue como está anotado: tus fijos, cuotas y planes. No toca tu saldo real hasta que confirmas cada movimiento.",
  },
  alTerminar: {
    title: "Al terminar otra deuda",
    text: "Cuando termines de pagar una deuda, lo que pagabas cada mes se pasa a esta. Así la siguiente se acaba más rápido (la bola de nieve).",
  },
  deudaHoy: {
    title: "Deuda de hoy",
    text: "Lo que pagarías hoy para dejar tus deudas en cero: el capital, los intereses causados hasta hoy, los seguros y cargos causados y la mora. No incluye intereses futuros. Es un estimado: el banco puede dar unos pesos más o menos.",
  },
  interesesCausados: {
    title: "Intereses causados",
    text: "Los intereses que se han acumulado desde tu último pago hasta hoy. FerFinance los calcula con la tasa y los días de cada crédito, por eso son un estimado. Van en la próxima cuota: no se cobran dos veces.",
  },
  interesesFuturos: {
    title: "Intereses futuros",
    text: "Los intereses que faltan en las cuotas que vienen, sin los ya causados. Si abonas a capital o pagas antes, bajan.",
  },
  ahorroPotencial: {
    title: "Ahorro potencial",
    text: "Lo que dejarías de pagar en intereses, seguros y cargos frente a pagar solo las cuotas obligatorias. Es una proyección: depende de que sigas ese camino.",
  },
  dineroLibre: {
    title: "Dinero libre",
    text: "Lo que queda de tus ingresos después de los gastos personales, las responsabilidades, las cuotas, los abonos y el ahorro.",
  },
  compromisoIngresos: {
    title: "Ingresos comprometidos",
    text: "Qué parte de tu ingreso de cada mes se va en las cuotas y los mínimos obligatorios. Las primas y otros ingresos extraordinarios no cuentan.",
  },
  totalProyectado: {
    title: "Total proyectado",
    text: "Lo que falta pagar si sigues las cuotas tal como están: la deuda de hoy más los intereses, seguros y cargos que faltan.",
  },
  compromiso: {
    title: "Compromiso del mes",
    text: "Mínimo: lo que piden las cuotas que vencen ese mes. Planeado: lo que piensas pagar (tu plan o tu pago planeado). Adicional: lo que pagas de más que el mínimo, que va a capital. Los pagos únicos y los abonos únicos van aparte: no son plata de cada mes.",
  },
} as const;

export type GlossaryKey = keyof typeof GLOSSARY;

/** Un «?» junto a un término: al tocarlo explica qué es. Funciona con el dedo, el mouse y el teclado. */
export function FfHelp({ term }: { term: GlossaryKey }) {
  const entry = GLOSSARY[term];
  return (
    <Popover
      trigger="click"
      title={entry.title}
      content={<p className="ff-help__text">{entry.text}</p>}
      classNames={{ root: "ff-help__pop" }}
    >
      <button type="button" className="ff-help" aria-label={`¿Qué es «${entry.title}»?`}>
        <QuestionCircleOutlined aria-hidden="true" />
      </button>
    </Popover>
  );
}

