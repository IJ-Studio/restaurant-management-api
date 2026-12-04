import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsInt,
  Min,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

import { Texto } from '../common/normalizacion/normalizar';

/** Solo la nube del restaurante (D-18): nada de terceros. */
export const URL_CLOUDINARY =
  /^https:\/\/res\.cloudinary\.com\/dcb1tspbj\/image\/upload\/[^\s"'<>]+$/;
const TELEFONO = /^\+?[0-9][0-9 ()-]{8,18}[0-9]$/;

export class ImagenSitioDto {
  @IsString()
  @Matches(URL_CLOUDINARY, {
    message: 'La imagen debe estar en la nube del restaurante.',
  })
  readonly url!: string;

  @IsString()
  @MaxLength(200)
  readonly publicId!: string;

  @IsString()
  @MaxLength(150)
  readonly alt!: string;
}

/**
 * Textos de la landing; vacío o ausente = el texto de la web. Con `Texto` (recorta y normaliza) y no
 * `TextoNegocio`: son frases, no nombres, y no se pasan a mayúsculas.
 */
export const TOPES_TEXTOS = {
  titulo: 80,
  subtitulo: 200,
  nosotrosTitulo: 80,
  nosotrosEntradilla: 200,
  nosotros: 600,
  nosotrosCierre: 300,
  menuTitulo: 80,
  menuEntradilla: 200,
  promocionesTitulo: 80,
  promocionesEntradilla: 200,
  reservasTitulo: 80,
  reservasEntradilla: 200,
  pedirTitulo: 80,
  pedirEntradilla: 200,
  visitanosTitulo: 80,
  visitanosEntradilla: 200,
} as const;

export class TextosSitioDto {
  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(80, {
    message: 'El titular de la portada admite hasta 80 caracteres.',
  })
  readonly titulo?: string | null;

  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(200, {
    message: 'La entradilla de la portada admite hasta 200 caracteres.',
  })
  readonly subtitulo?: string | null;

  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(80, {
    message: 'El título de «Nosotros» admite hasta 80 caracteres.',
  })
  readonly nosotrosTitulo?: string | null;

  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(200, {
    message: 'La entradilla de «Nosotros» admite hasta 200 caracteres.',
  })
  readonly nosotrosEntradilla?: string | null;

  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(600, {
    message: 'El párrafo de «Nosotros» admite hasta 600 caracteres.',
  })
  readonly nosotros?: string | null;

  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(300, {
    message: 'La frase final de «Nosotros» admite hasta 300 caracteres.',
  })
  readonly nosotrosCierre?: string | null;

  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(80, { message: 'El título del menú admite hasta 80 caracteres.' })
  readonly menuTitulo?: string | null;

  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(200, {
    message: 'La entradilla del menú admite hasta 200 caracteres.',
  })
  readonly menuEntradilla?: string | null;

  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(80, {
    message: 'El título de promociones admite hasta 80 caracteres.',
  })
  readonly promocionesTitulo?: string | null;

  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(200, {
    message: 'La entradilla de promociones admite hasta 200 caracteres.',
  })
  readonly promocionesEntradilla?: string | null;

  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(80, {
    message: 'El título de reservas admite hasta 80 caracteres.',
  })
  readonly reservasTitulo?: string | null;

  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(200, {
    message: 'La entradilla de reservas admite hasta 200 caracteres.',
  })
  readonly reservasEntradilla?: string | null;

  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(80, {
    message: 'El título de «Pedir» admite hasta 80 caracteres.',
  })
  readonly pedirTitulo?: string | null;

  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(200, {
    message: 'La entradilla de «Pedir» admite hasta 200 caracteres.',
  })
  readonly pedirEntradilla?: string | null;

  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(80, {
    message: 'El título de «Visítanos» admite hasta 80 caracteres.',
  })
  readonly visitanosTitulo?: string | null;

  @Texto()
  @IsOptional()
  @IsString()
  @MaxLength(200, {
    message: 'La entradilla de «Visítanos» admite hasta 200 caracteres.',
  })
  readonly visitanosEntradilla?: string | null;
}

/**
 * Platillos que el administrador elige para la landing, en su orden. Lista vacía = la web los elige
 * sola (los de foto, uno por categoría). Si son más de los que caben, la web los muestra en carrusel.
 */
export const MAX_LANDING = { menu: 12, galeria: 9 } as const;
export class LandingSitioDto {
  @IsArray()
  @ArrayMaxSize(MAX_LANDING.menu, {
    message: `«Platos de la casa» admite hasta ${MAX_LANDING.menu} platillos.`,
  })
  @ArrayUnique({ message: 'Un platillo no puede repetirse.' })
  @IsInt({ each: true, message: 'El platillo no es válido.' })
  @Min(1, { each: true, message: 'El platillo no es válido.' })
  readonly menu!: number[];

  @IsArray()
  @ArrayMaxSize(MAX_LANDING.galeria, {
    message: `La galería de «Nosotros» admite hasta ${MAX_LANDING.galeria} platillos.`,
  })
  @ArrayUnique({ message: 'Un platillo no puede repetirse.' })
  @IsInt({ each: true, message: 'El platillo no es válido.' })
  @Min(1, { each: true, message: 'El platillo no es válido.' })
  readonly galeria!: number[];
}

export class SitioDto {
  @IsArray()
  @ArrayMaxSize(5, { message: 'La portada admite hasta 5 imágenes.' })
  @ValidateNested({ each: true })
  @Type(() => ImagenSitioDto)
  readonly portada!: ImagenSitioDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => ImagenSitioDto)
  readonly login?: ImagenSitioDto | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => ImagenSitioDto)
  readonly registro?: ImagenSitioDto | null;

  /** Color que se ve mientras carga la foto (o si falla). */
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/, {
    message: 'El color debe ser hexadecimal (#RRGGBB).',
  })
  readonly colorRespaldo!: string;

  @IsString()
  @Matches(TELEFONO, {
    message: 'Escribe un teléfono válido (10 dígitos o con lada).',
  })
  readonly telefono!: string;

  @IsOptional()
  @IsString()
  @Matches(TELEFONO, {
    message: 'Escribe un WhatsApp válido (10 dígitos o con lada).',
  })
  readonly whatsapp?: string | null;

  /** Dirección del restaurante en una línea, como se muestra en la web; ausente = se conserva. */
  @Texto()
  @IsOptional()
  @IsString()
  @MinLength(10, { message: 'Escribe la dirección completa.' })
  @MaxLength(200, { message: 'La dirección admite hasta 200 caracteres.' })
  readonly direccion?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => TextosSitioDto)
  readonly textos?: TextosSitioDto | null;

  /** Sin este bloque se conserva la selección guardada (un cliente anterior no la borra). */
  @IsOptional()
  @ValidateNested()
  @Type(() => LandingSitioDto)
  readonly landing?: LandingSitioDto;
}
