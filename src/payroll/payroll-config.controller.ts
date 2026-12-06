import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';

import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { createStrictValidationPipe } from '../common/config/validation.config';
import { ROLES } from '../common/constants/roles';
import { ActualizarConfigNominaDto } from './dto/config-nomina.dto';
import { PayrollConfigService } from './payroll-config.service';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Configuración global de la nómina y propinas por empleado, solo para el administrador. */
@UseGuards(RolesGuard)
@Roles(ROLES.ADMIN)
@Controller('payroll')
export class PayrollConfigController {
  constructor(private readonly servicio: PayrollConfigService) {}

  @Get('configuracion')
  leer() {
    return this.servicio.leer();
  }

  @Patch('configuracion')
  actualizar(
    @Body(createStrictValidationPipe()) dto: ActualizarConfigNominaDto,
  ) {
    return this.servicio.actualizar(dto);
  }

  @Get('propinas')
  propinas(@Query('desde') desde: string, @Query('hasta') hasta: string) {
    if (!FECHA.test(desde ?? '') || !FECHA.test(hasta ?? ''))
      throw new BadRequestException('Indica «desde» y «hasta» (AAAA-MM-DD).');
    if (desde > hasta)
      throw new BadRequestException('«desde» no puede ser posterior a «hasta».');
    return this.servicio.propinas(desde, hasta);
  }
}
