import { Inject, Injectable, Optional } from '@nestjs/common';
import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { DRIZZLE } from '../database/drizzle/constants';
import type { DrizzleDB } from '../database/drizzle/drizzle.provider';
import { sesionesAuth } from '../database/schema/sesiones-auth.schema';

const AUSENTE = Symbol('ausente');
/** Lo que no está en la BD se recuerda como ausente este tiempo, para no consultarla en cada petición. */
const AUSENTE_MS = 30_000;

/**
 * Sesiones del API. Se guardan en la BD para que un reinicio o un despliegue (Render gratuito
 * duerme a los 15 min) no cierre la sesión de todos; la memoria evita una consulta por petición.
 * Sin BD (pruebas), solo memoria.
 * shortcut: la memoria de una instancia no ve lo que cambie otra; con más de una instancia, bajar
 * AUSENTE_MS o leer siempre la BD.
 */
@Injectable()
export class CacheService {
  private cache = new Map<string, { value: unknown; expiresAt?: number }>();

  constructor(@Optional() @Inject(DRIZZLE) private readonly db?: DrizzleDB) {}

  async set(key: string, value: any, ttlSeconds?: number): Promise<void> {
    const expiresAt = ttlSeconds ? Date.now() + ttlSeconds * 1000 : undefined;
    this.cache.set(key, { value, expiresAt });
    if (!this.db) return;
    const fila = {
      valor: JSON.stringify(value),
      expiraEn: expiresAt ? new Date(expiresAt).toISOString() : null,
    };
    await this.db
      .insert(sesionesAuth)
      .values({ clave: key, ...fila })
      .onConflictDoUpdate({ target: sesionesAuth.clave, set: fila });
    // Limpieza de lo caducado: se escribe solo al iniciar o cerrar sesiones, que son pocas.
    await this.db
      .delete(sesionesAuth)
      .where(lt(sesionesAuth.expiraEn, sql`now()`));
  }

  async get(key: string): Promise<unknown> {
    const item = this.cache.get(key);
    if (item) {
      if (!item.expiresAt || Date.now() <= item.expiresAt)
        return item.value === AUSENTE ? null : item.value;
      this.cache.delete(key);
      if (item.value !== AUSENTE) return null; // caducó; en la BD tiene el mismo plazo
    }
    if (!this.db) return null;
    const [fila] = await this.db
      .select()
      .from(sesionesAuth)
      .where(
        and(
          eq(sesionesAuth.clave, key),
          or(
            isNull(sesionesAuth.expiraEn),
            gt(sesionesAuth.expiraEn, sql`now()`),
          ),
        ),
      );
    if (!fila) {
      this.cache.set(key, {
        value: AUSENTE,
        expiresAt: Date.now() + AUSENTE_MS,
      });
      return null;
    }
    const value = JSON.parse(fila.valor) as unknown;
    this.cache.set(key, {
      value,
      expiresAt: fila.expiraEn ? Date.parse(fila.expiraEn) : undefined,
    });
    return value;
  }

  async delete(key: string): Promise<void> {
    this.cache.delete(key);
    if (this.db)
      await this.db.delete(sesionesAuth).where(eq(sesionesAuth.clave, key));
  }

  async validate(key: string, value: any): Promise<boolean> {
    const stored = await this.get(key);
    return stored === value;
  }
}
