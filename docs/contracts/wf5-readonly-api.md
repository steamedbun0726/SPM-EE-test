# 只读接口清单 — WF-5 物业报修（回开发 A）

> 用途：回应 `task-dev-c.md` 的 **C-2**，供 WF-1 咨询模块（开发 A）调用 M3 取数。
> 状态：WF-1 咨询后端已实际接入 `listMine`，其余方法按需取用；本清单与
> `backend/src/modules/m3-maintenance/work-orders.service.ts` 当前实现逐条核对，签名即代码。

调用方式：`WorkOrdersService` 已由 `M3MaintenanceModule` 导出，`WfConsultModule` 已 import，
可直接注入，**无需改 M3 模块代码**。Service 层方法本身不做权限校验；权限由 controller 的
`@Permissions` 把关（见下表「权限要求」列，供 A 决定在哪个入口暴露）。

## 只读接口清单

| 场景 | 方法 | 入参 | 返回字段 | 权限要求 | 是否已存在 |
|------|------|------|----------|----------|------------|
| 查我的报修工单 | `listMine(userId, { status? })` | `userId: number`；`status?: WorkOrderStatus` | `WorkOrderView[]`：`id/workOrderNo/title/status/statusLabel/categoryLabel/priority/priorityLabel/spaceId/slaDeadline/slaRemainMs/createdAt`（完整字段见 `WorkOrderView extends WorkOrder`） | 无（按 `reporterId === userId` 自然隔离，仅本人数据） | ✅ 已存在，**WF-1 已接入** |
| 查单个工单状态 | `getStatus(userId, workOrderId, user?)` | `userId: number`；`workOrderId: number`；`user?: { permissions?: string[] }` | `WorkOrder`：`id/workOrderNo/status/statusLabel?/assigneeId/escalateLevel/slaDeadline/responseDeadline/createdAt/completedAt` 等实体全字段 | 上报人 / 维修员 / 具 `workorder.dispatch` 者为本人数据放行，否则 `ForbiddenException` | ✅ 已存在 |
| 查某空间是否有维修中工单 | `hasActiveRepair(spaceId): Promise<boolean>` | `spaceId: number` | `boolean` | 无（纯只读） | ❌ 需新增（建议） |
| 查全部待派单 | `listPending()` | 无 | `WorkOrderView[]`（同上字段） | controller 入口挂 `workorder.dispatch`；咨询场景一般不需要 | ✅ 已存在 |

## 关于 `getStatus` 第三个参数怎么传（C-2 明确问的点）

- 类型：`user?: { permissions?: string[] }`，**只用到 `permissions`** 一个字段。
- 传法：把 `@CurrentUser()` 拿到的 `JwtUser` 整个传进去即可——`JwtUser` 含 `permissions: string[]`，结构兼容。
  M3 自己的 controller 就是这么调的：
  ```ts
  // work-orders.controller.ts: detail / events
  this.workOrdersService.getDetail(user.userId, id, user);      // 直接传 JwtUser
  this.workOrdersService.getStatus(user.userId, id, user);      // 先做访问控制
  ```
- 咨询场景建议：`answerWorkOrders` 这类**查本人工单**的入口传 `user` 即可（本人天然放行）；
  若要查**他人**工单才依赖 `permissions` 含 `workorder.dispatch`，且需先确认调用方确有这样的授权，
  否则会得到 `403`。不传第三参时仅按上报人/维修员判定。

## 关于 `hasActiveRepair(spaceId)`（C-2 建议新增）

**现状**：没有单一公开方法。可用的替代路径有两种，供 A 选择：

| 方案 | 做法 | 评价 |
|------|------|------|
| A（不新增，推荐给只读咨询） | `listAll({ spaceId, status: 'reported,dispatched,in_progress,on_hold' })`，看返回 `total > 0` | 零改动；但 `listAll` 面向管理台账、字段多，咨询场景偏重 |
| B（新增，语义更干净） | M3 加 `hasActiveRepair(spaceId): Promise<boolean>`，内部只查上述状态的 count | 需 M3 改一次 Service + 补 1 条测试，可放进下一个小 PR |

M3 建议：**若 WF-1 只是回答「这个空间是否正在维修」这类问题，用方案 A 即可**；
只有在咨询需要高频、轻量判断时才用方案 B，届时 M3 单独提一个 `fix(m3)` 小 PR 交付，
不混入当前 PR #2。

## 字段口径说明（避免 A 误用）

- `status` 取值：`reported / dispatched / in_progress / on_hold / completed / accepted / cancelled / merged`（`on_hold`、`merged` 为三期新增）。
- 「维修中」建议口径：`dispatched / in_progress / on_hold`（`on_hold` 的座位仍保持下架，必须计入）。
- SLA 相关：`slaDeadline` 为最终解决时限，`responseDeadline` 为首响时限，`originalSlaDeadline` 保留升级前原值（防止升级后达标率虚高）；`slaRemainMs < 0` 表示已超时。
- 所有 `WorkOrderView` 时间字段在 PG 下为 `timestamp without time zone`（实体已统一用 `type: Date`）。

## 确认事项

- [ ] 开发 A 确认上表 4 个场景的取数方式，特别是 `getStatus` 传 `JwtUser` 的用法
- [ ] 开发 A 选择 `hasActiveRepair` 走方案 A（不新增）还是方案 B（M3 单独小 PR）
- [ ] 开发 A 确认后，M3 按选择决定是否新增方法；当前 PR #2 不含任何新增只读方法

关联：Issue #6（跨模块契约复核）、`task-dev-c.md` C-2、`docs/contracts/README.md`。
