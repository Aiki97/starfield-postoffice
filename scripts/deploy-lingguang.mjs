import { createReadStream, createWriteStream, existsSync, readFileSync, mkdirSync } from 'fs';
import { join, resolve } from 'path';
import { createGzip } from 'zlib';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import tar from 'tar-stream';
import { randomUUID } from 'crypto';

const PROJECT_DIR = resolve('C:\\Users\\1\\Desktop\\星穹邮局');
const PACKAGE_PATH = join(process.env.TEMP || 'C:\\Temp', 'flash-app-source.tar.gz');
const API_BASE = 'https://cognihome.lingguang.com';
const TOKEN = 'ats_OlRJoZ9tlAeJNBSOJ3DKlNAmhZjDWPRe2LlH3InntXM';

// ============================================================
// 1. 打包源码
// ============================================================
async function packSource() {
  console.log('📦 打包源码...');
  
  const excludeDirs = new Set(['.git', 'node_modules', 'dist', 'athyg_v3', 'demo_zip', 'starfield-postoffice', '.trae-html-share-packages', 'workers', 'wasm']);
  const excludeFiles = new Set(['.DS_Store', 'flashapp-artifact.json', 'star_post.db', 'hygdata_v3.csv', 'hyglike_from_athyg_v32.csv.gz']);
  const excludePatterns = [/^\.env/, /\.(pem|key)$/i, /\.zip$/i, /\.csv$/i];

  const pack = tar.pack();
  const gzip = createGzip();
  const dest = createWriteStream(PACKAGE_PATH);

  // 收集所有文件
  async function collectFiles(dir, prefix = '') {
    const fs = await import('fs/promises');
    const entries = await fs.readdir(dir, { withFileTypes: true });
    
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      
      if (excludeDirs.has(entry.name) || excludeFiles.has(entry.name) ||
          excludePatterns.some(p => p.test(entry.name))) {
        continue;
      }
      
      if (entry.isDirectory()) {
        await collectFiles(fullPath, relPath);
      } else if (entry.isFile()) {
        const content = await fs.readFile(fullPath);
        const header = { name: relPath, size: content.length };
        if (entry.name.endsWith('.gz') || entry.name.endsWith('.csv') || entry.name.endsWith('.bin') || entry.name.includes('cover')) {
          header.mode = 0o644;
        }
        pack.entry(header, content);
      }
    }
  }

  await collectFiles(PROJECT_DIR);
  pack.finalize();

  await pipeline(pack, gzip, dest);
  
  const stats = await import('fs/promises').then(f => f.stat(PACKAGE_PATH));
  console.log(`✅ 打包完成: ${PACKAGE_PATH} (${(stats.size / 1024 / 1024).toFixed(2)} MB)`);
  return PACKAGE_PATH;
}

// ============================================================
// 2. 发布到灵光
// ============================================================
async function deployToLingguang(packagePath) {
  console.log('🚀 发布到灵光平台...');
  
  const boundary = `----LingguangFlashApp${randomUUID().replace(/-/g, '')}`;
  const fileBuffer = readFileSync(packagePath);
  
  // 构建 multipart body
  const parts = [];
  
  // preview=true
  parts.push(Buffer.from(`--${boundary}\r\n`));
  parts.push(Buffer.from('Content-Disposition: form-data; name="preview"\r\n\r\n'));
  parts.push(Buffer.from('true\r\n'));
  
  // Filedata
  parts.push(Buffer.from(`--${boundary}\r\n`));
  parts.push(Buffer.from('Content-Disposition: form-data; name="Filedata"; filename="flash-app-source.tar.gz"\r\n'));
  parts.push(Buffer.from('Content-Type: application/gzip\r\n\r\n'));
  parts.push(fileBuffer);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  
  const body = Buffer.concat(parts);
  
  const headers = {
    'Accept': 'application/json, text/plain, */*',
    'Authorization': `Bearer ${TOKEN}`,
    'Origin': 'https://www.lingguang.com',
    'Referer': 'https://www.lingguang.com/',
    'Content-Type': `multipart/form-data; boundary=${boundary}`,
    'Content-Length': body.length.toString(),
  };

  const url = `${API_BASE}/openapi/flashapp/releaseApp.json`;
  
  console.log(`📡 请求 URL: POST ${url}`);
  console.log(`📏 请求体大小: ${(body.length / 1024 / 1024).toFixed(2)} MB`);
  
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body,
  });

  const responseText = await response.text();
  console.log(`📥 HTTP ${response.status}: ${responseText.substring(0, 500)}`);
  
  let data;
  try {
    data = JSON.parse(responseText);
  } catch {
    throw new Error(`响应不是有效 JSON: ${responseText.substring(0, 200)}`);
  }
  
  if (!data.success || data.code !== 'SUCCESS') {
    throw new Error(`发布失败: code=${data.code}, msg=${data.msg}, traceId=${data.traceId}`);
  }
  
  const instanceId = data.result?.instanceId;
  if (!instanceId) {
    throw new Error(`响应缺少 instanceId: ${JSON.stringify(data)}`);
  }
  
  console.log(`✅ 发布成功! instanceId: ${instanceId}`);
  return instanceId;
}

// ============================================================
// 3. 查询发布状态
// ============================================================
async function queryDeployStatus(instanceId) {
  console.log(`\n🔍 查询发布状态: ${instanceId}`);
  
  const url = `${API_BASE}/openapi/flashapp/queryAppInfo.json?instanceId=${encodeURIComponent(instanceId)}`;
  
  const headers = {
    'Accept': 'application/json, text/plain, */*',
    'Authorization': `Bearer ${TOKEN}`,
    'Origin': 'https://www.lingguang.com',
    'Referer': 'https://www.lingguang.com/',
  };

  const response = await fetch(url, { headers });
  const data = await response.json();
  
  console.log(`状态: ${data.result?.status || 'unknown'}`);
  console.log(`完整响应:`, JSON.stringify(data, null, 2));
  
  return data;
}

// ============================================================
// 4. 轮询直到完成
// ============================================================
async function pollUntilPass(instanceId, maxAttempts = 60, intervalMs = 10000) {
  for (let i = 0; i < maxAttempts; i++) {
    const data = await queryDeployStatus(instanceId);
    const status = data.result?.status;
    
    if (status === 'PASS') {
      console.log('\n🎉 发布审核通过!');
      return data;
    }
    
    if (status === 'FAIL' || status === 'fail' || status === 'failed' || status === 'deny') {
      throw new Error(`发布失败: ${data.msg || '未知错误'}`);
    }
    
    if (i < maxAttempts - 1) {
      const waitSeconds = intervalMs / 1000;
      console.log(`⏳ 等待中... (${i + 1}/${maxAttempts}, 每${waitSeconds}秒查询一次)`);
      await new Promise(r => setTimeout(r, intervalMs));
    }
  }
  
  throw new Error(`查询超时: ${maxAttempts * intervalMs / 1000}秒后状态仍未变为 PASS`);
}

// ============================================================
// 主流程
// ============================================================
async function main() {
  try {
    console.log('=== 星穹邮局 · 灵光闪应用部署 ===\n');
    
    // 1. 打包
    const packagePath = await packSource();
    
    // 2. 发布（预览）
    const instanceId = await deployToLingguang(packagePath);
    
    // 3. 轮询查询
    const result = await pollUntilPass(instanceId);
    
    console.log('\n=== 部署成功 ===');
    console.log(`应用名称: ${result.result.name}`);
    console.log(`应用 ID: ${result.result.artifactId}`);
    console.log(`版本号: ${result.result.artifactVersion}`);
    
    // 保存 artifactId
    const artifactId = result.result.artifactId;
    const fs = await import('fs/promises');
    const identityPath = join(PROJECT_DIR, 'flashapp-artifact.json');
    await fs.writeFile(identityPath, JSON.stringify({
      schemaVersion: 1,
      environment: 'pre',
      artifactId,
    }, null, 2));
    console.log(`\n✅ 应用身份已保存至: ${identityPath}`);
    
  } catch (err) {
    console.error(`\n❌ 部署失败:`, err.message);
    process.exit(1);
  }
}

main();