import {
  CreditKind,
  CreditLegacyTotalMeaning,
  CreditLenderType,
  CreditOwnership,
  CreditRateType,
  CreditTermsReason,
} from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  AMORTIZATION_SYSTEMS,
  CHARGE_CALCS,
  CHARGE_FREQUENCIES,
  CHARGE_TYPES,
  CURRENCIES,
  DAY_COUNTS,
  EXTRA_MODES,
  MAX_PERIODS,
  NOMINAL_COMPOUNDINGS,
  PERIOD_MONTHS,
  RATE_KINDS,
  RATE_TIMINGS,
  type AmortizationSystem,
  type ChargeCalc,
  type ChargeFrequency,
  type ChargeType,
  type DayCount,
  type ExtraMode,
  type RateKind,
  type RateTiming,
} from '../engine';
import {
  IsDateKey,
  IsFxRate,
  IsMoney,
  IsMoneyOrZero,
  IsNotCardNumber,
  IsRatePercent,
} from './validators';

const NAME_MSG = { message: 'El nombre no puede quedar vacío.' };
const ACCOUNT_MSG = { message: 'Elige una cuenta.' };

/** Una tasa como la escribe la persona: 29.25 y su forma (E.A., E.M. o nominal con capitalización). */
export class RateDto {
  @IsRatePercent()
  percent!: number;

  @IsIn(RATE_KINDS, {
    message: 'La forma de la tasa no es válida (E.A., E.M. o nominal).',
  })
  kind!: RateKind;

  @IsOptional()
  @IsIn(NOMINAL_COMPOUNDINGS, {
    message:
      'La capitalización no es válida (mensual, bimestral, trimestral, semestral o anual).',
  })
  compoundingPerYear?: number;

  @IsOptional()
  @IsIn(RATE_TIMINGS, { message: 'Elige vencida o anticipada.' })
  timing?: RateTiming;
}

export class EngineRatesDto extends RateDto {
  @IsOptional()
  @IsIn(PERIOD_MONTHS, { message: 'La periodicidad no es válida.' })
  periodMonths?: number;
}

export class ChargeDto {
  @IsString(NAME_MSG)
  @Matches(/\S/, NAME_MSG)
  @MaxLength(80, { message: 'El nombre del cargo es demasiado largo.' })
  name!: string;

  @IsIn(CHARGE_TYPES, { message: 'El tipo de cargo no es válido.' })
  type!: ChargeType;

  @IsIn(CHARGE_CALCS, { message: 'Elige cómo se calcula el cargo.' })
  calc!: ChargeCalc;

  /** Pesos (FIXED) o porcentaje (0.05 = 0,05 %). */
  @IsNumber(
    { maxDecimalPlaces: 6 },
    { message: 'El valor del cargo debe ser un número.' },
  )
  @Min(0, { message: 'El valor del cargo no puede ser negativo.' })
  @Max(999_999_999_999, { message: 'El valor del cargo es demasiado grande.' })
  value!: number;

  @IsIn(CHARGE_FREQUENCIES, { message: 'Elige cada cuánto se cobra.' })
  frequency!: ChargeFrequency;

  @IsOptional()
  @IsDateKey({ message: 'La fecha de inicio del cargo no es válida.' })
  startDate?: string;

  @IsOptional()
  @IsDateKey({ message: 'La fecha final del cargo no es válida.' })
  endDate?: string;

  @IsBoolean({ message: 'Di si el cargo ya viene dentro de la cuota.' })
  included!: boolean;

  @IsOptional()
  @IsMoneyOrZero('Lo causado del cargo')
  accrued?: number;
}

export class AccruedDto {
  @IsOptional()
  @IsMoneyOrZero('Los intereses causados')
  interest?: number;

  @IsOptional()
  @IsMoneyOrZero('Los intereses de mora')
  late?: number;

  @IsOptional()
  @IsMoneyOrZero('Otros cargos causados')
  other?: number;
}

export class CustomPaymentDto {
  @IsDateKey({ message: 'La fecha del pago no es válida.' })
  dueDate!: string;

  @IsMoneyOrZero('El pago')
  amount!: number;
}

export class ManualRowDto {
  @IsDateKey({ message: 'La fecha de la cuota no es válida.' })
  dueDate!: string;

  @IsMoneyOrZero('El valor de la cuota')
  amount!: number;

  @IsOptional()
  @IsMoneyOrZero('El capital de la cuota')
  principal?: number;

  @IsOptional()
  @IsMoneyOrZero('Los intereses de la cuota')
  interest?: number;

  @IsOptional()
  @IsMoneyOrZero('El seguro de la cuota')
  insurance?: number;

  @IsOptional()
  @IsMoneyOrZero('Los cargos de la cuota')
  fees?: number;
}

export class ExtraPaymentDto {
  @IsDateKey({ message: 'La fecha del abono no es válida.' })
  date!: string;

  @IsMoney('El abono')
  amount!: number;

  @IsOptional()
  @IsIn(EXTRA_MODES, { message: 'Elige reducir plazo o reducir cuota.' })
  mode?: ExtraMode;
}

/** Lo que la persona sabe de su crédito. Lo que no sabe, lo deja vacío y el motor lo calcula si se puede. */
export class LoanTermsDto {
  /** La moneda del crédito, para los avisos y el redondeo de la vista previa (al guardar manda la del crédito). */
  @IsOptional()
  @IsIn(CURRENCIES, { message: 'La moneda no es válida (COP, USD o EUR).' })
  currency?: string;

  @IsIn(AMORTIZATION_SYSTEMS, {
    message: 'El sistema de amortización no es válido.',
  })
  system!: AmortizationSystem;

  /** El capital prestado, o el pendiente a la fecha del saldo si el crédito ya va por la mitad. */
  @IsOptional()
  @IsMoney('El capital')
  principal?: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => RateDto)
  rate?: RateDto;

  @IsOptional()
  @IsBoolean()
  noInterest?: boolean;

  /** La tasa es una suposición tuya: todo sale como simulación. */
  @IsOptional()
  @IsBoolean()
  rateIsEstimate?: boolean;

  @IsOptional()
  @IsEnum(CreditRateType, { message: 'Elige tasa fija o variable.' })
  rateType?: CreditRateType;

  @IsOptional()
  @IsInt({ message: 'El número de cuotas debe ser un número entero.' })
  @Min(1, { message: 'Debe haber al menos una cuota.' })
  @Max(MAX_PERIODS, { message: `El máximo es ${MAX_PERIODS} cuotas.` })
  periods?: number;

  @IsOptional()
  @IsMoney('La cuota')
  installment?: number;

  @IsOptional()
  @IsIn(PERIOD_MONTHS, { message: 'La periodicidad no es válida.' })
  periodMonths?: number;

  @IsOptional()
  @IsIn(DAY_COUNTS, { message: 'La convención de días no es válida.' })
  dayCount?: DayCount;

  /** El desembolso o la fecha del saldo (crédito en curso). */
  @IsOptional()
  @IsDateKey({ message: 'La fecha de inicio no es válida.' })
  startDate?: string;

  @IsOptional()
  @IsDateKey({ message: 'La fecha de la primera cuota no es válida.' })
  firstDueDate?: string;

  @IsOptional()
  @IsMoney('El capital original')
  originalPrincipal?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10, { message: 'Máximo 10 seguros y cargos.' })
  @ValidateNested({ each: true })
  @Type(() => ChargeDto)
  charges?: ChargeDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => AccruedDto)
  accrued?: AccruedDto;

  /** La deuda total a la fecha que dice el banco, para cuadrar. */
  @IsOptional()
  @IsMoneyOrZero('La deuda a la fecha')
  declaredDebt?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PERIODS, { message: `Máximo ${MAX_PERIODS} pagos.` })
  @ValidateNested({ each: true })
  @Type(() => CustomPaymentDto)
  customPayments?: CustomPaymentDto[];

  @IsOptional()
  @IsMoneyOrZero('El pago de cada periodo')
  customDefault?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PERIODS, { message: `Máximo ${MAX_PERIODS} cuotas.` })
  @ValidateNested({ each: true })
  @Type(() => ManualRowDto)
  manualRows?: ManualRowDto[];

  @IsOptional()
  @IsString()
  @MaxLength(300, {
    message: 'La nota es demasiado larga (máximo 300 letras).',
  })
  note?: string;
}

/** Para la vista previa de la tabla: además, abonos para ver qué pasaría. */
export class EngineScheduleDto extends LoanTermsDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20, { message: 'Máximo 20 abonos.' })
  @ValidateNested({ each: true })
  @Type(() => ExtraPaymentDto)
  extraPayments?: ExtraPaymentDto[];
}

/** Datos generales de un crédito: se agregan o cambian sin recalcular nada. `null` borra el dato. */
export class GeneralInfoDto {
  @IsOptional()
  @IsEnum(CreditKind, { message: 'El tipo de obligación no es válido.' })
  kind?: CreditKind;

  @IsOptional()
  @IsEnum(CreditLenderType, { message: 'Quién presta no es válido.' })
  lenderType?: CreditLenderType;

  @IsOptional()
  @IsEnum(CreditOwnership, {
    message: 'Di si la deuda es tuya, de alguien a quien ayudas o compartida.',
  })
  ownership?: CreditOwnership;

  @IsOptional()
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'Tu parte debe ser un porcentaje.' },
  )
  @Min(0.01, { message: 'Tu parte debe ser mayor que cero.' })
  @Max(100, { message: 'Tu parte no puede pasar del 100 %.' })
  ownSharePct?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(80, { message: 'El nombre de la entidad es demasiado largo.' })
  institution?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40, { message: 'El número de la obligación es demasiado largo.' })
  @IsNotCardNumber()
  reference?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300, {
    message: 'La descripción es demasiado larga (máximo 300 letras).',
  })
  description?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120, { message: 'El nombre es demasiado largo.' })
  holderName?: string | null;

  @IsOptional()
  @IsMoney('El pago mínimo')
  minimumPayment?: number | null;

  @IsOptional()
  @IsMoney('El pago que planeas')
  plannedPayment?: number | null;

  @IsOptional()
  @IsInt({ message: 'El día de pago debe ser un número entero.' })
  @Min(1, { message: 'El día de pago va de 1 a 31.' })
  @Max(31, { message: 'El día de pago va de 1 a 31.' })
  paymentDay?: number | null;

  @IsOptional()
  @IsMoney('El capital original')
  originalPrincipal?: number | null;

  @IsOptional()
  @IsDateKey({ message: 'La fecha del desembolso no es válida.' })
  disbursementDate?: string | null;

  @IsOptional()
  @IsInt({ message: 'El plazo original debe ser un número entero de cuotas.' })
  @Min(1, { message: 'El plazo original debe ser de al menos una cuota.' })
  @Max(MAX_PERIODS, { message: `El máximo es ${MAX_PERIODS} cuotas.` })
  originalTermPeriods?: number | null;

  @IsOptional()
  @IsInt({ message: 'Las cuotas pagadas deben ser un número entero.' })
  @Min(0, { message: 'Las cuotas pagadas no pueden ser negativas.' })
  @Max(MAX_PERIODS, { message: `El máximo es ${MAX_PERIODS} cuotas.` })
  installmentsPaidDeclared?: number | null;
}

/** En qué moneda está un crédito nuevo y con qué tasa se anota. */
export class CreditCurrencyDto {
  /** La moneda del crédito: capital, cuotas y pagos van en ella. Por defecto, la de la cuenta. */
  @IsOptional()
  @IsIn(CURRENCIES, { message: 'La moneda no es válida (COP, USD o EUR).' })
  currency?: string;

  /** En otra moneda: la tasa con que se anota la deuda (pesos por unidad). Sin ella, la de referencia de ese día. */
  @IsOptional()
  @IsFxRate()
  fxBaseRate?: number;

  @IsOptional()
  @IsDateKey({ message: 'La fecha de la tasa no es válida.' })
  fxBaseDate?: string;

  /** Pasar un crédito a otra moneda: el de antes queda cancelado con su historia y este lo reemplaza. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  replacesCreditId?: string;
}

/** Crear un crédito con tasa, intereses y tabla. */
export class CreateFinancialCreditDto
  extends GeneralInfoDto
  implements CreditCurrencyDto
{
  /** La moneda del crédito: capital, cuotas y pagos van en ella. Por defecto, la de la cuenta. */
  @IsOptional()
  @IsIn(CURRENCIES, { message: 'La moneda no es válida (COP, USD o EUR).' })
  currency?: string;

  /** En otra moneda: la tasa con que se anota la deuda (pesos por unidad). Sin ella, la de referencia de ese día. */
  @IsOptional()
  @IsFxRate()
  fxBaseRate?: number;

  @IsOptional()
  @IsDateKey({ message: 'La fecha de la tasa no es válida.' })
  fxBaseDate?: string;

  /** Pasar un crédito a otra moneda: el de antes queda cancelado con su historia y este lo reemplaza. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  replacesCreditId?: string;

  @IsIn(['FINANCIAL'])
  mode!: 'FINANCIAL';

  @IsString(ACCOUNT_MSG)
  @Matches(/\S/, ACCOUNT_MSG)
  accountId!: string;

  @IsString(NAME_MSG)
  @Matches(/\S/, NAME_MSG)
  @MaxLength(120, {
    message: 'El nombre es demasiado largo (máximo 120 letras).',
  })
  name!: string;

  @ValidateNested()
  @Type(() => LoanTermsDto)
  terms!: LoanTermsDto;
}

export const OVERDUE_ACTIONS = ['PAID', 'INCLUDED_IN_BALANCE'] as const;
export type OverdueAction = (typeof OVERDUE_ACTIONS)[number];

/** Completar la información financiera de un crédito (o cambiar sus condiciones). */
export class CompleteFinancialDto extends GeneralInfoDto {
  /** La versión de condiciones que viste (0 si no tenía). Si cambió mientras tanto, responde 409. */
  @IsInt({ message: 'Falta la versión de las condiciones.' })
  @Min(0)
  expectedVersion!: number;

  @IsOptional()
  @IsEnum(CreditLegacyTotalMeaning, {
    message: 'Di qué era el total que anotaste antes.',
  })
  legacyTotalMeaning?: CreditLegacyTotalMeaning;

  /** Por qué cambian las condiciones: refinanciación, cambio de tasa, corrección u otro. */
  @IsOptional()
  @IsEnum(CreditTermsReason, {
    message: 'Di por qué cambian las condiciones.',
  })
  reason?: CreditTermsReason;

  /** Las cuotas vencidas sin marcar: «las pagué» o «el saldo de hoy ya las incluye». */
  @IsOptional()
  @IsIn(OVERDUE_ACTIONS, {
    message: 'Di qué pasó con las cuotas vencidas sin marcar.',
  })
  overdueAction?: OverdueAction;

  @ValidateNested()
  @Type(() => LoanTermsDto)
  terms!: LoanTermsDto;
}

export class SimulateExtraDto {
  @IsDateKey({ message: 'La fecha del abono no es válida.' })
  date!: string;

  @IsMoney('El abono')
  amount!: number;
}
