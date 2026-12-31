import { FinanceAccountType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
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
  ValidateNested,
} from 'class-validator';
import { PLAN_STEP_KINDS, type PlanStepKind } from '../engine';
import { IsDateKey, IsPaymentAmount } from './validators';

const notNull = (_: unknown, v: unknown) => v !== null;
const BOOK_MSG = {
  message: 'El libro no es válido (Personal, Negocio u Otro).',
};

/** Un paso del plan de pago: un pago mensual, un abono, liquidar o «al terminar otra deuda». */
export class PlanStepDto {
  @IsIn(PLAN_STEP_KINDS, { message: 'Un paso del plan no es válido.' })
  kind!: PlanStepKind;

  /**
   * Pago mensual y abono: el valor. Liquidar: no lleva. Al terminar otra: vacío = lo que esa deuda pagaba. Pago mensual de un
   * crédito con su día: vacío = la cuota de siempre.
   */
  @IsOptional()
  @ValidateIf(notNull)
  @IsPaymentAmount('El valor del paso')
  amount?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsDateKey({ message: 'La fecha del paso no es válida.' })
  startDate?: string | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsDateKey({ message: 'La fecha final del paso no es válida.' })
  endDate?: string | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsInt({ message: 'Las veces deben ser un número entero.' })
  @Min(1, { message: 'Las veces deben ser al menos 1.' })
  @Max(600, { message: 'Máximo 600 veces.' })
  repetitions?: number | null;

  /** Pago mensual: el día en que lo pagas, si no es la fecha límite. */
  @IsOptional()
  @ValidateIf(notNull)
  @IsInt({ message: 'El día en que pagas debe ser un número entero.' })
  @Min(1, { message: 'El día en que pagas va de 1 a 31.' })
  @Max(31, { message: 'El día en que pagas va de 1 a 31.' })
  dayOfMonth?: number | null;

  /** Al terminar otra deuda: un crédito… */
  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'Elige la otra deuda.' })
  afterCreditId?: string | null;

  /** …o una tarjeta. */
  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'Elige la otra deuda.' })
  afterCardAccountId?: string | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'La etiqueta debe ser texto.' })
  @MaxLength(80, {
    message: 'La etiqueta es demasiado larga (máximo 80 letras).',
  })
  label?: string | null;
}

export class SavePlanDto {
  @IsArray({ message: 'El plan necesita sus pasos.' })
  @ArrayMaxSize(24, { message: 'Máximo 24 pasos por plan.' })
  @ValidateNested({ each: true })
  @Type(() => PlanStepDto)
  steps!: PlanStepDto[];

  /** De qué cuenta saldría la plata (para el calendario). */
  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'Elige la cuenta de donde sale el pago.' })
  fromAccountId?: string | null;

  @IsOptional()
  @IsString({ message: 'La nota debe ser texto.' })
  @MaxLength(300, {
    message: 'La nota es demasiado larga (máximo 300 letras).',
  })
  note?: string;
}

/** Ver un plan antes de guardarlo: de un crédito o de una tarjeta. */
export class PreviewPlanDto extends SavePlanDto {
  @IsOptional()
  @IsString({ message: 'Elige el crédito.' })
  creditId?: string;

  @IsOptional()
  @IsString({ message: 'Elige la tarjeta.' })
  cardAccountId?: string;
}

export class BudgetQuery {
  /** AAAA-MM (por defecto, el mes de hoy). */
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    message: 'El mes no es válido (usa AAAA-MM).',
  })
  month?: string;

  @IsOptional()
  @IsEnum(FinanceAccountType, BOOK_MSG)
  book?: FinanceAccountType;
}

export class CalendarQuery {
  @IsOptional()
  @IsDateKey({ message: 'La fecha «desde» no es válida (usa AAAA-MM-DD).' })
  from?: string;

  @IsOptional()
  @IsDateKey({ message: 'La fecha «hasta» no es válida (usa AAAA-MM-DD).' })
  to?: string;

  @IsOptional()
  @IsEnum(FinanceAccountType, BOOK_MSG)
  book?: FinanceAccountType;

  @IsOptional()
  @IsString()
  accountId?: string;
}

/** El mes por quincenas: desde qué mes y cuántos (1 a 3). */
export class FortnightsQuery extends BudgetQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Los meses deben ser un número entero.' })
  @Min(1, { message: 'Se ven de 1 a 3 meses.' })
  @Max(3, { message: 'Se ven de 1 a 3 meses.' })
  months?: number;

  @IsOptional()
  @IsString()
  accountId?: string;
}

/** GET /credits/commitment: el mes, como AAAA-MM (sin él, el mes de hoy). */
export class CommitmentQuery {
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    message: 'El mes no es válido (usa AAAA-MM).',
  })
  month?: string;
}
