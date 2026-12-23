# P0 公共层对外契约（Public Contracts）

> 阶段 0 交付物。所有业务工作流（WF-1 ~ WF-6）只能通过本文件列出的接口使用公共层能力。
> 公共层代码位于 `backend/src/shared/*`，由 P0 负责人独占维护；业务模块不得修改该目录。

## 一、调用总则

1. 公共层为 `@Global` 模块（`SharedModule`），业务模块直接注入 Service，不需要重复 import。
2. 业务模块之间**不得**直接注入彼此的 Repository，也不得跨模块查表；跨模块取数走对方导出的 Service。
3. 座位状态的一切写操作只能经 `SeatStateService`，业务模块禁止 `seatRepo.update({... status})`。
4. 业务模块禁止 import 其他业务模块的 `*.service.ts` 内部实现以外的东西（DTO、常量也不允许复用）。
5. 公共层不感知具体业务流程；它只提供身份、主数据、通知、审计、配置五类能力。

## 二、身份与权限

| 能力 | 入口 | 说明 |
|------|------|------|
| 认证守卫 | `JwtAuthGuard`（`APP_GUARD` 全局） | 默认所有接口需登录；`@Public()` 放行 |
| 权限守卫 | `PermissionsGuard`（`APP_GUARD` 全局） | 读取 `@Permissions('code')`，命中任一即放行 |
| 当前用户 | `@CurrentUser() user: JwtUser` | 见下表字段 |
| 放行装饰器 | `@Public()` | 仅登录、注册等接口使用 |

`JwtUser` 字段：

```ts
interface JwtUser {
  userId: number;
  username: string;
  name: string;
  roles: string[];        // 角色 code：admin / room_admin / ops / approver / maintenance / student
  permissions: string[];  // 权限 code：user.manage / seat.search / room.approve ...
  department: string;
}
```

现有权限码：`user.manage`、`role.manage`、`config.manage`、`space.manage`、`seat.manage`、`seat.search`、`seat.book`、`seat.signin`、`room.apply`、`room.approve`、`workorder.report`、`workorder.dispatch`、`consult.reply`、`stats.view`、`audit.view`。

> 新增权限码需 P0 负责人修改 `database/seeds/seed-data.ts` 并在本文档登记；业务负责人不得自行增删权限码。

## 三、空间与座位主数据（`SpacesService`）

| 方法 | 签名 | 用途 |
|------|------|------|
| 列表 | `findAll(params: { keyword?: string; type?: SpaceType; isActive?: string })` | 空间检索 |
| 详情 | `findById(id: number): Promise<Space>` | 不存在抛 `NotFoundException` |
| 按编号 | `findByCode(code: string): Promise<Space \| null>` | 幂等校验 |
| 新建 | `create(data: {...})` | 管理端 |
| 更新 | `update(id: number, data: Partial<Space>)` | 管理端 |
| 删除 | `remove(id: number): Promise<void>` | 管理端 |
| 座位列表 | `listSeats(spaceId: number)` | 座位主数据 |
| 座位详情 | `findSeatById(seatId: number): Promise<Seat>` | 不存在抛 `NotFoundException` |
| 座位新增/更新 | `createSeat` / `updateSeat` | 管理端 |
| 占用概览 | `occupancyStats()` | 统计用 |

座位状态枚举（`Seat.status`）：`available` ｜ `maintenance` ｜ `occupied_by_room`。
写入来源枚举（`Seat.statusSource`）：`M1` ｜ `M2` ｜ `M3` ｜ `SYSTEM` ｜ `null`。

## 四、座位状态写回（`SeatStateService`）

唯一写入口。所有方法内部都会写 `seat_status_logs`（含来源、操作者、原因），供追溯。

| 方法 | 签名 | 调用方 |
|------|------|--------|
| 维修下架 | `setMaintenance(spaceId, workOrderId: number \| null, operatorId: number \| null, reason: string)` | WF-5 |
| 维修恢复 | `restoreAfterMaintenance(spaceId, workOrderId, operatorId, reason)` | WF-5 |
| 教室占用 | `occupyByRoom(spaceId, requestId: number, seatIds: number[], operatorId: number \| null, reason: string)` | WF-4 |
| 教室释放 | `releaseRoom(spaceId, requestId, seatIds: number[], operatorId, reason)` | WF-4 |
| 状态历史 | `history(seatId: number, limit = 50)` | WF-6 / 追溯 |
| 批量维修下架 | `setSeatsMaintenance(spaceId, workOrderId, seatIds, operatorId, reason)` | WF-5 按座位粒度 |
| 单座维修下架 | `setSeatMaintenance(spaceId, workOrderId, seatId, operatorId, reason)` | WF-5 按座位粒度 |
| 批量恢复 | `restoreSeatsAfterMaintenance(spaceId, workOrderId, seatIds, operatorId, reason)` | WF-5 按座位粒度 |
| 单座恢复 | `restoreSeatAfterMaintenance(spaceId, workOrderId, seatId, operatorId, reason)` | WF-5 按座位粒度 |

> 按空间粒度（`setMaintenance` / `restoreAfterMaintenance`）与按座位粒度（上表四个）并存：
> 整室维修用前者，局部座位维修用后者。两者都写 `seat_status_logs`，来源均为 `M3`。

约束：

- 恢复操作必须能区分「因维修下架」与「因教室占用」的座位，不允许无差别置为 `available`。
- 同一空间存在多条维修中工单时，只有最后一条工单验收后才能恢复（由 WF-5 保证，公共层只执行指令）。

## 五、通知与推送

| 方法 | 签名 | 用途 |
|------|------|------|
| 站内通知 | `NotificationsService.send(userId, type, title, content)` | 单发，保底渠道 |
| 批量 | `NotificationsService.sendBatch(userIds, type, title, content): Promise<number>` | 群发 |
| 我的通知 | `listForUser(userId, unreadOnly = false)` | 顶栏铃铛 |
| 已读 | `markRead(id, userId)` / `markAllRead(userId)` | — |
| 未读数 | `unreadCount(userId): Promise<number>` | — |
| 多渠推送 | `PushService.notify(...): Promise<PushResult>` | 站内 + 邮件/微信，失败降级 |

推送约定：外部渠道失败只记录日志并返回 `ok=false`，不得抛出中断业务流程。

## 六、审计与配置

| 能力 | 入口 | 说明 |
|------|------|------|
| 操作审计 | `AuditInterceptor`（全局拦截器） | 自动记录操作者、动作、资源、时间，业务无需显式调用 |
| 审计查询 | `AuditService` + `GET /api/audit` | 权限 `audit.view` |
| 配置读 | `SystemConfigService.get(key, default)` / `getInt(key, default)` | 读参数 |
| 配置写 | `SystemConfigService.set(key, value, description)` | 权限 `config.manage` |
| 配置全量 | `findAll()` | 管理端 |

## 七、业务模块对外只读接口（供 WF-1 咨询与 WF-6 统计调用）

| 模块 | Service | 可调方法 | 返回 |
|------|---------|----------|------|
| WF-2 预约 | `ReservationsService` | `searchSeats(query, { department })` | 可预约座位列表 |
| WF-2 预约 | `ReservationsService` | `listMyReservations(userId, { status? })` | 我的预约 |
| WF-2 预约 | `ReservationsService` | `history(userId, { page? })` | 历史分页 |
| WF-3 签到 | `ReservationsService` | `checkIn(userId, reservationId, code)` | 签到结果 |
| WF-4 审批 | `RoomRequestsService` | `listMine(userId, { status? })` / `getStatus(...)` | 申请与状态 |
| WF-4 审批 | `RoomRequestsService` | `findApprovedConflict(spaceId, date, startHour, endHour)` | 已审批通过的占用单或 `null` |
| WF-5 报修 | `WorkOrdersService` | `listMine(userId, { status? })` / `getStatus(...)` | 工单与状态 |
| WF-5 报修 | `WorkOrdersService` | `listAll({ spaceId, status })`（判定"是否维修中"用返回 `total > 0`） | 台账分页 |
| WF-6 统计 | `ReservationsService` | `stats()` / `statsOverview(days)` | 统计聚合 |
| WF-6 统计 | `WorkOrdersService` | `stats(query)` | 工单统计 |
| WF-6 统计 | `Wf6StatsService` | `overview(days)` | 跨模块聚合看板 |

写操作（预约、取消、签到、申请、派单）只能由对应工作流的接口发起；咨询模块若要代替用户执行写操作，必须先经用户显式二次确认。

## 八、错误约定

- 统一使用 NestJS `HttpException` 子类，`message` 为可直接展示的中文。
- 状态码语义：`400` 参数/业务规则不符；`403` 权限或归属不符；`404` 资源不存在；`409` 冲突（重复预约、重复工单）。
- 业务错误信息必须说明「为什么被拒」，禁止只返回 `操作失败`。

## 九、变更流程

1. 业务方需要新增公共能力 → 提给 P0 负责人，附带调用场景与期望签名。
2. P0 负责人实现后，先更新本文件，再合并代码。
3. 本文件是接口契约的唯一事实来源；代码与本文件不一致时以本文件为准并修代码。
