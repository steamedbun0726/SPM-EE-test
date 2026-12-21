<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { close, detail, queue, reply } from '@/api/consult'
import type { ConsultMessage, ConsultTicket, ConsultTicketStatus } from '@/api/consult'

const statusOptions = [
  { label: '待处理', value: 'escalated' },
  { label: '已回复', value: 'replied' },
  { label: '已关闭', value: 'closed' },
  { label: '全部', value: 'all' },
]

const statusMap: Record<ConsultTicketStatus, { label: string; type: string }> = {
  open: { label: '进行中', type: 'info' },
  escalated: { label: '待人工处理', type: 'warning' },
  replied: { label: '已回复', type: 'success' },
  closed: { label: '已关闭', type: 'info' },
}

const intentMap: Record<string, string> = {
  query_seats: '查空座',
  query_my_reservations: '查我的预约',
  query_room_requests: '查教室申请',
  query_work_orders: '查报修工单',
  howto: '规则说明',
  book_seat: '预约意图',
  cancel_reservation: '取消意图',
  handoff: '转人工',
  unknown: '未识别',
}

const roleMap: Record<string, string> = {
  user: '提问人',
  assistant: '智能助手',
  agent: '人工回复',
}

const loading = ref(false)
const filter = ref('escalated')
const list = ref<ConsultTicket[]>([])

// 详情抽屉
const drawerVisible = ref(false)
const drawerLoading = ref(false)
const current = ref<ConsultTicket | null>(null)
const messages = ref<ConsultMessage[]>([])
const replyText = ref('')
const submitting = ref(false)

function formatTime(value: string | Date | null) {
  if (!value) return '-'
  return new Date(value).toLocaleString('zh-CN', { hour12: false })
}

function intentText(intent: string) {
  return intentMap[intent] || intent || '-'
}

function statusMeta(status: ConsultTicketStatus) {
  return statusMap[status] ?? { label: status, type: 'info' }
}

function messageType(role: string) {
  if (role === 'agent') return 'success'
  if (role === 'user') return 'primary'
  return 'info'
}

async function load() {
  loading.value = true
  try {
    list.value = await queue(filter.value)
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    loading.value = false
  }
}

async function openDetail(row: ConsultTicket) {
  drawerVisible.value = true
  drawerLoading.value = true
  replyText.value = ''
  try {
    const res = await detail(row.id)
    current.value = res.ticket
    messages.value = res.messages
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    drawerLoading.value = false
  }
}

async function submitReply() {
  if (!current.value) return
  const content = replyText.value.trim()
  if (!content) {
    ElMessage.warning('请填写回复内容')
    return
  }
  submitting.value = true
  try {
    await reply(current.value.id, { content })
    ElMessage.success('回复已发送，已通知提问人')
    replyText.value = ''
    await refreshCurrent()
    await load()
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    submitting.value = false
  }
}

async function handleClose() {
  if (!current.value) return
  try {
    await ElMessageBox.confirm(`确认直接结单 #${current.value.id}？结单后提问人无法继续该会话。`, '直接结单', {
      type: 'warning',
      confirmButtonText: '确认结单',
    })
  } catch {
    return
  }
  submitting.value = true
  try {
    await close(current.value.id)
    ElMessage.success('已结单')
    await refreshCurrent()
    await load()
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    submitting.value = false
  }
}

/** 刷新抽屉内的工单与消息 */
async function refreshCurrent() {
  if (!current.value) return
  const res = await detail(current.value.id)
  current.value = res.ticket
  messages.value = res.messages
}

onMounted(load)
</script>

<template>
  <div class="page-container">
    <div class="page-header">
      <h2 class="page-title">咨询工单</h2>
      <p class="page-desc">处理转人工的咨询：查看会话时间线后回复，或直接结单</p>
    </div>

    <el-card shadow="never">
      <div class="toolbar">
        <el-radio-group v-model="filter" @change="load">
          <el-radio-button v-for="opt in statusOptions" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </el-radio-button>
        </el-radio-group>
      </div>

      <el-table v-loading="loading" :data="list" stripe class="clickable-table" @row-click="openDetail">
        <el-table-column prop="id" label="ID" width="80" />
        <el-table-column prop="userName" label="提问人" width="120" />
        <el-table-column prop="department" label="院系" width="150" show-overflow-tooltip />
        <el-table-column prop="question" label="首问摘要" min-width="220" show-overflow-tooltip />
        <el-table-column label="意图" width="120">
          <template #default="{ row }">{{ intentText(row.intent) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="110">
          <template #default="{ row }">
            <el-tag :type="statusMeta(row.status).type" size="small">{{ statusMeta(row.status).label }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="更新时间" width="170">
          <template #default="{ row }">{{ formatTime(row.updatedAt) }}</template>
        </el-table-column>
        <template #empty>
          <el-empty description="当前没有符合条件的咨询工单" :image-size="70" />
        </template>
      </el-table>
    </el-card>

    <el-drawer v-model="drawerVisible" title="咨询详情" size="46%">
      <div v-loading="drawerLoading">
        <template v-if="current">
          <el-descriptions :column="2" border>
            <el-descriptions-item label="工单 ID">{{ current.id }}</el-descriptions-item>
            <el-descriptions-item label="状态">
              <el-tag :type="statusMeta(current.status).type" size="small">
                {{ statusMeta(current.status).label }}
              </el-tag>
            </el-descriptions-item>
            <el-descriptions-item label="提问人">{{ current.userName }}</el-descriptions-item>
            <el-descriptions-item label="院系">{{ current.department || '-' }}</el-descriptions-item>
            <el-descriptions-item label="意图">{{ intentText(current.intent) }}</el-descriptions-item>
            <el-descriptions-item label="创建时间">{{ formatTime(current.createdAt) }}</el-descriptions-item>
            <el-descriptions-item label="首问内容" :span="2">{{ current.question || '-' }}</el-descriptions-item>
            <el-descriptions-item label="转人工原因" :span="2">{{ current.escalateReason || '-' }}</el-descriptions-item>
            <el-descriptions-item label="最近回复" :span="2">{{ current.replyContent || '-' }}</el-descriptions-item>
            <el-descriptions-item label="评价">{{ current.rating ?? '-' }}</el-descriptions-item>
            <el-descriptions-item label="评价备注">{{ current.ratingComment || '-' }}</el-descriptions-item>
          </el-descriptions>

          <div class="section-title">会话时间线</div>
          <el-timeline>
            <el-timeline-item
              v-for="m in messages"
              :key="m.id"
              :timestamp="formatTime(m.createdAt)"
              :type="messageType(m.role)"
              placement="top"
            >
              <div class="timeline-role">{{ roleMap[m.role] || m.role }}</div>
              <div class="timeline-content">{{ m.content }}</div>
            </el-timeline-item>
          </el-timeline>
          <el-empty v-if="!messages.length" description="暂无会话消息" :image-size="60" />

          <div class="section-title">人工回复</div>
          <el-input
            v-model="replyText"
            type="textarea"
            :rows="4"
            resize="none"
            maxlength="500"
            show-word-limit
            :disabled="current.status === 'closed'"
            placeholder="填写给提问人的回复内容，提交后会写入会话并通知对方"
          />
          <div class="drawer-actions">
            <el-button type="danger" :disabled="current.status === 'closed'" :loading="submitting" @click="handleClose">
              直接结单
            </el-button>
            <el-button
              type="primary"
              :disabled="current.status === 'closed'"
              :loading="submitting"
              @click="submitReply"
            >
              提交回复
            </el-button>
          </div>
        </template>
      </div>
    </el-drawer>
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

.toolbar {
  margin-bottom: 14px;
}

.clickable-table :deep(.el-table__row) {
  cursor: pointer;
}

.section-title {
  margin: 18px 0 10px;
  font-size: 14px;
  font-weight: 600;
  color: #303133;
}

.timeline-role {
  font-size: 12px;
  color: #909399;
  margin-bottom: 2px;
}

.timeline-content {
  font-size: 13px;
  color: #303133;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.drawer-actions {
  margin-top: 14px;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
</style>
