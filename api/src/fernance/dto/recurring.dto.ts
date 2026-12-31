import { FinanceAccountType } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  RECURRENCES,
  WEEKEND_SHIFTS,
  type Recurrence,
  type WeekendShift,
} from '../engine';
import { IsDateKey, IsNotCardNumber, IsPaymentAmount } from './validators';

const notNull = (_: unknown, v: unknown) => v !== null;
const TYPES = ['INCOME', 'EXPENSE', 'TRANSFER'] as const;
const TYPE_MSG = { message: 'Elige ingreso, gasto o transferencia.' };
const FREQ_MSG = { message: 'Elige cada cuánto se repite.' };
const DAY_MSG = { message: 'El día va de 1 a 31.' };
const NAME_MSG = {
  message: 'Escribe el nombre (por ejemplo, «Quincena» o «Arriendo»).',
};
const BOOK_MSG = {
  message: 'El libro no es válido (Personal, Negocio u Otro).',
};

/** Un fijo: lo que entra o sale cada cierto tiempo (la quincena, el arriendo, la prima, el ahorro). */
export class CreateRecurringDto {
  @IsIn(TYPES, TYPE_MSG)
  type!: (typeof TYPES)[number];

  @IsString(NAME_MSG)
  @Matches(/\S/, NAME_MSG)
  @MaxLength(80, {
    message: 'El nombre es demasiado largo (máximo 80 letras).',
  })
  @IsNotCardNumber()
  name!: string;

  /** Cada vez, en la moneda de la cuenta. */
  @IsPaymentAmount('El valor')
  amount!: number;

  /** Cambia cada vez (los servicios): al confirmar se escribe el real. */
  @IsOptional()
  @IsBoolean({ message: 'Di si el valor es estimado.' })
  estimated?: boolean;

  /** Responsabilidad familiar (lo que das para tu familia): en la salud financiera va aparte de tus gastos. */
  @IsOptional()
  @IsBoolean({ message: 'Di si es una responsabilidad familiar.' })
  family?: boolean;

  /**
   * Solo en ingresos: extraordinario (prima, cesantías, un CDT que se liquida, una devolución): no cuenta como ingreso
   * de cada mes. null = automático.
   */
  @IsOptional()
  @ValidateIf(notNull)
  @IsBoolean({ message: 'Di si es un ingreso extraordinario.' })
  extraordinary?: boolean | null;

  @IsString({ message: 'Elige la cuenta.' })
  @Matches(/\S/, { message: 'Elige la cuenta.' })
  accountId!: string;

  /** Solo en transferencias: a dónde llega. */
  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'Elige la cuenta de llegada.' })
  toAccountId?: string | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'La categoría no es válida.' })
  categoryId?: string | null;

  @IsIn(RECURRENCES, FREQ_MSG)
  frequency!: Recurrence;

  /** Cada cuántos meses (mensual), años (anual) o días («cada cierto número de días»). El motor revisa el tope. */
  @IsOptional()
  @IsInt({ message: 'Cada cuánto debe ser un número entero.' })
  @Min(1, { message: 'Cada cuánto debe ser al menos 1.' })
  @Max(365, { message: 'Cada cuánto va hasta 365.' })
  intervalCount?: number;

  @IsOptional()
  @ValidateIf(notNull)
  @IsInt(DAY_MSG)
  @Min(1, DAY_MSG)
  @Max(31, DAY_MSG)
  dayOfMonth?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsInt(DAY_MSG)
  @Min(1, DAY_MSG)
  @Max(31, DAY_MSG)
  secondDay?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsInt({ message: 'El mes va de 1 a 12.' })
  @Min(1, { message: 'El mes va de 1 a 12.' })
  @Max(12, { message: 'El mes va de 1 a 12.' })
  month?: number | null;

  @IsDateKey({ message: 'La fecha de inicio no es válida.' })
  startDate!: string;

  @IsOptional()
  @ValidateIf(notNull)
  @IsDateKey({ message: 'La fecha final no es válida.' })
  endDate?: string | null;

  /** Si cae en fin de semana: igual, el viernes antes o el lunes después. */
  @IsOptional()
  @IsIn(WEEKEND_SHIFTS, { message: 'Elige qué pasa si cae en fin de semana.' })
  weekendShift?: WeekendShift;

  @IsOptional()
  @IsString({ message: 'La nota debe ser texto.' })
  @MaxLength(300, {
    message: 'La nota es demasiado larga (máximo 300 letras).',
  })
  @IsNotCardNumber()
  note?: string;
}

export class UpdateRecurringDto {
  @IsOptional()
  @IsString(NAME_MSG)
  @Matches(/\S/, NAME_MSG)
  @MaxLength(80, {
    message: 'El nombre es demasiado largo (máximo 80 letras).',
  })
  @IsNotCardNumber()
  name?: string;

  @IsOptional()
  @IsPaymentAmount('El valor')
  amount?: number;

  @IsOptional()
  @IsBoolean({ message: 'Di si el valor es estimado.' })
  estimated?: boolean;

  /** Responsabilidad familiar (lo que das para tu familia): en la salud financiera va aparte de tus gastos. */
  @IsOptional()
  @IsBoolean({ message: 'Di si es una responsabilidad familiar.' })
  family?: boolean;

  /**
   * Solo en ingresos: extraordinario (prima, cesantías, un CDT que se liquida, una devolución): no cuenta como ingreso
   * de cada mes. null = automático.
   */
  @IsOptional()
  @ValidateIf(notNull)
  @IsBoolean({ message: 'Di si es un ingreso extraordinario.' })
  extraordinary?: boolean | null;

  @IsOptional()
  @IsString({ message: 'Elige la cuenta.' })
  @Matches(/\S/, { message: 'Elige la cuenta.' })
  accountId?: string;

  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'Elige la cuenta de llegada.' })
  toAccountId?: string | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'La categoría no es válida.' })
  categoryId?: string | null;

  @IsOptional()
  @IsIn(RECURRENCES, FREQ_MSG)
  frequency?: Recurrence;

  @IsOptional()
  @IsInt({ message: 'Cada cuánto debe ser un número entero.' })
  @Min(1, { message: 'Cada cuánto debe ser al menos 1.' })
  @Max(365, { message: 'Cada cuánto va hasta 365.' })
  intervalCount?: number;

  @IsOptional()
  @ValidateIf(notNull)
  @IsInt(DAY_MSG)
  @Min(1, DAY_MSG)
  @Max(31, DAY_MSG)
  dayOfMonth?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsInt(DAY_MSG)
  @Min(1, DAY_MSG)
  @Max(31, DAY_MSG)
  secondDay?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsInt({ message: 'El mes va de 1 a 12.' })
  @Min(1, { message: 'El mes va de 1 a 12.' })
  @Max(12, { message: 'El mes va de 1 a 12.' })
  month?: number | null;

  @IsOptional()
  @IsDateKey({ message: 'La fecha de inicio no es válida.' })
  startDate?: string;

  @IsOptional()
  @ValidateIf(notNull)
  @IsDateKey({ message: 'La fecha final no es válida.' })
  endDate?: string | null;

  @IsOptional()
  @IsIn(WEEKEND_SHIFTS, { message: 'Elige qué pasa si cae en fin de semana.' })
  weekendShift?: WeekendShift;

  @IsOptional()
  @IsString({ message: 'La nota debe ser texto.' })
  @MaxLength(300, {
    message: 'La nota es demasiado larga (máximo 300 letras).',
  })
  @IsNotCardNumber()
  note?: string;
}

/** Confirmar una vez: crea el movimiento real (una sola vez por fecha, aunque se pida dos veces). */
export class ConfirmRecurringDto {
  /** La fecha que le tocaba (la llave). */
  @IsDateKey({ message: 'La fecha que le tocaba no es válida.' })
  dueDate!: string;

  /** El valor real (por defecto, el del fijo). */
  @IsOptional()
  @IsPaymentAmount('El valor')
  amount?: number;

  /** El día real (por defecto, el que le tocaba, corrido si cae en fin de semana). */
  @IsOptional()
  @IsDateKey({ message: 'La fecha no es válida.' })
  date?: string;

  /** Transferencia entre monedas: lo que llegó. */
  @IsOptional()
  @IsPaymentAmount('Lo que llegó')
  toAmount?: number;
}

/** Marcar una vez con un movimiento que ya estaba anotado. */
export class LinkRecurringDto {
  @IsDateKey({ message: 'La fecha que le tocaba no es válida.' })
  dueDate!: string;

  @IsString({ message: 'Elige el movimiento.' })
  @MaxLength(40, { message: 'Ese movimiento no es válido.' })
  transactionId!: string;
}

export class OccurrenceDto {
  @IsDateKey({ message: 'La fecha que le tocaba no es válida.' })
  dueDate!: string;
}

export class ListRecurringQuery {
  @IsOptional()
  @IsEnum(FinanceAccountType, BOOK_MSG)
  book?: FinanceAccountType;

  @IsOptional()
  @IsIn(['0', '1'])
  archivados?: string;
}
