import { Controller, Get, Query } from '@nestjs/common';

import { Wf6StatsService } from './wf6-stats.service';
import { Permissions } from '../../common/decorators/permissions.decorator';

/** WF-6 运营看板：跨模块聚合（座位 / 教室 / 工单） */
@Controller('wf6/stats')
export class Wf6StatsController {
  constructor(private readonly statsService: Wf6StatsService) {}

  @Get('overview')
  @Permissions('stats.view')
  overview(@Query('days') days?: string) {
    return this.statsService.overview(days ? Number(days) : 7);
  }
}
