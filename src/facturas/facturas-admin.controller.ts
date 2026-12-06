import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';

import { isEmail } from 'class-validator';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ROLES } from '../common/constants/roles';
import { PagosService } from '../pagos/pagos.service';
import { FacturasAdminService } from './facturas-admin.service';

const ESTATUS = ['vigente', 'cancelada'];

/** `GET /facturas`: listado del administrador (la consulta por orden sigue en PagosController). */
@UseGuards(RolesGuard)
@Roles(ROLES.ADMIN)
@Controller('facturas')
export class FacturasAdminController {
  constructor(
    private readonly servicio: FacturasAdminService,
    private readonly pagos: PagosService,
  ) {}

  /** `POST /facturas/:id/cancelar` con `{ motivo: '02' | '03' }` (catálogo del SAT). */
  @Post(':id/cancelar')
  cancelar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body('motivo') motivo: unknown,
  ) {
    if (motivo !== '02' && motivo !== '03')
      throw new BadRequestException(
        'Elige el motivo: 02 (con errores, se vuelve a emitir) o 03 (la operación no se realizó).',
      );
    return this.pagos.cancelarFactura(id, motivo);
  }

  /** `GET /facturas/:id/archivo?tipo=pdf|xml`: el archivo timbrado, directo de Facturapi. No es `/descargar`: esa ruta es la del cliente (por orden) y se registra antes. */
  @Get(':id/archivo')
  async descargar(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('tipo') tipo: unknown,
    @Res() res: Response,
  ) {
    const formato = tipo === 'xml' ? 'xml' : 'pdf';
    const archivo = await this.pagos.descargarFacturaAdmin(id, formato);
    res.setHeader(
      'Content-Type',
      formato === 'pdf' ? 'application/pdf' : 'application/xml',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename=factura-${id}.${formato}`,
    );
    res.send(archivo);
  }

  /** `POST /facturas/:id/enviar` con `{ email }`: Facturapi la manda con el PDF y el XML. */
  @Post(':id/enviar')
  enviar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body('email') email: unknown,
  ) {
    if (typeof email !== 'string' || !isEmail(email.trim()))
      throw new BadRequestException('Escribe un correo válido.');
    return this.pagos.enviarFacturaPorCorreo(id, email.trim().toLowerCase());
  }

  @Get()
  listar(
    @Query('pagina', new DefaultValuePipe(1), ParseIntPipe) pagina: number,
    @Query('estatus') estatus?: string,
    @Query('q') busqueda?: string,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
  ) {
    if (pagina < 1) throw new BadRequestException('Página no válida.');
    // `?estatus=a&estatus=b` llega como arreglo: solo se acepta un texto.
    if (
      estatus !== undefined &&
      (typeof estatus !== 'string' || !ESTATUS.includes(estatus))
    )
      throw new BadRequestException('Estatus no válido.');
    if (
      busqueda !== undefined &&
      (typeof busqueda !== 'string' || busqueda.length > 100)
    )
      throw new BadRequestException('Búsqueda no válida.');
    // Día local de México, `AAAA-MM-DD`: la web pide «solo hoy» por defecto.
    for (const dia of [desde, hasta])
      if (dia !== undefined && !diaValido(dia))
        throw new BadRequestException('Fecha no válida (AAAA-MM-DD).');
    return this.servicio.listar({ pagina, estatus, busqueda, desde, hasta });
  }
}

/** `AAAA-MM-DD` que existe en el calendario (rechaza 2026-02-31). */
function diaValido(dia: unknown): boolean {
  if (typeof dia !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dia)) return false;
  const fecha = new Date(`${dia}T00:00:00Z`);
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().startsWith(dia);
}
