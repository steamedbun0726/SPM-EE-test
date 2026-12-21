/** 种子数据的公共类型（供各模块种子文件复用） */
import { SpaceType } from '../entities/space.entity';

export interface SeedConfig {
  key: string;
  value: string;
  description: string;
}

export interface SeedSpace {
  code: string;
  name: string;
  type: SpaceType;
  ownerDept: string;
  openTime: string;
  closeTime: string;
  description: string;
  seats: Array<{ seatNo: string; hasSocket: boolean }>;
}
