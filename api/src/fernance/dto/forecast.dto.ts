import { FinanceAccountType } from '@prisma/client';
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
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  GOAL_KINDS,
  PROJECTION_VIEWS,
  SCENARIO_CHANGE_KINDS,
  STRATEGY_METHODS,
  type GoalKind,
  type ProjectionView,
  type ScenarioChangeKind,
  type StrategyMethod,
} from '../engine';
import {
  IsDateKey,
  IsMoneyOrZero,
  IsPaymentAmount,
  IsRatePercent,
} from './validators';

const notNull = (_: unknown, v: unknown) => v !== null;
const BOOK_MSG = {
  message: 'El libro no es válido (Personal, Negocio u Otro).',
};
/** Los horizontes de la proyección y de los escenarios, en meses. */
export const HORIZONS = [1, 3, 6, 12, 24, 36] as const;
const DEBT_KEY = /^(credit|card):[A-Za-z0-9_-]{1,40}$/;

/** Un porcentaje de 1 a 100 con hasta dos decimales. */
function Pct(label: string) {
  return function (target: object, key: string) {
    IsNumber(
      { maxDecimalPlaces: 2 },
      { message: `${label} debe ser un número con hasta dos decimales.` },
    )(target, key);
    Min(1, { message: `${label} va de 1 % a 100 %.` })(target, key);
    Max(100, { message: `${label} va de 1 % a 100 %.` })(target, key);
  };
}

export class ProjectionQuery {
  /** 1, 3, 6, 12, 24 o 36 meses desde hoy (por defecto 12). */
  @IsOptional()
  @IsIn(HORIZONS.map(String), {
    message: 'El horizonte es de 1, 3, 6, 12, 24 o 36 meses.',
  })
  months?: string;

  /** O hasta una fecha (máximo 36 meses). */
  @IsOptional()
  @IsDateKey({ message: 'La fecha «hasta» no es válida (usa AAAA-MM-DD).' })
  to?: string;

  @IsOptional()
  @IsIn(PROJECTION_VIEWS, {
    message: 'La vista es por día, semana, quincena, mes o año.',
  })
  view?: ProjectionView;

  @IsOptional()
  @IsEnum(FinanceAccountType, BOOK_MSG)
  book?: FinanceAccountType;

  @IsOptional()
  @IsString()
  accountId?: string;

  /** Proyectar con un escenario guardado (nunca toca lo real). */
  @IsOptional()
  @IsString()
  scenarioId?: string;
}

export class StrategyWeightsDto {
  @IsInt({ message: 'Los pesos van de 0 a 5.' })
  @Min(0, { message: 'Los pesos van de 0 a 5.' })
  @Max(5, { message: 'Los pesos van de 0 a 5.' })
  interest!: number;

  @IsInt({ message: 'Los pesos van de 0 a 5.' })
  @Min(0, { message: 'Los pesos van de 0 a 5.' })
  @Max(5, { message: 'Los pesos van de 0 a 5.' })
  liquidity!: number;

  @IsInt({ message: 'Los pesos van de 0 a 5.' })
  @Min(0, { message: 'Los pesos van de 0 a 5.' })
  @Max(5, { message: 'Los pesos van de 0 a 5.' })
  currency!: number;

  @IsInt({ message: 'Los pesos van de 0 a 5.' })
  @Min(0, { message: 'Los pesos van de 0 a 5.' })
  @Max(5, { message: 'Los pesos van de 0 a 5.' })
  count!: number;

  @IsInt({ message: 'Los pesos van de 0 a 5.' })
  @Min(0, { message: 'Los pesos van de 0 a 5.' })
  @Max(5, { message: 'Los pesos van de 0 a 5.' })
  endDate!: number;
}

export class LumpSumDto {
  @IsDateKey({ message: 'La fecha del abono no es válida.' })
  date!: string;

  @IsPaymentAmount('El abono')
  amount!: number;
}

/** La estrategia de pagos: cómo repartir la plata adicional entre las deudas. */
export class StrategyChoiceDto {
  @IsIn(STRATEGY_METHODS, { message: 'La estrategia no es válida.' })
  method!: StrategyMethod;

  @IsOptional()
  @IsMoneyOrZero('La plata adicional')
  extraMonthly?: number;

  @IsOptional()
  @IsBoolean({ message: 'Di si sumas lo que liberas.' })
  rollover?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(60)
  @Matches(DEBT_KEY, {
    each: true,
    message: 'Una deuda del orden no es válida.',
  })
  customOrder?: string[];

  @IsOptional()
  @ValidateIf(notNull)
  @ValidateNested()
  @Type(() => StrategyWeightsDto)
  weights?: StrategyWeightsDto | null;
}

/** Comparar las estrategias con una plata adicional. No guarda. */
export class StrategiesDto {
  @IsOptional()
  @IsMoneyOrZero('La plata adicional')
  extraMonthly?: number;

  @IsOptional()
  @IsBoolean({ message: 'Di si sumas lo que liberas.' })
  rollover?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(60)
  @Matches(DEBT_KEY, {
    each: true,
    message: 'Una deuda del orden no es válida.',
  })
  customOrder?: string[];

  @IsOptional()
  @ValidateIf(notNull)
  @ValidateNested()
  @Type(() => StrategyWeightsDto)
  weights?: StrategyWeightsDto | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12, { message: 'Máximo 12 abonos de una vez.' })
  @ValidateNested({ each: true })
  @Type(() => LumpSumDto)
  lumpSums?: LumpSumDto[];
}

/** Los tres escenarios de la deuda: solo las cuotas, tu plan y tu plan con abonos. No guarda. */
export class EvolutionDto {
  @IsOptional()
  @IsMoneyOrZero('El abono de cada mes')
  extraMonthly?: number;

  @IsOptional()
  @IsIn(STRATEGY_METHODS, { message: 'La estrategia no es válida.' })
  method?: StrategyMethod;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12, { message: 'Máximo 12 abonos de una vez.' })
  @ValidateNested({ each: true })
  @Type(() => LumpSumDto)
  lumpSums?: LumpSumDto[];
}

export class SettingsDto {
  @IsOptional()
  @Pct('El límite de la carga baja')
  loadLow?: number;

  @IsOptional()
  @Pct('El límite de la carga moderada')
  loadModerate?: number;

  @IsOptional()
  @Pct('El límite de la carga elevada')
  loadHigh?: number;

  @IsOptional()
  @Pct('El aviso de las tarjetas')
  cardAlertPct?: number;

  /** Salud: desde qué % de los ingresos los pagos planeados son demasiado. */
  @IsOptional()
  @Pct('El aviso de los pagos planeados')
  effortAlertPct?: number;

  /** Salud: el dinero libre mínimo, en % de los ingresos (0 = sin mínimo). */
  @IsOptional()
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'El dinero libre mínimo va de 0 % a 100 %.' },
  )
  @Min(0, { message: 'El dinero libre mínimo va de 0 % a 100 %.' })
  @Max(100, { message: 'El dinero libre mínimo va de 0 % a 100 %.' })
  minFreePct?: number;

  /** Salud: cuántos meses de obligaciones quiere tener cubiertos (0 = sin mínimo). */
  @IsOptional()
  @IsNumber(
    { maxDecimalPlaces: 1 },
    { message: 'Los meses cubiertos van de 0 a 12.' },
  )
  @Min(0, { message: 'Los meses cubiertos van de 0 a 12.' })
  @Max(12, { message: 'Los meses cubiertos van de 0 a 12.' })
  minCoverageMonths?: number;

  @IsOptional()
  @Pct('El límite de la capacidad')
  capacityLimitPct?: number;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('Los gastos variables')
  variableMonthly?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('Los gastos esenciales')
  essentialMonthly?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('Las responsabilidades familiares')
  familyMonthly?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('El ahorro mínimo')
  minSavingsMonthly?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('La reserva de seguridad')
  reserveMonthly?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @ValidateNested()
  @Type(() => StrategyChoiceDto)
  strategy?: StrategyChoiceDto | null;
}

/** Capacidad de endeudamiento con otros valores (vacío = los tuyos). No guarda. */
export class CapacityDto {
  @IsOptional()
  @IsMoneyOrZero('El ingreso')
  income?: number;

  @IsOptional()
  @IsMoneyOrZero('Las cuotas')
  payments?: number;

  @IsOptional()
  @IsMoneyOrZero('Los gastos esenciales')
  essential?: number;

  @IsOptional()
  @IsMoneyOrZero('Las responsabilidades familiares')
  family?: number;

  @IsOptional()
  @IsMoneyOrZero('El ahorro mínimo')
  minSavings?: number;

  @IsOptional()
  @IsMoneyOrZero('La reserva')
  reserve?: number;

  @IsOptional()
  @Pct('El límite')
  limitPct?: number;

  /** Para «¿de cuánto sería el crédito?»: la tasa E.A. que escribes (en %) y el plazo. */
  @IsOptional()
  @IsRatePercent('La tasa')
  eaRate?: number;

  @IsOptional()
  @IsInt({ message: 'El plazo debe ser un número entero de meses.' })
  @Min(1, { message: 'El plazo va de 1 a 600 meses.' })
  @Max(600, { message: 'El plazo va de 1 a 600 meses.' })
  termMonths?: number;
}

export class ScenarioChangeDto {
  @IsIn(SCENARIO_CHANGE_KINDS, {
    message: 'Un cambio del escenario no es válido.',
  })
  kind!: ScenarioChangeKind;

  @IsOptional()
  @ValidateIf(notNull)
  @Matches(DEBT_KEY, { message: 'Elige la deuda del cambio.' })
  debtKey?: string | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsPaymentAmount('El valor del cambio')
  amount?: number | null;

  @IsDateKey({ message: 'La fecha del cambio no es válida.' })
  date!: string;

  @IsOptional()
  @ValidateIf(notNull)
  @IsDateKey({ message: 'La fecha final del cambio no es válida.' })
  endDate?: string | null;

  /** La tasa E.A. en % (25,5 = 25,5 % E.A.). */
  @IsOptional()
  @ValidateIf(notNull)
  @IsRatePercent('La tasa')
  eaRate?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsInt({ message: 'El plazo debe ser un número entero de meses.' })
  @Min(1, { message: 'El plazo va de 1 a 600 meses.' })
  @Max(600, { message: 'El plazo va de 1 a 600 meses.' })
  termMonths?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'El nombre debe ser texto.' })
  @MaxLength(80, {
    message: 'El nombre es demasiado largo (máximo 80 letras).',
  })
  name?: string | null;
}

/** Ver un escenario antes de guardarlo (o uno guardado con cambios). */
export class PreviewScenarioDto {
  @IsOptional()
  @IsIn(HORIZONS, { message: 'El horizonte es de 1, 3, 6, 12, 24 o 36 meses.' })
  horizonMonths?: number;

  @IsArray({ message: 'El escenario necesita sus cambios.' })
  @ArrayMaxSize(30, { message: 'Máximo 30 cambios por escenario.' })
  @ValidateNested({ each: true })
  @Type(() => ScenarioChangeDto)
  changes!: ScenarioChangeDto[];

  @IsOptional()
  @ValidateIf(notNull)
  @ValidateNested()
  @Type(() => StrategyChoiceDto)
  strategy?: StrategyChoiceDto | null;
}

export class ScenarioDto extends PreviewScenarioDto {
  @IsString({ message: 'Ponle un nombre al escenario.' })
  @MinLength(1, { message: 'Ponle un nombre al escenario.' })
  @MaxLength(80, {
    message: 'El nombre es demasiado largo (máximo 80 letras).',
  })
  name!: string;

  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'La nota debe ser texto.' })
  @MaxLength(300, {
    message: 'La nota es demasiado larga (máximo 300 letras).',
  })
  note?: string | null;
}

export class GoalDto {
  @IsString({ message: 'Ponle un nombre a la meta.' })
  @MinLength(1, { message: 'Ponle un nombre a la meta.' })
  @MaxLength(80, {
    message: 'El nombre es demasiado largo (máximo 80 letras).',
  })
  name!: string;

  @IsIn(GOAL_KINDS, { message: 'El tipo de meta no es válido.' })
  kind!: GoalKind;

  /** Ahorro, fondo, compra u otra: el valor de la meta. */
  @IsOptional()
  @ValidateIf(notNull)
  @IsPaymentAmount('El valor de la meta')
  targetAmount?: number | null;

  /** Lo que ya llevas (si no sigue el saldo de una cuenta). */
  @IsOptional()
  @IsMoneyOrZero('Lo que llevas')
  savedAmount?: number;

  /** Bajar la carga: la carga que quieres (%). */
  @IsOptional()
  @ValidateIf(notNull)
  @Pct('La carga que quieres')
  targetPct?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsDateKey({ message: 'La fecha de la meta no es válida.' })
  targetDate?: string | null;

  /** 1 (la más importante) a 5. */
  @IsOptional()
  @IsInt({ message: 'La prioridad va de 1 a 5.' })
  @Min(1, { message: 'La prioridad va de 1 a 5.' })
  @Max(5, { message: 'La prioridad va de 1 a 5.' })
  priority?: number;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('El aporte mensual')
  monthlyContribution?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'Elige la cuenta.' })
  accountId?: string | null;

  /** Lo que llevas es el saldo de la cuenta. */
  @IsOptional()
  @IsBoolean({ message: 'Di si la meta sigue el saldo de la cuenta.' })
  useAccountBalance?: boolean;

  /** Salir de deudas: cuáles (vacío = todas las tuyas). */
  @IsOptional()
  @ValidateIf(notNull)
  @IsArray()
  @ArrayMaxSize(60)
  @Matches(DEBT_KEY, {
    each: true,
    message: 'Una deuda de la meta no es válida.',
  })
  debtKeys?: string[] | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'La nota debe ser texto.' })
  @MaxLength(300, {
    message: 'La nota es demasiado larga (máximo 300 letras).',
  })
  note?: string | null;
}

export class UpdateGoalDto {
  @IsOptional()
  @IsString({ message: 'Ponle un nombre a la meta.' })
  @MinLength(1, { message: 'Ponle un nombre a la meta.' })
  @MaxLength(80, {
    message: 'El nombre es demasiado largo (máximo 80 letras).',
  })
  name?: string;

  @IsOptional()
  @ValidateIf(notNull)
  @IsPaymentAmount('El valor de la meta')
  targetAmount?: number | null;

  @IsOptional()
  @IsMoneyOrZero('Lo que llevas')
  savedAmount?: number;

  @IsOptional()
  @ValidateIf(notNull)
  @Pct('La carga que quieres')
  targetPct?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsDateKey({ message: 'La fecha de la meta no es válida.' })
  targetDate?: string | null;

  @IsOptional()
  @IsInt({ message: 'La prioridad va de 1 a 5.' })
  @Min(1, { message: 'La prioridad va de 1 a 5.' })
  @Max(5, { message: 'La prioridad va de 1 a 5.' })
  priority?: number;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('El aporte mensual')
  monthlyContribution?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'Elige la cuenta.' })
  accountId?: string | null;

  @IsOptional()
  @IsBoolean({ message: 'Di si la meta sigue el saldo de la cuenta.' })
  useAccountBalance?: boolean;

  @IsOptional()
  @ValidateIf(notNull)
  @IsArray()
  @ArrayMaxSize(60)
  @Matches(DEBT_KEY, {
    each: true,
    message: 'Una deuda de la meta no es válida.',
  })
  debtKeys?: string[] | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'La nota debe ser texto.' })
  @MaxLength(300, {
    message: 'La nota es demasiado larga (máximo 300 letras).',
  })
  note?: string | null;
}
