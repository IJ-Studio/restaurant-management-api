import { Module } from '@nestjs/common';
import { PayrollController } from './payroll.controller';
import { PayrollService } from './payroll.service';
import { PayrollMovimientosController } from './payroll-movimientos.controller';
import { PayrollMovimientosService } from './payroll-movimientos.service';
import { PayrollConfigController } from './payroll-config.controller';
import { PayrollConfigService } from './payroll-config.service';

@Module({
  // Las rutas fijas (movimientos, configuracion, propinas) primero: no deben caer en las de :id.
  controllers: [
    PayrollMovimientosController,
    PayrollConfigController,
    PayrollController,
  ],
  providers: [PayrollService, PayrollMovimientosService, PayrollConfigService],
  exports: [PayrollService],
})
export class PayrollModule {}
