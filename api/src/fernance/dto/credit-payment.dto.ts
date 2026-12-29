import { CreditExtraStrategy, CreditPaymentKind } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  IsCreditAmount,
  IsDateKey,
  IsFxRate,
  IsNotCardNumber,
} from './validators';

/** Lo que se quiere pagar, para ver cómo se reparte antes de confirmarlo. */
export class CreditPaymentPreviewDto {
  @IsEnum(CreditPaymentKind, {
    message: 'Di si pagas la cuota, abonas a capital o cancelas el crédito.',
  })
  kind!: CreditPaymentKind;

  @IsDateKey({ message: 'La fecha del pago no es válida.' })
  date!: string;

  /** En la moneda del crédito. */
  @IsCreditAmount('El pago')
  amount!: number;

  /** Qué hace con las cuotas lo que vaya a capital. Por defecto, bajar el plazo. */
  @IsOptional()
  @IsEnum(CreditExtraStrategy, {
    message: 'Di si el abono baja el plazo o la cuota.',
  })
  strategy?: CreditExtraStrategy;

  /**
   * Solo al pagar la cuota: el banco cobró ese valor por ella. Lo de más es mora, seguros o cargos (no un abono) y lo
   * de menos son intereses o cargos que no cobró (la cuota queda pagada).
   */
  @IsOptional()
  @IsBoolean()
  bankCharged?: boolean;

  /** De dónde sale la plata. Por defecto, la cuenta del crédito. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  accountId?: string;

  /** Si la cuenta está en otra moneda: lo que salió de ella, en su moneda. */
  @IsOptional()
  @IsCreditAmount('Lo que salió de la cuenta')
  accountAmount?: number;

  /** O la tasa de ese cambio (pesos por unidad), y lo que salió se calcula. */
  @IsOptional()
  @IsFxRate()
  fxRate?: number;
}

export class CreateCreditPaymentDto extends CreditPaymentPreviewDto {
  /** La pone la web al abrir el formulario: el mismo pago enviado dos veces se guarda una sola vez. */
  @IsString({ message: 'Falta la clave del pago.' })
  @Matches(/^[A-Za-z0-9-]{8,64}$/, {
    message: 'La clave del pago no es válida.',
  })
  idempotencyKey!: string;

  /** Lo que vio la vista previa. Si el crédito cambió mientras tanto (otro pago, otra pestaña), responde 409. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  stateToken?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'La nota es muy larga (máximo 300 letras).' })
  @IsNotCardNumber()
  note?: string;
}

/** Corregir un pago sin cambiar su reparto: la cuenta, la nota y, si no tuvo abono, el día. */
export class UpdateCreditPaymentDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  accountId?: string;

  /** Lo que salió de la cuenta, en su moneda (si es otra moneda que la del crédito). */
  @IsOptional()
  @IsCreditAmount('Lo que salió de la cuenta')
  accountAmount?: number;

  @IsOptional()
  @IsFxRate()
  fxRate?: number;

  @IsOptional()
  @IsDateKey({ message: 'La fecha del pago no es válida.' })
  date?: string;

  /** Vacío = quitar la nota. */
  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'La nota es muy larga (máximo 300 letras).' })
  @IsNotCardNumber()
  note?: string;
}

export class ReverseCreditPaymentDto {
  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'El motivo es muy largo (máximo 300 letras).' })
  @IsNotCardNumber()
  reason?: string;
}
