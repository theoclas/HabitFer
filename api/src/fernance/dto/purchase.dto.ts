import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { MAX_PURCHASE_TERM } from '../engine';
import { IsMoneyOrZero, IsPaymentAmount, IsRatePercent } from './validators';

const notNull = (_: unknown, v: unknown) => v !== null;

/** Hasta dónde se mira la compra, en meses. */
export const PURCHASE_HORIZONS = [12, 24, 36] as const;

/**
 * «¿Puedo permitirme esta compra?»: lo que cuesta, cómo la pagarías y lo que cuesta tenerla. Lo que no escribas
 * cuenta como cero (nunca se inventa un valor); la tasa solo se pide si hay algo que financiar.
 */
export class PurchaseDto {
  @IsString({ message: 'Escribe qué quieres comprar.' })
  @MinLength(1, { message: 'Escribe qué quieres comprar.' })
  @MaxLength(80, { message: 'El nombre es muy largo (hasta 80 letras).' })
  name!: string;

  @IsPaymentAmount('El precio')
  price!: number;

  @IsMoneyOrZero('La cuota inicial')
  downPayment!: number;

  /** E.A. en %. null = no hay que financiar (o falta). */
  @IsOptional()
  @ValidateIf(notNull)
  @IsRatePercent('La tasa')
  eaPercent?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @Type(() => Number)
  @IsInt({ message: 'El plazo debe ser un número entero de meses.' })
  @Min(1, { message: `El plazo va de 1 a ${MAX_PURCHASE_TERM} meses.` })
  @Max(MAX_PURCHASE_TERM, {
    message: `El plazo va de 1 a ${MAX_PURCHASE_TERM} meses.`,
  })
  termMonths?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('El seguro')
  insurance?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('La gasolina')
  fuel?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('El mantenimiento')
  maintenance?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('El parqueadero')
  parking?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('Los otros costos')
  otherMonthly?: number | null;

  /** Al año. */
  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('El SOAT')
  soat?: number | null;

  /** Al año. */
  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('Los impuestos')
  taxes?: number | null;

  /** Lo que gastas hoy en transporte y dejarías de gastar. */
  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('Lo que dejas de gastar en transporte')
  replacedMonthly?: number | null;

  /** La cuota inicial de la opción «con más cuota inicial». null = la tuya más el 10 % del precio. */
  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('La cuota inicial más alta')
  altDownPayment?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsIn(PURCHASE_HORIZONS, {
    message: 'Mira la compra a 12, 24 o 36 meses.',
  })
  horizonMonths?: number;
}
