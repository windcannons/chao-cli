#!/usr/bin/env node
import fs from 'fs';
import { program } from 'commander';
import create from './commands/create.js';
import clear from './commands/clear.js';
import setNpm from './commands/setNpm.js';
import bindGit from './commands/bindGit.js';
import createApi from './commands/createApi.js';
import port from './commands/port.js';
import tree from './commands/tree.js';
import zip from './commands/zip.js';
import check from './commands/check.js';

const pkg = JSON.parse(
    fs.readFileSync(new URL('../package.json', import.meta.url), 'utf-8')
);

program
    .name('lchao')
    .description(pkg.description || 'chao 的脚手架工具')
    .version(pkg.version, '-v, --version');

program
    .command('create [name]')
    .description('从模板仓库或本地目录生成项目到当前目录或指定目录（不包含 .git）')
    .action(create);

program
    .command('clean')
    .alias('clear')
    .option('-l, --locks', '同时删除 lockfile（package-lock.json、pnpm-lock.yaml 等）')
    .description('清理依赖、构建产物和缓存（lockfile 需 --locks 才会删除）')
    .action(clear);

program
    .command('registry')
    .alias('set-npm')
    .description('交互式切换 npm 镜像源')
    .action(setNpm);

program
    .command('git-init [url]')
    .alias('bind-git')
    .description('绑定线上仓库地址，并把本地项目提交、推送上去')
    .action(bindGit);

program
    .command('gen-api')
    .alias('create-api')
    .option('-u, --url <url>', 'OpenAPI / Apifox 文档地址，自动写入 createApi/index.json')
    .option('-d, --dir <dir>', '指定项目目录，默认为当前目录')
    .option('-f, --force', '请求地址与已有配置不一致时直接覆盖')
    .description('生成 API 请求结构和 TS 接口')
    .action(createApi);

program
    .command('free-port [port]')
    .alias('port')
    .description('查看并释放被占用的端口')
    .action(port);

program
    .command('tree')
    .description('在项目根目录生成目录结构 Markdown 文档')
    .action(tree);

program
    .command('zip [name]')
    .description('打包当前项目为 zip，排除依赖、构建产物和 .env')
    .action(zip);

program
    .command('check')
    .description('检查 console.log、debugger、TODO、FIXME')
    .action(check);

program.parse();
