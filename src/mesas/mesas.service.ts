import { resumenError } from '../common/database/pg-errors';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import { DRIZZLE } from '../database/drizzle/constants';
import type { DrizzleDB } from '../database/drizzle/drizzle.provider';
import {
  areasSalon,
  estatusMesa,
  mesas,
  ordenes,
  reservaciones,
} from '../database/schema/public.schema';
import {
  archivarYBorrar,
  type DatosBaja,
} from '../registros-eliminados/archivar';
import type { AreaDto } from './area.dto';
import type { MesaDto } from './mesa.dto';

/** Reservaciones que todavía van a ocurrir. */
const ESTATUS_RESERVA_ACTIVA = ['pendiente', 'confirmada'];

const definidos = <T extends object>(o: T) =>
  Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined),
  ) as Partial<T>;

const esDuplicado = (e: unknown) => {
  const x = e as { code?: string; cause?: { code?: string } };
  return x?.code === '23505' || x?.cause?.code === '23505';
};

@Injectable()
export class MesasService {
  private readonly logger = new Logger(MesasService.name);

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async findAll() {
    try {
      return await this.db.select().from(mesas);
    } catch (error) {
      this.logger.error(`lista de mesas: ${resumenError(error)}`);
      throw new InternalServerErrorException(
        'Error al consultar las mesas disponibles',
      );
    }
  }

  // ── Administración (Prioridad 1.3) ──────────────────────────────────────────

  /** Todas las mesas (también las inactivas) con su área, si tienen historial y sus reservas activas. */
  async listarAdmin(id?: number) {
    const ahora = new Date().toISOString();
    return await this.db
      .select({
        id: mesas.id,
        numero: mesas.numero,
        nombre: mesas.nombre,
        capacidad: mesas.capacidad,
        forma: mesas.forma,
        areaId: mesas.areaId,
        areaNombre: areasSalon.nombre,
        activa: mesas.activa,
        conHistorial: sql<boolean>`(exists (select 1 from ${ordenes} where ${ordenes.mesaId} = ${mesas.id})
          or exists (select 1 from ${reservaciones} where ${reservaciones.mesaId} = ${mesas.id}))`,
        reservasActivas: sql<number>`(select count(*)::int from ${reservaciones}
          where ${reservaciones.mesaId} = ${mesas.id}
          and ${reservaciones.fechaHora} >= ${ahora}
          and ${inArray(reservaciones.estatus, ESTATUS_RESERVA_ACTIVA)})`,
      })
      .from(mesas)
      .leftJoin(areasSalon, eq(mesas.areaId, areasSalon.id))
      .where(id === undefined ? undefined : eq(mesas.id, id))
      .orderBy(asc(mesas.numero));
  }

  areas() {
    return this.db
      .select({
        id: areasSalon.id,
        nombre: areasSalon.nombre,
        activa: areasSalon.activa,
        descripcion: areasSalon.descripcion,
        piso: areasSalon.piso,
        mesas: sql<number>`(select count(*)::int from ${mesas}
          where ${mesas.areaId} = ${areasSalon.id})`,
      })
      .from(areasSalon)
      .orderBy(asc(areasSalon.nombre));
  }

  async crearArea(dto: AreaDto) {
    if (!dto.nombre)
      throw new BadRequestException('Escribe el nombre de la zona.');
    return this.guardarArea(() =>
      this.db
        .insert(areasSalon)
        .values({ ...definidos(dto), nombre: dto.nombre! })
        .returning(),
    );
  }

  async actualizarArea(id: number, dto: AreaDto) {
    const cambios = definidos(dto);
    if (Object.keys(cambios).length === 0)
      throw new BadRequestException('No hay cambios que guardar.');
    const fila = await this.guardarArea(() =>
      this.db.transaction(async (tx) => {
        const filas = await tx
          .update(areasSalon)
          .set(cambios)
          .where(eq(areasSalon.id, id))
          .returning();
        // Al desactivar, sus mesas quedan «por asignar»; al reactivar no regresan solas.
        if (filas.length > 0 && cambios.activa === false)
          await tx
            .update(mesas)
            .set({ areaId: null })
            .where(eq(mesas.areaId, id));
        return filas;
      }),
    );
    if (!fila) throw new NotFoundException('La zona no existe.');
    return fila;
  }

  /** Una zona con mesas no se borra: se desactiva y sus mesas quedan por asignar (`area_id` nulo). */
  async eliminarArea(id: number, baja: DatosBaja) {
    const area = (await this.areas()).find((a) => a.id === id);
    if (!area) throw new NotFoundException('La zona no existe.');
    if (area.mesas > 0) {
      await this.db.transaction(async (tx) => {
        await tx
          .update(areasSalon)
          .set({ activa: false })
          .where(eq(areasSalon.id, id));
        await tx
          .update(mesas)
          .set({ areaId: null })
          .where(eq(mesas.areaId, id));
      });
      return {
        resultado: 'desactivada' as const,
        message: `La zona tiene ${area.mesas} mesa(s): se desactivó en lugar de borrarla y sus mesas quedaron por asignar.`,
      };
    }
    await archivarYBorrar(this.db, 'areas_salon', id, baja);
    return { resultado: 'eliminada' as const, message: 'Zona eliminada.' };
  }

  private async guardarArea(
    escribir: () => Promise<(typeof areasSalon.$inferSelect)[]>,
  ) {
    try {
      const [fila] = await escribir();
      return fila;
    } catch (error) {
      if (esDuplicado(error))
        throw new ConflictException('Ya hay una zona con ese nombre.');
      throw error;
    }
  }

  async crear(dto: MesaDto) {
    if (!dto.numero || !dto.capacidad)
      throw new BadRequestException(
        'Escribe el número y la capacidad de la mesa.',
      );
    return this.guardar(() =>
      this.db
        .insert(mesas)
        .values({
          ...definidos(dto),
          numero: dto.numero!,
          capacidad: dto.capacidad!,
        })
        .returning(),
    );
  }

  async actualizar(id: number, dto: MesaDto) {
    const cambios = definidos(dto);
    if (Object.keys(cambios).length === 0)
      throw new BadRequestException('No hay cambios que guardar.');
    const fila = await this.guardar(() =>
      this.db.update(mesas).set(cambios).where(eq(mesas.id, id)).returning(),
    );
    if (!fila) throw new NotFoundException('La mesa no existe.');
    return fila;
  }

  /**
   * Baja de una mesa. Si tiene historial (órdenes o reservaciones) o reservas activas no se borra:
   * se desactiva y se conserva todo. Si no, se archiva en `registros_eliminados` y se borra.
   */
  async eliminar(id: number, baja: DatosBaja) {
    const [mesa] = await this.listarAdmin(id);
    if (!mesa) throw new NotFoundException('La mesa no existe.');
    if (mesa.conHistorial || mesa.reservasActivas > 0) {
      await this.db
        .update(mesas)
        .set({ activa: false })
        .where(eq(mesas.id, id));
      return {
        resultado: 'desactivada' as const,
        reservasActivas: mesa.reservasActivas,
        message:
          mesa.reservasActivas > 0
            ? `La mesa tiene ${mesa.reservasActivas} reservación(es) por venir: se desactivó y se conservan.`
            : 'La mesa tiene historial: se desactivó en lugar de borrarla.',
      };
    }
    await this.db.transaction(async (tx) => {
      // El estado de la mesa (una fila por mesa, sin orden) no es historial: se va con ella.
      await tx
        .delete(estatusMesa)
        .where(
          and(eq(estatusMesa.mesaId, id), sql`${estatusMesa.ordenId} is null`),
        );
      await archivarYBorrar(tx, 'mesas', id, baja);
    });
    return {
      resultado: 'eliminada' as const,
      reservasActivas: 0,
      message: 'Mesa eliminada.',
    };
  }

  private async guardar(
    escribir: () => Promise<(typeof mesas.$inferSelect)[]>,
  ) {
    try {
      const [fila] = await escribir();
      return fila;
    } catch (error) {
      if (esDuplicado(error))
        throw new ConflictException('Ya hay una mesa con ese número.');
      throw error;
    }
  }
}
