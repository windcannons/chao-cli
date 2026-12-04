import fs from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';
import ora from 'ora';
import { IGNORED_DIRS, IGNORED_FILES } from '../utils/ignore.js';

function dateStamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

// .env 及其变体（.env.local、.env.production 等）不打包，避免泄露密钥；.env.example 允许保留
function isSensitiveFile(name) {
    return (name === '.env' || name.startsWith('.env.')) && name !== '.env.example';
}

function addFolder(zip, dir, zipDir, outPath, stats) {
    let entries = [];
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return;
    }

    for (const entry of entries) {
        if (IGNORED_DIRS.has(entry.name) || IGNORED_FILES.has(entry.name)) continue;
        if (isSensitiveFile(entry.name)) {
            stats.skippedEnv = true;
            continue;
        }

        const absPath = path.join(dir, entry.name);
        if (path.resolve(absPath) === outPath) continue;

        const innerDir = zipDir ? `${zipDir}/${entry.name}` : entry.name;

        if (entry.isDirectory()) {
            addFolder(zip, absPath, innerDir, outPath, stats);
        } else if (entry.isFile()) {
            zip.addLocalFile(absPath, zipDir);
            stats.files++;
            stats.bytes += fs.statSync(absPath).size;
        }
    }
}

export default function zip(archiveName) {
    const cwd = process.cwd();
    const spinner = ora('正在打包项目...').start();

    try {
        const folderName = path.basename(cwd) || 'project';
        let fileName = archiveName ? archiveName.trim() : `${folderName}-${dateStamp()}.zip`;
        if (!fileName.toLowerCase().endsWith('.zip')) fileName += '.zip';

        const outPath = path.resolve(cwd, fileName);

        const zipFile = new AdmZip();
        const stats = { files: 0, bytes: 0, skippedEnv: false };
        addFolder(zipFile, cwd, '', outPath, stats);

        if (stats.files === 0) {
            spinner.fail('没有可打包的文件');
            process.exitCode = 1;
            return;
        }

        zipFile.writeZip(outPath);

        const size = (fs.statSync(outPath).size / 1024).toFixed(1);
        spinner.succeed(`压缩包已生成：${outPath}`);
        console.log(`包含 ${stats.files} 个文件，大小 ${size} KB（已排除 node_modules、.git、构建产物等）`);
        if (stats.skippedEnv) {
            console.log('已跳过 .env 等环境变量文件，避免泄露密钥');
        }
    } catch (err) {
        spinner.fail('打包失败');
        console.error('错误详情:', err.message || err);
        process.exitCode = 1;
    }
}
