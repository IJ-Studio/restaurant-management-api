import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';

import { DRIZZLE } from '../database/drizzle/constants';
import type { DrizzleDB } from '../database/drizzle/drizzle.provider';
import { ordenes, restaurante, users } from '../database/schema/public.schema';
import type {
  ActualizarConfigNominaDto,
  FrecuenciaPago,
} from './dto/config-nomina.dto';

const centavos = (v: string | number | null | undefined) =>
  Math.round(Number(v ?? 0) * 100);
const pesos = (c: number) => (c / 100).toFixed(2);

/** Órdenes que cuentan para la propina: cobradas y no canceladas. */
const ESTATUS_COBRADOS = ['pagada', 'completada'];

/**
 * Configuración global de la nómina (frecuencia de pago y % de propina retenido) y propinas por
 * empleado: lo cobrado en las órdenes que atendió, menos el % que se queda el restaurante.
 */
@Injectable()
export class PayrollConfigService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  private async fila() {
    const [r] = await this.db
      .select({
        id: restaurante.id,
        frecuenciaPago: restaurante.frecuenciaPago,
        propinaRetenidaPct: restaurante.propinaRetenidaPct,
        zonaHoraria: restaurante.zonaHoraria,
      })
      .from(restaurante)
      .orderBy(restaurante.id)
      .limit(1);
    return r;
  }

  async leer() {
    const r = await this.fila();
    return {
      frecuenciaPago: (r?.frecuenciaPago ?? 'quincenal') as FrecuenciaPago,
      propinaRetenidaPct: Number(r?.propinaRetenidaPct ?? 0),
    };
  }

  async actualizar(dto: ActualizarConfigNominaDto) {
    const r = await this.fila();
    if (r) {
      const cambios: Partial<typeof restaurante.$inferInsert> = {
        actualizadoEn: new Date().toISOString(),
      };
      if (dto.frecuenciaPago) cambios.frecuenciaPago = dto.frecuenciaPago;
      if (dto.propinaRetenidaPct !== undefined)
        cambios.propinaRetenidaPct = dto.propinaRetenidaPct.toFixed(2);
      await this.db
        .update(restaurante)
        .set(cambios)
        .where(eq(restaurante.id, r.id));
    }
    return this.leer();
  }

  /** Propinas por empleado entre dos fechas (AAAA-MM-DD, ambas incluidas, en la zona horaria del restaurante). */
  async propinas(desde: string, hasta: string) {
    const r = await this.fila();
    const zona = r?.zonaHoraria || 'America/Mexico_City';
    const pct = Number(r?.propinaRetenidaPct ?? 0);
    const cierre = sql`(coalesce(${ordenes.tiempoCierre}, ${ordenes.tiempoApertura}) at time zone ${zona})::date`;
    const filas = await this.db
      .select({
        userId: ordenes.atendidoPor,
        nombre: sql<string>`coalesce(trim(${users.name} || ' ' || ${users.lastname}), 'Sin nombre')`,
        ordenes: sql<number>`count(*)::int`,
        propinas: sql<string>`coalesce(sum(${ordenes.propina}), 0)`,
      })
      .from(ordenes)
      .leftJoin(users, eq(users.id, ordenes.atendidoPor))
      .where(
        and(
          inArray(ordenes.estatus, ESTATUS_COBRADOS),
          isNotNull(ordenes.atendidoPor),
          sql`${cierre} between ${desde}::date and ${hasta}::date`,
        ),
      )
      .groupBy(ordenes.atendidoPor, users.name, users.lastname)
      .orderBy(users.name);

    const empleados = filas.map((f) => {
      const total = centavos(f.propinas);
      const retenida = Math.round((total * pct) / 100);
      return {
        userId: f.userId as number,
        nombre: f.nombre,
        ordenes: f.ordenes,
        propinas: pesos(total),
        retenida: pesos(retenida),
        neta: pesos(total - retenida),
      };
    });
    const suma = (k: 'propinas' | 'retenida' | 'neta') =>
      pesos(empleados.reduce((a, e) => a + centavos(e[k]), 0));
    return {
      desde,
      hasta,
      propinaRetenidaPct: pct,
      empleados,
      totales: {
        ordenes: empleados.reduce((a, e) => a + e.ordenes, 0),
        propinas: suma('propinas'),
        retenida: suma('retenida'),
        neta: suma('neta'),
      },
    };
  }
}
