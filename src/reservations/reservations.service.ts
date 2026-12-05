import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  Inject,
} from '@nestjs/common';
import { DRIZZLE } from '../../src/database/drizzle/constants';
import type { DrizzleDB } from '../../src/database/drizzle/drizzle.provider';
import {
  reservaciones,
  mesas,
  areasSalon,
  restaurante,
} from '../../src/database/schema/public.schema';
import {
  eq,
  and,
  gte,
  gt,
  lte,
  lt,
  ne,
  notInArray,
  sql,
  desc,
  asc,
  ilike,
  getTableColumns,
  type SQL,
} from 'drizzle-orm';
import { diasEntre, ReglasService } from '../reglas/reglas.service';
import {
  aMinutos,
  horarioDelDia,
  instanteLocal,
  momentoLocal,
} from '../reglas/horario';
import { CreateReservationDto } from './dto/create-reservation.dto';
import { UpdateReservationDto } from './dto/update-reservation.dto';
import {
  CancelMyReservationDto,
  UpdateMyReservationDto,
} from './dto/my-reservation.dto';

/** Una reserva en estos estados ya no ocupa la mesa y ya no se puede modificar (G-02). */
const ESTATUS_QUE_LIBERAN = ['cancelada', 'completada', 'no_show'];

/** Cambios de estatus permitidos (G-02); quedarse en el mismo estatus no es un cambio. */
const TRANSICIONES: Record<string, string[]> = {
  pendiente: ['confirmada', 'cancelada', 'no_show'],
  confirmada: ['completada', 'no_show', 'cancelada'],
};

/** Cómo se nombra cada estatus en los mensajes. */
const ETIQUETA_ESTATUS: Record<string, string> = {
  pendiente: 'pendiente',
  confirmada: 'confirmada',
  cancelada: 'cancelada',
  completada: 'completada',
  no_show: 'no llegó',
};

/** El cliente edita o cancela su reserva hasta 2 horas antes. */
export const ANTICIPACION_CAMBIOS_CLIENTE_MIN = 120;
export const MENSAJE_FUERA_DE_PLAZO =
  'Las reservaciones se cambian o cancelan con al menos 2 horas de anticipación. Llama al restaurante.';

const limiteDeCambios = (fechaHora: string | Date) =>
  new Date(
    new Date(fechaHora).getTime() - ANTICIPACION_CAMBIOS_CLIENTE_MIN * 60_000,
  );

/** Lo que el cliente ve de su reserva: sin notas internas ni datos del modelo de ausencias. */
function vistaCliente(
  r: typeof reservaciones.$inferSelect,
  mesaNumero: string | null,
  ahora = new Date(),
) {
  const limite = limiteDeCambios(r.fechaHora);
  return {
    id: r.id,
    fechaHora: r.fechaHora,
    numComensales: r.numComensales,
    estatus: r.estatus,
    ocasion: r.ocasion,
    peticionesEspeciales: r.peticionesEspeciales,
    motivoCancelacion: r.motivoCancelacion,
    mesaNumero,
    limiteCambios: limite.toISOString(),
    modificable:
      !ESTATUS_QUE_LIBERAN.includes(r.estatus ?? '') && ahora <= limite,
  };
}

/** Ventana del doble envío (G-09): el mismo teléfono a la misma hora dentro de este plazo es repetido. */
const DOBLE_ENVIO_SEG = 10;

/** «2026-11-15T14:30» sin zona: hora del restaurante, no la del servidor (UTC en Render). */
const SIN_ZONA = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(:\d{2}(\.\d+)?)?$/;

export interface HorasDelDia {
  fecha: string;
  /** Si el día entero no se puede elegir: «Cerrado», «Ya pasó» o «Fuera de plazo». */
  motivo: string | null;
  horas: { hora: string; disponible: boolean; motivo: string | null }[];
}

export interface MesaConEstado {
  id: number;
  numero: string;
  capacidad: number;
  areaId: number | null;
  areaNombre: string | null;
  posicionX: number | null;
  posicionY: number | null;
  forma: string | null;
  estado: 'disponible' | 'ocupada' | 'sin-lugar';
  /** Por qué no se puede elegir, para mostrarlo junto a la mesa. */
  motivo: string | null;
}

@Injectable()
export class ReservationsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly reglas: ReglasService,
  ) {}

  async getRestaurantConfig() {
    const config = await this.db.select().from(restaurante).limit(1);
    if (!config.length)
      throw new BadRequestException('Configuración no encontrada');

    // Columnas que la tabla puede no tener todavía en el esquema de Drizzle.
    const c = config[0] as typeof restaurante.$inferSelect & {
      duracionReservaDefault?: number | null;
      diasConfirmacion?: number | null;
    };

    return {
      ...c,
      duracionReservaDefault: c.duracionReservaDefault || 90,
      diasConfirmacion: c.diasConfirmacion || 3,
    };
  }

  /**
   * Estado de cada mesa activa para una reserva de `numComensales` que empieza en `fecha` y dura
   * `duracionMin`: libre, reservada (solape real con la duración de cada reserva, también las que
   * empezaron antes y siguen en curso) o sin lugar. La usan el plano, la disponibilidad y la
   * creación, para que lo que se ofrece sea lo mismo que se acepta.
   */
  async estadoMesas(
    fecha: Date,
    duracionMin: number,
    numComensales: number,
    db: Pick<DrizzleDB, 'select'> = this.db,
    /** La reserva que se está editando no se cruza consigo misma. */
    excluirId?: string,
  ): Promise<MesaConEstado[]> {
    if (!fecha || isNaN(fecha.getTime())) {
      throw new BadRequestException(
        'Fecha inválida para consultar disponibilidad de mesas.',
      );
    }

    const allTables = await db
      .select({
        id: mesas.id,
        numero: mesas.numero,
        capacidad: mesas.capacidad,
        areaId: mesas.areaId,
        areaNombre: areasSalon.nombre,
        posicionX: mesas.posicionX,
        posicionY: mesas.posicionY,
        forma: mesas.forma,
      })
      .from(mesas)
      .leftJoin(areasSalon, eq(mesas.areaId, areasSalon.id))
      .where(eq(mesas.activa, true))
      .orderBy(asc(mesas.numero));

    const inicio = fecha.toISOString();
    const fin = new Date(fecha.getTime() + duracionMin * 60000).toISOString();
    // Se cruzan si la otra empieza antes de que acabe esta y acaba después de que esta empiece.
    const ocupadas = await db
      .select({ mesaId: reservaciones.mesaId })
      .from(reservaciones)
      .where(
        and(
          lt(reservaciones.fechaHora, fin),
          gt(
            sql`${reservaciones.fechaHora} + make_interval(mins => coalesce(${reservaciones.duracionMin}, ${duracionMin}))`,
            inicio,
          ),
          notInArray(reservaciones.estatus, ESTATUS_QUE_LIBERAN),
          excluirId ? ne(reservaciones.id, excluirId) : undefined,
        ),
      );
    const ocupadasIds = new Set(ocupadas.map((r) => r.mesaId));

    return allTables.map((t) => {
      if (t.capacidad < numComensales)
        return {
          ...t,
          estado: 'sin-lugar' as const,
          motivo: `Para ${t.capacidad} ${t.capacidad === 1 ? 'persona' : 'personas'}`,
        };
      if (ocupadasIds.has(t.id))
        return {
          ...t,
          estado: 'ocupada' as const,
          motivo: 'Reservada a esa hora',
        };
      return { ...t, estado: 'disponible' as const, motivo: null };
    });
  }

  /**
   * Horas del día para reservar (cada `intervaloMin`), todas visibles: las que no se pueden elegir
   * traen su motivo (DV-06, DV-07, DV-13). Misma regla de solape que `estadoMesas`, calculada en
   * memoria con dos consultas para no hacer un viaje a la base por hora.
   */
  async horasDelDia(
    fecha: string,
    numComensales: number,
    ahora = new Date(),
    /** La reserva que se está editando no se cruza consigo misma. */
    excluirId?: string,
  ): Promise<HorasDelDia> {
    const reglas = await this.reglas.obtener(ahora);
    const zona = reglas.zonaHoraria;
    const { anticipacionMin, margenCierreMin, intervaloMin, diasMaxAdelanto } =
      reglas.reservas;
    const duracionMin = reglas.reservas.duracionMin;
    const mediodia = instanteLocal(fecha, '12:00', zona);
    if (isNaN(mediodia.getTime()))
      throw new BadRequestException('Esa fecha no existe.');
    const momento = momentoLocal(mediodia, zona);
    if (momento.fecha !== fecha)
      throw new BadRequestException('Esa fecha no existe.');

    const hoy = momentoLocal(ahora, zona).fecha;
    const adelanto = diasEntre(hoy, fecha);
    const dia = horarioDelDia(momento, reglas.horario, reglas.diasEspeciales);
    const motivoDia =
      adelanto < 0
        ? 'Ya pasó'
        : adelanto > diasMaxAdelanto
          ? 'Fuera de plazo'
          : !dia
            ? 'Cerrado'
            : null;
    if (!dia || motivoDia) return { fecha, motivo: motivoDia, horas: [] };

    const primera = aMinutos(dia.apertura);
    const ultima = aMinutos(dia.cierre) - margenCierreMin;
    const inicios: { hora: string; instante: Date }[] = [];
    for (let m = primera; m <= ultima; m += intervaloMin) {
      const hora = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      inicios.push({ hora, instante: instanteLocal(fecha, hora, zona) });
    }
    if (inicios.length === 0) return { fecha, motivo: 'Cerrado', horas: [] };

    const aptas = (
      await this.db
        .select({ id: mesas.id, capacidad: mesas.capacidad })
        .from(mesas)
        .where(eq(mesas.activa, true))
    ).filter((t) => t.capacidad >= numComensales);
    const desde = inicios[0].instante;
    const hasta = new Date(
      inicios[inicios.length - 1].instante.getTime() + duracionMin * 60_000,
    );
    const reservas = (
      await this.db
        .select({
          mesaId: reservaciones.mesaId,
          fechaHora: reservaciones.fechaHora,
          duracionMin: reservaciones.duracionMin,
        })
        .from(reservaciones)
        .where(
          and(
            lt(reservaciones.fechaHora, hasta.toISOString()),
            // Una reserva dura como mucho 240 min (AvailabilityQueryDto): basta con mirar desde antes.
            gt(
              reservaciones.fechaHora,
              new Date(desde.getTime() - 240 * 60_000).toISOString(),
            ),
            notInArray(reservaciones.estatus, ESTATUS_QUE_LIBERAN),
            excluirId ? ne(reservaciones.id, excluirId) : undefined,
          ),
        )
    ).map((r) => {
      const inicio = new Date(r.fechaHora).getTime();
      return {
        mesaId: r.mesaId,
        inicio,
        fin: inicio + (r.duracionMin ?? duracionMin) * 60_000,
      };
    });

    const horas = inicios.map(({ hora, instante }) => {
      const t = instante.getTime();
      if (t - ahora.getTime() < anticipacionMin * 60_000)
        return {
          hora,
          disponible: false,
          motivo: `Con menos de ${anticipacionMin % 60 === 0 ? `${anticipacionMin / 60} h` : `${anticipacionMin} min`}`,
        };
      const fin = t + duracionMin * 60_000;
      const libre = aptas.some(
        (m) =>
          !reservas.some(
            (r) => r.mesaId === m.id && r.inicio < fin && r.fin > t,
          ),
      );
      return libre
        ? { hora, disponible: true, motivo: null }
        : { hora, disponible: false, motivo: 'Sin disponibilidad' };
    });
    return { fecha, motivo: null, horas };
  }

  async getAvailableTables(
    fecha: Date,
    duracionMin: number,
    numComensales: number,
  ) {
    const todas = await this.estadoMesas(fecha, duracionMin, numComensales);
    return {
      available: todas.filter((t) => t.estado === 'disponible'),
      occupied: todas.filter((t) => t.estado === 'ocupada'),
    };
  }

  /** Instante de `fechaHora`: con zona se respeta; sin zona es la hora del restaurante y debe existir. */
  private async instante(fechaHora: string): Promise<Date> {
    const local = SIN_ZONA.exec(fechaHora);
    if (!local) return new Date(fechaHora);
    // Date.UTC desborda «02-30» o «99:99» a otra fecha válida: se exige que exista tal cual.
    const dia = new Date(`${local[1]}T${local[2]}:00Z`);
    if (
      isNaN(dia.getTime()) ||
      dia.toISOString().slice(0, 16) !== `${local[1]}T${local[2]}`
    ) {
      throw new BadRequestException('Esa fecha u hora no existe.');
    }
    const config = await this.getRestaurantConfig();
    return instanteLocal(
      local[1],
      local[2],
      config.zonaHoraria || 'America/Mexico_City',
    );
  }

  async createReservation(dto: CreateReservationDto, userId?: number) {
    const fecha = await this.instante(dto.fechaHora);

    // Horario, antelación, comensales y días especiales, en la hora local del restaurante (Fase 3).
    await this.reglas.validarReserva(fecha, dto.numComensales);

    const config = await this.getRestaurantConfig();
    const duracionMin = config.duracionReservaDefault;
    const diasConfirmacion = config.diasConfirmacion;
    const diffDays = (fecha.getTime() - Date.now()) / (1000 * 60 * 60 * 24);
    const requiereConfirmacion = diffDays <= diasConfirmacion;

    const newReservation = await this.db.transaction(async (tx) => {
      await this.bloquear(tx);
      // G-09: el mismo envío repetido (doble clic, reintento de red) no crea otra fila.
      const [repetida] = await tx
        .select({ id: reservaciones.id })
        .from(reservaciones)
        .where(
          and(
            eq(reservaciones.clienteTelefono, dto.clienteTelefono),
            eq(reservaciones.fechaHora, fecha.toISOString()),
            notInArray(reservaciones.estatus, ESTATUS_QUE_LIBERAN),
            gt(
              reservaciones.creadoEn,
              sql`now() - make_interval(secs => ${DOBLE_ENVIO_SEG})`,
            ),
          ),
        )
        .limit(1);
      if (repetida) {
        throw new ConflictException(
          'Esta reserva ya se registró hace un momento. Revisa tu correo antes de intentarlo de nuevo.',
        );
      }
      const todas = await this.estadoMesas(
        fecha,
        duracionMin,
        dto.numComensales,
        tx,
      );
      const mesaId = dto.mesaId
        ? this.mesaElegida(todas, dto.mesaId, dto.numComensales)
        : this.mesaAsignada(todas, dto.numComensales);

      const [creada] = await tx
        .insert(reservaciones)
        .values({
          userId,
          clienteNombre: dto.clienteNombre,
          clienteTelefono: dto.clienteTelefono,
          clienteEmail: dto.clienteEmail,
          fechaHora: fecha.toISOString(),
          duracionMin,
          numComensales: dto.numComensales,
          mesaId,
          peticionesEspeciales: dto.peticionesEspeciales || null,
          ocasion: dto.ocasion || null,
          canal: dto.canal || 'web',
          estatus: requiereConfirmacion ? 'pendiente' : 'confirmada',
        })
        .returning();
      return creada;
    });

    return {
      ...newReservation,
      requiereConfirmacion,
      mensaje: requiereConfirmacion
        ? `Reserva creada. Confirma en ${diasConfirmacion} días.`
        : 'Reserva confirmada.',
    };
  }

  /** Una escritura de reservas a la vez: comprobar y escribir sin que otra se cuele en medio. */
  private async bloquear(tx: Pick<DrizzleDB, 'execute'>) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('reservaciones'))`,
    );
  }

  private mesaElegida(
    todas: MesaConEstado[],
    mesaId: number,
    numComensales: number,
  ): number {
    const mesa = todas.find((t) => t.id === mesaId);
    if (!mesa) throw new BadRequestException('Esa mesa no existe.');
    if (mesa.estado === 'sin-lugar')
      throw new BadRequestException(
        `Esa mesa es para ${mesa.capacidad} personas; elige una para ${numComensales} o más.`,
      );
    if (mesa.estado === 'ocupada')
      throw new ConflictException(
        'Esa mesa ya está reservada a esa hora. Elige otra mesa u otra hora.',
      );
    return mesa.id;
  }

  /** Sin mesa elegida: la libre más pequeña en la que caben (no gasta una mesa grande en dos personas). */
  private mesaAsignada(todas: MesaConEstado[], numComensales: number): number {
    const libre = todas
      .filter((t) => t.estado === 'disponible')
      .sort((x, y) => x.capacidad - y.capacidad)[0];
    if (!libre)
      throw new ConflictException(
        `No quedan mesas libres para ${numComensales} personas a esa hora. Prueba otra hora.`,
      );
    return libre.id;
  }

  async findAll(filters: {
    fechaDesde?: string;
    fechaHasta?: string;
    estatus?: string;
    clienteNombre?: string;
  }) {
    // Las condiciones se combinan con AND: encadenar `.where()` dejaba solo la última.
    const conditions: SQL[] = [];
    const from = filters.fechaDesde ? new Date(filters.fechaDesde) : null;
    if (from && !isNaN(from.getTime())) {
      conditions.push(gte(reservaciones.fechaHora, from.toISOString()));
    }
    const to = filters.fechaHasta ? new Date(filters.fechaHasta) : null;
    if (to && !isNaN(to.getTime())) {
      conditions.push(lte(reservaciones.fechaHora, to.toISOString()));
    }
    if (filters.estatus) {
      conditions.push(eq(reservaciones.estatus, filters.estatus));
    }
    if (filters.clienteNombre) {
      // `%` y `_` del texto se buscan tal cual, no como comodines.
      const nombre = filters.clienteNombre.replace(/[\\%_]/g, '\\$&');
      conditions.push(ilike(reservaciones.clienteNombre, `%${nombre}%`));
    }
    // mesaNumero («A03»): la web lo muestra y sin él decía «sin mesa» en todas (X-08).
    return await this.db
      .select({ ...getTableColumns(reservaciones), mesaNumero: mesas.numero })
      .from(reservaciones)
      .leftJoin(mesas, eq(reservaciones.mesaId, mesas.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(reservaciones.fechaHora));
  }

  async findOne(id: string) {
    const res = await this.db
      .select()
      .from(reservaciones)
      .where(eq(reservaciones.id, id))
      .limit(1);
    if (!res.length) throw new NotFoundException('Reserva no encontrada');
    return res[0];
  }

  async update(id: string, dto: UpdateReservationDto, autorId?: number) {
    const actual = await this.findOne(id);
    const estatusActual = actual.estatus ?? 'confirmada';
    // G-02: cancelada, completada y no_show son finales; tampoco se reescribe el motivo de una cancelada.
    if (ESTATUS_QUE_LIBERAN.includes(estatusActual)) {
      throw new ConflictException('Esa reserva ya no se puede modificar.');
    }
    const cambiaEstatus =
      dto.estatus !== undefined && dto.estatus !== estatusActual;
    if (cambiaEstatus && !TRANSICIONES[estatusActual]?.includes(dto.estatus!)) {
      throw new ConflictException(
        `Una reserva ${ETIQUETA_ESTATUS[estatusActual]} no puede pasar a «${ETIQUETA_ESTATUS[dto.estatus!]}».`,
      );
    }
    const cancela = cambiaEstatus && dto.estatus === 'cancelada';
    if (cancela && !dto.motivoCancelacion) {
      throw new BadRequestException('Escribe el motivo de la cancelación.');
    }

    const fecha = dto.fechaHora
      ? await this.instante(dto.fechaHora)
      : new Date(actual.fechaHora);
    const personas = dto.numComensales ?? actual.numComensales;
    if (
      cambiaEstatus &&
      dto.estatus === 'no_show' &&
      fecha.getTime() > Date.now()
    ) {
      throw new BadRequestException(
        'Solo se marca «no llegó» cuando ya pasó la hora de la reserva.',
      );
    }
    // G-01: mover la fecha revalida horario, antelación, plazo y días especiales como al crear.
    if (dto.fechaHora !== undefined) {
      await this.reglas.validarReserva(fecha, personas);
    }
    const cambiaLugar =
      dto.fechaHora !== undefined ||
      dto.mesaId !== undefined ||
      dto.numComensales !== undefined;

    // G-03: con el mismo bloqueo que la creación, para que dos ediciones no tomen la misma mesa.
    return this.db.transaction(async (tx) => {
      let mesaId = dto.mesaId ?? actual.mesaId;
      if (cambiaLugar) {
        await this.bloquear(tx);
        if (mesaId != null) {
          const config = await this.getRestaurantConfig();
          const todas = await this.estadoMesas(
            fecha,
            actual.duracionMin ?? config.duracionReservaDefault,
            personas,
            tx,
            id,
          );
          mesaId = this.mesaElegida(todas, mesaId, personas);
        }
      }
      const [updated] = await tx
        .update(reservaciones)
        .set({
          estatus: dto.estatus,
          notas: dto.notas,
          numComensales: dto.numComensales,
          fechaHora: dto.fechaHora ? fecha.toISOString() : undefined,
          mesaId: dto.mesaId === undefined ? undefined : mesaId,
          recordatorioEnviado: dto.recordatorioEnviado,
          // G-10: el modelo de ausencias aprende de esta columna; antes nunca se marcaba.
          ...(cambiaEstatus && dto.estatus === 'no_show'
            ? { noShow: true }
            : {}),
          ...(cancela
            ? {
                motivoCancelacion: dto.motivoCancelacion,
                canceladoPor: autorId ?? null,
                canceladoEn: new Date().toISOString(),
              }
            : {}),
          actualizadoEn: new Date().toISOString(),
        })
        .where(
          and(
            eq(reservaciones.id, id),
            // Si otra petición la cerró mientras tanto, no se reabre.
            notInArray(reservaciones.estatus, ESTATUS_QUE_LIBERAN),
          ),
        )
        .returning();
      if (!updated)
        throw new ConflictException('Esa reserva ya no se puede modificar.');
      return updated;
    });
  }

  /** Las reservas ligadas a la cuenta (las hechas con la sesión iniciada). */
  async findMine(userId: number) {
    const filas = await this.db
      .select({
        ...getTableColumns(reservaciones),
        mesaNumero: mesas.numero,
      })
      .from(reservaciones)
      .leftJoin(mesas, eq(reservaciones.mesaId, mesas.id))
      .where(eq(reservaciones.userId, userId))
      .orderBy(desc(reservaciones.fechaHora))
      .limit(50);
    return filas.map((f) => vistaCliente(f, f.mesaNumero));
  }

  /** La reserva propia que aún admite cambios. Una ajena responde igual que una inexistente. */
  private async propiaModificable(id: string, userId: number) {
    const [actual] = await this.db
      .select()
      .from(reservaciones)
      .where(and(eq(reservaciones.id, id), eq(reservaciones.userId, userId)))
      .limit(1);
    if (!actual) throw new NotFoundException('Reserva no encontrada');
    if (ESTATUS_QUE_LIBERAN.includes(actual.estatus ?? '')) {
      throw new ConflictException('Esa reserva ya no se puede modificar.');
    }
    if (new Date() > limiteDeCambios(actual.fechaHora)) {
      throw new ConflictException(MENSAJE_FUERA_DE_PLAZO);
    }
    return actual;
  }

  /** Horas para mover una reserva propia: sin contarse a sí misma y con las 2 h de anticipación. */
  async horasParaMiReserva(
    id: string,
    userId: number,
    fecha: string,
    numComensales: number,
  ): Promise<HorasDelDia> {
    await this.propiaModificable(id, userId);
    const ahora = new Date();
    const dia = await this.horasDelDia(fecha, numComensales, ahora, id);
    const { zonaHoraria } = await this.reglas.obtener(ahora);
    return {
      ...dia,
      horas: dia.horas.map((h) =>
        h.disponible &&
        ahora > limiteDeCambios(instanteLocal(fecha, h.hora, zonaHoraria))
          ? { ...h, disponible: false, motivo: 'Con menos de 2 h' }
          : h,
      ),
    };
  }

  async updateMine(id: string, userId: number, dto: UpdateMyReservationDto) {
    const actual = await this.propiaModificable(id, userId);
    const anterior = new Date(actual.fechaHora);
    const fecha = dto.fechaHora ? await this.instante(dto.fechaHora) : anterior;
    const personas = dto.numComensales ?? actual.numComensales;
    const cambiaFecha = fecha.getTime() !== anterior.getTime();
    const cambiaLugar = cambiaFecha || personas !== actual.numComensales;
    if (cambiaLugar) {
      await this.reglas.validarReserva(fecha, personas);
      if (new Date() > limiteDeCambios(fecha)) {
        throw new BadRequestException(
          'Elige una hora con al menos 2 horas de anticipación.',
        );
      }
    }

    return this.db.transaction(async (tx) => {
      let mesaId = actual.mesaId;
      if (cambiaLugar) {
        await this.bloquear(tx);
        const config = await this.getRestaurantConfig();
        const todas = await this.estadoMesas(
          fecha,
          actual.duracionMin ?? config.duracionReservaDefault,
          personas,
          tx,
          id,
        );
        // Conserva su mesa si sigue sirviendo; si no, se le asigna otra.
        const sigueLibre = todas.some(
          (m) => m.id === mesaId && m.estado === 'disponible',
        );
        if (!sigueLibre) mesaId = this.mesaAsignada(todas, personas);
      }
      return this.escribirPropia(tx, id, userId, {
        fechaHora: cambiaFecha ? fecha.toISOString() : undefined,
        numComensales: personas,
        mesaId,
        peticionesEspeciales: dto.peticionesEspeciales,
        ocasion: dto.ocasion,
        ...(cambiaFecha ? { recordatorioEnviado: false } : {}),
      });
    });
  }

  async cancelMine(id: string, userId: number, dto: CancelMyReservationDto) {
    await this.propiaModificable(id, userId);
    return this.escribirPropia(this.db, id, userId, {
      estatus: 'cancelada',
      motivoCancelacion: dto.motivo || 'Cancelada por el cliente',
      canceladoPor: userId,
      canceladoEn: new Date().toISOString(),
    });
  }

  private async escribirPropia(
    db: Pick<DrizzleDB, 'update'>,
    id: string,
    userId: number,
    cambios: Partial<typeof reservaciones.$inferInsert>,
  ) {
    const [updated] = await db
      .update(reservaciones)
      .set({ ...cambios, actualizadoEn: new Date().toISOString() })
      .where(
        and(
          eq(reservaciones.id, id),
          eq(reservaciones.userId, userId),
          // Si el personal la cerró mientras tanto, no se reabre.
          notInArray(reservaciones.estatus, ESTATUS_QUE_LIBERAN),
        ),
      )
      .returning();
    if (!updated)
      throw new ConflictException('Esa reserva ya no se puede modificar.');
    return vistaCliente(updated, null);
  }

  /**
   * Plano de mesas para una hora. `fechaHora` sin zona («2026-11-15T14:30») es la hora del
   * restaurante, no la del servidor (UTC en Render); con zona se respeta. Mismas reglas que al crear.
   */
  async getTableMap(fechaHora?: string, numComensales = 1) {
    const config = await this.getRestaurantConfig();
    const fecha = !fechaHora ? new Date() : await this.instante(fechaHora);
    return this.estadoMesas(
      fecha,
      config.duracionReservaDefault,
      numComensales,
    );
  }
}
