import { Injectable } from '@nestjs/common';

import { ReservationsService } from '../m1-seats/reservations.service';
import { RoomRequestsService } from '../m2-rooms/room-requests.service';
import { WorkOrdersService } from '../m3-maintenance/work-orders.service';
import { SpacesService } from '../../shared/spaces/spaces.service';

/**
 * WF-6 跨模块运营看板。
 * 只做聚合：数据全部来自各工作流导出的公开 Service，不跨模块查表。
 */
@Injectable()
export class Wf6StatsService {
  constructor(
    private readonly reservations: ReservationsService,
    private readonly roomRequests: RoomRequestsService,
    private readonly workOrders: WorkOrdersService,
    private readonly spaces: SpacesService,
  ) {}

  async overview(days = 7) {
    const windowDays = Number.isFinite(days) && days > 0 ? Math.min(Math.trunc(days), 90) : 7;

    const [bySpace, overview, occupancy, pendingRooms, workOrderStats] = await Promise.all([
      this.reservations.stats(),
      this.reservations.statsOverview(windowDays),
      this.spaces.occupancyStats(),
      this.roomRequests.listPending(),
      this.workOrders.stats({}),
    ]);

    return {
      windowDays,
      generatedAt: new Date().toISOString(),
      seats: { bySpace, overview, occupancy },
      rooms: {
        pendingCount: pendingRooms.length,
        pending: pendingRooms.slice(0, 5),
      },
      workOrders: workOrderStats,
    };
  }
}
