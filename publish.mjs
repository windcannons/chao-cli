#!/usr/bin/env node
/**
 * chao-cli 发布脚本
 * 每次自动 patch +1（1.0.64 → 1.0.65），带 git 自动提交和失败回滚
 * 用法：npm run publish
 *
 * 2FA 方式：
 *   - 脚本会在 publish 前问你要 OTP（手机 Authenticator App 上的 6 位数字）
 *   - 或提前设环境变量：set NPM_OTP=123456 && npm run publish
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

function tryPush() {
    const cmds = ['git push', 'git push --tags'];
    let allOk = true;
    for (const cmd of cmds) {
        const out = run(cmd, { allowError: true });
        if (out === null) {
            console.error(`    ⚠ ${cmd} 失败（GitHub 认证问题，不影响 npm publish）`);
            allOk = false;
        } else {
            console.log(`    ✓ ${cmd}`);
        }
    }
    return allOk;
}

function readPkg() { return JSON.parse(fs.readFileSync(PKG_PATH, 'utf8')); }
function writePkg(pkg) { fs.writeFileSync(PKG_PATH, JSON.stringify(pkg, null, 2) + '\n', 'utf8'); }

function bumpPatch(v) {
    const [ma, mi, pa] = v.split('.').map(Number);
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
if (run('git status --porcelain', { allowError: true })) {
    console.log('  有未提交的改动，自动提交...');
    run('git add -A');
    run(`git commit -m "chore: 发布 v${pkg.version} 前自动提交"`);
    tryPush();
} else {
    console.log('  ✓ 干净');
}

// ② 版本 +0.01
const current = pkg.version;
const next = bumpPatch(current);
console.log(`\n② 版本 ${current} → ${next}\n`);
pkg.version = next;
writePkg(pkg);

// ③ commit + tag
console.log('③ git...');
run('git add package.json');
run(`git commit -m "chore: release v${next}"`);
run(`git tag v${next}`);

// ④ npm publish（脚本会问 OTP）
console.log('\n④ npm publish...');

let otp = process.env.NPM_OTP;
if (!otp) {
    process.stdout.write('  2FA 验证码（手机 Authenticator App 上的 6 位数字）：');
    otp = await new Promise(resolve => {
        process.stdin.once('data', d => resolve(d.toString().trim()));
    });
} else {
    console.log('  ✓ 使用环境变量 NPM_OTP');
}

let publishCmd = 'npm publish --access public';
if (otp) publishCmd += ` --otp ${otp}`;

let publishOk = false;
try {
    run(publishCmd);
    publishOk = true;
} catch (err) {
    const stderr = String(err.stderr || err.message);
    if (stderr.includes('E403')) {
        console.error('\n  ✗ OTP 可能输错了（6 位，App 上每 30 秒跳一次），再跑一次');
    } else if (stderr.includes('E401') || stderr.includes('Unauthorized')) {
        console.error('\n  ✗ 先登录 npm：npm login');
    } else {
        console.error('\n  ✗ npm publish 失败');
        console.error(stderr);
    }
}

// ⑤ push + 降级
console.log('\n⑤ push 到 GitHub...');
const pushOk = tryPush();

if (publishOk && pushOk) {
    console.log(`\n🎉 v${next} 发布成功！`);
    console.log(`   npm:  https://www.npmjs.com/package/lchao-cli`);
} else if (publishOk && !pushOk) {
    console.log(`\n🎉 npm 已发布 v${next}，但 GitHub push 失败`);
    console.log(`   手动补推：git push && git push --tags`);
    console.log(`   或换 SSH：git remote set-url origin git@github.com:windcannons/chao-cli.git`);
} else {
    console.error(`\n❌ 发布失败，回滚中...`);
    run(`git tag -d v${next}`, { allowError: true });
    pkg.version = current;
    writePkg(pkg);
    run('git add package.json');
    run(`git commit -m "chore: revert version to ${current}"`, { allowError: true });
    console.log('  ✓ 已回滚');
    process.exit(1);
}
