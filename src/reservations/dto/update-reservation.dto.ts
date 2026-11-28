import {
  IsOptional,
  IsString,
  IsIn,
  IsInt,
  Min,
  Max,
  MinLength,
  IsDateString,
  IsBoolean,
  MaxLength,
} from 'class-validator';
import { LIMITES, TextoMax } from '../../common/validacion/campos';
import { TextoNegocio } from '../../common/normalizacion/normalizar';
import { MENSAJE_FECHA, MENSAJE_MESA } from './create-reservation.dto';

export const MENSAJE_MOTIVO = 'Escribe el motivo de la cancelación.';
export const ESTATUS_RESERVA = [
  'pendiente',
  'confirmada',
  'cancelada',
  'completada',
  'no_show',
] as const;

export class UpdateReservationDto {
  @IsOptional()
  @IsString()
  @IsIn(ESTATUS_RESERVA, { message: 'Estado inválido' })
  estatus?: string;

  @TextoNegocio()
  @IsOptional()
  @IsString()
  @TextoMax(LIMITES.notas)
  notas?: string;

  /** Obligatorio cuando `estatus` es `cancelada` (lo comprueba el servicio). */
  @TextoNegocio()
  @IsOptional()
  @IsString()
  // Se mide ya normalizado: «   » llega como null y «no» no explica nada.
  @MinLength(3, { message: MENSAJE_MOTIVO })
  @MaxLength(300, { message: `${MENSAJE_MOTIVO} Máximo 300 caracteres.` })
  motivoCancelacion?: string;

  @IsOptional()
  @IsInt({ message: 'El número de personas debe ser de 1 a 50.' })
  @Min(1, { message: 'El número de personas debe ser de 1 a 50.' })
  @Max(50, { message: 'El número de personas debe ser de 1 a 50.' })
  numComensales?: number;

  @IsOptional()
  @IsDateString({ strict: true }, { message: MENSAJE_FECHA })
  fechaHora?: string;

  @IsOptional()
  @IsInt({ message: MENSAJE_MESA })
  @Min(1, { message: MENSAJE_MESA })
  mesaId?: number;

  @IsOptional()
  @IsBoolean()
  recordatorioEnviado?: boolean;
}
