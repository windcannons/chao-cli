import fs from 'fs';
import path from 'path';
import ora from 'ora';
import { IGNORED_DIRS, IGNORED_FILES } from '../utils/ignore.js';

const OUTPUT_FILE = 'PROJECT_TREE.md';

function buildTree(dir, prefix, lines, stats) {
    let entries = [];
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return;
    }

    entries = entries
        .filter((entry) => !IGNORED_DIRS.has(entry.name) && !IGNORED_FILES.has(entry.name))
        .filter((entry) => entry.name !== OUTPUT_FILE)
        .sort((a, b) => {
            if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
            return a.name.localeCompare(b.name);
        });

    entries.forEach((entry, index) => {
        const isLast = index === entries.length - 1;
        const isDir = entry.isDirectory();
        lines.push(`${prefix}${isLast ? '└── ' : '├── '}${entry.name}${isDir ? '/' : ''}`);

        if (isDir) {
            stats.dirs++;
            buildTree(path.join(dir, entry.name), `${prefix}${isLast ? '    ' : '│   '}`, lines, stats);
        } else {
            stats.files++;
        }
    });
}

export default function tree() {
    const cwd = process.cwd();
    const spinner = ora('正在扫描目录结构...').start();

    try {
        const rootName = path.basename(cwd) || cwd;
        const lines = [`${rootName}/`];
        const stats = { dirs: 0, files: 0 };
        buildTree(cwd, '', lines, stats);

        const now = new Date().toLocaleString('zh-CN', { hour12: false });
        const content = [
            '# 项目目录结构',
            '',
            `> 由 lchao tree 生成于 ${now}`,
            '',
            '```text',
            ...lines,
            '```',
            '',
            `共 ${stats.dirs} 个目录、${stats.files} 个文件。`,
            ''
        ].join('\n');

        const outputPath = path.join(cwd, OUTPUT_FILE);
        fs.writeFileSync(outputPath, content, 'utf-8');

        spinner.succeed(`目录结构已生成：${outputPath}`);
        console.log(`共 ${stats.dirs} 个目录、${stats.files} 个文件`);
    } catch (err) {
        spinner.fail('生成目录结构失败');
        console.error('错误详情:', err.message || err);
        process.exitCode = 1;
    }
}
