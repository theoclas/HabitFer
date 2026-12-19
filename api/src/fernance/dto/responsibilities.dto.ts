import { FinanceAccountType } from '@prisma/client';
import { IsBoolean, IsEnum, IsIn, IsOptional, Matches } from 'class-validator';

const BOOK_MSG = {
  message: 'El libro no es válido (Personal, Negocio u Otro).',
};

export class ResponsibilitiesQuery {
  /** AAAA-MM (por defecto, el mes de hoy). */
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    message: 'El mes no es válido (usa AAAA-MM).',
  })
  month?: string;

  @IsOptional()
  @IsEnum(FinanceAccountType, BOOK_MSG)
  book?: FinanceAccountType;

  /** 1 = solo lo del mes (para la tarjeta del Resumen): sin sugerencias ni compromisos. */
  @IsOptional()
  @IsIn(['0', '1'])
  breve?: string;
}

export class RestoreRecurringDto {
  /** Lo que tocaba mientras estuvo pausado queda saltado (no aplicó): no sale como pendiente al volver. */
  @IsOptional()
  @IsBoolean({ message: 'Responde sí o no.' })
  skipPaused?: boolean;
}
