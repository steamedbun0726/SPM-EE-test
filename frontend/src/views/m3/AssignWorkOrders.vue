<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { listUsers } from '@/api/admin'
import {
  pending,
  dispatch,
  holds,
  confirmHold,
  resume,
  listAll,
  reassign,
  degraded,
} from '@/api/m3'
import { useWorkOrderMeta } from '@/composables/useWorkOrderMeta'
import WorkOrderTimelineDrawer from './WorkOrderTimelineDrawer.vue'
import type { User, WorkOrder } from '@/api/types'

const { ensureLoaded: ensureMeta, categoryLabel, priorityLabel } = useWorkOrderMeta()

const loading = ref(false)
const list = ref<WorkOrder[]>([])

const users = ref<User[]>([])

// 挂起管理（M3-14）：待确认申请 / 挂起中
const holdRequests = ref<WorkOrder[]>([])
const holding = ref<WorkOrder[]>([])
const holdTab = ref('requests')

// 派单弹窗
const dispatchVisible = ref(false)
const dispatchTarget = ref<WorkOrder | null>(null)
const assigneeId = ref<number>()
const submitting = ref(false)

// 已派单工单（M3-09 改派）
const assigned = ref<WorkOrder[]>([])
const assignedLoading = ref(false)
const reassignVisible = ref(false)
const reassignTarget = ref<WorkOrder | null>(null)
const reassignTo = ref<number>()
const reassignReason = ref('')

// 疑似设备老化（M3-25）
const degradedList = ref<WorkOrder[]>([])

// 时间线抽屉（M3-08 / M3-20）
const timelineVisible = ref(false)
const timelineTarget = ref<WorkOrder | null>(null)

function openTimeline(row: WorkOrder) {
  timelineTarget.value = row
  timelineVisible.value = true
}

function formatTime(value: string | Date | null) {
  if (!value) return '-'
  return new Date(value).toLocaleString('zh-CN', { hour12: false })
}

/** 挂起时长展示 */
function formatHold(minutes: number) {
  if (!minutes) return '-'
  if (minutes < 60) return `${minutes} 分钟`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m ? `${h} 小时 ${m} 分` : `${h} 小时`
}

/** 优先展示维修员角色用户，无角色信息时展示全部用户 */
const maintainers = computed(() => {
  const withRole = users.value.filter((u) => (u.roles ?? []).some((r) => r.code === 'maintenance'))
  return withRole.length ? withRole : users.value
})

/** 改派候选：排除当前维修员，避免提交后拿到「无需改派」的 400 */
const reassignCandidates = computed(() =>
  maintainers.value.filter((u) => u.id !== reassignTarget.value?.assigneeId),
)

function userLabel(u: User) {
  return `${u.name}（${u.username}${u.department ? ` · ${u.department}` : ''}）`
}

async function load() {
  loading.value = true
  try {
    list.value = await pending()
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    loading.value = false
  }
  loadHolds()
  loadAssigned()
  loadDegraded()
}

async function loadAssigned() {
  assignedLoading.value = true
  try {
    const res = await listAll({ status: 'dispatched,in_progress', sort: 'slaAsc', pageSize: 100 })
    assigned.value = res.items
  } catch {
    assigned.value = []
  } finally {
    assignedLoading.value = false
  }
}

async function loadDegraded() {
  try {
    degradedList.value = await degraded()
  } catch {
    degradedList.value = []
  }
}

async function loadHolds() {
  try {
    const data = await holds()
    holdRequests.value = data.requests
    holding.value = data.onHold
  } catch {
    holdRequests.value = []
    holding.value = []
  }
}

async function loadUsers() {
  try {
    const res = await listUsers({ page: 1, pageSize: 100 })
    users.value = res.items
  } catch {
    users.value = []
  }
}

function openDispatch(row: WorkOrder) {
  dispatchTarget.value = row
  assigneeId.value = undefined
  dispatchVisible.value = true
  if (!users.value.length) loadUsers()
}

async function confirmDispatch() {
  if (!dispatchTarget.value) return
  if (!assigneeId.value) {
    ElMessage.warning('请选择维修员')
    return
  }
  submitting.value = true
  try {
    await dispatch(dispatchTarget.value.id, { assigneeId: assigneeId.value })
    ElMessage.success('已派单，等待维修员接单')
    dispatchVisible.value = false
    load()
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    submitting.value = false
  }
}

/** 改派：工单号与状态不变，只更换维修员并留痕 */
function openReassign(row: WorkOrder) {
  reassignTarget.value = row
  reassignTo.value = undefined
  reassignReason.value = ''
  reassignVisible.value = true
  if (!users.value.length) loadUsers()
}

async function confirmReassign() {
  if (!reassignTarget.value) return
  if (!reassignTo.value) {
    ElMessage.warning('请选择新的维修员')
    return
  }
  submitting.value = true
  try {
    await reassign(reassignTarget.value.id, {
      assigneeId: reassignTo.value,
      reason: reassignReason.value.trim() || undefined,
    })
    ElMessage.success('已改派，工单号与状态保持不变')
    reassignVisible.value = false
    load()
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    submitting.value = false
  }
}

/** 同意挂起：确认后状态置 on_hold，SLA 从此暂停 */
async function approveHold(row: WorkOrder) {
  try {
    await ElMessageBox.confirm(
      `确认挂起工单 ${row.workOrderNo}？确认后 SLA 计时暂停，座位保持下架。原因：${row.holdReason || '未填写'}`,
      '确认挂起',
      { type: 'warning', confirmButtonText: '同意挂起' },
    )
  } catch {
    return
  }
  submitting.value = true
  try {
    await confirmHold(row.id, true)
    ElMessage.success('已同意挂起，SLA 暂停计时')
    load()
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    submitting.value = false
  }
}

/** 驳回挂起：必须给理由，否则维修员不知道该怎么办 */
async function rejectHold(row: WorkOrder) {
  let note = ''
  try {
    const res = await ElMessageBox.prompt(
      `驳回工单 ${row.workOrderNo} 的挂起申请，请说明原因（如：配件已到货）`,
      '驳回挂起',
      { type: 'warning', confirmButtonText: '驳回', inputPlaceholder: '驳回原因' },
    )
    note = res.value ?? ''
  } catch {
    return
  }
  submitting.value = true
  try {
    await confirmHold(row.id, false, note || undefined)
    ElMessage.success('已驳回挂起申请')
    load()
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    submitting.value = false
  }
}

/** 派单员强制恢复（维修员忘了点恢复时的兜底） */
async function handleResume(row: WorkOrder) {
  try {
    await ElMessageBox.confirm(
      `确认恢复工单 ${row.workOrderNo}？解决时限将按已挂起时长（${formatHold(row.holdMinutes)}）顺延。`,
      '恢复维修',
      { type: 'info', confirmButtonText: '确认恢复' },
    )
  } catch {
    return
  }
  submitting.value = true
  try {
    await resume(row.id)
    ElMessage.success('已恢复，时限已顺延')
    load()
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    submitting.value = false
  }
}

onMounted(() => {
  ensureMeta()
  load()
})
</script>

<template>
  <div class="page-container">
    <div class="page-header">
      <h2 class="page-title">派单台</h2>
      <p class="page-desc">处理待派单的报修工单，指派维修员；SLA 超时会自动升级</p>
    </div>

    <el-card shadow="never">
      <el-table v-loading="loading" :data="list" stripe>
        <el-table-column prop="workOrderNo" label="工单号" width="150" />
        <el-table-column prop="title" label="标题" min-width="160" show-overflow-tooltip />
        <el-table-column label="分类" width="110">
          <template #default="{ row }">{{ categoryLabel(row.category) }}</template>
        </el-table-column>
        <el-table-column label="紧急程度" width="90">
          <template #default="{ row }">{{ priorityLabel(row.priority) }}</template>
        </el-table-column>
        <el-table-column label="升级层级" width="90">
          <template #default="{ row }">{{ row.escalateLevel }}</template>
        </el-table-column>
        <el-table-column label="上报时间" width="170">
          <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="SLA 截止" width="170">
          <template #default="{ row }">{{ formatTime(row.slaDeadline) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="90" fixed="right">
          <template #default="{ row }">
            <el-button type="primary" size="small" @click="openDispatch(row)">派单</el-button>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty description="当前没有待派单的工单" :image-size="70" />
        </template>
      </el-table>
    </el-card>

    <el-card shadow="never" class="assigned-card">
      <template #header>
        <div class="card-header">
          <span>已派单工单（改派）</span>
          <span class="card-sub">改派只更换维修员，工单号、状态与 SLA 时限不变</span>
        </div>
      </template>
      <el-table v-loading="assignedLoading" :data="assigned" stripe>
        <el-table-column prop="workOrderNo" label="工单号" width="150" />
        <el-table-column prop="title" label="标题" min-width="150" show-overflow-tooltip />
        <el-table-column label="分类" width="110">
          <template #default="{ row }">{{ categoryLabel(row.category) }}</template>
        </el-table-column>
        <el-table-column label="当前维修员" width="120">
          <template #default="{ row }">
            {{ users.find((u) => u.id === row.assigneeId)?.name || `#${row.assigneeId ?? '-'}` }}
          </template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">{{ row.status === 'dispatched' ? '已派单' : '维修中' }}</template>
        </el-table-column>
        <el-table-column label="SLA 截止" width="160">
          <template #default="{ row }">{{ formatTime(row.slaDeadline) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="140" fixed="right">
          <template #default="{ row }">
            <el-button type="warning" size="small" @click="openReassign(row)">改派</el-button>
            <el-button type="info" size="small" link @click="openTimeline(row)">时间线</el-button>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty description="当前没有已派单的工单" :image-size="60" />
        </template>
      </el-table>
    </el-card>

    <el-card shadow="never" class="degraded-card">
      <template #header>
        <div class="card-header">
          <span>疑似设备老化</span>
          <span class="card-sub">同空间同分类 30 天内报修 ≥3 次，派单时可优先安排现场排查</span>
        </div>
      </template>
      <el-table :data="degradedList" stripe>
        <el-table-column prop="workOrderNo" label="工单号" width="150" />
        <el-table-column prop="title" label="标题" min-width="160" show-overflow-tooltip />
        <el-table-column label="分类" width="110">
          <template #default="{ row }">{{ categoryLabel(row.category) }}</template>
        </el-table-column>
        <el-table-column label="空间 ID" width="90">
          <template #default="{ row }">{{ row.spaceId ?? '-' }}</template>
        </el-table-column>
        <el-table-column label="上报时间" width="160">
          <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="100" fixed="right">
          <template #default="{ row }">
            <el-button type="info" size="small" link @click="openTimeline(row)">时间线</el-button>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty description="当前没有疑似设备老化的工单" :image-size="60" />
        </template>
      </el-table>
    </el-card>

    <el-card shadow="never" class="hold-card">
      <template #header>
        <div class="card-header">
          <span>挂起管理</span>
          <span class="card-sub">维修员申请挂起需经确认，确认后 SLA 才暂停计时</span>
        </div>
      </template>
      <el-tabs v-model="holdTab">
        <el-tab-pane :label="`待确认（${holdRequests.length}）`" name="requests">
          <el-table :data="holdRequests" stripe>
            <el-table-column prop="workOrderNo" label="工单号" width="150" />
            <el-table-column prop="title" label="标题" min-width="140" show-overflow-tooltip />
            <el-table-column label="分类" width="100">
              <template #default="{ row }">{{ categoryLabel(row.category) }}</template>
            </el-table-column>
            <el-table-column label="挂起原因" min-width="150" show-overflow-tooltip>
              <template #default="{ row }">{{ row.holdReason || '-' }}</template>
            </el-table-column>
            <el-table-column label="申请时间" width="160">
              <template #default="{ row }">{{ formatTime(row.holdRequestedAt) }}</template>
            </el-table-column>
            <el-table-column label="操作" width="150" fixed="right">
              <template #default="{ row }">
                <el-button type="warning" size="small" :loading="submitting" @click="approveHold(row)">
                  同意
                </el-button>
                <el-button link type="danger" size="small" :loading="submitting" @click="rejectHold(row)">
                  驳回
                </el-button>
              </template>
            </el-table-column>
            <template #empty>
              <el-empty description="没有待确认的挂起申请" :image-size="60" />
            </template>
          </el-table>
        </el-tab-pane>
        <el-tab-pane :label="`挂起中（${holding.length}）`" name="holding">
          <el-table :data="holding" stripe>
            <el-table-column prop="workOrderNo" label="工单号" width="150" />
            <el-table-column prop="title" label="标题" min-width="140" show-overflow-tooltip />
            <el-table-column label="挂起原因" min-width="150" show-overflow-tooltip>
              <template #default="{ row }">{{ row.holdReason || '-' }}</template>
            </el-table-column>
            <el-table-column label="已挂起" width="120">
              <template #default="{ row }">{{ formatHold(row.holdMinutes) }}</template>
            </el-table-column>
            <el-table-column label="开始挂起" width="160">
              <template #default="{ row }">{{ formatTime(row.onHoldSince) }}</template>
            </el-table-column>
            <el-table-column label="操作" width="90" fixed="right">
              <template #default="{ row }">
                <el-button size="small" :loading="submitting" @click="handleResume(row)">恢复</el-button>
              </template>
            </el-table-column>
            <template #empty>
              <el-empty description="当前没有挂起中的工单" :image-size="60" />
            </template>
          </el-table>
        </el-tab-pane>
      </el-tabs>
    </el-card>

    <el-dialog v-model="dispatchVisible" title="派单" width="460">
      <el-alert
        v-if="dispatchTarget"
        type="info"
        :closable="false"
        show-icon
        class="dialog-tip"
        :title="`工单 ${dispatchTarget.workOrderNo}（${dispatchTarget.title}）`"
        :description="dispatchTarget.description || '（无详细描述）'"
      />
      <el-form label-width="70px" class="dialog-form">
        <el-form-item label="维修员" required>
          <el-select v-model="assigneeId" placeholder="请选择维修员" style="width: 100%" filterable>
            <el-option v-for="u in maintainers" :key="u.id" :label="userLabel(u)" :value="u.id" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dispatchVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="confirmDispatch">确认派单</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="reassignVisible" title="改派工单" width="460">
      <el-alert
        v-if="reassignTarget"
        type="info"
        :closable="false"
        show-icon
        class="dialog-tip"
        :title="`工单 ${reassignTarget.workOrderNo}（${reassignTarget.title}）`"
        description="改派后工单号与状态不变，新维修员会收到站内通知；原维修员不再保有处理权限。"
      />
      <el-form label-width="80px" class="dialog-form">
        <el-form-item label="新维修员" required>
          <el-select v-model="reassignTo" placeholder="请选择新维修员" style="width: 100%" filterable>
            <el-option v-for="u in reassignCandidates" :key="u.id" :label="userLabel(u)" :value="u.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="改派原因">
          <el-input
            v-model="reassignReason"
            type="textarea"
            :rows="2"
            maxlength="200"
            show-word-limit
            placeholder="选填，会写入事件时间线"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="reassignVisible = false">取消</el-button>
        <el-button type="warning" :loading="submitting" @click="confirmReassign">确认改派</el-button>
      </template>
    </el-dialog>

    <WorkOrderTimelineDrawer
      v-model="timelineVisible"
      :work-order-id="timelineTarget?.id ?? null"
      :work-order-no="timelineTarget?.workOrderNo"
    />
  </div>
</template>

<style scoped>
.page-header {
  margin-bottom: 14px;
}

.page-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: #303133;
}

.page-desc {
  margin: 4px 0 0;
  font-size: 13px;
  color: #909399;
}

.dialog-tip {
  margin-bottom: 16px;
}

.assigned-card,
.degraded-card,
.hold-card {
  margin-top: 16px;
}

.card-header {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.card-sub {
  font-size: 12px;
  color: #909399;
}
</style>
