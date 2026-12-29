import { ValidateBy, type ValidationOptions } from 'class-validator';
import { isDateKey, MAX_AMOUNT } from '../fernance.utils';

/** Una fecha AAAA-MM-DD que existe (el 30 de febrero no pasa). */
export function IsDateKey(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isDateKey',
      validator: {
        validate: (value: unknown) => isDateKey(value),
        defaultMessage: () =>
          'La fecha no es válida (usa AAAA-MM-DD y un día que exista).',
      },
    },
    options,
  );
}

/** La clave de una sola vez que pone la app: lo mismo enviado dos veces se guarda una sola vez. */
export function IsRequestKey(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isRequestKey',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(value),
        defaultMessage: () => 'La clave de este registro no es válida.',
      },
    },
    options,
  );
}

/** Un saldo en pesos: puede ser cero o negativo (una tarjeta de crédito debe plata). */
export function IsBalance(
  label = 'El saldo',
  options?: ValidationOptions,
): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isBalance',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'number' &&
          Number.isFinite(value) &&
          Math.abs(value) <= MAX_AMOUNT,
        defaultMessage: (args) => {
          const v: unknown = args?.value;
          if (typeof v !== 'number' || !Number.isFinite(v))
            return `${label} debe ser un número.`;
          return `${label} es demasiado grande.`;
        },
      },
    },
    options,
  );
}

/** Un valor en pesos: número entre 1 y lo que cabe en la base de datos. */
export function IsMoney(
  label = 'El monto',
  options?: ValidationOptions,
): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isMoney',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'number' &&
          Number.isFinite(value) &&
          value >= 1 &&
          value <= MAX_AMOUNT,
        defaultMessage: (args) => {
          const v: unknown = args?.value;
          if (typeof v !== 'number' || !Number.isFinite(v))
            return `${label} debe ser un número.`;
          if (v < 1) return `${label} debe ser de al menos $ 1.`;
          return `${label} es demasiado grande.`;
        },
      },
    },
    options,
  );
}

const hasCents = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;

/** Un valor en pesos que puede ser cero, con centavos como mucho (intereses causados, un pago de cero…). */
export function IsMoneyOrZero(
  label = 'El monto',
  options?: ValidationOptions,
): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isMoneyOrZero',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'number' &&
          Number.isFinite(value) &&
          value >= 0 &&
          value <= MAX_AMOUNT &&
          hasCents(value),
        defaultMessage: (args) => {
          const v: unknown = args?.value;
          if (typeof v !== 'number' || !Number.isFinite(v))
            return `${label} debe ser un número.`;
          if (v < 0) return `${label} no puede ser negativo.`;
          if (v > MAX_AMOUNT) return `${label} es demasiado grande.`;
          return `${label} tiene más de dos decimales.`;
        },
      },
    },
    options,
  );
}

/** Un pago de verdad: desde $ 1, con centavos como mucho (un pago de un crédito con tasa puede llevarlos). */
export function IsPaymentAmount(
  label = 'El pago',
  options?: ValidationOptions,
): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isPaymentAmount',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'number' &&
          Number.isFinite(value) &&
          value >= 1 &&
          value <= MAX_AMOUNT &&
          hasCents(value),
        defaultMessage: (args) => {
          const v: unknown = args?.value;
          if (typeof v !== 'number' || !Number.isFinite(v))
            return `${label} debe ser un número.`;
          if (v < 1) return `${label} debe ser de al menos $ 1.`;
          if (v > MAX_AMOUNT) return `${label} es demasiado grande.`;
          return `${label} tiene más de dos decimales.`;
        },
      },
    },
    options,
  );
}

/** Un pago de un crédito, en su moneda: desde un centavo (en pesos, el servicio pide al menos $ 1). */
export function IsCreditAmount(
  label = 'El pago',
  options?: ValidationOptions,
): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isCreditAmount',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'number' &&
          Number.isFinite(value) &&
          value >= 0.01 &&
          value <= MAX_AMOUNT &&
          hasCents(value),
        defaultMessage: (args) => {
          const v: unknown = args?.value;
          if (typeof v !== 'number' || !Number.isFinite(v))
            return `${label} debe ser un número.`;
          if (v < 0.01) return `${label} debe ser mayor que cero.`;
          if (v > MAX_AMOUNT) return `${label} es demasiado grande.`;
          return `${label} tiene más de dos decimales.`;
        },
      },
    },
    options,
  );
}

/** Pesos por 1 dólar o por 1 euro, con hasta cuatro decimales. */
export function IsFxRate(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isFxRate',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'number' &&
          Number.isFinite(value) &&
          value >= 100 &&
          value <= 100_000 &&
          Math.abs(value * 1e4 - Math.round(value * 1e4)) < 1e-3,
        defaultMessage: () =>
          'La tasa de cambio va en pesos por unidad, entre $ 100 y $ 100.000.',
      },
    },
    options,
  );
}

/** Una tasa en porcentaje (29.25 = 29,25 %): de 0 a 1.000, con hasta seis decimales. */
export function IsRatePercent(
  label = 'La tasa',
  options?: ValidationOptions,
): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isRatePercent',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'number' &&
          Number.isFinite(value) &&
          value >= 0 &&
          value <= 1000 &&
          Math.abs(value * 1e6 - Math.round(value * 1e6)) < 1e-3,
        defaultMessage: (args) => {
          const v: unknown = args?.value;
          if (typeof v !== 'number' || !Number.isFinite(v))
            return `${label} debe ser un número.`;
          if (v < 0) return `${label} no puede ser negativa.`;
          if (v > 1000) return `${label} es demasiado alta: revisa el valor.`;
          return `${label} tiene demasiados decimales.`;
        },
      },
    },
    options,
  );
}

/** 13 a 19 dígitos seguidos (aunque tengan espacios o guiones) parecen el número de una tarjeta: no se guardan. */
export function looksLikeCardNumber(value: string): boolean {
  return /\d{13,19}/.test(value.replace(/[\s-]/g, ''));
}

export function IsNotCardNumber(
  options?: ValidationOptions,
): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isNotCardNumber',
      validator: {
        validate: (value: unknown) =>
          typeof value !== 'string' || !looksLikeCardNumber(value),
        defaultMessage: () =>
          'Eso parece el número completo de una tarjeta: por seguridad no se guarda. Escribe solo los últimos 4 dígitos o el número de la obligación.',
      },
    },
    options,
  );
}
