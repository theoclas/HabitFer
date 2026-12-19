const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "000", "0", "back"];
const KEYS_CENTS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ",", "0", "back"];

/**
 * Teclado de números grande para el teléfono (sin abrir el teclado del sistema). Con `decimal` (una cuenta en dólares o
 * euros), la tecla «000» se vuelve la coma de los centavos.
 */
export function Keypad({ onKey, decimal = false }: { onKey: (key: string) => void; decimal?: boolean }) {
  return (
    <div className="ff-keypad" role="group" aria-label="Teclado de números">
      {(decimal ? KEYS_CENTS : KEYS).map((k) => (
        <button
          key={k}
          type="button"
          className={`ff-key${k === "back" ? " ff-key--muted" : ""}`}
          onClick={() => onKey(k)}
          aria-label={k === "back" ? "Borrar el último número" : k === "," ? "Coma de los centavos" : k}
        >
          {k === "back" ? "⌫" : k}
        </button>
      ))}
    </div>
  );
}
