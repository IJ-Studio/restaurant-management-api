import {
  IsString,
  IsInt,
  Min,
  Max,
  IsOptional,
  IsDateString,
  IsIn,
  Length,
  MaxLength,
} from 'class-validator';
import {
  CorreoValido,
  LIMITES,
  MENSAJES_CAMPOS,
  NombrePersona,
  TelefonoValido,
  TextoMax,
} from '../../common/validacion/campos';
import {
  Correo,
  Telefono,
  TextoNegocio,
} from '../../common/normalizacion/normalizar';

export const MENSAJE_FECHA = 'Elige una fecha y hora válidas.';
export const MENSAJE_MESA = 'Elige una mesa válida.';
export const MENSAJE_COMENSALES = 'El número de personas debe ser de 1 a 50.';
/** Canales que acepta el API (los del modelo de ausencias más «presencial» de la app del personal). */
export const CANALES_RESERVA = [
  'web',
  'app',
  'telefono',
  'presencial',
  'redes_sociales',
  'alexa',
];

export class CreateReservationDto {
  @TextoNegocio({ obligatorio: true })
  @NombrePersona(
    2,
    LIMITES.nombreCompleto,
    'Escribe el nombre de quien reserva: solo letras, espacios, guion o apóstrofo (2 a 120).',
  )
  clienteNombre: string;

  @Telefono({ obligatorio: true })
  @TelefonoValido()
  clienteTelefono: string;

  @Correo()
  @CorreoValido()
  // La columna es varchar(150): más largo daba el 400 genérico de la base en vez de este mensaje.
  @MaxLength(150, { message: MENSAJES_CAMPOS.correo })
  clienteEmail: string;

  // strict: «2026-02-30» o «99:99» no existen (antes Date los desbordaba a otro día).
  @IsDateString({ strict: true }, { message: MENSAJE_FECHA })
  fechaHora: string; // ISO 8601; sin zona = hora del restaurante

  // El mismo texto que /reglas, la web y la app (MENSAJES.comensales).
  @IsInt({ message: MENSAJE_COMENSALES })
  @Min(1, { message: MENSAJE_COMENSALES })
  @Max(50, { message: MENSAJE_COMENSALES })
  numComensales: number;

  @IsOptional()
  @IsInt({ message: MENSAJE_MESA })
  @Min(1, { message: MENSAJE_MESA })
  mesaId?: number;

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

  // Lista cerrada: antes cualquier texto de hasta 20 («admin») llegaba a la base y al modelo de ausencias.
  @IsOptional()
  @IsIn(CANALES_RESERVA, { message: 'Canal de reservación no válido.' })
  canal?: string; // por defecto 'web'
}
