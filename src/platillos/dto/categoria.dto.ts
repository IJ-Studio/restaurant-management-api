import { IsUrl, MaxLength, ValidateIf } from 'class-validator';

/**
 * Body de `PATCH /platillos/categorias/:id` (admin): la foto de la categoría en la carta.
 * Solo imágenes de la nube de la casa (la web sube con firma a Cloudinary); `null` la quita.
 * El campo es obligatorio: un body vacío no cambia nada y se rechaza.
 */
export class ActualizarCategoriaDto {
  @ValidateIf((_: object, v: unknown) => v !== null)
  @IsUrl({
    protocols: ['https'],
    require_protocol: true,
    host_whitelist: ['res.cloudinary.com'],
  })
  @MaxLength(500)
  readonly imagen_url!: string | null;
}
