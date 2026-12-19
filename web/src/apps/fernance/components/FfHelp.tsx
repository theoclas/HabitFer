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

