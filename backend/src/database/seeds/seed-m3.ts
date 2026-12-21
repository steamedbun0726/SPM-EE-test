/** WF-5 种子：物业报修参数（M3） */
import { SeedConfig } from './seed-types';

export const M3_CONFIGS: SeedConfig[] = [
  { key: 'WORKORDER_SLA_HOURS', value: '48', description: '工单维修 SLA 兜底小时数（分类未定义时使用，M3）' },
  { key: 'WORKORDER_ESCALATE_HOURS', value: '24', description: '升级后重新计算 SLA 的小时数' },
  { key: 'WORKORDER_MAX_REOPEN', value: '3', description: '同一工单允许的最大返工次数，超过后需升级处理' },
  { key: 'WORKORDER_RESPONSE_RATIO_PERCENT', value: '25', description: '首响时限占解决时限的比例（%），构成双时限考核' },
  { key: 'WORKORDER_SLA_WARN_RATIO', value: '20', description: '剩余时限低于总时长该比例时发出超时预警（%）' },
  { key: 'WORKORDER_MAX_PHOTOS', value: '3', description: '单张工单允许上传的现场照片张数' },
  { key: 'WORKORDER_MAX_APPEAL', value: '2', description: '同一工单允许的维修员申诉次数' },
  { key: 'WORKORDER_REVISIT_RATING', value: '2', description: '验收评分低于等于该值时自动进入回访队列' },
  { key: 'WORKORDER_ETA_MAX_DAYS', value: '30', description: '预计恢复时间最远可填天数' },
  { key: 'WORKORDER_DEGRADE_WINDOW_DAYS', value: '30', description: '重复故障识别的时间窗口（天）' },
  { key: 'WORKORDER_DEGRADE_THRESHOLD', value: '3', description: '窗口期内同空间同分类故障达该次数即标记疑似设备老化' },
  { key: 'WORKORDER_REPORT_WINDOW_DAYS', value: '7', description: '恶意误报限制的统计窗口（天）' },
  { key: 'WORKORDER_MAX_CANCEL_PER_WINDOW', value: '5', description: '窗口期内允许自行取消的工单数上限，超过则限制上报' },
  { key: 'WORKORDER_HOLD_MAX_DAYS', value: '7', description: '挂起最长持续天数，超过仍未恢复则自动升级并通知派单员（M3-14）' },
];
