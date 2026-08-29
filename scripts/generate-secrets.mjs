/**
 * 星穹邮局 · 安全密钥生成工具
 *
 * 运行：node scripts/generate-secrets.mjs
 * 生成：ENCRYPT_KEY（64 位 hex）/ ADMIN_TOKEN / WS_TOKEN 三个随机值，
 * 并打印可复制到 .env 的配置块。
 */
import crypto from 'crypto';

const hex64 = crypto.randomBytes(32).toString('hex');
const token1 = crypto.randomBytes(24).toString('base64url');
const token2 = crypto.randomBytes(12).toString('base64url');
const token3 = crypto.randomBytes(12).toString('base64url');

console.log('====================================================');
console.log('  星穹邮局 · 生成的安全配置（复制到 .env）');
console.log('====================================================');
console.log('');
console.log('# 信件内容加密密钥（64 位 hex，AES-256-GCM）');
console.log('ENCRYPT_KEY=' + hex64);
console.log('');
console.log('# 管理端鉴权（统计看板/安全自查）');
console.log('ADMIN_TOKEN=' + token1);
console.log('');
console.log('# WebSocket 中继 token（手机遥控/投影）');
console.log('WS_TOKEN=' + token2);
console.log('');
console.log('# 前端 WS token（与 WS_TOKEN 一致，构建时注入）');
console.log('VITE_WS_TOKEN=' + token2);
console.log('');
console.log('====================================================');
console.log('⚠️ 请妥善保管，不要提交到 git。泄露后请重新生成并轮换。');
