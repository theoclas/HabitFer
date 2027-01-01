import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MAX_ALERT_DAYS } from '../engine';

/** Cómo y cuándo llegan los avisos de FerFinance por fuera de la app. Cada vía se enciende a propósito. */
export class AlertSettingsDto {
  @IsOptional()
  @IsBoolean({ message: 'Elige si quieres los avisos como notificación.' })
  push?: boolean;

  @IsOptional()
  @IsBoolean({ message: 'Elige si quieres los avisos por correo.' })
  email?: boolean;

  @IsOptional()
  @IsBoolean({ message: 'Elige si quieres los avisos por WhatsApp.' })
  whatsapp?: boolean;

  /** Con cifras y nombres en lo que sale de la app. */
  @IsOptional()
  @IsBoolean({ message: 'Elige si los avisos llevan el detalle.' })
  detail?: boolean;

  /** Repetir cada día lo que ya tocaba y sigue sin marcar como pagado o recibido. */
  @IsOptional()
  @IsBoolean({ message: 'Elige si quieres que te insista.' })
  insist?: boolean;

  @IsOptional()
  @IsInt({ message: 'Los días de anticipación deben ser un número entero.' })
  @Min(1, { message: 'Los días de anticipación van de 1 a 30.' })
  @Max(MAX_ALERT_DAYS, { message: 'Los días de anticipación van de 1 a 30.' })
  daysBefore?: number;

  /** HH:mm, hora de Colombia. */
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'La hora no es válida (usa HH:mm, por ejemplo 08:00).',
  })
  time?: string;
}

export class AlertKeyDto {
  @IsString({ message: 'Falta el aviso.' })
  @MinLength(1, { message: 'Falta el aviso.' })
  @MaxLength(160, { message: 'El aviso no es válido.' })
  key!: string;
}

export class DismissAlertDto extends AlertKeyDto {
  @IsString({ message: 'Falta la huella del aviso.' })
  @Matches(/^[0-9a-f]{8}$/, { message: 'La huella del aviso no es válida.' })
  fingerprint!: string;
}
