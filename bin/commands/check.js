import fs from 'fs';
import path from 'path';
import ora from 'ora';
import { IGNORED_DIRS, IGNORED_FILES } from '../utils/ignore.js';

const TEXT_EXTS = new Set([
    '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue',
    '.html', '.htm', '.css', '.scss', '.sass', '.less', '.styl'
]);

const RULES = [
    { name: 'console.log', pattern: /\bconsole\.(log|debug)\s*\(/, error: true },
    { name: 'debugger', pattern: /\bdebugger\b/, error: true },
    { name: 'TODO', pattern: /\bTODO\b/, error: false },
    { name: 'FIXME', pattern: /\bFIXME\b/, error: false }
];

const MAX_FILE_SIZE = 1024 * 1024;

function scanFile(filePath, relativePath, results) {
    const ext = path.extname(filePath).toLowerCase();
    if (!TEXT_EXTS.has(ext) || filePath.toLowerCase().endsWith('.min.js')) return;

    let content = '';
    try {
        if (fs.statSync(filePath).size > MAX_FILE_SIZE) return;
        content = fs.readFileSync(filePath, 'utf-8');
    } catch {
        return;
    }

    content.split('\n').forEach((line, index) => {
        for (const rule of RULES) {
            if (rule.pattern.test(line)) {
                results[rule.name].push({
                    file: relativePath,
                    line: index + 1,
                    text: line.trim()
                });
            }
        }
    });
}

function scanDir(dir, cwd, results) {
    let entries = [];
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return;
    }

    for (const entry of entries) {
        if (IGNORED_DIRS.has(entry.name) || IGNORED_FILES.has(entry.name)) continue;

        const absPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            scanDir(absPath, cwd, results);
        } else if (entry.isFile()) {
            const relativePath = path.relative(cwd, absPath).replace(/\\/g, '/');
            scanFile(absPath, relativePath, results);
        }
    }
}

export default function check() {
    const cwd = process.cwd();
    const spinner = ora('正在检查调试代码和待办注释...').start();

    const results = {};
    for (const rule of RULES) results[rule.name] = [];

    scanDir(cwd, cwd, results);
    spinner.stop();

    let total = 0;
    let hasError = false;

    for (const rule of RULES) {
        const items = results[rule.name];
        if (items.length === 0) continue;

        total += items.length;
        if (rule.error) hasError = true;

        console.log(`\n${rule.name}（${items.length} 处）`);
        for (const item of items) {
            const text = item.text.length > 120 ? `${item.text.slice(0, 120)}...` : item.text;
            console.log(`  ${item.file}:${item.line}  ${text}`);
        }
    }

    if (total === 0) {
        console.log('未发现 console.log、debugger、TODO、FIXME');
        return;
    }

    if (hasError) {
        console.log('\n发现需要清理的调试代码，建议提交前处理。');
        process.exitCode = 1;
    } else {
        console.log('\n仅发现 TODO/FIXME 注释，请按需处理。');
    }
}
