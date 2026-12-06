import { Inject, Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { DRIZZLE } from '../database/drizzle/constants';
import type { DrizzleDB } from '../database/drizzle/drizzle.provider';
import { apartadosFijados } from '../database/schema/apartados-fijados.schema';

export interface ApartadosFijados {
  claves: string[];
}

/** Apartados de la barra lateral fijados por la persona (propios del usuario del token). */
@Injectable()
export class ApartadosFijadosService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async obtener(userId: number): Promise<ApartadosFijados> {
    const filas = await this.db
      .select({ clave: apartadosFijados.clave })
      .from(apartadosFijados)
      .where(eq(apartadosFijados.userId, userId))
      .orderBy(asc(apartadosFijados.orden));
    return { claves: filas.map((f) => f.clave) };
  }

  /** Reemplaza la lista completa; el orden de `claves` es el orden guardado. */
  async reemplazar(
    userId: number,
    claves: string[],
  ): Promise<ApartadosFijados> {
    await this.db.transaction(async (tx) => {
      await tx.delete(apartadosFijados).where(eq(apartadosFijados.userId, userId));
      if (claves.length > 0) {
        await tx
          .insert(apartadosFijados)
          .values(claves.map((clave, orden) => ({ userId, clave, orden })));
      }
    });
    return { claves };
  }
}
