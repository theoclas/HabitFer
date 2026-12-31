import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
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
import { RateDto } from './credit-finance.dto';
import {
  IsDateKey,
  IsMoneyOrZero,
  IsNotCardNumber,
  IsPaymentAmount,
  IsRequestKey,
} from './validators';

/** De dónde sale la tasa de una tarjeta o de una compra: del extracto o el contrato, o supuesta por ti. */
export const CARD_RATE_SOURCES = ['CONTRACT', 'USER_ESTIMATE'] as const;
export type CardRateSource = (typeof CARD_RATE_SOURCES)[number];
const RATE_SOURCE_MSG = {
  message: 'Di si la tasa es la del extracto o una que supones.',
};
const DAY_MSG = { message: 'El día va de 1 a 31.' };
const INSTALLMENTS_MSG = { message: 'Las cuotas van de 1 a 120.' };
const SYSTEM_MSG = { message: 'Elige capital fijo o cuota fija.' };
const notNull = (_: unknown, v: unknown) => v !== null;

/** Los datos de una tarjeta. Al cambiar: lo que no se manda queda igual; `null` lo borra. */
export class CardProfileDto {
  /** Simplificada (la deuda es el saldo) o detallada (compra por compra). */
  @IsOptional()
  @IsIn(['SIMPLE', 'DETAILED'], { message: 'Elige simplificada o detallada.' })
  detailMode?: 'SIMPLE' | 'DETAILED';

  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'La franquicia debe ser texto.' })
  @MaxLength(20, { message: 'La franquicia es demasiado larga.' })
  @IsNotCardNumber()
  franchise?: string | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('El cupo')
  creditLimit?: number | null;

  /** El cupo disponible que dice el banco (y de qué día). */
  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('El cupo disponible')
  availableReported?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsDateKey({ message: 'La fecha del cupo disponible no es válida.' })
  availableReportedAt?: string | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsInt(DAY_MSG)
  @Min(1, DAY_MSG)
  @Max(31, DAY_MSG)
  statementDay?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsInt(DAY_MSG)
  @Min(1, DAY_MSG)
  @Max(31, DAY_MSG)
  dueDay?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @ValidateNested()
  @Type(() => RateDto)
  rate?: RateDto | null;

  @IsOptional()
  @IsIn(CARD_RATE_SOURCES, RATE_SOURCE_MSG)
  rateSource?: CardRateSource;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('La cuota de manejo')
  handlingFee?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('Lo que piensas pagar cada mes')
  plannedPayment?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsInt(INSTALLMENTS_MSG)
  @Min(1, INSTALLMENTS_MSG)
  @Max(120, INSTALLMENTS_MSG)
  defaultInstallments?: number | null;

  /** Qué hace el banco con lo que pagas de más: menos cuotas o cuota más baja (null = no sé). */
  @IsOptional()
  @ValidateIf(notNull)
  @IsIn(['REDUCE_TERM', 'REDUCE_INSTALLMENT'], {
    message: 'Elige si el abono baja la cuota o el número de cuotas.',
  })
  extraEffect?: 'REDUCE_TERM' | 'REDUCE_INSTALLMENT' | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'Elige la cuenta de donde pagas la tarjeta.' })
  payFromAccountId?: string | null;
}

export class CreateCardStatementDto {
  @IsDateKey({ message: 'La fecha de corte no es válida.' })
  statementDate!: string;

  @IsDateKey({ message: 'La fecha límite de pago no es válida.' })
  dueDate!: string;

  /** Pago total: lo que debías al corte. */
  @IsMoneyOrZero('El pago total')
  totalDue!: number;

  /** El pago mínimo que dice el extracto (nunca se supone). */
  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('El pago mínimo')
  minimumDue?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('Los intereses del extracto')
  interestCharged?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('Las comisiones del extracto')
  feesCharged?: number | null;

  @IsOptional()
  @IsString({ message: 'La nota debe ser texto.' })
  @MaxLength(300, {
    message: 'La nota es demasiado larga (máximo 300 letras).',
  })
  @IsNotCardNumber()
  note?: string;
}

export class UpdateCardStatementDto {
  @IsOptional()
  @IsDateKey({ message: 'La fecha de corte no es válida.' })
  statementDate?: string;

  @IsOptional()
  @IsDateKey({ message: 'La fecha límite de pago no es válida.' })
  dueDate?: string;

  @IsOptional()
  @IsMoneyOrZero('El pago total')
  totalDue?: number;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('El pago mínimo')
  minimumDue?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('Los intereses del extracto')
  interestCharged?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsMoneyOrZero('Las comisiones del extracto')
  feesCharged?: number | null;

  @IsOptional()
  @IsString({ message: 'La nota debe ser texto.' })
  @MaxLength(300, {
    message: 'La nota es demasiado larga (máximo 300 letras).',
  })
  @IsNotCardNumber()
  note?: string;
}

/** Cómo se difiere una compra (lo común de la vista previa, crear y cambiar). */
export class CardPurchaseTermsDto {
  @IsInt(INSTALLMENTS_MSG)
  @Min(1, INSTALLMENTS_MSG)
  @Max(120, INSTALLMENTS_MSG)
  installments!: number;

  @IsOptional()
  @IsIn(['GERMAN', 'FRENCH'], SYSTEM_MSG)
  system?: 'GERMAN' | 'FRENCH';

  @IsBoolean({ message: 'Di si la compra tiene intereses.' })
  hasInterest!: boolean;

  /** La tasa de esta compra. Sin ella, la de la tarjeta (si la tiene). */
  @IsOptional()
  @ValidateIf(notNull)
  @ValidateNested()
  @Type(() => RateDto)
  rate?: RateDto | null;

  @IsOptional()
  @IsIn(CARD_RATE_SOURCES, RATE_SOURCE_MSG)
  rateSource?: CardRateSource;
}

export class CardPurchaseDto extends CardPurchaseTermsDto {
  /** Compra o avance (los rediferidos salen de «Rediferir»). */
  @IsOptional()
  @IsIn(['PURCHASE', 'CASH_ADVANCE'], {
    message: 'Elige compra o avance.',
  })
  kind?: 'PURCHASE' | 'CASH_ADVANCE';

  @IsString({ message: 'Escribe qué compraste.' })
  @Matches(/\S/, { message: 'Escribe qué compraste.' })
  @MaxLength(120, {
    message: 'La descripción es demasiado larga (máximo 120 letras).',
  })
  @IsNotCardNumber()
  description!: string;

  @IsDateKey({ message: 'La fecha de la compra no es válida.' })
  date!: string;

  /** Lo que se difiere, en la moneda de la tarjeta (al enlazar un gasto, el del gasto). */
  @IsOptional()
  @IsPaymentAmount('El valor de la compra')
  amount?: number;

  /** Anotada a mitad de camino: cuotas ya pagadas. */
  @IsOptional()
  @ValidateIf(notNull)
  @IsInt({ message: 'Las cuotas pagadas deben ser un número entero.' })
  @Min(0, { message: 'Las cuotas pagadas no pueden ser negativas.' })
  @Max(119, { message: 'Las cuotas pagadas deben ser menos que el total.' })
  paidInstallmentsDeclared?: number | null;

  /** …y, si se sabe, el capital que faltaba a una fecha (la de un extracto). */
  @IsOptional()
  @ValidateIf(notNull)
  @IsDateKey({ message: 'La fecha del saldo no es válida.' })
  balanceDate?: string | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsPaymentAmount('El capital que falta')
  balanceDeclared?: number | null;

  /** Si la tarjeta no tiene días de corte y de pago: la primera fecha límite que la cobra. */
  @IsOptional()
  @ValidateIf(notNull)
  @IsDateKey({ message: 'La fecha de la primera cuota no es válida.' })
  firstDueDate?: string | null;

  /** Compra en otra moneda: el valor y la moneda de la compra (informativo). */
  @IsOptional()
  @ValidateIf(notNull)
  @IsPaymentAmount('El valor original')
  originalAmount?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsIn(['COP', 'USD', 'EUR'], {
    message: 'La moneda debe ser pesos, dólares o euros.',
  })
  originalCurrency?: string | null;

  @IsOptional()
  @IsString({ message: 'La nota debe ser texto.' })
  @MaxLength(300, {
    message: 'La nota es demasiado larga (máximo 300 letras).',
  })
  @IsNotCardNumber()
  note?: string;
}

export class PreviewCardPurchaseDto extends CardPurchaseDto {
  /** La tarjeta (sus días de corte y de pago, y su tasa). */
  @IsString({ message: 'Elige la tarjeta.' })
  accountId!: string;
}

export class CreateCardPurchaseDto extends CardPurchaseDto {
  /**
   * NEW_MOVEMENT: anota también el gasto en la tarjeta. LINKED: es un gasto que ya anotaste (`transactionId`).
   * IN_BALANCE: ya está en el saldo (una compra de antes de llevar el detalle); no se anota nada.
   */
  @IsIn(['NEW_MOVEMENT', 'LINKED', 'IN_BALANCE'], {
    message:
      'Di si la compra es nueva, un gasto ya anotado o ya está en el saldo.',
  })
  ledger!: 'NEW_MOVEMENT' | 'LINKED' | 'IN_BALANCE';

  @IsOptional()
  @IsString({ message: 'Elige el gasto que vas a detallar.' })
  transactionId?: string;

  /** La categoría del gasto nuevo. */
  @IsOptional()
  @ValidateIf(notNull)
  @IsString({ message: 'La categoría no es válida.' })
  categoryId?: string | null;

  /** La pone la app: lo mismo enviado dos veces (doble toque, reintento) se guarda una sola vez. */
  @IsOptional()
  @IsRequestKey()
  idempotencyKey?: string;
}

export class UpdateCardPurchaseDto {
  @IsOptional()
  @IsString({ message: 'Escribe qué compraste.' })
  @Matches(/\S/, { message: 'Escribe qué compraste.' })
  @MaxLength(120, {
    message: 'La descripción es demasiado larga (máximo 120 letras).',
  })
  @IsNotCardNumber()
  description?: string;

  @IsOptional()
  @IsDateKey({ message: 'La fecha de la compra no es válida.' })
  date?: string;

  @IsOptional()
  @IsPaymentAmount('El valor de la compra')
  amount?: number;

  @IsOptional()
  @IsInt(INSTALLMENTS_MSG)
  @Min(1, INSTALLMENTS_MSG)
  @Max(120, INSTALLMENTS_MSG)
  installments?: number;

  @IsOptional()
  @IsIn(['GERMAN', 'FRENCH'], SYSTEM_MSG)
  system?: 'GERMAN' | 'FRENCH';

  @IsOptional()
  @IsBoolean({ message: 'Di si la compra tiene intereses.' })
  hasInterest?: boolean;

  @IsOptional()
  @ValidateIf(notNull)
  @ValidateNested()
  @Type(() => RateDto)
  rate?: RateDto | null;

  @IsOptional()
  @IsIn(CARD_RATE_SOURCES, RATE_SOURCE_MSG)
  rateSource?: CardRateSource;

  @IsOptional()
  @ValidateIf(notNull)
  @IsInt({ message: 'Las cuotas pagadas deben ser un número entero.' })
  @Min(0, { message: 'Las cuotas pagadas no pueden ser negativas.' })
  @Max(119, { message: 'Las cuotas pagadas deben ser menos que el total.' })
  paidInstallmentsDeclared?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsDateKey({ message: 'La fecha del saldo no es válida.' })
  balanceDate?: string | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsPaymentAmount('El capital que falta')
  balanceDeclared?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsDateKey({ message: 'La fecha de la primera cuota no es válida.' })
  firstDueDate?: string | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsPaymentAmount('El valor original')
  originalAmount?: number | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsIn(['COP', 'USD', 'EUR'], {
    message: 'La moneda debe ser pesos, dólares o euros.',
  })
  originalCurrency?: string | null;

  @IsOptional()
  @IsString({ message: 'La nota debe ser texto.' })
  @MaxLength(300, {
    message: 'La nota es demasiado larga (máximo 300 letras).',
  })
  @IsNotCardNumber()
  note?: string;
}

/** Rediferir: juntar compras (o el saldo) en una compra nueva con otro plazo. */
export class RedeferDto extends CardPurchaseTermsDto {
  /** Las compras que se juntan. Sin ellas (tarjeta simplificada): el saldo, o `amount`. */
  @IsOptional()
  @IsArray({ message: 'Elige las compras que vas a rediferir.' })
  @ArrayMaxSize(50, { message: 'Máximo 50 compras de una vez.' })
  @IsString({ each: true, message: 'Una de las compras no es válida.' })
  purchaseIds?: string[];

  @IsOptional()
  @IsPaymentAmount('El valor a rediferir')
  amount?: number;

  @IsDateKey({ message: 'La fecha del rediferido no es válida.' })
  date!: string;

  /** Sin compras: a cuántas cuotas te faltaba (para comparar el ahorro con la tasa de la tarjeta). */
  @IsOptional()
  @ValidateIf(notNull)
  @IsInt(INSTALLMENTS_MSG)
  @Min(1, INSTALLMENTS_MSG)
  @Max(120, INSTALLMENTS_MSG)
  previousInstallments?: number | null;

  @IsOptional()
  @IsString({ message: 'La descripción debe ser texto.' })
  @MaxLength(120, {
    message: 'La descripción es demasiado larga (máximo 120 letras).',
  })
  @IsNotCardNumber()
  description?: string;

  @IsOptional()
  @IsString({ message: 'La nota debe ser texto.' })
  @MaxLength(300, {
    message: 'La nota es demasiado larga (máximo 300 letras).',
  })
  @IsNotCardNumber()
  note?: string;
}
