#!/usr/bin/env node
/**
 * chao-cli 发布脚本
 * 每次自动 patch +1（1.0.60 → 1.0.61），带 git 自动提交和失败回滚
 * 用法：npm run release
 *
 * 认证：.npmrc 里配置 bypass2FA 的 Granular Access Token，publish 无需 OTP
 *   //registry.npmjs.org/:_authToken=npm_xxxxxxxxxxxxxxxxxx
 */

import fs from 'fs';
import path from 'path';
import readline from 'readline/promises';
import { execSync } from 'child_process';

const __dirname = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
const PKG_PATH = path.join(__dirname, 'package.json');

// 交互式提问；非 TTY（CI / 管道）直接跳过，返回空串
async function ask(question) {
    if (!process.stdin.isTTY) return '';
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
        return (await rl.question(question)).trim();
    } finally {
        rl.close();
    }
}

// 通过 stdin 传多行文本，避免 commit / tag message 的引号转义问题
function runInput(cmd, input) {
    console.log(`  › ${cmd}`);
    try {
        execSync(cmd, {
            cwd: __dirname,
            input,
            encoding: 'utf8',
            stdio: ['pipe', 'pipe', 'pipe'],
        });
        return true;
    } catch (err) {
        const stderr = String(err.stderr || err.message).trim();
        console.error(`  ✗ 命令失败: ${cmd}`);
        console.error(`    ${stderr}`);
        process.exit(1);
    }
}

function run(cmd, opts = {}) {
    console.log(`  › ${cmd}`);
    try {
        const out = execSync(cmd, {
            cwd: __dirname,
            stdio: 'pipe',
            encoding: 'utf8',
            shell: true,
            ...opts,
        }).trim();
        return opts.raw ? { ok: true, out, err: '' } : out;
    } catch (err) {
        const stderr = String(err.stderr || err.message).trim();
        // raw: 返回结果对象，由调用方自己判断（用于需要回滚的场景）
        if (opts.raw) return { ok: false, out: '', err: stderr };
        if (opts.allowError) return null;
        console.error(`  ✗ 命令失败: ${cmd}`);
        console.error(`    ${stderr}`);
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

// ⓪ 本次更新说明（用于 commit message 和 tag 注释）
const note = await ask('📝 本次更新内容（回车跳过）：');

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
const commitMsg = note ? `chore: release v${next}\n\n${note}` : `chore: release v${next}`;
runInput('git commit -F -', commitMsg);

// tag 存在先删再建（之前失败的脚本可能残留了）
const tagExists = run(`git tag -l v${next}`, { allowError: true });
if (tagExists) {
    run(`git tag -d v${next}`);
}
runInput(`git tag -a v${next} -F -`, note ? `v${next}\n\n${note}` : `v${next}`);

// ④ npm publish（--ignore-scripts 避免触发 package.json 里的 publish hook）
console.log('\n④ npm publish...');

// 发布成功不代表真的到公开 registry：直接查 registry（绕过 npm 本地缓存 + 重试）
async function isOnRegistry(name, version) {
    const url = `https://registry.npmjs.org/${encodeURIComponent(name)}/${version}`;
    for (let i = 0; i < 4; i++) {
        try {
            const res = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
            if (res.status === 200) return true;
        } catch { /* 网络抖动，重试 */ }
        await new Promise((r) => setTimeout(r, 2000));
    }
    return false;
}

const pub = run('npm publish --access public --ignore-scripts', { raw: true });
let publishOk = pub.ok;
let staged = false;

if (publishOk) {
    console.log('  › 校验 registry...');
    publishOk = await isOnRegistry(pkg.name, next);
    if (!publishOk) {
        staged = true;
        console.log(`  ⏳ 已进入 npm 暂存区：${next}（等待审批）`);
    } else {
        console.log(`  ✓ registry 已可查：${next}`);
    }
}

if (!publishOk && !staged) {
    if (pub.err.includes('EOTP')) {
        console.error('\n  ✗ 需要 2FA 验证码（EOTP）');
        console.error('    原因：.npmrc 里的 token 没有开启 "Bypass 2FA"，且账号 2FA 为 auth-and-writes');
        console.error('    解决：npm 网站 → 2FA 设置 → 改为 Authorization only');
    } else if (pub.err.includes('E_STAGE_REQUIRED')) {
        console.error('\n  ✗ 该 token 只能发布到暂存区（E_STAGE_REQUIRED）');
        console.error('    原因：带 Bypass 2FA 的 Granular Token 被 npm 限制为分阶段发布');
        console.error('    解决：npm 网站 → 2FA 设置 → 改为 Authorization only，');
        console.error('         再新建一个不带 Bypass 2FA 的 Granular Token（Packages 读写）');
    } else if (pub.err.includes('E409')) {
        console.error('\n  ✗ 该版本号已存在于暂存区（E409）');
        console.error('    解决：先审批或删除暂存版本，或改用新版本号发布');
    } else if (pub.err.includes('E403')) {
        console.error('\n  ✗ npm 认证失败：token 无效或无发布权限');
        console.error('    生成 token：https://www.npmjs.com/settings/lchao/tokens');
    } else if (pub.err.includes('E401')) {
        console.error('\n  ✗ token 无效：npm login 重新登录');
    } else {
        console.error('\n  ✗ npm publish 失败');
        console.error(pub.err);
    }
}

// ⑤ push + 降级
console.log('\n⑤ push 到 GitHub...');
const pushOk = tryPush();

if (staged) {
    // 暂存发布不是失败：版本已上传，只差在 npm 网站点一次 Approve
    console.log(`\n⏳ v${next} 已提交到 npm 暂存区，等待审批`);
    console.log(`   审批：https://www.npmjs.com/package/${pkg.name} → Staged versions → Approve`);
    console.log(`   审批通过后即为正式版本，本地版本号保持 ${next}`);
    if (!pushOk) console.log('   另：GitHub tag 未推送，稍后执行 git push --tags');
} else if (publishOk && pushOk) {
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
