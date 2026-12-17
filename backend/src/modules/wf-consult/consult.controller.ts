import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, Max, Min } from 'class-validator';

import { ConsultService } from './consult.service';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser, JwtUser } from '../../common/decorators/current-user.decorator';

class AskDto {
  @IsString() @IsNotEmpty() content: string;
  @IsOptional() @Type(() => Number) @IsInt() ticketId?: number;
}

class ReplyDto {
  @IsString() @IsNotEmpty() content: string;
}

class CloseDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5) rating?: number;
  @IsOptional() @IsString() comment?: string;
}

class BookActionDto {
  @Type(() => Number) @IsInt() seatId: number;
  @IsString() date: string;
  @Type(() => Number) @IsInt() startHour: number;
  @Type(() => Number) @IsInt() endHour: number;
  @IsOptional() @IsBoolean() confirmed?: boolean;
}

class CancelActionDto {
  @Type(() => Number) @IsInt() reservationId: number;
  @IsOptional() @IsBoolean() confirmed?: boolean;
}

/**
 * WF-1 咨询路由（全局前缀 api）。
 * 提问/查看/结单：登录即可；回复工单：运营或管理员；代为下单/取消：需 seat.book 权限且显式 confirmed。
 */
@Controller('wf1/consult')
export class ConsultController {
  constructor(private readonly consultService: ConsultService) {}

  /** 发起咨询或继续会话 */
  @Post('messages')
  ask(@Body() dto: AskDto, @CurrentUser() user: JwtUser) {
    return this.consultService.ask(user, dto);
  }

  /** 我的咨询工单 */
  @Get('tickets/mine')
  mine(@CurrentUser() user: JwtUser) {
    return this.consultService.listMine(user.userId);
  }

  /** 待处理队列（运营/管理员）：默认 escalated，status=all 查看全部 */
  @Get('tickets')
  @Permissions('consult.reply')
  queue(@Query('status') status: string | undefined, @CurrentUser() user: JwtUser) {
    return this.consultService.listQueue(user, status);
  }

  /** 工单详情（含消息） */
  @Get('tickets/:id')
  detail(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: JwtUser) {
    return this.consultService.detail(id, user);
  }

  /** 人工回复（运营/管理员） */
  @Post('tickets/:id/reply')
  @Permissions('consult.reply')
  reply(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReplyDto,
    @CurrentUser() user: JwtUser,
  ) {
    return this.consultService.reply(id, user, dto.content);
  }

  /** 结单（本人或运营/管理员），可带评价 */
  @Post('tickets/:id/close')
  close(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CloseDto,
    @CurrentUser() user: JwtUser,
  ) {
    return this.consultService.close(id, user, { rating: dto.rating, comment: dto.comment });
  }

  /** 写操作：代为预约（未传 confirmed 只返回确认摘要） */
  @Post('actions/book')
  @Permissions('seat.book')
  book(@Body() dto: BookActionDto, @CurrentUser() user: JwtUser) {
    return this.consultService.bookSeatAction(user, dto);
  }

  /** 写操作：代为取消（未传 confirmed 只返回确认摘要） */
  @Post('actions/cancel')
  @Permissions('seat.book')
  cancel(@Body() dto: CancelActionDto, @CurrentUser() user: JwtUser) {
    return this.consultService.cancelReservationAction(user, dto);
  }
}
