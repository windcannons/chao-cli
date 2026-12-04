import inquirer from 'inquirer';
import { execSync } from 'child_process';

const isWindows = process.platform === 'win32';

function findPids(port) {
    try {
        if (isWindows) {
            const out = execSync(`netstat -ano -p tcp | findstr :${port}`, {
                encoding: 'utf-8',
                stdio: ['ignore', 'pipe', 'ignore']
            });
            const pids = new Set();
            for (const line of out.split('\n')) {
                const parts = line.trim().split(/\s+/);
                if (parts.length < 5) continue;
                const localAddress = parts[1];
                const state = parts[3];
                const pid = Number(parts[4]);
                if (state === 'LISTENING' && localAddress.endsWith(`:${port}`) && pid) {
                    pids.add(pid);
                }
            }
            return [...pids];
        }

        const out = execSync(`lsof -nP -iTCP:${port} -sTCP:LISTEN -t`, {
            encoding: 'utf-8',
            stdio: ['ignore', 'pipe', 'ignore']
        });
        return [...new Set(out.trim().split(/\s+/).filter(Boolean).map(Number))];
    } catch (err) {
        // findstr / lsof 没有匹配时退出码为 1
        if (err.status === 1) return [];
        throw err;
    }
}

function getProcessName(pid) {
    try {
        if (isWindows) {
            const out = execSync(`tasklist /FI "PID eq ${pid}" /FO CSV /NH`, {
                encoding: 'utf-8',
                stdio: ['ignore', 'pipe', 'ignore']
            });
            const match = out.match(/^"([^"]+)"/m);
            return match ? match[1] : '';
        }
        return execSync(`ps -p ${pid} -o comm=`, { encoding: 'utf-8' }).trim();
    } catch {
        return '';
    }
}

function killProcess(pid) {
    if (isWindows) {
        execSync(`taskkill /PID ${pid} /F`, { stdio: 'ignore' });
    } else {
        execSync(`kill -9 ${pid}`, { stdio: 'ignore' });
    }
}

export default async function port(portArg) {
    try {
        let target = Number(portArg);

        if (!portArg) {
            const answers = await inquirer.prompt([
                {
                    type: 'input',
                    name: 'port',
                    message: '请输入端口号：',
                    default: '5173',
                    validate: (v) => {
                        const n = Number(v);
                        return Number.isInteger(n) && n > 0 && n < 65536
                            ? true
                            : '请输入 1-65535 之间的端口号';
                    }
                }
            ]);
            target = Number(answers.port);
        }

        if (!Number.isInteger(target) || target <= 0 || target >= 65536) {
            console.error('端口号无效，请输入 1-65535 之间的数字。');
            process.exitCode = 1;
            return;
        }

        const pids = findPids(target);
        if (pids.length === 0) {
            console.log(`端口 ${target} 未被占用`);
            return;
        }

        console.log(`端口 ${target} 被以下进程占用：`);
        for (const pid of pids) {
            const name = getProcessName(pid);
            console.log(`  PID ${pid}${name ? `  ${name}` : ''}`);
        }

        const { confirmed } = await inquirer.prompt([
            {
                type: 'confirm',
                name: 'confirmed',
                message: `是否结束占用端口 ${target} 的进程？`,
                default: true
            }
        ]);

        if (!confirmed) {
            console.log('已取消');
            return;
        }

        let failed = false;
        for (const pid of pids) {
            try {
                killProcess(pid);
                console.log(`已结束进程 PID ${pid}`);
            } catch (err) {
                failed = true;
                console.error(`结束进程 ${pid} 失败：${(err.stderr || '').toString().trim() || err.message}`);
            }
        }

        if (failed) {
            process.exitCode = 1;
            return;
        }

        const remaining = findPids(target);
        if (remaining.length > 0) {
            console.error(`端口 ${target} 仍被占用（PID: ${remaining.join(', ')}）`);
            process.exitCode = 1;
        } else {
            console.log(`端口 ${target} 已释放`);
        }
    } catch (err) {
        if (err && err.name === 'ExitPromptError') return;
        console.error('执行失败:', err.message || err);
        process.exitCode = 1;
    }
}
