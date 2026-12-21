/**
 * 种子数据聚合入口。
 * 各模块的种子放在自己的文件里（seed-rbac / seed-m1 / seed-m2 / seed-m3 / seed-common），
 * 本文件只做组装，避免多人在同一份数据里改出冲突。
 */
import { PERMISSIONS, ROLES, USERS } from './seed-rbac';
import { M1_CONFIGS, M1_SPACES } from './seed-m1';
import { M2_CONFIGS, M2_SPACES } from './seed-m2';
import { M3_CONFIGS } from './seed-m3';
import { COMMON_CONFIGS } from './seed-common';
import { SeedConfig, SeedSpace } from './seed-types';

export { PERMISSIONS, ROLES, USERS };

/** 空间与座位：自习室（M1）+ 教室（M2） */
export const SPACES: SeedSpace[] = [...M1_SPACES, ...M2_SPACES];

/** 系统参数：各模块参数 + 跨模块公共参数 */
export const SYSTEM_CONFIGS: SeedConfig[] = [
  ...M1_CONFIGS,
  ...M2_CONFIGS,
  ...M3_CONFIGS,
  ...COMMON_CONFIGS,
];
