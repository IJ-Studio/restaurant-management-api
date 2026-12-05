import {
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { TextoNegocio } from '../../common/normalizacion/normalizar';
import { LIMITES, TextoMax } from '../../common/validacion/campos';
import { MENSAJE_COMENSALES, MENSAJE_FECHA } from './create-reservation.dto';

/** Lo único que el cliente puede cambiar de su reserva: ni estatus, ni mesa, ni notas internas. */
export class UpdateMyReservationDto {
  @IsOptional()
  @IsDateString({ strict: true }, { message: MENSAJE_FECHA })
  fechaHora?: string;

  @IsOptional()
  @IsInt({ message: MENSAJE_COMENSALES })
  @Min(1, { message: MENSAJE_COMENSALES })
  @Max(50, { message: MENSAJE_COMENSALES })
  numComensales?: number;

  @TextoNegocio()
  @IsOptional()
  @IsString()
  @Length(0, 500, { message: 'Peticiones especiales muy largas' })
  peticionesEspeciales?: string;

  @TextoNegocio()
  @IsOptional()
  @IsString()
  @TextoMax(LIMITES.ocasion)
  ocasion?: string;
}

export class CancelMyReservationDto {
  @TextoNegocio()
  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'El motivo admite máximo 300 caracteres.' })
  motivo?: string;
}
