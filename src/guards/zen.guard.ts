import {
  Injectable,
  CanActivate,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { shouldBlockRequest } from '@aikidosec/firewall';

@Injectable()
export class ZenGuard implements CanActivate {
  private readonly logger = new Logger(ZenGuard.name);

  async canActivate(): Promise<boolean> {
    let result: ReturnType<typeof shouldBlockRequest> | undefined;
    try {
      // Si Zen tarda más de 1.5 s se deja pasar la petición (fail-open) para no congelar el API.
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Zen Firewall Timeout')), 1500),
      );
      result = await Promise.race([
        Promise.resolve(shouldBlockRequest()),
        timeoutPromise,
      ]);
    } catch (error: unknown) {
      this.logger.warn(
        `Zen falló y se deja pasar la petición: ${error instanceof Error ? error.name : 'error'}`,
      );
      return true;
    }

    // Fuera del try: antes el catch se tragaba este bloqueo y Zen nunca bloqueaba nada.
    if (result?.block) {
      if (result.type === 'ratelimited') {
        throw new HttpException(
          'Demasiadas peticiones seguidas. Espera un momento.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      if (result.type === 'blocked') {
        throw new HttpException(
          'No tienes permiso para esto.',
          HttpStatus.FORBIDDEN,
        );
      }
    }
    return true;
  }
}
