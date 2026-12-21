/** WF-2 / WF-3 种子：自习室、座位与预约相关参数 */
import { SeedConfig, SeedSpace } from './seed-types';

export const M1_SPACES: SeedSpace[] = [
  {
    code: 'LIB-A-101',
    name: '图书馆自习区 A101',
    type: 'library',
    ownerDept: '',
    openTime: '08:00',
    closeTime: '22:00',
    description: '图书馆一层专用自习区，靠墙座位带插座',
    seats: [
      { seatNo: 'A01', hasSocket: true }, { seatNo: 'A02', hasSocket: true },
      { seatNo: 'A03', hasSocket: false }, { seatNo: 'A04', hasSocket: false },
      { seatNo: 'A05', hasSocket: true }, { seatNo: 'A06', hasSocket: false },
      { seatNo: 'A07', hasSocket: false }, { seatNo: 'A08', hasSocket: true },
      { seatNo: 'A09', hasSocket: false }, { seatNo: 'A10', hasSocket: false },
    ],
  },
  {
    code: 'LIB-A-102',
    name: '图书馆自习区 A102',
    type: 'library',
    ownerDept: '',
    openTime: '08:00',
    closeTime: '22:00',
    description: '图书馆二层自习区',
    seats: [
      { seatNo: 'B01', hasSocket: true }, { seatNo: 'B02', hasSocket: false },
      { seatNo: 'B03', hasSocket: false }, { seatNo: 'B04', hasSocket: true },
      { seatNo: 'B05', hasSocket: false }, { seatNo: 'B06', hasSocket: true },
      { seatNo: 'B07', hasSocket: false }, { seatNo: 'B08', hasSocket: false },
    ],
  },
  {
    code: 'CS-B-201',
    name: '计算机学院自习室 201',
    type: 'study',
    ownerDept: '计算机学院',
    openTime: '09:00',
    closeTime: '21:00',
    description: '院系自习室，仅对本院系同学开放',
    seats: [
      { seatNo: 'C01', hasSocket: true }, { seatNo: 'C02', hasSocket: true },
      { seatNo: 'C03', hasSocket: false }, { seatNo: 'C04', hasSocket: false },
      { seatNo: 'C05', hasSocket: true }, { seatNo: 'C06', hasSocket: false },
    ],
  },
];

export const M1_CONFIGS: SeedConfig[] = [
  { key: 'BOOKING_MAX_HOURS', value: '4', description: '单次预约最大小时数（M1）' },
  { key: 'NO_SHOW_GRACE_MINUTES', value: '15', description: '预约开始后未签到自动取消并记违约的宽限分钟数' },
  { key: 'REMINDER_BEFORE_MINUTES', value: '15', description: '预约开始前提醒的分钟数' },
  { key: 'REMINDER_AFTER_MINUTES', value: '10', description: '预约开始后再次提醒的分钟数' },
];
