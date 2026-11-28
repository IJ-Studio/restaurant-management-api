import {
  BadRequestException,
  Injectable,
  type ArgumentMetadata,
  type PipeTransform,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';

const NATIVOS = new Set<unknown>([Object, Array, String, Number, Boolean]);

/** Ningún DTO pasa de unos pocos niveles; 10 000 niveles (60 KB) desbordaban class-transformer → 500. */
export const PROFUNDIDAD_MAX = 32;

/** Profundidad del objeto, sin recursión (la recursión es justo lo que se quiere evitar). */
export function excedeProfundidad(valor: unknown, max = PROFUNDIDAD_MAX) {
  const pila: [unknown, number][] = [[valor, 0]];
  while (pila.length) {
    const [v, nivel] = pila.pop()!;
    if (v === null || typeof v !== 'object') continue;
    if (nivel >= max) return true;
    for (const hijo of Object.values(v)) pila.push([hijo, nivel + 1]);
  }
  return false;
}

/**
 * Pipe global: convierte el cuerpo en su DTO para que actúen los decoradores de normalización
 * (`Texto`, `TextoNegocio`, `Correo`). No valida ni quita campos: los clientes que mandan campos
 * de más siguen funcionando igual. La validación sigue en los pipes de cada ruta.
 */
@Injectable()
export class NormalizarPipe implements PipeTransform {
  transform(value: unknown, { type, metatype }: ArgumentMetadata) {
    if (type !== 'body' || !metatype || NATIVOS.has(metatype)) return value;
    if (value === null || typeof value !== 'object') return value;
    if (excedeProfundidad(value)) {
      throw new BadRequestException(
        'La información enviada tiene demasiados niveles anidados.',
      );
    }
    return plainToInstance(metatype, value, {
      exposeUnsetFields: false,
    }) as unknown;
  }
}
