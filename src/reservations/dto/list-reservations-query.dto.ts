import { IsDateString, IsIn, IsOptional, IsString } from 'class-validator';
import { LIMITES, TextoMax } from '../../common/validacion/campos';
import { ESTATUS_RESERVA } from './update-reservation.dto';

/**
 * `GET /reservations`: los filtros que usan la web y la app. Antes una fecha inválida se ignoraba en
 * silencio (devolvía todas las reservas) y cualquier parámetro de más pasaba sin aviso.
 */
export class ListReservationsQueryDto {
  @IsOptional()
  @IsDateString({ strict: true }, { message: 'La fecha inicial no es válida.' })
  fechaDesde?: string;

  @IsOptional()
  @IsDateString({ strict: true }, { message: 'La fecha final no es válida.' })
  fechaHasta?: string;

  @IsOptional()
  @IsIn(ESTATUS_RESERVA, { message: 'Estado inválido' })
  estatus?: string;

  @IsOptional()
  @IsString()
  @TextoMax(LIMITES.nombreCompleto)
  clienteNombre?: string;
}
