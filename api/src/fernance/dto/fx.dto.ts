import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { IsDateKey } from './validators';

export const FOREIGN_CURRENCIES = ['USD', 'EUR'] as const;
export const CURRENCY_CODES = ['COP', 'USD', 'EUR'] as const;

const CURRENCY_MSG = {
  message: 'La moneda debe ser dólares (USD) o euros (EUR).',
};
const RATE_MSG = {
  message: 'La tasa debe ser un número (pesos por 1 dólar o 1 euro).',
};

export class UpsertFxRateDto {
  @IsIn(FOREIGN_CURRENCIES, CURRENCY_MSG)
  currency!: string;

  @IsDateKey({ message: 'La fecha de la tasa no es válida.' })
  date!: string;

  /** Pesos por 1 unidad. */
  @IsNumber({}, RATE_MSG)
  rate!: number;

  /** La de hoy (escrita por ti) o la de presupuesto. La TRM se trae con su botón. */
  @IsIn(['MANUAL', 'BUDGET'], { message: 'El tipo de tasa no es válido.' })
  source!: 'MANUAL' | 'BUDGET';

  @IsOptional()
  @IsString({ message: 'La nota debe ser texto.' })
  @MaxLength(120, {
    message: 'La nota es demasiado larga (máximo 120 letras).',
  })
  note?: string;
}

export class FxScenarioRateDto {
  @IsString({ message: 'Cada escenario necesita un nombre.' })
  @MaxLength(40, { message: 'El nombre del escenario es demasiado largo.' })
  label!: string;

  @IsNumber({}, RATE_MSG)
  rate!: number;
}

export class FxScenariosDto {
  @IsNumber({}, { message: 'El valor debe ser un número.' })
  @Min(0.01, { message: 'El valor debe ser mayor que cero.' })
  amount!: number;

  @IsIn(FOREIGN_CURRENCIES, CURRENCY_MSG)
  currency!: string;

  /** Escenarios propios. Sin ellos: presupuesto, referencia y ± 5 % y ± 10 %. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12, { message: 'Máximo 12 escenarios.' })
  @ValidateNested({ each: true })
  @Type(() => FxScenarioRateDto)
  rates?: FxScenarioRateDto[];
}

export class ListFxQuery {
  @IsOptional()
  @IsIn(FOREIGN_CURRENCIES, CURRENCY_MSG)
  currency?: string;
}
