#!/usr/bin/env node
/**
 * chao-cli 发布脚本
 * 每次自动 patch +1（1.0.60 → 1.0.61），带 git 安全检查和失败回滚
 * 用法：npm run publish
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const __dirname = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
const PKG_PATH = path.join(__dirname, 'package.json');

function run(cmd, opts = {}) {
    console.log(`  › ${cmd}`);
    try {
        return execSync(cmd, {
            cwd: __dirname,
            stdio: 'pipe',
            encoding: 'utf8',
            shell: true,
            ...opts,
        }).trim();
    } catch (err) {
        if (opts.allowError) return null;
        console.error(`  ✗ 命令失败: ${cmd}`);
        console.error(`    ${err.stderr || err.message}`);
        process.exit(1);
    }
}

function readPkg() { return JSON.parse(fs.readFileSync(PKG_PATH, 'utf8')); }
function writePkg(pkg) { fs.writeFileSync(PKG_PATH, JSON.stringify(pkg, null, 2) + '\n', 'utf8'); }

function bumpPatch(version) {
    const [ma, mi, pa] = version.split('.').map(Number);
    return `${ma}.${mi}.${pa + 1}`;
}

// ===== 主流程 =====

console.log('\n🚀 chao-cli 发布\n');

// ① 清理临时文件 + 提交所有改动
console.log('① 清理 & 提交...');

// 自动清理常见临时目录/文件
const CLEANUP = ['_gen_nuxt', 'package-lock.json', '_openapi_spec.json', '_openapi_spec_clean.json', '_test.mjs'];
for (const item of CLEANUP) {
    const full = path.join(__dirname, item);
    try {
        if (fs.existsSync(full)) {
            if (fs.statSync(full).isDirectory()) fs.rmSync(full, { recursive: true, force: true });
            else fs.unlinkSync(full);
            console.log(`  🧹 删除临时: ${item}`);
        }
    } catch { /* ignore */ }
}

// 先读当前版本（commit message 要用）
const pkg = readPkg();

const dirty = run('git status --porcelain', { allowError: true });
if (dirty) {
    console.log('  有未提交的改动，自动提交...');
    run('git add -A');
    run(`git commit -m "chore: 发布 v${pkg.version} 前自动提交"`);
    run('git push');
    console.log('  ✓ 已推送\n');
} else {
    console.log('  ✓ 工作区干净\n');
}

// ② 版本 +0.01
const current = pkg.version;
const next = bumpPatch(current);
console.log(`② 版本 ${current} → ${next}\n`);

pkg.version = next;
writePkg(pkg);
console.log('  ✓ package.json\n');

// ③ commit + tag + push
console.log('③ git...');
run('git add package.json');
run(`git commit -m "chore: release v${next}"`);
run(`git tag v${next}`);
run('git push');
run('git push --tags');
console.log('  ✓ 已推送\n');

// ④ npm publish
console.log('④ npm publish...');
try {
    run('npm publish --access public');
    console.log(`\n🎉 v${next} 发布成功！  https://www.npmjs.com/package/lchao-cli\n`);
} catch (err) {
    console.error('\n  ✗ npm publish 失败！');
    console.error('    需要先登录：npm login');
    console.error('    或检查版本号是否已存在');
    console.log('  ↩ 回滚中...');
    run(`git tag -d v${next}`, { allowError: true });
    run(`git push origin :refs/tags/v${next}`, { allowError: true });
    pkg.version = current;
    writePkg(pkg);
    run('git add package.json');
    run(`git commit -m "chore: revert version to ${current}"`);
    run('git push');
    console.log('  ✓ 已回滚');
    process.exit(1);
}
