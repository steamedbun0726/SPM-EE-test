/** WF-4 种子：可整教室预约的教室与审批参数 */
import { SeedConfig, SeedSpace } from './seed-types';

export const M2_SPACES: SeedSpace[] = [
  {
    code: 'CLASS-301',
    name: '普通教室 301',
    type: 'classroom',
    ownerDept: '',
    openTime: '07:00',
    closeTime: '22:00',
    description: '可整教室预约的普通教室',
    seats: [
      { seatNo: 'D01', hasSocket: false }, { seatNo: 'D02', hasSocket: false },
      { seatNo: 'D03', hasSocket: true }, { seatNo: 'D04', hasSocket: false },
      { seatNo: 'D05', hasSocket: false }, { seatNo: 'D06', hasSocket: true },
      { seatNo: 'D07', hasSocket: false }, { seatNo: 'D08', hasSocket: false },
      { seatNo: 'D09', hasSocket: true }, { seatNo: 'D10', hasSocket: false },
      { seatNo: 'D11', hasSocket: false }, { seatNo: 'D12', hasSocket: true },
    ],
  },
];

export const M2_CONFIGS: SeedConfig[] = [
  { key: 'ROOM_APPROVAL_TIMEOUT_HOURS', value: '2', description: '整教室审批超时自动撤销的小时数（M2）' },
];
