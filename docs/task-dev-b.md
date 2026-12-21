# 开发 B 任务说明（WF-2 预约 / WF-3 签到履约 / WF-4 审批）

> 这份文档是给你个人的完整任务包，不需要看其他文档也能开工。
> 背景阅读（可选）：[workflows.md](workflows.md) 工作流划分、[public-contracts.md](public-contracts.md) 公共层契约、[requirements.md](requirements.md) 需求基线。

## 一、你的范围

| 你负责 | 你不负责 |
|--------|----------|
| WF-2 座位预约、WF-3 签到与履约、WF-4 整教室审批 | P0 公共层（`backend/src/shared/*`，归开发 A） |
| `backend/src/modules/m1-seats/*` | WF-1 咨询（`modules/wf-consult`，归开发 A） |
| `backend/src/modules/m2-rooms/*` | WF-5 报修（`modules/m3-maintenance`，归开发 C） |
| `frontend/src/views/m1/*`、`frontend/src/views/m2/*` | 种子数据、`docs/requirements.md` 其他模块区块 |

**硬约束**：不要修改 `backend/src/shared/*` 下任何文件。需要新增公共能力（如按角色查用户、新的状态写回方法）时，向开发 A 提，附调用场景和期望签名。

## 二、任务清单

### B-1 并发下单保护（优先级：高）

现状：`bookSeat` 是"先查冲突再写入"，并发下可能同一座位同一时段卖出两笔。

要做：

1. 在 `reservations.service.ts` 的 `bookSeat` 中加入数据库层保护，二选一或组合：
   - 新增唯一索引（如 `(seatId, date, startHour)` 或带 endHour 的复合键），迁移文件命名 `1780000000001-*.ts`，SQLite 与 PostgreSQL 都要能建；
   - 或把"查冲突 + 写入"放进同一事务并对座位行加锁（`pessimistic_write`，注意 SQLite 不支持行锁，需按方言降级）。
2. 捕获唯一约束冲突，转换成 `ConflictException`（409），message 说明"该座位该时段已被预约"。
3. 测试（加在 `backend/test/m1-seats.spec.ts`）：并发发起两笔相同座位相同时段的预约，断言恰好 1 笔成功、另 1 笔 409，且库中只有 1 条 `booked`。
4. 破坏验证：临时去掉保护后该测试必须失败，把结论写进 PR 描述。

### B-2 违约限制策略（优先级：中）

需求 M1-09 已有"自动取消 + 记违约"，缺"违约累计后限制预约"。

要做：

1. 新增系统参数，通过 `SystemConfigService.getInt` 读取，不要硬编码：`maxViolationsPerMonth`（默认 3）、`violationBanDays`（默认 7）。参数由 P0 的种子补齐；你先用 `getInt(key, 默认值)` 兜住，避免依赖种子顺序。
2. 在预约入口校验：统计该用户当月 `violation` 记录数，达到上限时抛 `ForbiddenException`，message 写清"本月违约 N 次已达上限，X 天后可再次预约"。
3. 测试：未超限放行、达到上限拒绝、跨月重置后放行。
4. 破坏验证：把阈值判断改成恒假，测试必须失败。

### B-3 签到幂等（优先级：中）

要做：

- 同一预约重复 `checkIn` 返回成功结果但不重复写状态与时间（当前第二次会抛 409）。
- 错误签到码仍返回 400，且不改变预约状态。
- 测试：连续两次 `checkIn` 只产生一条签到记录；确认 `seat_status_logs` / 预约状态只变一次。

### B-4 提供只读接口清单（优先级：高，A 在等你）

WF-1 咨询要调你的模块取数。请确认下表并回给开发 A：

| 场景 | 现有方法 | 入参 | 返回关键字段 | 是否已存在 | 是否需要新增 |
|------|----------|------|--------------|------------|--------------|
| 查某时段可用座位 | `ReservationsService.searchSeats(query, { department })` | date/startHour/endHour/spaceId/hasSocket | seatId, seatNo, spaceName, hasSocket | 是 | 否 |
| 查我的预约 | `listMyReservations(userId, { status? })` | userId, status | id/date/startHour/endHour/spaceName/seatNo/status | 是 | 否 |
| 查我的整教室申请 | `RoomRequestsService.listMine(userId, { status? })` | userId, status | requestCode/spaceName/date/时段/status | 是 | 否 |
| 查某教室某时段是否被审批占用 | 无独立方法 | — | — | 否 | 待你判断是否暴露 |

回给开发 A 时，用下面格式：

```markdown
## 只读接口清单 — WF-2/3/4
| 场景 | 方法 | 入参 | 返回字段 | 权限要求 | 是否已存在 |
|------|------|------|----------|----------|------------|

### 需要新增
| 方法签名 | 使用场景 |
|----------|----------|
```

## 三、交付方式

1. 从最新 `main` 切分支：`feat/wf2-concurrency`、`feat/wf3-violation-limit`，一个任务一个分支。
2. PR 标题带需求 ID，例如 `fix(m1): M1-04 并发下单保护`；描述写"做了什么、为什么、怎么验证的、破坏验证结果"。
3. 提交前本地必须跑：`cd backend; npm test; npm run build`，以及 `cd frontend; npm run build`（若改了前端）。
4. CI 两项检查（后端构建与测试、前端构建）全绿才能合并；测试不过不合并。
5. 不要攒多个任务一次提交，不要整文件重排文档。

## 四、验收标准

- 并发测试能真实挡住超卖，去掉保护后失败。
- 违约限制有参数、有边界、有跨月验证。
- 签到幂等不产生重复日志。
- 你回给 A 的只读接口清单与代码一致。
