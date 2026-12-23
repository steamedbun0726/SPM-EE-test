# 只读接口清单 — WF-2/3/4（回给开发 A / WF-1 咨询）

> 负责人：M1/M2（WF-2 预约、WF-3 签到履约、WF-4 整教室审批）
> 日期：2026-12-22
> 说明：以下均为 **Service 层只读方法**，由 WF-1 直接注入调用，不新增 HTTP 接口。
> Service 层不校验权限；调用方必须传入**当前登录用户**的 `userId` / `department`，不得替他人查询。
> 写操作（预约、取消、签到、申请）不在本清单内，咨询模块如需代替用户执行写操作，必须先经用户显式二次确认。

| 场景 | 方法 | 入参 | 返回字段 | 权限要求 | 是否已存在 |
|------|------|------|----------|----------|------------|
| 查某时段可用座位 | `ReservationsService.searchSeats(query, user?)` | `query`: `{ date, startHour, endHour, spaceId?, spaceName?, hasSocket? }`；`user`: `{ department? }` | `SearchSeatItem[]`：`seatId, seatNo, hasSocket, spaceId, spaceCode, spaceName, spaceType, ownerDept, openTime, closeTime` | 无服务层鉴权；调用时传当前用户 `department`，院系自习室只返回本系座位；HTTP 入口需 `seat.search` | 是 |
| 查我的预约 | `ReservationsService.listMyReservations(userId, query?)` | `userId`；`query`: `{ status? }` | `Reservation[]`：`id, seatId, date, startHour, endHour, spaceName, seatNo, status` 等 | 必须传当前登录用户 `userId`，只返回本人数据 | 是 |
| 查我的整教室申请 | `RoomRequestsService.listMine(userId, filter?)` | `userId`；`filter`: `{ status? }` | `RoomBookingRequest[]`：`requestCode, spaceName, date, startHour, endHour, status, currentLevel, maxLevel` 等 | 必须传当前登录用户 `userId`，只返回本人数据 | 是 |
| 查某教室某时段是否被审批占用 | `RoomRequestsService.findApprovedConflict(spaceId, date, startHour, endHour)` | `spaceId, date, startHour, endHour` | `RoomBookingRequest \| null`（冲突申请单，含 `requestCode`、时段）；无冲突返回 `null`；时段非法抛 400 | 只读公开信息，无服务层鉴权 | **否 → 本 PR 新增** |

## 需要新增

| 方法签名 | 使用场景 |
|----------|----------|
| `RoomRequestsService.findApprovedConflict(spaceId: number, date: string, startHour: number, endHour: number): Promise<RoomBookingRequest \| null>` | WF-1 咨询回答「某教室某时段能不能用/为什么不能用」时判断是否已有审批通过的整教室占用；WF-6 统计复用。本 PR 已实现并加测试。 |

## 补充说明

- `RoomRequestsService.getStatus(userId, requestId, canApprove = false)` 也可用，但需要用户身份或审批权限，**不适合**咨询模块按任意单号查询；如需查单条申请请用 `listMine`。
- `ReservationsService.checkIn` 属于写操作（WF-3），不在只读清单内。
- `findApprovedConflict` 只查 `status = 'approved'` 的申请；`pending` 单不占座位，不算冲突。
- 本文件新增的方法请 P0 同步登记到 `docs/public-contracts.md` 第七节。
