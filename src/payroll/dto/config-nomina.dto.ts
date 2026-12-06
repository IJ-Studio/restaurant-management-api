import { IsIn, IsNumber, IsOptional, Max, Min } from 'class-validator';

export const FRECUENCIAS_PAGO = ['semanal', 'quincenal', 'mensual'] as const;
export type FrecuenciaPago = (typeof FRECUENCIAS_PAGO)[number];

/** Cambios a la configuración global de la nómina; basta con mandar lo que cambia. */
export class ActualizarConfigNominaDto {
  @IsOptional()
  @IsIn(FRECUENCIAS_PAGO, { message: 'La frecuencia de pago no es válida.' })
  frecuenciaPago?: FrecuenciaPago;

  @IsOptional()
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'El porcentaje admite hasta dos decimales.' },
  )
  @Min(0, { message: 'El porcentaje no puede ser negativo.' })
  @Max(100, { message: 'El porcentaje no puede pasar de 100.' })
  propinaRetenidaPct?: number;
}
