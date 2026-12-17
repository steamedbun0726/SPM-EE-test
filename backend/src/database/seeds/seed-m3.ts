/** WF-5 种子：物业报修 SLA 参数 */
import { SeedConfig } from './seed-types';

export const M3_CONFIGS: SeedConfig[] = [
  { key: 'WORKORDER_SLA_HOURS', value: '48', description: '工单维修 SLA 小时数，超时升级（M3）' },
  { key: 'WORKORDER_ESCALATE_HOURS', value: '24', description: '升级后重新计算 SLA 的小时数' },
];
