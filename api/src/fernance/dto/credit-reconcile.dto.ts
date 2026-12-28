import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDefined,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { INSTALLMENT_CHOICES, type InstallmentChoice } from '../engine';
import { IsDateKey, IsMoneyOrZero, IsNotCardNumber } from './validators';

/** Lo que dice el extracto del banco. Lo que no trae va vacío. */
export class BankStatementDto {
  @IsDateKey({ message: 'La fecha del extracto no es válida.' })
  date!: string;

  @IsOptional()
  @IsMoneyOrZero('El capital')
  principal?: number | null;

  @IsOptional()
  @IsMoneyOrZero('Los intereses corrientes')
  interest?: number | null;

  @IsOptional()
  @IsMoneyOrZero('Los intereses de mora')
  lateInterest?: number | null;

  @IsOptional()
  @IsMoneyOrZero('Los seguros')
  insurance?: number | null;

  @IsOptional()
  @IsMoneyOrZero('Los otros cargos')
  fees?: number | null;

  @IsOptional()
  @IsMoneyOrZero('El saldo total')
  total?: number | null;

  @IsOptional()
  @IsMoneyOrZero('La próxima cuota')
  nextPayment?: number | null;

  @IsOptional()
  @IsDateKey({ message: 'La fecha de vencimiento no es válida.' })
  nextDueDate?: string | null;
}

/** Lo que se puede escoger de una corrección. Sin nada, lo que propone FerFinance. */
export class CorrectionOptionsDto {
  /** La próxima cuota del banco es distinta: dejar la de FerFinance, cambiar solo esa o todas. */
  @IsOptional()
  @IsIn(INSTALLMENT_CHOICES, {
    message: 'Di si cambia solo la próxima cuota, todas o ninguna.',
  })
  installment?: InstallmentChoice;

  /** Contar los días de intereses como el banco. */
  @IsOptional()
  @IsBoolean()
  bankDayCount?: boolean;
}

export class ReconcilePreviewDto {
  @IsDefined({ message: 'Faltan los datos del extracto.' })
  @ValidateNested()
  @Type(() => BankStatementDto)
  statement!: BankStatementDto;

  /** Si viene, también se arma la corrección, con su antes y después. */
  @IsOptional()
  @ValidateNested()
  @Type(() => CorrectionOptionsDto)
  correct?: CorrectionOptionsDto;
}

export class ApplyCorrectionDto extends CorrectionOptionsDto {
  /** La huella de la corrección que se vio. Si al aplicarla sale otra, responde 409 y no cambia nada. */
  @IsString({ message: 'Revisa la corrección antes de aplicarla.' })
  @Matches(/^[a-f0-9]{24}$/, {
    message: 'Revisa la corrección antes de aplicarla.',
  })
  token!: string;
}

export class SaveReconciliationDto {
  @IsDefined({ message: 'Faltan los datos del extracto.' })
  @ValidateNested()
  @Type(() => BankStatementDto)
  statement!: BankStatementDto;

  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'La nota es muy larga (máximo 300 letras).' })
  @IsNotCardNumber()
  note?: string;

  /** La pone la web al abrir el formulario: lo mismo enviado dos veces se guarda una sola vez. */
  @IsString({ message: 'Falta la clave de la conciliación.' })
  @Matches(/^[A-Za-z0-9-]{8,64}$/, {
    message: 'La clave de la conciliación no es válida.',
  })
  idempotencyKey!: string;

  /** Cómo estaba el crédito al comparar. Si cambió (un pago, otra pestaña), responde 409. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  stateToken?: string;

  /** Si viene, aplica la corrección que se vio. Sin esto solo se guarda la comparación. */
  @IsOptional()
  @ValidateNested()
  @Type(() => ApplyCorrectionDto)
  apply?: ApplyCorrectionDto;
}

export class UndoAdjustmentDto {
  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'El motivo es muy largo (máximo 300 letras).' })
  @IsNotCardNumber()
  reason?: string;
}
