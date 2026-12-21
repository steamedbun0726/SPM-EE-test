<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ask, bookSeatAction, close, detail, mine } from '@/api/consult'
import type {
  ConsultData,
  ConsultMessage,
  ConsultSeatBrief,
  ConsultSlot,
  ConsultTicket,
  ConsultTicketStatus,
} from '@/api/consult'

/** 会话气泡（本地视图模型，附带快捷标签与座位卡片） */
interface ChatBubble {
  key: string
  role: 'user' | 'assistant' | 'agent'
  content: string
  createdAt: Date | string
  suggestions?: string[]
  seats?: ConsultSeatBrief[]
  slot?: ConsultSlot | null
}

const statusMap: Record<ConsultTicketStatus, { label: string; type: string }> = {
  open: { label: '进行中', type: 'info' },
  escalated: { label: '待人工', type: 'warning' },
  replied: { label: '已回复', type: 'success' },
  closed: { label: '已关闭', type: 'info' },
}

const messages = ref<ChatBubble[]>([])
const tickets = ref<ConsultTicket[]>([])
const activeTicketId = ref<number | null>(null)
const ticketStatus = ref<ConsultTicketStatus | ''>('')
const draft = ref('')
const sending = ref(false)
const loadingTickets = ref(false)
const loadingDetail = ref(false)
const bookingSeatId = ref<number | null>(null)
const messagesEl = ref<HTMLElement | null>(null)

// 关闭并评价弹窗
const closeVisible = ref(false)
const rating = ref(5)
const comment = ref('')
const closing = ref(false)

/** 当前会话已关闭：禁止继续发送 */
const isClosed = computed(() => ticketStatus.value === 'closed')

/** 已回复状态下高亮最后一条人工消息 */
const highlightKey = computed(() => {
  if (ticketStatus.value !== 'replied') return ''
  for (let i = messages.value.length - 1; i >= 0; i -= 1) {
    if (messages.value[i].role === 'agent') return messages.value[i].key
  }
  return ''
})

function pad(n: number) {
  return String(n).padStart(2, '0')
}

function formatTime(value: string | Date | null) {
  if (!value) return ''
  return new Date(value).toLocaleString('zh-CN', { hour12: false })
}

/** 时段文案，如 2026-12-17 15:00-17:00 */
function slotText(slot?: ConsultSlot | null) {
  if (!slot) return ''
  return `${slot.date} ${pad(slot.startHour)}:00-${pad(slot.endHour)}:00`
}

function ticketStatusMeta(status: ConsultTicketStatus) {
  return statusMap[status] ?? { label: status, type: 'info' }
}

function toBubble(m: ConsultMessage): ChatBubble {
  return { key: `msg-${m.id}`, role: m.role, content: m.content, createdAt: m.createdAt }
}

async function scrollToBottom() {
  await nextTick()
  const el = messagesEl.value
  if (el) el.scrollTop = el.scrollHeight
}

async function loadTickets() {
  loadingTickets.value = true
  try {
    tickets.value = await mine()
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    loadingTickets.value = false
  }
}

/** 首次提问由后端自动建会话，这里只在发送成功后才固定 ticketId */
async function send(text?: string) {
  const content = (text ?? draft.value).trim()
  if (!content || sending.value || isClosed.value) return
  draft.value = ''
  messages.value.push({ key: `local-${Date.now()}-u`, role: 'user', content, createdAt: new Date() })
  scrollToBottom()

  sending.value = true
  try {
    const res = await ask({ content, ticketId: activeTicketId.value ?? undefined })
    activeTicketId.value = res.ticketId
    ticketStatus.value = res.ticketStatus
    const data: ConsultData | undefined = res.data
    messages.value.push({
      key: `local-${Date.now()}-a`,
      role: 'assistant',
      content: res.answer,
      createdAt: new Date(),
      suggestions: res.suggestions ?? [],
      seats: data?.seats ?? [],
      slot: data?.slot ?? null,
    })
    scrollToBottom()
    await loadTickets()
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    sending.value = false
  }
}

/** Enter 发送，Shift + Enter 换行 */
function handleEnter(e: Event | KeyboardEvent) {
  const evt = e as KeyboardEvent
  if (evt.shiftKey) return
  if (evt.isComposing) return
  evt.preventDefault()
  send()
}

/** 切换历史会话 */
async function selectTicket(t: ConsultTicket) {
  if (activeTicketId.value === t.id) return
  loadingDetail.value = true
  try {
    const res = await detail(t.id)
    activeTicketId.value = res.ticket.id
    ticketStatus.value = res.ticket.status
    messages.value = res.messages.map(toBubble)
    scrollToBottom()
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    loadingDetail.value = false
  }
}

/** 新建会话：不预创建工单，首次发送时由后端创建 */
function newSession() {
  activeTicketId.value = null
  ticketStatus.value = ''
  messages.value = []
  draft.value = ''
}

/** 座位卡片「预约此座」：先取摘要，确认后带 confirmed=true 真正下单 */
async function handleBook(seat: ConsultSeatBrief, slot?: ConsultSlot | null) {
  if (!slot) {
    ElMessage.warning('请先告诉我日期与时段，例如「明天下午3点有空座吗」')
    return
  }
  bookingSeatId.value = seat.seatId
  try {
    const preview = await bookSeatAction({
      seatId: seat.seatId,
      date: slot.date,
      startHour: slot.startHour,
      endHour: slot.endHour,
    })
    try {
      await ElMessageBox.confirm(preview.summary, '确认预约', {
        type: 'warning',
        confirmButtonText: '确认预约',
      })
    } catch {
      return
    }
    const res = await bookSeatAction({
      seatId: seat.seatId,
      date: slot.date,
      startHour: slot.startHour,
      endHour: slot.endHour,
      confirmed: true,
    })
    ElMessage.success(res.reservation ? '预约成功，请按时签到' : '预约成功')
    await loadTickets()
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    bookingSeatId.value = null
  }
}

function openClose() {
  if (!activeTicketId.value || isClosed.value) return
  rating.value = 5
  comment.value = ''
  closeVisible.value = true
}

async function confirmClose() {
  if (!activeTicketId.value) return
  closing.value = true
  try {
    await close(activeTicketId.value, { rating: rating.value, comment: comment.value.trim() || undefined })
    ElMessage.success('已关闭会话，感谢你的评价')
    ticketStatus.value = 'closed'
    closeVisible.value = false
    await loadTickets()
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    closing.value = false
  }
}

onMounted(loadTickets)
</script>

<template>
  <div class="page-container">
    <div class="page-header">
      <h2 class="page-title">在线咨询</h2>
      <p class="page-desc">可以问「今天哪有空座」「我的预约」「我的报修工单」「预约规则」，也可以回复「人工」转接管理员</p>
    </div>

    <el-alert
      v-if="ticketStatus === 'escalated'"
      class="status-alert"
      type="warning"
      :closable="false"
      show-icon
      title="已转人工，等待管理员回复"
      description="管理员回复后会在本页与站内通知中提醒你。"
    />
    <el-alert
      v-else-if="ticketStatus === 'replied'"
      class="status-alert"
      type="success"
      :closable="false"
      show-icon
      title="管理员已回复"
      description="请查看下方高亮的人工回复，仍有疑问可继续提问。"
    />
    <el-alert
      v-else-if="ticketStatus === 'closed'"
      class="status-alert"
      type="info"
      :closable="false"
      show-icon
      title="该会话已关闭"
      description="如需继续咨询，请点击右侧「新建会话」。"
    />

    <el-row :gutter="14">
      <el-col :span="17">
        <el-card shadow="never" class="chat-card">
          <div ref="messagesEl" v-loading="loadingDetail" class="chat-body">
            <el-empty
              v-if="!messages.length"
              description="输入你的第一个问题，例如「今天有空座吗」"
              :image-size="70"
            />
            <div
              v-for="m in messages"
              :key="m.key"
              class="msg-row"
              :class="m.role === 'user' ? 'is-mine' : 'is-other'"
            >
              <div class="bubble" :class="[`is-${m.role}`, { 'is-highlight': m.key === highlightKey }]">
                <div v-if="m.role === 'agent'" class="bubble-tag">
                  <el-tag type="success" size="small">人工</el-tag>
                </div>
                <div class="bubble-text">{{ m.content }}</div>

                <!-- 座位小卡片：可直接预约 -->
                <div v-if="m.seats && m.seats.length" class="seat-list">
                  <div v-for="s in m.seats" :key="s.seatId" class="seat-item">
                    <div class="seat-info">
                      <div class="seat-name">
                        {{ s.spaceName }} · {{ s.seatNo }}
                        <el-tag v-if="s.hasSocket" size="small" type="success">靠插座</el-tag>
                      </div>
                      <div class="seat-slot">{{ slotText(m.slot) }}</div>
                    </div>
                    <el-button
                      type="primary"
                      size="small"
                      :loading="bookingSeatId === s.seatId"
                      @click="handleBook(s, m.slot)"
                    >
                      预约此座
                    </el-button>
                  </div>
                </div>

                <!-- 快捷追问标签 -->
                <div v-if="m.suggestions && m.suggestions.length" class="suggests">
                  <el-tag
                    v-for="s in m.suggestions"
                    :key="s"
                    class="suggest-tag"
                    type="primary"
                    effect="plain"
                    size="small"
                    @click="send(s)"
                  >
                    {{ s }}
                  </el-tag>
                </div>

                <div class="bubble-time">{{ formatTime(m.createdAt) }}</div>
              </div>
            </div>
          </div>

          <div class="chat-input">
            <el-input
              v-model="draft"
              type="textarea"
              :rows="3"
              resize="none"
              maxlength="500"
              show-word-limit
              :disabled="sending || isClosed"
              placeholder="输入问题，Enter 发送，Shift + Enter 换行"
              @keydown.enter="handleEnter"
            />
            <div class="chat-input-actions">
              <span class="input-hint">Enter 发送，Shift + Enter 换行</span>
              <el-button type="primary" :loading="sending" :disabled="isClosed" @click="send()">发送</el-button>
            </div>
          </div>
        </el-card>
      </el-col>

      <el-col :span="7">
        <el-card shadow="never" class="ticket-card">
          <template #header>
            <div class="ticket-header">
              <span class="ticket-header-title">我的咨询记录</span>
              <el-button type="primary" link size="small" @click="newSession">新建会话</el-button>
            </div>
          </template>

          <div class="ticket-actions">
            <el-button type="danger" size="small" :disabled="!activeTicketId || isClosed" @click="openClose">
              关闭并评价
            </el-button>
          </div>

          <el-scrollbar max-height="420px">
            <el-empty v-if="!tickets.length && !loadingTickets" description="暂无咨询记录" :image-size="60" />
            <div
              v-for="t in tickets"
              :key="t.id"
              class="ticket-item"
              :class="{ 'is-active': t.id === activeTicketId }"
              @click="selectTicket(t)"
            >
              <div class="ticket-item-top">
                <span class="ticket-question">{{ t.question || '（无首问）' }}</span>
                <el-tag :type="ticketStatusMeta(t.status).type" size="small">
                  {{ ticketStatusMeta(t.status).label }}
                </el-tag>
              </div>
              <div class="ticket-item-meta">
                <span>#{{ t.id }}</span>
                <span>{{ formatTime(t.updatedAt) }}</span>
              </div>
            </div>
          </el-scrollbar>
        </el-card>
      </el-col>
    </el-row>

    <!-- 关闭并评价 -->
    <el-dialog v-model="closeVisible" title="关闭并评价" width="440">
      <el-alert
        type="info"
        :closable="false"
        show-icon
        class="dialog-tip"
        title="关闭后本次会话不可继续发送，如需咨询请新建会话"
      />
      <el-form label-width="70px" class="dialog-form">
        <el-form-item label="满意度">
          <el-rate v-model="rating" :max="5" show-text />
        </el-form-item>
        <el-form-item label="备注">
          <el-input
            v-model="comment"
            type="textarea"
            :rows="3"
            maxlength="200"
            show-word-limit
            placeholder="对本次咨询服务的评价（选填）"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="closeVisible = false">取消</el-button>
        <el-button type="primary" :loading="closing" @click="confirmClose">确认关闭</el-button>
      </template>
    </el-dialog>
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

.status-alert {
  margin-bottom: 12px;
}

.chat-card {
  display: flex;
  flex-direction: column;
}

.chat-body {
  height: 440px;
  overflow: auto;
  padding: 4px 4px 8px;
}

.msg-row {
  display: flex;
  margin-bottom: 14px;
}

.msg-row.is-mine {
  justify-content: flex-end;
}

.msg-row.is-other {
  justify-content: flex-start;
}

.bubble {
  max-width: 76%;
  padding: 10px 12px;
  border-radius: 8px;
  background: #f4f4f5;
  color: #303133;
}

.bubble.is-user {
  background: #409eff;
  color: #fff;
}

.bubble.is-agent {
  background: #f0f9eb;
  border: 1px solid #c2e7b0;
}

.bubble.is-highlight {
  box-shadow: 0 0 0 2px #67c23a;
}

.bubble-tag {
  margin-bottom: 6px;
}

.bubble-text {
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.bubble-time {
  margin-top: 6px;
  font-size: 11px;
  color: #909399;
}

.bubble.is-user .bubble-time {
  color: #e6f2ff;
  text-align: right;
}

.seat-list {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.seat-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  background: #fff;
  border: 1px solid #e4e7ed;
  border-radius: 6px;
}

.seat-name {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
  display: flex;
  align-items: center;
  gap: 6px;
}

.seat-slot {
  margin-top: 2px;
  font-size: 12px;
  color: #909399;
}

.suggests {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.suggest-tag {
  cursor: pointer;
}

.chat-input {
  border-top: 1px solid #f0f2f5;
  padding-top: 12px;
}

.chat-input-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 8px;
}

.input-hint {
  font-size: 12px;
  color: #909399;
}

.ticket-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.ticket-header-title {
  font-weight: 600;
  color: #303133;
}

.ticket-actions {
  margin-bottom: 10px;
}

.ticket-item {
  padding: 8px 10px;
  border: 1px solid #f0f2f5;
  border-radius: 6px;
  margin-bottom: 8px;
  cursor: pointer;
}

.ticket-item:hover {
  background: #f5f7fa;
}

.ticket-item.is-active {
  border-color: #409eff;
  background: #ecf5ff;
}

.ticket-item-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.ticket-question {
  font-size: 13px;
  color: #303133;
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.ticket-item-meta {
  margin-top: 4px;
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: #909399;
}

.dialog-tip {
  margin-bottom: 16px;
}
</style>
