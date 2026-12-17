import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ConsultTicket } from '../../database/entities/consult-ticket.entity';
import { ConsultMessage } from '../../database/entities/consult-message.entity';
import { M1SeatsModule } from '../m1-seats/m1-seats.module';
import { M2RoomsModule } from '../m2-rooms/m2-rooms.module';
import { M3MaintenanceModule } from '../m3-maintenance/m3-maintenance.module';
import { ConsultService } from './consult.service';
import { ConsultController } from './consult.controller';

/**
 * WF-1 咨询模块。
 * 只依赖 M1/M2/M3 导出的 Service 与其公开方法取数，不直接访问其他模块的数据表。
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([ConsultTicket, ConsultMessage]),
    M1SeatsModule,
    M2RoomsModule,
    M3MaintenanceModule,
  ],
  providers: [ConsultService],
  controllers: [ConsultController],
  exports: [ConsultService],
})
export class WfConsultModule {}
