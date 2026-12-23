import { Module } from '@nestjs/common';

import { M1SeatsModule } from '../m1-seats/m1-seats.module';
import { M2RoomsModule } from '../m2-rooms/m2-rooms.module';
import { M3MaintenanceModule } from '../m3-maintenance/m3-maintenance.module';
import { Wf6StatsService } from './wf6-stats.service';
import { Wf6StatsController } from './wf6-stats.controller';

/** WF-6 运营统计：聚合 M1/M2/M3 的公开统计能力 */
@Module({
  imports: [M1SeatsModule, M2RoomsModule, M3MaintenanceModule],
  providers: [Wf6StatsService],
  controllers: [Wf6StatsController],
  exports: [Wf6StatsService],
})
export class Wf6StatsModule {}
