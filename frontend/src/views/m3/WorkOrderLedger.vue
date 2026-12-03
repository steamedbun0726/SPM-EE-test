<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { listSpaces, listUsers } from '@/api/admin'
import {
  listAll,
  appeals,
  revisits,
  resolveAppeal,
  handleRevisit,
} from '@/api/m3'
import { useWorkOrderMeta } from '@/composables/useWorkOrderMeta'
import WorkOrderTimelineDrawer from './WorkOrderTimelineDrawer.vue'
import type {
  PaginatedWorkOrders,
  Space,
  User,
  WorkOrder,
  WorkOrderListParams,
} from '@/api/types'

/**
 * 工单台账（M3-16）。
 *
 * 之前各列表页面都只能一次性拉全量：`/mine` 只有状态筛选，`/pending`、`/assignments`
 * 连筛选都没有。工单攒到几百条之后，派单台会越翻越慢，也没法回答「这个月三楼报了几次漏水」
 * 这类问题。这一页把所有筛选条件摊开，并且必须配合分页——否则加 index 页就白加了。
 */
const { meta, ensureLoaded: ensureMeta, categoryLabel, priorityLabel, statusLabel } =
  useWorkOrderMeta()

const loading = ref(false)
const result = ref<PaginatedWorkOrders>({ items: [], total: 0, page: 1, pageSize: 20 })
const spaces = ref<Space[]>([])
const users = ref<User[]>([])

const filter = reactive({
  status: [] as string[],
  category: '',
  priority: '',
  spaceId: undefined as number | undefined,
  assigneeId: undefined as number | undefined,
  escalated: '' as '' | 'true' | 'false',
  range: null as [string, string] | null,
  keyword: '',
  sort: 'createdDesc' as WorkOrderListParams['sort'],
})

const page = ref(1)
const pageSize = ref(20)

// 管理队列（M3-22 申诉终裁 / M3-27 低分回访）
const appealList = ref<WorkOrder[]>([])
const revisitList = ref<WorkOrder[]>([])
const manageLoading = ref(false)
const submitting = ref(false)

const resolveVisible = ref(false)
const resolveTarget = ref<WorkOrder | null>(null)
const resolveResult = ref<'upheld' | 'overturned'>('upheld')
const resolveNote = ref('')

const revisitVisible = ref(false)
const revisitTarget = ref<WorkOrder | null>(null)
const revisitNote = ref('')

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

/** 多选状态拼成逗号串，与后端约定一致 */
const statusParam = computed(() => (filter.status.length ? filter.status.join(',') : undefined))

function buildParams(): WorkOrderListParams {
  return {
    status: statusParam.value,
    category: filter.category || undefined,
    priority: (filter.priority || undefined) as WorkOrderListParams['priority'],
    spaceId: filter.spaceId,
    assigneeId: filter.assigneeId,
    escalated: filter.escalated === '' ? undefined : filter.escalated === 'true',
    from: filter.range?.[0],
    to: filter.range?.[1],
    keyword: filter.keyword.trim() || undefined,
    sort: filter.sort,
    page: page.value,
    pageSize: pageSize.value,
  }
}

async function load() {
  loading.value = true
  try {
    result.value = await listAll(buildParams())
    // 后端会矫正越界页码（返回空列表且 page 保持原值），这里回写以便 UI 与实际一致
    page.value = result.value.page
    pageSize.value = result.value.pageSize
  } catch {
    result.value = { items: [], total: 0, page: page.value, pageSize: pageSize.value }
  } finally {
    loading.value = false
  }
}

function search() {
  page.value = 1
  load()
}

function reset() {
  filter.status = []
  filter.category = ''
  filter.priority = ''
  filter.spaceId = undefined
  filter.assigneeId = undefined
  filter.escalated = ''
  filter.range = null
  filter.keyword = ''
  filter.sort = 'createdDesc'
  page.value = 1
  pageSize.value = 20
  load()
}

async function loadOptions() {
  try {
    spaces.value = await listSpaces()
  } catch {
    spaces.value = []
  }
  try {
    const res = await listUsers({ page: 1, pageSize: 100 })
    users.value = res.items
  } catch {
    users.value = []
  }
}

/** 两个管理队列都要 workorder.manage；无权限时静默为空，不打断台账查询 */
async function loadManage() {
  manageLoading.value = true
  try {
    appealList.value = await appeals()
  } catch {
    appealList.value = []
  }
  try {
    revisitList.value = await revisits()
  } catch {
    revisitList.value = []
  }
  manageLoading.value = false
}

function openResolve(row: WorkOrder) {
  resolveTarget.value = row
  resolveResult.value = 'upheld'
  resolveNote.value = ''
  resolveVisible.value = true
}

async function confirmResolve() {
  if (!resolveTarget.value) return
  submitting.value = true
  try {
    await resolveAppeal(resolveTarget.value.id, {
      result: resolveResult.value,
      note: resolveNote.value.trim() || undefined,
    })
    ElMessage.success(resolveResult.value === 'overturned' ? '申诉成立，工单视同验收通过' : '申诉不成立，维持返工')
    resolveVisible.value = false
    loadManage()
    load()
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    submitting.value = false
  }
}

function openRevisit(row: WorkOrder) {
  revisitTarget.value = row
  revisitNote.value = ''
  revisitVisible.value = true
}

async function confirmRevisit() {
  if (!revisitTarget.value) return
  if (!revisitNote.value.trim()) {
    ElMessage.warning('请填写回访处置说明')
    return
  }
  submitting.value = true
  try {
    await handleRevisit(revisitTarget.value.id, revisitNote.value.trim())
    ElMessage.success('回访已登记')
    revisitVisible.value = false
    loadManage()
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    submitting.value = false
  }
}

/** 维修员优先，没有角色信息时展示全部用户 */
const maintainers = computed(() => {
  const withRole = users.value.filter((u) => (u.roles ?? []).some((r) => r.code === 'maintenance'))
  return withRole.length ? withRole : users.value
})

watch([page, pageSize], () => load())

onMounted(() => {
  ensureMeta()
  loadOptions()
  load()
  loadManage()
})
</script>

<template>
  <div class="page-container">
    <div class="page-header">
      <h2 class="page-title">工单台账</h2>
      <p class="page-desc">按状态、分类、优先级、空间、时间范围与关键字组合筛选，支持分页检索</p>
    </div>

    <el-card shadow="never" class="filter-card">
      <el-form :inline="true" @submit.prevent="search">
        <el-form-item label="状态">
          <el-select v-model="filter.status" multiple collapse-tags collapse-tags-tooltip clearable
            placeholder="全部状态" style="width: 200px">
            <el-option v-for="s in meta.statuses" :key="s.code" :label="s.name" :value="s.code" />
          </el-select>
        </el-form-item>
        <el-form-item label="分类">
          <el-select v-model="filter.category" clearable placeholder="全部分类" style="width: 150px">
            <el-option v-for="c in meta.categories" :key="c.code" :label="c.name" :value="c.code" />
          </el-select>
        </el-form-item>
        <el-form-item label="优先级">
          <el-select v-model="filter.priority" clearable placeholder="全部优先级" style="width: 130px">
            <el-option v-for="p in meta.priorities" :key="p.code" :label="p.name" :value="p.code" />
          </el-select>
        </el-form-item>
        <el-form-item label="空间">
          <el-select v-model="filter.spaceId" filterable clearable placeholder="全部空间"
            style="width: 180px">
            <el-option v-for="s in spaces" :key="s.id" :label="s.name" :value="s.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="维修员">
          <el-select v-model="filter.assigneeId" filterable clearable placeholder="全部维修员"
            style="width: 170px">
            <el-option v-for="u in maintainers" :key="u.id" :label="u.name" :value="u.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="升级">
          <el-select v-model="filter.escalated" clearable placeholder="不限" style="width: 120px">
            <el-option label="已升级" value="true" />
            <el-option label="未升级" value="false" />
          </el-select>
        </el-form-item>
        <el-form-item label="上报日期">
          <el-date-picker v-model="filter.range" type="daterange" value-format="YYYY-MM-DD"
            start-placeholder="开始" end-placeholder="结束" unlink-panels style="width: 240px" />
        </el-form-item>
        <el-form-item label="关键字">
          <el-input v-model="filter.keyword" clearable placeholder="工单号 / 标题 / 描述"
            style="width: 200px" @keyup.enter="search" />
        </el-form-item>
        <el-form-item label="排序">
          <el-select v-model="filter.sort" style="width: 150px">
            <el-option label="最新在前" value="createdDesc" />
            <el-option label="最早在前" value="createdAsc" />
            <el-option label="时限最紧在前" value="slaAsc" />
            <el-option label="优先级最高在前" value="priority" />
          </el-select>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" @click="search">查询</el-button>
          <el-button @click="reset">重置</el-button>
        </el-form-item>
      </el-form>
    </el-card>

    <el-card shadow="never">
      <div class="result-bar">
        <span>共 <b>{{ result.total }}</b> 条</span>
        <span class="result-tip">当前第 {{ result.page }} 页 / 每页 {{ result.pageSize }} 条</span>
      </div>

      <el-table v-loading="loading" :data="result.items" stripe>
        <el-table-column prop="workOrderNo" label="工单号" width="150" />
        <el-table-column prop="title" label="标题" min-width="160" show-overflow-tooltip />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">{{ statusLabel(row.status) }}</template>
        </el-table-column>
        <el-table-column label="分类" width="130">
          <template #default="{ row }">{{ categoryLabel(row.category) }}</template>
        </el-table-column>
        <el-table-column label="优先级" width="90">
          <template #default="{ row }">{{ priorityLabel(row.priority) }}</template>
        </el-table-column>
        <el-table-column label="上报时间" width="170">
          <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="SLA 截止" width="170">
          <template #default="{ row }">{{ formatTime(row.slaDeadline) }}</template>
        </el-table-column>
        <el-table-column label="升级" width="80">
          <template #default="{ row }">
            <el-tag v-if="row.escalated" type="danger" size="small">{{ row.escalateLevel }} 级</el-tag>
            <span v-else>-</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="90" fixed="right">
          <template #default="{ row }">
            <el-button type="info" size="small" link @click="openTimeline(row)">时间线</el-button>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty description="没有符合条件的工单" :image-size="70" />
        </template>
      </el-table>

      <div class="pagination">
        <el-pagination v-model:current-page="page" v-model:page-size="pageSize"
          :page-sizes="[10, 20, 50, 100]" :total="result.total" background
          layout="total, sizes, prev, pager, next, jumper" />
      </div>
    </el-card>

    <el-card v-loading="manageLoading" shadow="never" class="manage-card">
      <template #header>
        <div class="card-header">
          <span>申诉待裁决</span>
          <span class="card-sub">维修员申诉由管理员终裁，成立则视同验收通过</span>
        </div>
      </template>
      <el-table :data="appealList" stripe>
        <el-table-column prop="workOrderNo" label="工单号" width="150" />
        <el-table-column prop="title" label="标题" min-width="150" show-overflow-tooltip />
        <el-table-column label="申诉理由" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ row.appealReason || '-' }}</template>
        </el-table-column>
        <el-table-column label="提出时间" width="160">
          <template #default="{ row }">{{ formatTime(row.appealAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="180" fixed="right">
          <template #default="{ row }">
            <el-button type="primary" size="small" @click="openResolve(row)">裁决</el-button>
            <el-button type="info" size="small" link @click="openTimeline(row)">时间线</el-button>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty description="当前没有待裁决的申诉" :image-size="60" />
        </template>
      </el-table>
    </el-card>

    <el-card v-loading="manageLoading" shadow="never" class="manage-card">
      <template #header>
        <div class="card-header">
          <span>低分回访待处理</span>
          <span class="card-sub">验收评分 ≤2 星自动进入队列，处置后留痕</span>
        </div>
      </template>
      <el-table :data="revisitList" stripe>
        <el-table-column prop="workOrderNo" label="工单号" width="150" />
        <el-table-column prop="title" label="标题" min-width="150" show-overflow-tooltip />
        <el-table-column label="评分" width="80">
          <template #default="{ row }">{{ row.rating ?? '-' }}</template>
        </el-table-column>
        <el-table-column label="评语" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ row.ratingComment || '-' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="180" fixed="right">
          <template #default="{ row }">
            <el-button type="warning" size="small" @click="openRevisit(row)">登记回访</el-button>
            <el-button type="info" size="small" link @click="openTimeline(row)">时间线</el-button>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty description="当前没有待处理的回访" :image-size="60" />
        </template>
      </el-table>
    </el-card>

    <el-dialog v-model="resolveVisible" title="申诉裁决" width="460">
      <el-alert
        v-if="resolveTarget"
        type="info"
        :closable="false"
        show-icon
        class="dialog-tip"
        :title="`工单 ${resolveTarget.workOrderNo}（${resolveTarget.title}）`"
        :description="`申诉理由：${resolveTarget.appealReason || '未填写'}`"
      />
      <el-form label-width="80px">
        <el-form-item label="裁决结果" required>
          <el-radio-group v-model="resolveResult">
            <el-radio value="upheld">不成立，维持返工</el-radio>
            <el-radio value="overturned">成立，视同验收通过</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="说明">
          <el-input v-model="resolveNote" type="textarea" :rows="3" maxlength="500" show-word-limit
            placeholder="补充裁决依据，选填" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="resolveVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="confirmResolve">提交裁决</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="revisitVisible" title="登记回访处置" width="440">
      <el-alert
        v-if="revisitTarget"
        type="warning"
        :closable="false"
        show-icon
        class="dialog-tip"
        :title="`工单 ${revisitTarget.workOrderNo}：${revisitTarget.rating ?? '-'} 星 · ${revisitTarget.ratingComment || '无评语'}`"
      />
      <el-form label-width="90px">
        <el-form-item label="处置说明" required>
          <el-input v-model="revisitNote" type="textarea" :rows="3" maxlength="500" show-word-limit
            placeholder="例如：已电话回访并安排重新保洁" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="revisitVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="confirmRevisit">确认登记</el-button>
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
.filter-card {
  margin-bottom: 12px;
}

.result-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
  font-size: 13px;
  color: #606266;
}

.result-tip {
  color: #909399;
}

.pagination {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}

.manage-card {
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

.dialog-tip {
  margin-bottom: 16px;
}
</style>
