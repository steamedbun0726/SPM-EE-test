# 工作流与模块划分（Workflow & Module Breakdown）

> 本文件定义系统的工作流划分、模块边界、公共层归属与开发顺序，作为多 agent 并行开发的唯一依据。
> 与 `docs/requirements.md`（需求 ID）配套：工作流描述"怎么做"，需求基线描述"做到什么"。

## 一、划分原则

1. **按业务流程切模块，不按人切**。每个工作流是一条端到端可演示的业务链路，有明确入口、状态流转和验收点。
2. **公共层（P0）独立成一个模块**，只由一人负责，不拆分到各业务模块负责人手中；业务模块只能调用其公开接口。
3. **不重构既有代码目录**。现有 `m1-seats` / `m2-rooms` / `m3-maintenance` 目录保持不动，工作流编号（WF-x）是文档与分工层面的切分；新增能力（咨询）新建独立目录。
4. 一个工作流 = 一个后端 module 目录 + 一个前端视图目录 + 一份接口契约 + 一组测试 + 一个负责人（人或 agent）。
5. 工作流之间的写操作必须经公共层 `SeatStateService`，禁止直接改座位状态。

## 二、工作流总览

```mermaid
flowchart TD
    U([学生 / 教师 / 管理员]) --> WF1[WF-1 咨询]
    WF1 -->|可自助| WF2[WF-2 预约]
    WF1 -->|转人工| WF1b[咨询工单]
    WF2 --> WF3[WF-3 签到与履约]
    WF3 -->|按时签到| OK([完成])
    WF3 -->|超时未签| VIOL[自动取消 + 违约]
    U --> WF4[WF-4 整教室预约与审批]
    U --> WF5[WF-5 物业报修]
    WF4 -->|审批通过| SEAT[座位占用写回]
    WF5 -->|维修中| SEAT2[座位下架写回]
    WF2 --> WF6[WF-6 运营统计看板]
    WF3 --> WF6
    SEAT --> P0[[P0 公共层]]
    SEAT2 --> P0
    WF2 --> P0
    WF3 --> P0
    WF4 --> P0
    WF5 --> P0
    WF1 --> P0
```

## 三、模块清单与归属

| 工作流 | 名称 | 后端目录 | 前端目录 | 需求 ID | 当前状态 |
|--------|------|----------|----------|---------|----------|
| P0 | 公共支撑层（独立模块） | `backend/src/shared/*` | `frontend/src/views/admin` | D-01 ~ D-07 | 🟢 已有，需补齐对外契约文档 |
| WF-1 | 咨询（智能问答 + 人工兜底） | `backend/src/modules/wf-consult`（新建） | `frontend/src/views/consult`（新建） | A-01 ~ A-04 | 🟢 后端已实现　🟡 前端开发中 |
| WF-2 | 座位预约 | `backend/src/modules/m1-seats/reservations.*` | `frontend/src/views/m1` | M1-01 ~ M1-05, M1-10 | 🟢 已实现 |
| WF-3 | 签到与履约 | `backend/src/modules/m1-seats`（签到/违约部分） | `frontend/src/views/m1` | M1-06 ~ M1-09 | 🟢 已实现 |
| WF-4 | 整教室预约与审批 | `backend/src/modules/m2-rooms` | `frontend/src/views/m2` | M2-01 ~ M2-06 | 🟢 已实现 |
| WF-5 | 物业报修 | `backend/src/modules/m3-maintenance` | `frontend/src/views/m3` | M3-01 ~ M3-06 | 🟢 已实现 |
| WF-6 | 运营统计与看板 | `backend/src/modules/m1-seats/stats` | `frontend/src/views/m1/ops` | M1-11 | 🟢 已实现，待扩展到全模块 |

### P0 公共层边界（不拆分给个人）

| 子能力 | 提供方 | 对外契约 |
|--------|--------|----------|
| 身份与权限（JWT + RBAC） | `shared/auth`、`shared/rbac` | `JwtAuthGuard`、`PermissionsGuard`、`@CurrentUser()` |
| 空间与座位主数据 | `shared/spaces/spaces.service.ts` | `SpacesService` 查询接口 |
| 座位状态写回（唯一入口） | `shared/spaces/seat-state.service.ts` | `SeatStateService.apply(source, seatIds, nextState, reason)`，`source ∈ {M1, M2, M3, WF1}` |
| 通知与推送 | `shared/notifications` | `NotificationsService.notify()`、`PushService.push()` |
| 审计与配置 | `shared/audit`、`shared/system-config` | 审计拦截器自动落库；配置项读写接口 |

业务模块约束：

- 只能通过上述 Service 注入调用，禁止 import 其他业务模块的内部实现，禁止跨模块直接查表。
- 新增跨模块写操作必须走 `SeatStateService`，并带上写入来源。

## 四、各工作流定义

### WF-1 咨询（新增）

| 项 | 内容 |
|----|------|
| 入口角色 | 学生（小程序/Web）、教师 |
| 主流程 | 提问 → 意图识别 → 命中知识库即答 → 需实时数据则调用 WF-2/WF-3/WF-4 公开接口 → 无法处理转人工工单 → 管理员回复 → 结单评价 |
| 状态机 | `open → escalated → replied → closed`（open 为多轮进行中；连续 2 轮无法识别或用户要求人工时进入 escalated） |
| 数据 | `consult_ticket`（提问、意图、答复、状态、升级原因、评价）、`consult_message`（多轮消息） |
| 关键约束 | 只调用各模块公开接口；意图不明确时必须追问，不得擅自发起预约/取消等写操作；涉及写操作需用户二次确认 |
| 接口 | `POST /api/wf1/consult/messages`、`GET /api/wf1/consult/tickets`、`POST /api/wf1/consult/tickets/:id/reply`、`POST /api/wf1/consult/tickets/:id/close` |
| 验收 | ①"哪有空座"返回真实可用座位；②"帮我约 3 楼 A 座"必须先确认再调用 M1 接口；③答不了时自动生成工单且不丢失上下文；④越权提问被拒 |

### WF-2 座位预约

| 项 | 内容 |
|----|------|
| 主流程 | 选室 → 选日期时段 → 条件筛选（插座/院系）→ 冲突校验 → 创建预约 → 生成动态码 → 取消/改约 → 历史复用 |
| 状态机 | `booked → checked_in`；`booked → cancelled`；`booked → no_show` |
| 关键约束 | 整点小时、单次 ≤4h（系统参数）；同座同时段不重复；院系室仅本系可见可约；座位状态只经 `SeatStateService` 变更 |
| 对外事件 | 预约创建/取消后通知 WF-3（提醒排期）与 WF-6（统计） |
| 验收 | 冲突拒绝、超时长拒绝、跨院系拒绝、并发下单不超卖 |

### WF-3 签到与履约

| 项 | 内容 |
|----|------|
| 主流程 | T-15min 提醒 → T+10min 未签催签 → 扫码/录码签到 → T+15min 未签自动取消 + 释放座位 + 记违约 → 违约累计触发限制 |
| 状态机 | `booked → remind_sent → checked_in`；`booked → no_show`（违约计数 +1） |
| 关键约束 | 动态码按「空间 + 日期」确定性生成，错误码签到失败；自动取消必须释放座位并记录来源 `M1` |
| 验收 | 错误码拒绝；超时后座位可被他人预约；违约记录可查；重复签到幂等 |

### WF-4 整教室预约与审批

| 项 | 内容 |
|----|------|
| 主流程 | 提交申请 → 一级审批 → 二级审批 → 通过 → 该室时段内全部座位置 `occupied_by_room` → 驳回/超时撤销 → 回滚 |
| 关键约束 | 写回必须带来源 `M2`；回滚需按原状态恢复，不能无差别置为可用 |
| 验收 | 通过后个人无法预约该室；驳回后恢复；超时撤销后恢复；状态日志来源正确 |

### WF-5 物业报修

| 项 | 内容 |
|----|------|
| 主流程 | 上报故障 → 派单 → 维修中 → 超 SLA 升级 → 完工 → 验收评价 → 座位恢复 |
| 关键约束 | 该室存在「维修中」工单时全部座位置 `maintenance`（来源 `M3`）；验收通过后恢复；多条工单并存时按最严状态取 |
| 验收 | 维修中搜索为 0；验收后恢复；来源可追溯；多工单并存不误恢复 |

### WF-6 运营统计与看板

| 项 | 内容 |
|----|------|
| 主流程 | 采集各工作流数据 → 利用率/热力/趋势 → 看板展示 → 导出 |
| 关键约束 | 只读聚合，不写业务表；跨模块取数走各模块公开查询接口 |
| 验收 | 预约数、违约率、签到率与实际数据一致；无数据日期显示为空而非 0 |

## 五、工程工作流（CI）

| 工作流 | 文件 | 触发 | 内容 |
|--------|------|------|------|
| CI | `.github/workflows/ci.yml` | PR / push main | 后端构建与测试、前端构建（已有） |
| 待补 | 同上扩展 | PR | 迁移脚本可重复执行校验、接口冒烟（health + 各模块列表接口） |

## 六、开发顺序与分工

| 阶段 | 内容 | 依赖 | 交付物 |
|------|------|------|--------|
| 0 | P0 公共层契约文档化（`docs/public-contracts.md`） | 无 | 接口清单 + 错误码 + 写回来源枚举 |
| 1 | WF-1 咨询后端：工单与消息模型、意图路由骨架、公开接口调用 | 阶段 0 | 迁移 + service + controller + 测试 |
| 2 | WF-1 咨询前端：会话页、工单管理页 | 阶段 1 | 页面 + 联调 |
| 3 | WF-2/WF-3 补齐：违约限制策略、并发下单保护 | 阶段 0 | 测试补充 |
| 4 | WF-6 扩展：全模块统计 | 阶段 1-3 | 接口 + 看板 |
| 5 | 跨工作流回归：`backend/test/cross-module.spec.ts` 扩展咨询链路 | 阶段 1-4 | 回归全绿 |

分工约束：P0 由固定一人/一个 agent 负责，业务工作流负责人不得改动 `backend/src/shared/*`；如需新增公共能力，提需求给 P0 负责人。

## 七、验收门禁

1. 每个工作流独立可演示：从入口到终态全链路可跑通。
2. 跨模块写回全部带来源，`seat_status_logs.source` 可区分。
3. 单元/集成测试真实断言，破坏实现必须导致测试失败。
4. 测试不过不合并，PR 需 CI 两项检查通过。
