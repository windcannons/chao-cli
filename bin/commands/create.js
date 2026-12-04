import fs from 'fs';
import os from 'os';
import path from 'path';
import degit from 'degit';
import ora from 'ora'; // 引入 ora 进行 loading 效果
import inquirer from 'inquirer';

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
            choices: ['Vue', 'Nuxt3', 'UniApp'],
        }
    ]);

    let repoUrl = '';
    switch (framework) {
        case 'Vue':
            repoUrl = 'https://github.com/windcannons/vue3Template.git';
            break;
        case 'Nuxt3':
            repoUrl = 'https://github.com/windcannons/nuxt3Template.git';
            break;
        case 'UniApp':
            repoUrl = 'https://github.com/windcannons/newUniTemplate.git';
            break;
        default:
            console.error('未知框架');
            process.exitCode = 1;
            return;
    }

    const spinner = ora('正在生成项目，请稍候...').start();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lchao-create-'));
    let createdTarget = false;

    try {
        // 先下载到临时目录，成功后再移动，避免失败时留下半个项目
        const emitter = degit(repoUrl, { cache: false, force: true });
        await emitter.clone(tempDir);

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
        console.error('请检查仓库地址是否正确，或尝试使用代理。');
        process.exitCode = 1;
        if (createdTarget) {
            fs.rmSync(targetDir, { recursive: true, force: true });
        }
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
}
