#!/usr/bin/env node
/**
 * chao-cli 发布脚本
 * 每次自动 patch +1（1.0.60 → 1.0.61），带 git 自动提交和失败回滚
 * 用法：npm run publish
 *
 * GitHub push 失败会自动降级：本地 commit 保留，继续走 npm publish，
 * 最后打印手动 push 提示 —— 不会因为 GitHub 认证问题卡死发版。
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
        console.error(`    ${(err.stderr || err.message).trim()}`);
        process.exit(1);
    }
}

/** 尝试 push，失败只 warn 不退出 */
function tryPush(tagOnly = false) {
    const cmds = tagOnly ? ['git push --tags'] : ['git push', 'git push --tags'];
    let allOk = true;
    for (const cmd of cmds) {
        const out = run(cmd, { allowError: true });
        if (out === null) {
            console.error(`    ⚠ ${cmd} 失败（通常是 GitHub 认证问题，不影响 npm publish）`);
            allOk = false;
        } else {
            console.log(`    ✓ ${cmd}`);
        }
    }
    return allOk;
}

function readPkg() { return JSON.parse(fs.readFileSync(PKG_PATH, 'utf8')); }
function writePkg(pkg) { fs.writeFileSync(PKG_PATH, JSON.stringify(pkg, null, 2) + '\n', 'utf8'); }

function bumpPatch(version) {
    const [ma, mi, pa] = version.split('.').map(Number);
    return `${ma}.${mi}.${pa + 1}`;
}

// ===== 主流程 =====

console.log('\n🚀 chao-cli 发布\n');

// ① 清理临时文件 + 自动提交
console.log('① 清理 & 提交...');

const CLEANUP = ['_gen_nuxt', 'package-lock.json', '_openapi_spec.json', '_openapi_spec_clean.json', '_test.mjs'];
for (const item of CLEANUP) {
    const full = path.join(__dirname, item);
    try {
        if (fs.existsSync(full)) {
            if (fs.statSync(full).isDirectory()) fs.rmSync(full, { recursive: true, force: true });
            else fs.unlinkSync(full);
            console.log(`  🧹 ${item}`);
        }
    } catch { /* ignore */ }
}

const pkg = readPkg();
const dirty = run('git status --porcelain', { allowError: true });
if (dirty) {
    console.log('  有未提交的改动，自动提交...');
    run('git add -A');
    run(`git commit -m "chore: 发布 v${pkg.version} 前自动提交"`);
    tryPush();
} else {
    console.log('  ✓ 干净\n');
}

// ② 版本 +0.01
const current = pkg.version;
const next = bumpPatch(current);
console.log(`② 版本 ${current} → ${next}\n`);

pkg.version = next;
writePkg(pkg);

// ③ commit + tag
console.log('③ git...');
run('git add package.json');
run(`git commit -m "chore: release v${next}"`);
run(`git tag v${next}`);

// ④ npm publish（先 publish 确保版本可用，push 失败不阻塞）
console.log('\n④ npm publish...');

// 先检测是否已认证
let alreadyAuth = false;
try { alreadyAuth = !!run('npm whoami', { allowError: true }); } catch { /* ignore */ }

// 优先从环境变量读 token（避免落盘在 ~/.npmrc 可能 registry 不匹配）
const envToken = process.env.NPM_TOKEN;

let otp;
if (alreadyAuth && !envToken) {
    // 已认证但没 token → 需要 OTP（账号开了 2FA）
    process.stdout.write('  2FA 验证码（6 位，直接回车跳过）：');
    otp = await new Promise(resolve => {
        process.stdin.once('data', d => resolve(d.toString().trim()));
    });
    console.log('  ✓ 已登录 npm');
} else if (envToken) {
    console.log('  ✓ 使用环境变量 NPM_TOKEN');
} else {
    console.log('  未登录也没 NPM_TOKEN，需要 OTP...');
    process.stdout.write('  2FA 验证码（6 位）：');
    otp = await new Promise(resolve => {
        process.stdin.once('data', d => resolve(d.toString().trim()));
    });
}

// 拼装 publish 命令（token 通过 --token 内联传递，最稳）
let publishCmd = 'npm publish --access public';
if (envToken) publishCmd += ` --token ${envToken}`;
if (otp) publishCmd += ` --otp ${otp}`;

let publishOk = false;
try {
    run(publishCmd);
    publishOk = true;
} catch (err) {
    console.error('  ✗ npm publish 失败！');
    const stderr = String(err.stderr || '');
    if (stderr.includes('E403') || stderr.includes('Two-factor')) {
        console.error('    ⚠ 2FA / token 权限问题');
        console.error('    → 环境变量 NPM_TOKEN 方式：set NPM_TOKEN=你的token && npm run publish');
        console.error('    → 或检查 token 是否勾了 publish 权限');
    } else if (stderr.includes('E401') || stderr.includes('Unauthorized')) {
        console.error('    ⚠ token 无效：npm login 重新登录');
    } else {
        console.error('    需要先登录 npm：npm login');
    }
}

// ⑤ push + 失败降级
console.log('\n⑤ push 到 GitHub...');
const pushOk = tryPush();

if (publishOk && pushOk) {
    console.log(`\n🎉 v${next} 发布成功！`);
    console.log(`   npm:  https://www.npmjs.com/package/lchao-cli`);
    console.log(`   git:  https://github.com/windcannons/chao-cli`);
} else if (publishOk && !pushOk) {
    console.log(`\n🎉 npm 发布成功（v${next}），但 GitHub push 失败`);
    console.log(`   npm: https://www.npmjs.com/package/lchao-cli`);
    console.log(`\n   💡 手动 push 修复 GitHub 认证后执行：`);
    console.log(`      git push && git push --tags`);
    console.log(`   💡 或切换到 SSH（推荐，免 token）：`);
    console.log(`      git remote set-url origin git@github.com:windcannons/chao-cli.git`);
} else {
    console.error(`\n❌ 发布失败（npm publish 失败）`);
    console.log('  回滚中...');
    run(`git tag -d v${next}`, { allowError: true });
    pkg.version = current;
    writePkg(pkg);
    run('git add package.json');
    run(`git commit -m "chore: revert version to ${current}"`, { allowError: true });
    console.log('  ✓ 已回滚');
    process.exit(1);
}
