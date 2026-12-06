import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { eq, isNotNull, sql } from 'drizzle-orm';
import { DRIZZLE } from '../database/drizzle/constants';
import type { DrizzleDB } from '../database/drizzle/drizzle.provider';
import {
  archivarYBorrar,
  type DatosBaja,
} from '../registros-eliminados/archivar';
import {
  empleados,
  puestos,
  departamentos,
  users,
} from '../database/schema/public.schema';
import { CreatePayrollEntryDto } from './dto/create-payroll-entry.dto';
import { UpdatePayrollEntryDto } from './dto/update-payroll-entry.dto';

const selection = {
  id: empleados.id,
  name: empleados.nombre,
  active: empleados.activo,
  puestoId: puestos.id,
  role: puestos.nombre,
  weeklyPay: puestos.salarioBase,
  department: departamentos.nombre,
  userId: empleados.userId,
  email: users.email,
};

function toEntry(row: {
  id: string;
  name: string | null;
  active: boolean | null;
  role: string | null;
  weeklyPay: string | null;
  department: string | null;
  userId: number | null;
  email: string | null;
}) {
  return {
    id: row.id,
    name: row.name ?? '',
    active: row.active ?? true,
    role: row.role ?? '',
    weeklyPay: row.weeklyPay ? Number(row.weeklyPay) : 0,
    department: row.department ?? null,
    // Cuenta de acceso enlazada (si la hay): de ahí sale el correo.
    userId: row.userId ?? null,
    email: row.email ?? null,
  };
}

export const DEPARTAMENTO_PREDETERMINADO = 'GENERAL';

@Injectable()
export class PayrollService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async findAll() {
    const rows = await this.db
      .select(selection)
      .from(empleados)
      .leftJoin(puestos, eq(empleados.puestoId, puestos.id))
      .leftJoin(departamentos, eq(puestos.departamentoId, departamentos.id))
      .leftJoin(users, eq(empleados.userId, users.id))
      .where(isNotNull(empleados.puestoId));

    return rows.map(toEntry);
  }

  async findOne(id: string) {
    const [row] = await this.db
      .select(selection)
      .from(empleados)
      .leftJoin(puestos, eq(empleados.puestoId, puestos.id))
      .leftJoin(departamentos, eq(puestos.departamentoId, departamentos.id))
      .leftJoin(users, eq(empleados.userId, users.id))
      .where(eq(empleados.id, id));

    if (!row) throw new NotFoundException('Empleado no encontrado');
    return toEntry(row);
  }

  async create(dto: CreatePayrollEntryDto) {
    // Los nombres llegan en MAYÚSCULAS (normalización) y quedan filas antiguas en otra caja:
    // se busca sin distinguir mayúsculas para no duplicar el departamento.
    const departmentName =
      dto.department?.trim() || DEPARTAMENTO_PREDETERMINADO;
    const [existingDept] = await this.db
      .select()
      .from(departamentos)
      .where(sql`lower(${departamentos.nombre}) = lower(${departmentName})`);

    const departamentoId = existingDept
      ? existingDept.id
      : (
          await this.db
            .insert(departamentos)
            .values({ nombre: departmentName })
            .returning()
        )[0].id;

    const [puesto] = await this.db
      .insert(puestos)
      .values({
        departamentoId,
        nombre: dto.role,
        salarioBase: String(dto.weeklyPay),
      })
      .returning();

    const [empleado] = await this.db
      .insert(empleados)
      .values({
        puestoId: puesto.id,
        nombre: dto.name,
        activo: dto.active ?? true,
        userId: dto.userId ?? null,
      })
      .returning();

    return this.findOne(empleado.id);
  }

  async update(id: string, dto: UpdatePayrollEntryDto) {
    const [empleado] = await this.db
      .select()
      .from(empleados)
      .where(eq(empleados.id, id));

    if (!empleado) throw new NotFoundException('Empleado no encontrado');

    if (
      dto.name !== undefined ||
      dto.active !== undefined ||
      dto.userId !== undefined
    ) {
      await this.db
        .update(empleados)
        .set({
          ...(dto.name !== undefined && { nombre: dto.name }),
          ...(dto.active !== undefined && { activo: dto.active }),
          ...(dto.userId !== undefined && { userId: dto.userId }),
        })
        .where(eq(empleados.id, id));
    }

    if (
      (dto.role !== undefined || dto.weeklyPay !== undefined) &&
      empleado.puestoId
    ) {
      await this.db
        .update(puestos)
        .set({
          ...(dto.role !== undefined && { nombre: dto.role }),
          ...(dto.weeklyPay !== undefined && {
            salarioBase: String(dto.weeklyPay),
          }),
        })
        .where(eq(puestos.id, empleado.puestoId));
    }

    return this.findOne(id);
  }

  async remove(id: string, baja: DatosBaja = {}): Promise<void> {
    const [empleado] = await this.db
      .select()
      .from(empleados)
      .where(eq(empleados.id, id));

    if (!empleado) throw new NotFoundException('Empleado no encontrado');

    await archivarYBorrar(this.db, 'empleados', id, baja);

    if (empleado.puestoId) {
      const others = await this.db
        .select()
        .from(empleados)
        .where(eq(empleados.puestoId, empleado.puestoId));
      if (others.length === 0) {
        await archivarYBorrar(this.db, 'puestos', empleado.puestoId, baja);
      }
    }
  }
}
