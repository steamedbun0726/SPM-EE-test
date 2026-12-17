# 开发 C 任务说明（WF-5 物业报修）

> 这份文档是给你个人的完整任务包，不需要看其他文档也能开工。
> 背景阅读（可选）：[workflows.md](workflows.md) 工作流划分、[public-contracts.md](public-contracts.md) 公共层契约、[requirements.md](requirements.md) 需求基线。

## 一、你的范围

| 你负责 | 你不负责 |
|--------|----------|
| WF-5 报修全链路：上报、派单、维修、超时升级、验收评价 | P0 公共层（`backend/src/shared/*`，归开发 A） |
| `backend/src/modules/m3-maintenance/*` | M1 预约与签到（`modules/m1-seats`，归开发 B） |
| `frontend/src/views/m3/*` | 座位状态写回实现本身（`SeatStateService` 归 A，你只调用） |

**硬约束**：不要修改 `backend/src/shared/*`。座位下架/恢复只能调 `SeatStateService.setMaintenance` / `restoreAfterMaintenance`，不要直接改 `seat.status`。

## 二、任务清单

### C-1 解决 M3 分支冲突（最高优先级，当前唯一阻塞项）

现状：`feat/m3-maintenance` 与 `main` 在三个文件上冲突，直接 merge 会大面积冲撞：

- `backend/src/database/seeds/seed-data.ts`
- `backend/src/modules/m1-seats/reservations.service.ts`
- `docs/requirements.md`

请**不要**直接 `git merge`，按下面做：

1. 基于最新 `main` 切新分支：`git checkout main; git pull; git checkout -b feat/m3-maintenance-v2`。
2. 用 `git diff main...feat/m3-maintenance -- <文件>` 逐个看 M3 分支相对 main 到底改了什么，把 M3 的改动**逐个文件重放**到新分支。
3. 三个冲突文件分别处理：
   - `reservations.service.ts` 属于 M1，**M3 不应改它**。如果 M3 分支的改动只是"冲突检测要看工单状态"，改为通过 `WorkOrdersService` 暴露只读方法实现（例如 `hasActiveRepair(spaceId)`），不要动 M1 文件。
   - `seed-data.ts` 已由开发 A 拆成 `seed-rbac.ts` / `seed-common.ts` / `seed-m1.ts` / `seed-m2.ts` / `seed-m3.ts`（聚合入口只做组装）。M3 的参数改 `seed-m3.ts`，不要再改 `seed-data.ts`。
   - `requirements.md` 只改 M3 表格区块，不整文件重排。
4. 本地验证：`cd backend; npm test; npm run build`，必须包含 `m3-maintenance.spec.ts` 与 `cross-module.spec.ts` 全绿。
5. 提 PR（base `main`），标题 `feat(m3): M3 物业报修模块交付`，等 CI 两项检查通过。

验收：合入后 `git log` 无冲突残留；两个相关测试文件全绿；`main` 上 M1 的代码没有被 M3 反向改动（`git diff main -- backend/src/modules/m1-seats` 应为空）。

### C-2 提供只读接口清单（优先级：高，A 在等你）

WF-1 咨询要调你的模块查工单状态。请确认下表并回给开发 A：

| 场景 | 现有方法 | 是否需要新增 |
|------|----------|--------------|
| 查我的报修工单 | `WorkOrdersService.listMine(userId, { status? })` | 否 |
| 查单个工单状态 | `WorkOrdersService.getStatus(userId, workOrderId, { permissions? })` | 确认第三个参数怎么传 |
| 查某空间是否有维修中工单 | 无公开方法 | 建议新增 `hasActiveRepair(spaceId): Promise<boolean>` |
| 查全部待派单（咨询场景一般不需要） | `listPending()` | 需派单权限，判断是否需要 |

回给开发 A 时用下面格式：

```markdown
## 只读接口清单 — WF-5
| 场景 | 方法 | 入参 | 返回字段 | 权限要求 | 是否已存在 |
|------|------|------|----------|----------|------------|

### 需要新增
| 方法签名 | 使用场景 |
|----------|----------|
```

### C-3 验收补强（优先级：中）

要做：

1. **多工单并存**：同一自习室同时有两条维修中工单时，只有最后一条被验收后座位才恢复；先验收的那条不应让座位变回 `available`。写测试证明现状是否正确，不正确就修。
2. **升级幂等**：`escalateOverdue()` 重复执行不重复升级、不重复通知。
3. **来源可追溯**：确认下架与恢复都在 `seat_status_logs` 记为 `M3`。
4. 破坏验证：把"是否还有未完成的维修工单"判断改成恒假，对应测试必须失败，把结论写进 PR。

## 三、交付方式

1. C-1 单独一个 PR 且优先提，不要等 C-2/C-3。
2. 后续任务一个任务一个分支，PR 标题带需求 ID，例如 `fix(m3): M3-05 多工单并存时恢复条件`。
3. 提交前本地必须跑：`cd backend; npm test; npm run build`；若改前端再跑 `cd frontend; npm run build`。
4. CI 两项检查全绿才能合并；测试不过不合并。

## 四、验收标准

- M3 代码进 `main` 且没有反向改动 M1。
- 报修全链路（上报 → 派单 → 维修 → 验收）可演示。
- 座位下架与恢复条件正确，多工单场景不误恢复。
- 你回给 A 的只读接口清单与代码一致。
