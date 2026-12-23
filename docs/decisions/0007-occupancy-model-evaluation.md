# ADR-0007：M2 时段占用模型（Occupancy）评估与归档决议

- 状态：已采纳（2026-12-23）
- 日期：2026-12-23
- 归档引用：原 `m2/dev`（`b25a751`，含 PR #1 合并的 `feat/m2-adr-baseline` 10 个提交）已打只读标签 `archive/m2-occupancy-proposal` 留档
- 关联文档：`docs/public-contracts.md`、`docs/workflows.md`、`docs/requirements/README.md`

## 1. 背景

开发早期，M2 组在 `feat/m2-adr-baseline` 分支提出了 ADR-0002/0003/0004 及基于独立 `occupancies` 表的 `OccupancyService` 方案，并通过 PR #1 合并至 `m2/dev` 分支（而非 `main`）。

随后 `main` 陆续完成了 M1 并发/签到/违约、M3 全量三期、WF-1 咨询、WF-6 跨模块统计与华为云部署配置，全量 14 个测试套件 / 176 条用例全绿。截至 2026-12-23，`m2/dev` 落后 `main` 51 个提交、领先 11 个提交（`feat/m2-adr-baseline` 领先 10 个提交），其中 8 个核心文件未合入 `main`：

- `backend/src/database/entities/occupancy.entity.ts`
- `backend/src/database/migrations/1780000004000-m2-occupancy.ts`
- `backend/src/shared/spaces/occupancy.service.ts`（属于 P0 公共层）
- `docs/decisions/0002-seat-availability-model.md`、`0003-room-booking-workflow.md`、`0004-public-layer-ownership.md`
- `docs/m2/汇报-2026-11-05.md`、`docs/m2/质量验证.md`

需要明确决策：是否将整套 occupancy 方案重放合入 `main`，以及如何处理这两个陈旧未合并分支。

## 2. 方案对比：Occupancy 模型 vs 现有座位状态模型

| 对比维度 | 现有模型（`main`：`Seat.status` + `SeatStateService`） | M2 Occupancy 方案（`m2/dev`） | 冲突面与改动量 |
|---|---|---|---|
| **核心数据模型** | `Seat.status ∈ {available, maintenance, occupied_by_room}` + `seat_status_logs` | `Seat.status` 移出 `occupied_by_room`；新增 `occupancies` 表（`scope=seat\|space`、时段、软释放 `releasedAt`）+ `approval_records(requestId, level)` 唯一索引 | 新增实体与迁移，且迁移会回写历史 `occupied_by_room` |
| **P0 公共层（`backend/src/shared/*`）** | `SeatStateService` 提供 `occupyByRoom`/`releaseRoom`；`SpacesService.occupancyStats` 按 `occupied_by_room` 统计 | 新增 `OccupancyService`（218 行）并注册进 `SharedModule`；要求移除 `occupyByRoom`/`releaseRoom` | **高冲突**：直接触碰 P0 独占目录，打破当前 `docs/public-contracts.md` 契约 |
| **M1 预约与搜索** | `ReservationsService` 校验 `seat.status='available'` 并查 `RoomBookingRequest` 时段冲突 | 要求 M1 改调 `OccupancyService`，并在预约/取消/违约时同步写/释放 `occupancies`；原分支**未实现 M1 写入**（需求基线 I-04 阻塞项） | **中高改动**：必须同步改 `m1-seats` 及并发/违约测试，否则 `countSeatBlocks` 恒为 0 |
| **M2 审批与权限** | 单一权限 `room.approve`，审批通过经 `SeatStateService.occupyByRoom` 写回 | 权限拆分为 `room.approve.l1` / `room.approve.l2`、从 `student` 移除 `room.apply`、禁止自审批与两级同人、新增 `preflight` | **高改动**：牵动 `room-requests.service.ts`、RBAC 种子 `seed-rbac.ts` 及前端多处鉴权与视图 |
| **M3 物业报修** | 已全量合入，使用 `SeatStateService` 空间+座位双粒度 `maintenance` | ADR-0002 约定 M3 不写 `occupancies`，但汇报材料称展示 M3 占用来源，口径尚有矛盾 | **低改动**，但需统一类型与追溯口径 |
| **测试与集成回归** | 14 套件 / 176 用例全绿，`m2-rooms.spec.ts` 与 `cross-module.spec.ts` 断言 `occupied_by_room` | 需重写 M2 与跨模块集成测试，并复验 WF-1 / WF-6 聚合链路 | 至少重写 2 个核心测试套件与 4 份契约文档 |

## 3. 决策结论

1. **当前交付阶段不采纳全量 Occupancy 方案**，继续以 `main` 现有的 `SeatStateService` 作为座位状态唯一写入口。
2. **禁止直接 merge `m2/dev` 或 `feat/m2-adr-baseline` 到 `main`**（基准落后 51 个提交，直接合并会引发大面积冲突与文件回退）。
3. **归档保留历史设计，清理陈旧分支**：
   - 在 `m2/dev`（`b25a751`）打只读归档标签 `archive/m2-occupancy-proposal`，完整保留 M2 组的 ADR 思考、代码实现与质量验证记录以备追溯；
   - 删除远端陈旧分支 `m2/dev` 与 `feat/m2-adr-baseline`，保持仓库分支结构清晰。

## 4. 决策依据

1. **风险与收益比**：`main` 已完成全部核心工作流且 176 用例全绿；此时引入第二套占用模型需要改动 P0 公共层、补齐 M1 写入链路（I-04）、拆分 RBAC 权限并改写前端与跨模块测试，改动面覆盖 15+ 文件，回归风险高。
2. **契约稳定性**：现有 `docs/public-contracts.md`、`docs/workflows.md` 与 `cross-module.spec.ts` 已围绕 `SeatStateService` 形成稳定验收闭环，保证「M1/M2/M3 写入来源可追溯」的课程硬性要求。
3. **可演进性**：保留 `archive/m2-occupancy-proposal` 标签后，后续如需演进有两条低风险路径：
   - 若仅需解除整教室占用无时间维度的限制，可采用原 ADR-0002 提出的**方案 C（降级解耦）**：M1 通过 `RoomRequestsService.findApprovedConflict` 做时段冲突判定，而不引入第二张占用表；
   - 若需引入更严格的审批独立性，可在最新 `main` 上单独摘取原 ADR-0003 中**不依赖 `occupancies` 的纯 M2 规则**（禁止自审批、两级审批人不可同人、驳回必填理由、`approval_records(requestId, level)` 唯一索引），以独立小 PR 交付，不触碰 `backend/src/shared/*`。
