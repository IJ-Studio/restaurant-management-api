import { BadRequestException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import type { NestExpressApplication } from '@nestjs/platform-express';

import { origenesCors } from './cors';

/** Límite explícito del body JSON (DT-21). El webhook de Stripe usa su propio parser raw. */
export const BODY_LIMIT = '100kb';

/**
 * Saltos de proxy de confianza para que `req.ip` sea la IP del cliente detrás de Render
 * (NH-15). Por defecto 1; se puede sobreescribir con `TRUST_PROXY`.
 */
export function parseTrustProxy(
  raw: string | undefined = process.env.TRUST_PROXY,
): number {
  if (raw === undefined || raw.trim() === '') return 1;

  const hops = Number(raw);
  return Number.isInteger(hops) && hops >= 0 ? hops : 1;
}

/** Configuración de borde HTTP compartida por `main.ts` y las pruebas. */
export function configureHttp(app: NestExpressApplication): void {
  // Fuera de producción Swagger puede servirse por http: sin quitar el upgrade, sus assets no cargarían.
  const isProduction = process.env.NODE_ENV === 'production';
  app.use(
    helmet({
      contentSecurityPolicy: isProduction
        ? undefined
        : { directives: { upgradeInsecureRequests: null } },
    }),
  );
  app.set('trust proxy', parseTrustProxy());
  app.enableCors({ origin: origenesCors() });
}

export const MENSAJE_FORMATO =
  'La información enviada no tiene un formato válido.';

/**
 * Va justo después de `express.json`: Nest convierte el SyntaxError del parser en un 400 con el texto
 * técnico en inglés («Unexpected end of JSON input») antes de llegar al filtro global.
 */
export function erroresDelCuerpo(
  error: unknown,
  _req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const tipo =
    typeof error === 'object' && error !== null && 'type' in error
      ? (error as { type?: unknown }).type
      : undefined;
  next(
    tipo === 'entity.parse.failed' ||
      tipo === 'encoding.unsupported' ||
      tipo === 'charset.unsupported'
      ? new BadRequestException(MENSAJE_FORMATO)
      : error,
  );
}
