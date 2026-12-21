/** P0 公共层种子：权限、角色、演示账号 */

/** 权限目录（新增权限码必须在这里登记，并同步 docs/public-contracts.md） */
export const PERMISSIONS: Array<{ code: string; name: string; description: string }> = [
  { code: 'user.manage', name: '用户管理', description: '创建/编辑用户与角色分配' },
  { code: 'role.manage', name: '角色管理', description: '维护角色与权限' },
  { code: 'config.manage', name: '系统配置', description: '修改系统参数' },
  { code: 'space.manage', name: '空间管理', description: '登记/注销/维护自习室与教室' },
  { code: 'seat.manage', name: '座位管理', description: '登记/注销/维护座位' },
  { code: 'seat.search', name: '座位查询', description: '搜索可用座位' },
  { code: 'seat.book', name: '座位预约', description: '发起/取消座位预约' },
  { code: 'seat.signin', name: '座位签到', description: '录入签到码签到' },
  { code: 'room.apply', name: '教室预约申请', description: '提交整教室预约申请' },
  { code: 'room.approve', name: '教室审批', description: '审批整教室预约' },
  { code: 'workorder.report', name: '报修上报', description: '上报物业故障' },
  { code: 'workorder.dispatch', name: '工单派单', description: '派单与升级处理' },
  { code: 'workorder.handle', name: '工单处理', description: '维修员接单、完工' },
  { code: 'workorder.accept', name: '工单验收', description: '上报人验收与评价' },
  { code: 'workorder.manage', name: '工单管理', description: '合并、强制处理等管理动作' },
  { code: 'workorder.stats', name: '工单统计', description: '查看工单统计看板' },
  { code: 'consult.reply', name: '咨询回复', description: '查看咨询工单队列并回复' },
  { code: 'stats.view', name: '运营统计', description: '查看预约与工单统计' },
  { code: 'audit.view', name: '审计查看', description: '查看操作审计日志' },
];

/** 角色 → 权限 */
export const ROLES: Array<{ code: string; name: string; description: string; permissions: string[] }> = [
  {
    code: 'admin',
    name: '系统管理员',
    description: '拥有全部权限',
    permissions: PERMISSIONS.map((p) => p.code),
  },
  {
    code: 'room_admin',
    name: '教室管理员',
    description: '管理自习室/座位主数据、审批教室预约、回复咨询、查看统计',
    permissions: [
      'space.manage', 'seat.manage', 'room.approve', 'consult.reply',
      'stats.view', 'audit.view', 'seat.search', 'workorder.report',
      'workorder.handle', 'workorder.accept',
    ],
  },
  {
    code: 'ops',
    name: '运营管理员',
    description: '查看运营统计与审计、查询座位、回复咨询、管理工单',
    permissions: [
      'stats.view', 'audit.view', 'seat.search', 'workorder.report', 'consult.reply',
      'workorder.dispatch', 'workorder.accept', 'workorder.manage', 'workorder.stats',
    ],
  },
  {
    code: 'approver',
    name: '审批员',
    description: '审批整教室预约',
    permissions: ['room.approve', 'seat.search'],
  },
  {
    code: 'maintenance',
    name: '物业维修员',
    description: '接收并处理报修工单',
    permissions: ['seat.search', 'workorder.report', 'workorder.handle'],
  },
  {
    code: 'student',
    name: '学生',
    description: '预约自习座位、提交教室预约申请、上报故障、验收工单、在线咨询',
    permissions: ['seat.search', 'seat.book', 'seat.signin', 'room.apply', 'workorder.report', 'workorder.accept'],
  },
];

/** 演示账号（密码统一见 README） */
export const USERS: Array<{ username: string; password: string; name: string; email: string; department: string; roles: string[] }> = [
  { username: 'admin', password: 'admin123', name: '系统管理员', email: 'admin@campushub.edu', department: '', roles: ['admin'] },
  { username: 'room_admin', password: 'room123', name: '王老师', email: 'room_admin@campushub.edu', department: '教务办公室', roles: ['room_admin'] },
  { username: 'ops', password: 'ops123', name: '李运营', email: 'ops@campushub.edu', department: '后勤保障部', roles: ['ops'] },
  { username: 'maintenance', password: 'maint123', name: '张师傅', email: 'maintenance@campushub.edu', department: '后勤保障部', roles: ['maintenance'] },
  { username: 'approver', password: 'approve123', name: '陈审批', email: 'approver@campushub.edu', department: '教务办公室', roles: ['approver'] },
  { username: 'student', password: 'student123', name: '张三', email: 'student@campushub.edu', department: '计算机学院', roles: ['student'] },
  { username: 'student2', password: 'student123', name: '李四', email: 'student2@campushub.edu', department: '数学学院', roles: ['student'] },
];
