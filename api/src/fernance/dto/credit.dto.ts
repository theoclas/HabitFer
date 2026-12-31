import {
  CreditReminderEvery,
  CreditStatus,
  FinanceAccountType,
} from '@prisma/client';
import {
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
} from 'class-validator';
import { CURRENCIES } from '../engine';
import { MAX_INSTALLMENTS } from '../fernance.utils';
import { CreditCurrencyDto, GeneralInfoDto } from './credit-finance.dto';
import {
  IsCreditAmount,
  IsDateKey,
  IsFxRate,
  IsMoney,
  IsNotCardNumber,
} from './validators';

const ACCOUNT_MSG = { message: 'Elige una cuenta.' };
const NAME_MSG = { message: 'El nombre no puede quedar vacío.' };
const REMINDER_MSG = { message: 'Cada cuánto recordar no es válido.' };
const STATUS_MSG = {
  message: 'El estado no es válido (ACTIVE, PAID_OFF o CANCELLED).',
};

export class CreateCreditDto extends CreditCurrencyDto {
  @IsString(ACCOUNT_MSG)
  @Matches(/\S/, ACCOUNT_MSG)
  accountId!: string;

  @IsString(NAME_MSG)
  @Matches(/\S/, NAME_MSG)
  @MaxLength(120, {
    message: 'El nombre es demasiado largo (máximo 120 letras).',
  })
  name!: string;

  @IsMoney('El valor total')
  totalAmount!: number;

  @IsMoney('La cuota')
  installmentAmount!: number;

  @IsDateKey({ message: 'La fecha de la primera cuota no es válida.' })
  firstDueDate!: string;
}

/** Lo que hace falta para ver las cuotas de un crédito sin tasa antes de guardarlo. */
export class SimplePlanPreviewDto {
  /** Los pesos van sin centavos; los dólares y los euros, con ellos. */
  @IsOptional()
  @IsIn(CURRENCIES, { message: 'La moneda no es válida (COP, USD o EUR).' })
  currency?: string;

  @IsMoney('El valor total')
  totalAmount!: number;

  @IsMoney('La cuota')
  installmentAmount!: number;

  @IsDateKey({ message: 'La fecha de la primera cuota no es válida.' })
  firstDueDate!: string;
}

/** Nombre, cuenta, estado y cuota, y los datos generales (tipo, entidad, número de la obligación…). */
export class UpdateCreditDto extends GeneralInfoDto {
  @IsOptional()
  @IsString(NAME_MSG)
  @Matches(/\S/, NAME_MSG)
  @MaxLength(120, {
    message: 'El nombre es demasiado largo (máximo 120 letras).',
  })
  name?: string;

  @IsOptional()
  @IsString(ACCOUNT_MSG)
  @Matches(/\S/, ACCOUNT_MSG)
  accountId?: string;

  /** ACTIVE = reactivar (queda pagado si ya no debe nada), CANCELLED = cancelar, PAID_OFF solo si no quedan cuotas. */
  @IsOptional()
  @IsEnum(CreditStatus, STATUS_MSG)
  status?: CreditStatus;

  /** Cuota de referencia (la que se muestra en la lista). */
  @IsOptional()
  @IsMoney('La cuota')
  installmentAmount?: number;

  /** En otra moneda: la tasa con que se anotó la deuda (pesos por unidad) y su día. La moneda no se cambia aquí. */
  @IsOptional()
  @IsFxRate()
  fxBaseRate?: number;

  @IsOptional()
  @IsDateKey({ message: 'La fecha de la tasa no es válida.' })
  fxBaseDate?: string;

  /** Sin fecha fija: cada cuánto recordar el abono. `null` quita el recordatorio. */
  @IsOptional()
  @IsEnum(CreditReminderEvery, REMINDER_MSG)
  reminderEvery?: CreditReminderEvery | null;

  @IsOptional()
  @IsDateKey({ message: 'La fecha del recordatorio no es válida.' })
  reminderFrom?: string | null;
}

/**
 * Una deuda «sin fecha fija»: a quién se le debe y cuánto. Sin cuotas, sin vencimientos y sin pago obligatorio; el pago
 * sugerido (`plannedPayment`) y el recordatorio son opcionales.
 */
export class CreateOpenCreditDto extends GeneralInfoDto {
  @IsIn(['OPEN'])
  mode!: 'OPEN';

  @IsString(ACCOUNT_MSG)
  @Matches(/\S/, ACCOUNT_MSG)
  accountId!: string;

  @IsString(NAME_MSG)
  @Matches(/\S/, NAME_MSG)
  @MaxLength(120, {
    message: 'El nombre es demasiado largo (máximo 120 letras).',
  })
  name!: string;

  /** Lo que se debe hoy, en la moneda de la deuda. */
  @IsCreditAmount('Lo que debes')
  owed!: number;

  @IsOptional()
  @IsIn(CURRENCIES, { message: 'La moneda no es válida (COP, USD o EUR).' })
  currency?: string;

  @IsOptional()
  @IsFxRate()
  fxBaseRate?: number;

  @IsOptional()
  @IsDateKey({ message: 'La fecha de la tasa no es válida.' })
  fxBaseDate?: string;

  @IsOptional()
  @IsEnum(CreditReminderEvery, REMINDER_MSG)
  reminderEvery?: CreditReminderEvery | null;

  @IsOptional()
  @IsDateKey({ message: 'La fecha del recordatorio no es válida.' })
  reminderFrom?: string | null;
}

/** Corregir lo que se debe de una deuda sin fecha fija (prestaron más, o estaba mal). */
export class UpdateOwedDto {
  /** Lo que se debe hoy. */
  @IsCreditAmount('Lo que debes')
  owed!: number;

  /** Lo que mostraba la pantalla: si cambió mientras tanto (un abono en otra pestaña), responde 409. */
  @IsNumber({}, { message: 'Falta lo que se debía.' })
  seenOwed!: number;

  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'La nota es muy larga (máximo 300 letras).' })
  @IsNotCardNumber()
  note?: string;
}

/** Quitarle las cuotas a un crédito sin intereses y dejarlo sin fecha fija. */
export class ConvertToOpenDto {
  @IsOptional()
  @IsEnum(CreditReminderEvery, REMINDER_MSG)
  reminderEvery?: CreditReminderEvery | null;

  @IsOptional()
  @IsDateKey({ message: 'La fecha del recordatorio no es válida.' })
  reminderFrom?: string | null;

  /** El pago sugerido al mes (opcional). `null` = ninguno. */
  @IsOptional()
  @IsMoney('El pago sugerido')
  plannedPayment?: number | null;
}

/** Rehacer las cuotas que faltan: las pagadas se quedan como están. */
export class ReplanCreditDto {
  /** Solo para la vista previa: al guardar manda la moneda del crédito. */
  @IsOptional()
  @IsIn(CURRENCIES, { message: 'La moneda no es válida (COP, USD o EUR).' })
  currency?: string;

  @IsInt({ message: 'El número de cuotas debe ser un número entero.' })
  @Min(1, { message: 'Debe quedar al menos una cuota.' })
  @Max(MAX_INSTALLMENTS, {
    message: `El máximo es ${MAX_INSTALLMENTS} cuotas.`,
  })
  count!: number;

  @IsMoney('La cuota')
  amount!: number;

  @IsDateKey({ message: 'La fecha de la próxima cuota no es válida.' })
  firstDueDate!: string;

  @IsOptional()
  @IsMoney('La última cuota')
  lastAmount?: number;
}

export class UpdateInstallmentDto {
  @IsOptional()
  @IsDateKey({ message: 'La fecha de la cuota no es válida.' })
  dueDate?: string;

  @IsOptional()
  @IsMoney('El valor de la cuota')
  amount?: number;
}

export class PayInstallmentDto {
  /** Día en que pagaste. Por defecto, hoy. */
  @IsOptional()
  @IsDateKey({ message: 'La fecha del pago no es válida.' })
  paidDate?: string;

  /** Lo que pagaste de verdad. Por defecto, el valor de la cuota. */
  @IsOptional()
  @IsCreditAmount('El valor pagado')
  paidAmount?: number;

  /** Si la cuenta está en otra moneda: lo que salió de ella, en su moneda. */
  @IsOptional()
  @IsCreditAmount('Lo que salió de la cuenta')
  accountAmount?: number;

  /** O la tasa de ese cambio (pesos por unidad). */
  @IsOptional()
  @IsFxRate()
  fxRate?: number;

  /** Cuenta de donde salió la plata. Por defecto, la del crédito. */
  @IsOptional()
  @IsString(ACCOUNT_MSG)
  @Matches(/\S/, ACCOUNT_MSG)
  accountId?: string;
}

const BOOK_MSG = {
  message: 'El libro no es válido (Personal, Negocio u Otro).',
};

export class ListCreditsQuery {
  @IsOptional()
  @IsString()
  accountId?: string;

  /** Solo los créditos de las cuentas de un libro. */
  @IsOptional()
  @IsEnum(FinanceAccountType, BOOK_MSG)
  book?: FinanceAccountType;

  @IsOptional()
  @IsEnum(CreditStatus, STATUS_MSG)
  status?: CreditStatus;
}

export class SummaryQuery {
  @IsOptional()
  @IsString()
  accountId?: string;

  @IsOptional()
  @IsEnum(FinanceAccountType, BOOK_MSG)
  book?: FinanceAccountType;

  @IsOptional()
  @IsDateKey({ message: 'La fecha «desde» no es válida (usa AAAA-MM-DD).' })
  from?: string;

  @IsOptional()
  @IsDateKey({ message: 'La fecha «hasta» no es válida (usa AAAA-MM-DD).' })
  to?: string;
}
