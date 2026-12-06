import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';

import { DRIZZLE } from '../database/drizzle/constants';
import type { DrizzleDB } from '../database/drizzle/drizzle.provider';
import { facturas, users } from '../database/schema/public.schema';
import { solicitudesFactura } from '../database/schema/solicitudes-factura.schema';
import { ROLES } from '../common/constants/roles';

export const POR_PAGINA = 50;

/** Listado de facturas para el administrador, paginado en el servidor. */
@Injectable()
export class FacturasAdminService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async listar(filtro: {
    pagina: number;
    estatus?: string;
    busqueda?: string;
    /** Días locales de México (`AAAA-MM-DD`), ambos incluidos. */
    desde?: string;
    hasta?: string;
  }) {
    const condiciones: SQL[] = [];
    const diaLocal = sql`(${facturas.fechaEmision} AT TIME ZONE 'America/Mexico_City')::date`;
    if (filtro.desde) condiciones.push(sql`${diaLocal} >= ${filtro.desde}::date`);
    if (filtro.hasta) condiciones.push(sql`${diaLocal} <= ${filtro.hasta}::date`);
    if (filtro.estatus) condiciones.push(eq(facturas.estatus, filtro.estatus));
    const q = filtro.busqueda?.trim();
    if (q) {
      // Los comodines que escriba la persona (\ % _) se buscan literales.
      const patron = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
      condiciones.push(
        or(
          ilike(facturas.rfcReceptor, patron),
          ilike(facturas.razonSocial, patron),
          ilike(facturas.folio, patron),
        ) as SQL,
      );
    }
    const filas = await this.db
      .select({
        id: facturas.id,
        ordenId: facturas.ordenId,
        serie: facturas.serie,
        folio: facturas.folio,
        folioFiscal: facturas.folioFiscal,
        rfcReceptor: facturas.rfcReceptor,
        razonSocial: facturas.razonSocial,
        usoCfdi: facturas.usoCfdi,
        subtotal: facturas.subtotal,
        iva: facturas.iva,
        total: facturas.total,
        estatus: facturas.estatus,
        fechaEmision: facturas.fechaEmision,
        fechaCancelacion: facturas.fechaCancelacion,
        // A dónde mandarla: el correo que dio al pedirla en caja o, si la pidió en línea, el de su cuenta.
        correo: sql<string | null>`coalesce(
          (select nullif(${solicitudesFactura.datos}->>'email', '') from ${solicitudesFactura} where ${solicitudesFactura.ordenId} = ${facturas.ordenId}),
          (select ${users.email} from ${users} where ${users.id} = ${facturas.userId} and ${users.roleId} = ${ROLES.CLIENTE})
        )`,
      })
      .from(facturas)
      .where(condiciones.length ? and(...condiciones) : undefined)
      .orderBy(desc(facturas.fechaEmision))
      .limit(POR_PAGINA + 1)
      .offset((filtro.pagina - 1) * POR_PAGINA);
    return {
      facturas: filas.slice(0, POR_PAGINA),
      pagina: filtro.pagina,
      haySiguiente: filas.length > POR_PAGINA,
    };
  }
}
