import ora from 'ora';
import { execSync } from 'child_process';
import inquirer from 'inquirer';

const REGISTRIES = [
    { name: '官方源', url: 'https://registry.npmjs.org/' },
    { name: '淘宝镜像', url: 'https://registry.npmmirror.com/' },
    { name: '阿里云镜像', url: 'https://npm.aliyun.com/' }
];

function normalize(url) {
    return url.replace(/\/+$/, '');
}

function getCurrentRegistry() {
    try {
        const result = execSync('npm config get registry', {
            encoding: 'utf-8',
            stdio: ['ignore', 'pipe', 'pipe']
        });
        return result.trim();
    } catch {
        return '';
    }
}

export default async function setNpm() {
    try {
        const currentRegistry = getCurrentRegistry();
        console.log(`当前镜像源：${currentRegistry || '未知'}`);

        const { registry } = await inquirer.prompt([
            {
                type: 'list',
                name: 'registry',
                message: '请选择要切换的 npm 镜像源：',
                choices: REGISTRIES.map(({ name, url }) => ({
                    name: `${name}（${url}）${normalize(url) === normalize(currentRegistry) ? '（当前）' : ''}`,
                    value: url
                }))
            }
        ]);

        const url = registry;
        const spinner = ora(`正在切换到 ${url} ...`).start();

        try {
            execSync(`npm config set registry ${url}`, {
                stdio: ['ignore', 'pipe', 'pipe']
            });
        } catch (err) {
            spinner.fail('镜像切换失败');
            const detail = (err.stderr || '').toString().trim() || err.message;
            console.error('错误详情:', detail);
            process.exitCode = 1;
            return;
        }

        // 切换后复核实际生效的地址
        const applied = getCurrentRegistry();
        if (normalize(applied) === normalize(url)) {
            spinner.succeed(`npm 镜像已切换为：${applied}`);
        } else {
            spinner.warn(`配置已写入，但当前生效值为：${applied || '未知'}`);
        }
    } catch (err) {
        // 用户按 Ctrl+C 取消选择
        if (err && err.name === 'ExitPromptError') {
            console.log('\n操作已取消');
            process.exitCode = 130;
            return;
        }
        console.error('执行失败:', err.message || err);
        process.exitCode = 1;
    }
}
