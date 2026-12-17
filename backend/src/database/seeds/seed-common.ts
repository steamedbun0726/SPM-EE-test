/** 跨模块公共参数：外部推送（默认关闭，避免开发环境误发） */
import { SeedConfig } from './seed-types';

export const COMMON_CONFIGS: SeedConfig[] = [
  { key: 'PUSH_ENABLED', value: 'false', description: '外部推送总开关（true 时尝试邮件/微信渠道）' },
  { key: 'PUSH_EMAIL_ENABLED', value: 'false', description: '邮件推送开关（需同时配置 SMTP_HOST）' },
  { key: 'SMTP_HOST', value: '', description: 'SMTP 服务器地址' },
  { key: 'SMTP_PORT', value: '587', description: 'SMTP 端口（465 为 SSL）' },
  { key: 'SMTP_USER', value: '', description: 'SMTP 用户名（留空为匿名）' },
  { key: 'SMTP_PASS', value: '', description: 'SMTP 密码' },
  { key: 'SMTP_FROM', value: 'no-reply@campushub.edu', description: '邮件发件人' },
  { key: 'PUSH_WECHAT_ENABLED', value: 'false', description: '微信服务号推送开关（需配置 APPID/SECRET）' },
  { key: 'WECHAT_APPID', value: '', description: '微信服务号 AppID' },
  { key: 'WECHAT_SECRET', value: '', description: '微信服务号 AppSecret' },
  { key: 'WECHAT_TEMPLATE_ID', value: '', description: '模板消息模板 ID' },
  { key: 'WECHAT_DEMO_OPENID', value: '', description: '演示用接收 openid（正式版由账号绑定获得）' },
];
