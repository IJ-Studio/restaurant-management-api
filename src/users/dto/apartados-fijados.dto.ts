import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayUnique, IsArray, Matches } from 'class-validator';

export const MAX_APARTADOS_FIJADOS = 20;

/** Contrato de `PUT /profile/fijados`: reemplaza la lista completa, en el orden enviado. */
export class UpdateApartadosFijadosDto {
  @ApiProperty({
    example: ['reservas', 'caja'],
    description: 'Claves de los apartados fijados, en orden',
  })
  @IsArray({ message: 'Los apartados fijados deben ser una lista' })
  @ArrayMaxSize(MAX_APARTADOS_FIJADOS, {
    message: `Máximo ${MAX_APARTADOS_FIJADOS} apartados fijados`,
  })
  @ArrayUnique({ message: 'Hay apartados repetidos' })
  @Matches(/^[a-z0-9_-]{1,40}$/, {
    each: true,
    message: 'Clave de apartado no válida',
  })
  readonly claves!: string[];
}
