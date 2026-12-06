import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

import { TextoNegocio } from '../common/normalizacion/normalizar';

/** Zona (área) del salón. En el alta el servicio exige el nombre. */
export class AreaDto {
  @TextoNegocio({ obligatorio: true })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  readonly nombre?: string;

  @TextoNegocio()
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(300)
  readonly descripcion?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  readonly piso?: number;

  @IsOptional()
  @IsBoolean()
  readonly activa?: boolean;
}
