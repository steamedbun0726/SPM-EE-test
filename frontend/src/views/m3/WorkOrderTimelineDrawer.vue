<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { comment, events } from '@/api/m3'
import type { WorkOrderEvent } from '@/api/types'

/**
 * 工单事件时间线（M3-08）+ 留言入口（M3-20）。
 *
 * 后端 events() 与 detail() 共用同一套访问控制，所以这个抽屉可以安全地挂在
 * 任何已经能看到工单的页面上；留言由后端 assertParticipant 判定身份。
 */
const props = defineProps<{
  modelValue: boolean
  workOrderId: number | null
  workOrderNo?: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

const typeLabel: Record<string, string> = {
  reported: '上报',
  dispatched: '派单',
  reassigned: '改派',
  started: '开工',
  completed: '完工',
  accepted: '验收通过',
  rejected: '验收不通过',
  hold_requested: '申请挂起',
  hold_rejected: '驳回挂起',
  hold: '挂起生效',
  resumed: '恢复',
  cancelled: '取消',
  merged: '被合并',
  merge_absorbed: '吸收合并',
  escalated: '超时升级',
  commented: '留言',
  eta_updated: '预计恢复变更',
  appealed: '申诉',
  appeal_resolved: '申诉裁决',
  warned: '超时预警',
  revisited: '回访处置',
  seats_released: '座位释放',
}

const loading = ref(false)
const list = ref<WorkOrderEvent[]>([])
const draft = ref('')
const submitting = ref(false)

function formatTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', { hour12: false })
}

async function load() {
  if (!props.workOrderId) return
  loading.value = true
  try {
    list.value = await events(props.workOrderId)
  } catch {
    list.value = []
  } finally {
    loading.value = false
  }
}

async function submitComment() {
  if (!props.workOrderId) return
  const content = draft.value.trim()
  if (!content) {
    ElMessage.warning('请输入留言内容')
    return
  }
  submitting.value = true
  try {
    await comment(props.workOrderId, content)
    draft.value = ''
    await load()
    ElMessage.success('留言已发送并记入时间线')
  } catch {
    /* 拦截器已统一提示 */
  } finally {
    submitting.value = false
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      draft.value = ''
      load()
    }
  },
)
</script>

<template>
  <el-drawer v-model="visible" :title="`事件时间线 · ${workOrderNo || workOrderId || '-'}`" size="480px">
    <div class="timeline-tip">每次流转、改派、留言与升级都会留痕，按发生顺序排列。</div>

    <el-timeline v-loading="loading">
      <el-timeline-item
        v-for="event in list"
        :key="event.id"
        :timestamp="formatTime(event.createdAt)"
        placement="top"
      >
        <div class="event-card">
          <div class="event-head">
            <span class="event-type">{{ typeLabel[event.type] || event.type }}</span>
            <span v-if="event.fromStatus" class="event-transition">
              {{ event.fromStatus }} → {{ event.toStatus || '-' }}
            </span>
          </div>
          <div class="event-operator">{{ event.operatorName || '系统' }}</div>
          <div v-if="event.note" class="event-note">{{ event.note }}</div>
        </div>
      </el-timeline-item>
    </el-timeline>
    <el-empty v-if="!loading && !list.length" description="暂无事件记录" :image-size="60" />

    <template #footer>
      <div class="comment-box">
        <el-input
          v-model="draft"
          type="textarea"
          :rows="2"
          maxlength="500"
          show-word-limit
          placeholder="写下留言，参与人都会收到站内通知"
        />
        <div class="comment-actions">
          <el-button type="primary" size="small" :loading="submitting" @click="submitComment">
            发送留言
          </el-button>
        </div>
      </div>
    </template>
  </el-drawer>
</template>

<style scoped>
.timeline-tip {
  font-size: 12px;
  color: #909399;
  margin-bottom: 14px;
}

.event-card {
  padding: 8px 10px;
  border: 1px solid #ebeef5;
  border-radius: 4px;
  background: #fff;
}

.event-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.event-type {
  font-weight: 600;
  color: #303133;
}

.event-transition {
  font-size: 11px;
  color: #909399;
}

.event-operator {
  font-size: 12px;
  color: #606266;
  margin-top: 4px;
}

.event-note {
  font-size: 12px;
  color: #606266;
  line-height: 1.6;
  margin-top: 4px;
  white-space: pre-wrap;
  word-break: break-word;
}

.comment-box {
  width: 100%;
}

.comment-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 8px;
}
</style>
