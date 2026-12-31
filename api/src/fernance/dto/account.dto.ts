import { FinanceAccountKind, FinanceAccountType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsBalance, IsDateKey, IsRequestKey } from './validators';

const NAME_MSG = { message: 'El nombre no puede quedar vacío.' };
const TYPE_MSG = {
  message: 'El libro no es válido (Personal, Negocio u Otro).',
};
const KIND_MSG = { message: 'El tipo de cuenta no es válido.' };
const COLOR_MSG = { message: 'El color debe ser como #D4AF37.' };
const LAST4_MSG = { message: 'Los últimos dígitos son cuatro números.' };
const CURRENCY_MSG = {
  message: 'La moneda debe ser pesos (COP), dólares (USD) o euros (EUR).',
};
const CURRENCIES = ['COP', 'USD', 'EUR'];

/** Con qué cuenta abre FerFinance. `null` = con todas. */
export class SetDefaultAccountDto {
  @ValidateIf((o: SetDefaultAccountDto) => o.accountId !== null)
  @IsString({ message: 'Falta decir cuál cuenta.' })
  @Matches(/\S/, { message: 'Falta decir cuál cuenta.' })
  accountId!: string | null;
}

/** El saldo de una tarjeta en otra moneda (por ejemplo, lo que debes en dólares). */
export class AddCardCurrencyDto {
  @IsIn(CURRENCIES, CURRENCY_MSG)
  currency!: string;

  /** Negativo = lo que debes. */
  @IsOptional()
  @IsBalance('El saldo inicial')
  openingBalance?: number;

  /** El día de ese saldo. Al crear la tarjeta es el mismo de ella. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsDateKey({ message: 'La fecha del saldo inicial no es válida.' })
  openingDate?: string | null;
}

export class CreateFinanceAccountDto {
  @IsString(NAME_MSG)
  @Matches(/\S/, NAME_MSG)
  @MaxLength(120, {
    message: 'El nombre es demasiado largo (máximo 120 letras).',
  })
  name!: string;

  /** El libro. */
  @IsOptional()
  @IsEnum(FinanceAccountType, TYPE_MSG)
  type?: FinanceAccountType;

  @IsOptional()
  @IsEnum(FinanceAccountKind, KIND_MSG)
  kind?: FinanceAccountKind;

  @IsOptional()
  @Matches(/^#[0-9A-Fa-f]{6}$/, COLOR_MSG)
  color?: string;

  @IsOptional()
  @IsString({ message: 'El banco debe ser texto.' })
  @MaxLength(60, { message: 'El nombre del banco es demasiado largo.' })
  institution?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== '')
  @Matches(/^\d{4}$/, LAST4_MSG)
  last4?: string;

  @IsOptional()
  @IsBalance('El saldo inicial')
  openingBalance?: number;

  /** El día en que tenía ese saldo (al empezar el día): lo anotado antes es historia. null = sin fecha. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsDateKey({ message: 'La fecha del saldo inicial no es válida.' })
  openingDate?: string | null;

  /** Pesos por defecto. */
  @IsOptional()
  @IsIn(CURRENCIES, CURRENCY_MSG)
  currency?: string;

  /** Solo en una tarjeta de crédito: lo que también lleva en otra moneda, con el mismo cupo. */
  @IsOptional()
  @ValidateNested()
  @Type(() => AddCardCurrencyDto)
  foreign?: AddCardCurrencyDto;
}

export class UpdateFinanceAccountDto {
  @IsOptional()
  @IsString(NAME_MSG)
  @Matches(/\S/, NAME_MSG)
  @MaxLength(120, {
    message: 'El nombre es demasiado largo (máximo 120 letras).',
  })
  name?: string;

  @IsOptional()
  @IsEnum(FinanceAccountType, TYPE_MSG)
  type?: FinanceAccountType;

  @IsOptional()
  @IsEnum(FinanceAccountKind, KIND_MSG)
  kind?: FinanceAccountKind;

  @IsOptional()
  @Matches(/^#[0-9A-Fa-f]{6}$/, COLOR_MSG)
  color?: string;

  @IsOptional()
  @IsString({ message: 'El banco debe ser texto.' })
  @MaxLength(60, { message: 'El nombre del banco es demasiado largo.' })
  institution?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== '')
  @Matches(/^\d{4}$/, LAST4_MSG)
  last4?: string;

  @IsOptional()
  @IsBalance('El saldo inicial')
  openingBalance?: number;

  /** El día en que tenía ese saldo (al empezar el día): lo anotado antes es historia. null = sin fecha. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsDateKey({ message: 'La fecha del saldo inicial no es válida.' })
  openingDate?: string | null;

  /** Vio cómo queda el saldo y aceptó cambiar el saldo inicial. */
  @IsOptional()
  @IsBoolean({ message: 'confirmOpening debe ser verdadero o falso.' })
  confirmOpening?: boolean;

  /** Solo si la cuenta todavía no tiene movimientos ni créditos. */
  @IsOptional()
  @IsIn(CURRENCIES, CURRENCY_MSG)
  currency?: string;
}

export class ReconcileAccountDto {
  /** El saldo que dice el banco. */
  @IsBalance('El saldo del banco')
  balance!: number;

  /** El día de ese saldo (por defecto, hoy). */
  @IsOptional()
  @IsDateKey({ message: 'La fecha del saldo no es válida.' })
  date?: string;

  /** La pone la app: lo mismo enviado dos veces (doble toque, reintento) se guarda una sola vez. */
  @IsOptional()
  @IsRequestKey()
  idempotencyKey?: string;
}

export class ListAccountsQuery {
  /** «1» = incluir las archivadas (la papelera). */
  @IsOptional()
  @IsIn(['0', '1'], { message: 'archivadas debe ser 0 o 1.' })
  archivadas?: string;
}
