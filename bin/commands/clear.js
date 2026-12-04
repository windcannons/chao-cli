import fs from 'fs';
import path from 'path';
import inquirer from 'inquirer';

// 依赖与锁文件（默认不删除，需要 --locks）
const lockFiles = [
    'package-lock.json',
    'npm-shrinkwrap.json',
    'yarn.lock',
    'pnpm-lock.yaml',
    'bun.lockb'
];

// 依赖目录、构建产物与缓存目录
const cacheDirs = [
    'node_modules',
    'dist',
    'build',
    '.cache',
    '.vite',
    '.turbo',
    '.parcel-cache',
    '.next',
    '.nuxt',
    '.output',
    '.svelte-kit',
    '.angular',
    'coverage',
    '.nyc_output',
    '.eslintcache',
    '.stylelintcache'
];

function removeTarget(target, name) {
    if (!fs.existsSync(target)) return false;
    try {
        fs.rmSync(target, { recursive: true, force: true });
        console.log(`已删除 ${name}`);
        return true;
    } catch (err) {
        console.error(`删除 ${name} 失败：${err.message}`);
        return false;
    }
}

export default async function clear(options = {}) {
    const cwd = process.cwd();
    const targets = [...cacheDirs];

    if (options.locks) {
        targets.push(...lockFiles);
    }

    // 根目录下的 TypeScript 增量编译缓存，如 tsconfig.tsbuildinfo
    for (const name of fs.readdirSync(cwd)) {
        if (name.endsWith('.tsbuildinfo')) targets.push(name);
    }

    const existing = targets.filter((name) => fs.existsSync(path.join(cwd, name)));
    if (existing.length === 0) {
        console.log('没有需要清理的依赖或缓存文件');
        return;
    }

    console.log('将删除以下内容：');
    for (const name of existing) console.log(`  ${name}`);
    if (!options.locks) {
        console.log('提示：lockfile 默认保留，如需一并删除请加 --locks');
    }

    let confirmed = false;
    try {
        const answers = await inquirer.prompt([
            {
                type: 'confirm',
                name: 'confirmed',
                message: `确认清理以上 ${existing.length} 项？`,
                default: false
            }
        ]);
        confirmed = answers.confirmed;
    } catch (err) {
        // 用户按 Ctrl+C 取消
        if (err && err.name === 'ExitPromptError') {
            console.log('\n操作已取消');
            process.exitCode = 130;
            return;
        }
        throw err;
    }

    if (!confirmed) {
        console.log('已取消');
        return;
    }

    let removed = 0;
    for (const name of existing) {
        if (removeTarget(path.join(cwd, name), name)) removed++;
    }

    if (removed === 0) {
        console.log('没有需要清理的依赖或缓存文件');
    }
}
