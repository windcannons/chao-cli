import fs from 'fs';
import path from 'path';
import ora from 'ora';
import inquirer from 'inquirer';
import { execFileSync } from 'child_process';

function runGit(args, options = {}) {
    return execFileSync('git', args, { encoding: 'utf-8', ...options });
}

function tryGit(args, options = {}) {
    try {
        const out = execFileSync('git', args, {
            encoding: 'utf-8',
            stdio: ['ignore', 'pipe', 'pipe'],
            ...options
        });
        return { ok: true, stdout: (out || '').toString().trim() };
    } catch (err) {
        return {
            ok: false,
            error: err,
            stdout: (err.stdout || '').toString().trim(),
            stderr: (err.stderr || '').toString().trim()
        };
    }
}

function getCurrentBranch() {
    const res = tryGit(['symbolic-ref', '--short', 'HEAD']);
    return res.ok && res.stdout ? res.stdout : 'master';
}

function getRemoteDefaultBranch(fallback) {
    const res = tryGit(['ls-remote', '--symref', 'origin', 'HEAD']);
    if (res.ok) {
        const match = res.stdout.match(/^ref:\s+refs\/heads\/(\S+)\s+HEAD/m);
        if (match) return match[1];
    }
    return fallback;
}

export default async function bindGit(urlFromArgs) {
    process.on('SIGINT', () => {
        console.log('\n操作已取消');
        process.exit(0);
    });

    try {
        let remoteUrl = typeof urlFromArgs === 'string' ? urlFromArgs.trim() : '';

        if (!remoteUrl) {
            const answers = await inquirer.prompt([
                {
                    type: 'input',
                    name: 'gitUrl',
                    message: '请输入线上仓库地址：',
                    filter: (input) => input.trim().replace(/^["']|["']$/g, ''),
                    validate: (input) => {
                        const url = input.trim();
                        if (!url) return '仓库地址不能为空';
                        if (/\s/.test(url)) return '仓库地址不能包含空格';
                        return true;
                    }
                }
            ]);
            remoteUrl = answers.gitUrl;
        }

        if (!remoteUrl) {
            console.error('仓库地址不能为空');
            process.exitCode = 1;
            return;
        }

        const spinner = ora('正在检查 Git 仓库状态...').start();

        // 1. 确保当前目录是 Git 仓库
        const insideRepo = tryGit(['rev-parse', '--is-inside-work-tree']);
        if (insideRepo.stdout !== 'true') {
            spinner.text = '正在初始化 Git 仓库...';
            runGit(['init'], { stdio: 'ignore' });
        }

        // 2. 绑定 origin 地址（已存在时询问是否替换）
        const origin = tryGit(['remote', 'get-url', 'origin']);
        if (origin.ok && origin.stdout) {
            if (origin.stdout !== remoteUrl) {
                spinner.stop();
                const { overwrite } = await inquirer.prompt([
                    {
                        type: 'confirm',
                        name: 'overwrite',
                        message: `当前 origin 为 ${origin.stdout}，是否替换为 ${remoteUrl}？`,
                        default: true
                    }
                ]);
                if (!overwrite) {
                    console.log('已取消绑定');
                    return;
                }
                spinner.start('正在更新远程仓库地址...');
                runGit(['remote', 'set-url', 'origin', remoteUrl]);
            }
        } else {
            runGit(['remote', 'add', 'origin', remoteUrl]);
        }

        // 3. 缺少提交身份时引导填写（只写入当前仓库）
        const name = tryGit(['config', 'user.name']).stdout;
        const email = tryGit(['config', 'user.email']).stdout;
        if (!name || !email) {
            spinner.stop();
            const questions = [];
            if (!name) {
                questions.push({
                    type: 'input',
                    name: 'name',
                    message: '请输入 Git 用户名：',
                    validate: (v) => (v.trim() ? true : '用户名不能为空')
                });
            }
            if (!email) {
                questions.push({
                    type: 'input',
                    name: 'email',
                    message: '请输入 Git 邮箱：',
                    validate: (v) => (v.trim() ? true : '邮箱不能为空')
                });
            }
            const answers = await inquirer.prompt(questions);
            if (answers.name) runGit(['config', 'user.name', answers.name.trim()]);
            if (answers.email) runGit(['config', 'user.email', answers.email.trim()]);
            spinner.start();
        }

        // 4. 确保 .gitignore 忽略依赖、构建产物和 .env，避免把密钥提交上去
        const gitignorePath = path.join(process.cwd(), '.gitignore');
        const requiredIgnores = ['node_modules/', 'dist/', '.env', '.env.*', '!.env.example'];
        const currentIgnores = new Set(
            (fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf-8') : '')
                .split(/\r?\n/)
                .map((line) => line.trim())
        );
        const missingIgnores = requiredIgnores.filter((line) => !currentIgnores.has(line));
        if (missingIgnores.length > 0) {
            const existing = fs.existsSync(gitignorePath)
                ? fs.readFileSync(gitignorePath, 'utf-8').trimEnd()
                : '';
            fs.writeFileSync(
                gitignorePath,
                `${existing ? `${existing}\n` : ''}${missingIgnores.join('\n')}\n`
            );
            console.log('已更新 .gitignore（忽略 node_modules/、dist/、.env 等）');
        }

        // 5. 提交本地文件
        spinner.text = '正在提交本地文件...';
        runGit(['add', '-A', '--', '.'], { stdio: 'ignore' });
        let hasCommit = tryGit(['rev-parse', '--verify', 'HEAD']).ok;
        const status = runGit(['status', '--porcelain']);
        if (status) {
            runGit(['commit', '-m', 'chore: 初始化提交'], { stdio: 'ignore' });
            hasCommit = true;
        }

        // 6. 检查远程仓库是否为空
        spinner.text = '正在连接远程仓库...';
        const heads = tryGit(['ls-remote', '--heads', 'origin']);
        if (!heads.ok) {
            spinner.fail('无法连接远程仓库');
            console.error(heads.stderr || heads.error.message);
            console.log('请检查仓库地址、网络或账号权限后重试。');
            process.exitCode = 1;
            return;
        }

        const remoteBranches = heads.stdout
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => line.replace(/^.*refs\/heads\//, ''));

        spinner.stop();

        if (!hasCommit) {
            console.log('当前目录没有可提交的文件，仅完成了远程地址绑定。');
            console.log(`远程仓库：${remoteUrl}`);
            return;
        }

        let localBranch = getCurrentBranch();

        if (remoteBranches.length > 0) {
            // 7. 远程已有内容：先拉取再合并，等价于 clone 后合并本地文件
            console.log('远程仓库已有内容，正在拉取...');
            const fetched = tryGit(['fetch', 'origin'], { stdio: 'inherit' });
            if (!fetched.ok) {
                console.error('拉取远程仓库失败，请查看上方输出。');
                process.exitCode = 1;
                return;
            }

            const defaultBranch = getRemoteDefaultBranch(
                remoteBranches.includes('main') ? 'main' : remoteBranches[0]
            );

            // 本地是全新分支时对齐远程默认分支，避免推上去多出一条分支
            if (!remoteBranches.includes(localBranch)) {
                const renamed = tryGit(['branch', '-m', defaultBranch], { stdio: 'ignore' });
                if (renamed.ok) {
                    localBranch = defaultBranch;
                }
            }

            const mergeBranch = remoteBranches.includes(localBranch) ? localBranch : defaultBranch;
            console.log(`正在合并 origin/${mergeBranch} 到 ${localBranch}...`);
            const merged = tryGit(
                ['merge', '--allow-unrelated-histories', '--no-edit', `origin/${mergeBranch}`],
                { stdio: 'inherit' }
            );
            if (!merged.ok) {
                console.log('\n合并出现冲突，请手动解决后执行：');
                console.log('  git add -A');
                console.log('  git commit');
                console.log(`  git push -u origin ${localBranch}`);
                process.exitCode = 1;
                return;
            }
        }

        // 8. 推送并关联上游分支
        console.log(`正在推送分支 ${localBranch} 到远程仓库...`);
        const pushed = tryGit(['push', '-u', 'origin', localBranch], { stdio: 'inherit' });
        if (!pushed.ok) {
            console.error('推送失败，请检查远程仓库权限后重试。');
            process.exitCode = 1;
            return;
        }

        console.log(`\n绑定完成：${remoteUrl}`);
        console.log(`当前分支：${localBranch}（已关联 origin/${localBranch}）`);
    } catch (err) {
        if (err && err.name === 'ExitPromptError') return;
        console.error('绑定失败：', err.message);
        process.exitCode = 1;
    }
}
