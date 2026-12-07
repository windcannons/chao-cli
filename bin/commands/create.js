import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import degit from 'degit';
import ora from 'ora'; // 引入 ora 进行 loading 效果
import inquirer from 'inquirer';

// 模板源：优先 Gitee（国内速度快），失败后回退 GitHub
const TEMPLATE_SOURCES = {
    Vue: [
        'https://gitee.com/lc2717741632/vue3-template.git',
        'https://github.com/windcannons/vue3Template.git'
    ],
    Nuxt3: [
        'https://gitee.com/lc2717741632/nuxt3template.git',
        'https://github.com/windcannons/nuxt3Template.git'
    ],
    UniApp: [
        'https://gitee.com/lc2717741632/newunitemplate.git',
        'https://github.com/windcannons/newUniTemplate.git'
    ],
    Admin: [
        'https://gitee.com/lc2717741632/admin-template',
        'https://github.com/windcannons/adminTemplate'
    ]
};

// 生成项目时允许目录中已存在的系统/编辑器元数据
const IGNORED_ENTRIES = new Set([
    '.git',
    '.svn',
    '.DS_Store',
    'Thumbs.db',
    'desktop.ini',
    '.idea',
    '.vscode'
]);

export default async function create(projectName) {
    try {
        await runCreate(projectName);
    } catch (err) {
        // 用户 Ctrl+C 取消交互时静默退出，不打印堆栈
        if (err && err.name === 'ExitPromptError') {
            console.log('\n操作已取消');
            return;
        }
        throw err;
    }
}

async function runCreate(projectName) {
    const baseDir = process.cwd();
    const targetDir = projectName ? path.resolve(baseDir, projectName.trim()) : baseDir;

    // 检查目标目录是否可用（忽略系统元数据文件）
    if (fs.existsSync(targetDir)) {
        if (!fs.statSync(targetDir).isDirectory()) {
            console.error('目标路径已存在同名文件，请更换项目名称。');
            process.exitCode = 1;
            return;
        }
        const entries = fs.readdirSync(targetDir).filter((name) => !IGNORED_ENTRIES.has(name));
        if (entries.length > 0) {
            console.error(`目录 ${targetDir} 不为空，请选择空目录或更换项目名称。`);
            process.exitCode = 1;
            return;
        }
    }

    // 选择框架
    const { framework } = await inquirer.prompt([
        {
            type: 'list',
            name: 'framework',
            message: '请选择项目框架:',
            choices: [
                { name: 'Vue', value: 'Vue' },
                { name: 'Nuxt3', value: 'Nuxt3' },
                { name: 'UniApp', value: 'UniApp' },
                { name: '后台管理（Admin）', value: 'Admin' }
            ],
        }
    ]);

    const sources = TEMPLATE_SOURCES[framework];
    if (!sources) {
        console.error('未知框架');
        process.exitCode = 1;
        return;
    }

    const spinner = ora('正在生成项目，请稍候...').start();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lchao-create-'));
    let createdTarget = false;

    try {
        // 先下载到临时目录，成功后再移动，避免失败时留下半个项目
        // 按顺序尝试模板源，Gitee 失败时自动回退 GitHub
        let lastError;
        for (const repoUrl of sources) {
            spinner.text = `正在从 ${getHostLabel(repoUrl)} 获取模板...`;
            try {
                resetDir(tempDir);
                await cloneTemplate(repoUrl, tempDir);
                lastError = null;
                break;
            } catch (err) {
                lastError = err;
                if (repoUrl !== sources[sources.length - 1]) {
                    console.warn(`\n从 ${getHostLabel(repoUrl)} 下载失败，正在尝试备用源...`);
                }
            }
        }
        if (lastError) throw lastError;

        if (!fs.existsSync(targetDir)) {
            fs.mkdirSync(targetDir, { recursive: true });
            createdTarget = true;
        }

        for (const name of fs.readdirSync(tempDir)) {
            const src = path.join(tempDir, name);
            const dest = path.join(targetDir, name);
            if (fs.existsSync(dest)) {
                fs.cpSync(src, dest, { recursive: true, force: true });
                continue;
            }
            try {
                fs.renameSync(src, dest);
            } catch (err) {
                // 临时目录与目标目录不在同一磁盘时无法 rename，退化为复制
                if (err.code !== 'EXDEV') throw err;
                fs.cpSync(src, dest, { recursive: true });
            }
        }

        spinner.succeed(`项目已成功生成到: ${targetDir}`);
    } catch (err) {
        spinner.fail('生成项目失败');
        console.error('错误详情:', err.message || err);
        console.error('请检查网络连接、仓库是否可访问，或本地模板目录是否存在。');
        process.exitCode = 1;
        if (createdTarget) {
            fs.rmSync(targetDir, { recursive: true, force: true });
        }
        return;
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }

    await finalizeProject(targetDir);
}

/**
 * 生成后的项目初始化：
 * - 用目录名改写 package.json 的 name
 * - 按 .env.example 生成 .env
 * - 可选初始化 Git 仓库、安装依赖
 */
async function finalizeProject(targetDir) {
    const packageName = toPackageName(path.basename(targetDir));
    if (updatePackageName(targetDir, packageName)) {
        console.log(`已将 package.json 的 name 改为: ${packageName}`);
    }
    if (ensureEnvFile(targetDir)) {
        console.log('已根据 .env.example 生成 .env');
    }
    const appName = path.basename(targetDir).trim();
    if (updateEnvAppName(targetDir, appName)) {
        console.log(`已将 NUXT_PUBLIC_APP_NAME 改为: ${appName}`);
    }

    const packageManager = detectPackageManager(targetDir);
    const { initGit, installDeps } = await inquirer.prompt([
        {
            type: 'confirm',
            name: 'initGit',
            message: '是否初始化 Git 仓库?',
            default: true
        },
        {
            type: 'confirm',
            name: 'installDeps',
            message: `是否安装依赖（${packageManager} install）?`,
            default: true
        }
    ]);

    if (initGit) {
        if (fs.existsSync(path.join(targetDir, '.git'))) {
            console.log('目标目录已是 Git 仓库，跳过 git init');
        } else {
            try {
                runCommand('git', ['init'], targetDir);
                console.log('Git 仓库已初始化');
            } catch (err) {
                console.error('Git 初始化失败:', err.message || err);
            }
        }
    }

    if (installDeps) {
        const installSpinner = ora(`正在安装依赖（${packageManager} install）...`).start();
        try {
            runCommand(packageManager, ['install'], targetDir);
            installSpinner.succeed('依赖安装完成');
        } catch (err) {
            installSpinner.fail('依赖安装失败');
            console.error('请手动执行:', `${packageManager} install`);
            console.error('错误详情:', err.message || err);
        }
    }
}

/** 目录名转合法 npm 包名 */
function toPackageName(dirName) {
    const name = String(dirName || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^[._-]+|[._-]+$/g, '')
        .slice(0, 214);
    return name || 'nuxt-app';
}

function updatePackageName(targetDir, packageName) {
    const pkgPath = path.join(targetDir, 'package.json');
    if (!fs.existsSync(pkgPath)) return false;
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (pkg.name === packageName) return false;
    pkg.name = packageName;
    fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
    return true;
}

function ensureEnvFile(targetDir) {
    const examplePath = path.join(targetDir, '.env.example');
    const envPath = path.join(targetDir, '.env');
    if (!fs.existsSync(examplePath) || fs.existsSync(envPath)) return false;
    fs.copyFileSync(examplePath, envPath);
    return true;
}

/** 用项目名替换 .env 中的应用名称（仅 Nuxt 模板包含该变量） */
function updateEnvAppName(targetDir, appName) {
    const envPath = path.join(targetDir, '.env');
    if (!appName || !fs.existsSync(envPath)) return false;
    const content = fs.readFileSync(envPath, 'utf8');
    if (!/^NUXT_PUBLIC_APP_NAME=/m.test(content)) return false;
    const value = /[\s#"']/.test(appName) ? JSON.stringify(appName) : appName;
    const next = content.replace(/^NUXT_PUBLIC_APP_NAME=.*$/m, `NUXT_PUBLIC_APP_NAME=${value}`);
    if (next === content) return false;
    fs.writeFileSync(envPath, next);
    return true;
}

function detectPackageManager(targetDir) {
    if (fs.existsSync(path.join(targetDir, 'pnpm-lock.yaml'))) return 'pnpm';
    if (fs.existsSync(path.join(targetDir, 'yarn.lock'))) return 'yarn';
    if (fs.existsSync(path.join(targetDir, 'package-lock.json'))) return 'npm';
    if (fs.existsSync(path.join(targetDir, 'bun.lockb')) || fs.existsSync(path.join(targetDir, 'bun.lock'))) {
        return 'bun';
    }
    return 'npm';
}

/**
 * 获取模板到指定目录：
 * - 本地目录直接复制，跳过依赖与构建产物
 * - GitHub 走 degit
 * - Gitee 走 git clone 并移除 .git
 */
async function cloneTemplate(repoUrl, dest) {
    if (isLocalSource(repoUrl)) {
        copyLocalTemplate(repoUrl, dest);
        return;
    }

    const { hostname } = new URL(repoUrl);
    if (/(^|\.)github\.com$/i.test(hostname)) {
        await degit(repoUrl, { cache: false, force: true }).clone(dest);
        return;
    }
    const result = spawnSync('git', ['clone', '--depth', '1', '--quiet', repoUrl, dest], {
        encoding: 'utf-8'
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        const detail = (result.stderr || '').trim();
        throw new Error(detail || `git clone 失败（退出码 ${result.status}）`);
    }
    fs.rmSync(path.join(dest, '.git'), { recursive: true, force: true });
}

/** 本地模板复制时需要跳过的目录和文件 */
const LOCAL_IGNORED_ENTRIES = new Set([
    'node_modules',
    'dist',
    '.git',
    '.idea',
    '.vscode',
    '.output',
    '.nuxt',
    '.cache',
    '.DS_Store',
    'Thumbs.db',
    'desktop.ini'
]);

/** 是否为本机上的模板目录 */
function isLocalSource(source) {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(source)) return false;
    return path.isAbsolute(source) || /^[a-zA-Z]:[\\/]/.test(source) || source.startsWith('.');
}

/** 复制本地模板内容到目标目录 */
function copyLocalTemplate(sourceDir, destDir) {
    if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
        throw new Error(`本地模板目录不存在: ${sourceDir}`);
    }

    for (const name of fs.readdirSync(sourceDir)) {
        if (LOCAL_IGNORED_ENTRIES.has(name)) continue;
        const src = path.join(sourceDir, name);
        const dest = path.join(destDir, name);
        fs.cpSync(src, dest, {
            recursive: true,
            force: true,
            // 跳过任意层级的 node_modules、dist 等目录
            filter: (source) => !LOCAL_IGNORED_ENTRIES.has(path.basename(source))
        });
    }
}

function resetDir(dir) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
}

function getHostLabel(repoUrl) {
    if (isLocalSource(repoUrl)) return '本地模板';
    try {
        return new URL(repoUrl).hostname.includes('gitee') ? 'Gitee' : 'GitHub';
    } catch {
        return repoUrl;
    }
}

function runCommand(command, args, cwd) {
    // Windows 下 pnpm/npm 为 .cmd，需通过 shell 调用
    const result = spawnSync(command, args, {
        cwd,
        stdio: 'inherit',
        shell: process.platform === 'win32'
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        throw new Error(`${command} ${args.join(' ')} 执行失败（退出码 ${result.status}）`);
    }
}
