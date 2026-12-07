# Chao 脚手架（lchao）

一个面向日常开发的前端脚手架：一键生成项目、清理缓存、切换镜像源、绑定 Git 仓库、生成 API 请求代码，以及端口、目录树、打包、调试代码检查等常用操作。

## 安装

需要 Node.js 18 及以上版本。

```bash
npm install -g lchao-cli
lchao -v
```

安装后命令为 `lchao`，运行 `lchao --help` 可查看全部指令。

## 快速开始

```bash
lchao create my-app   # 拉取模板生成项目
cd my-app
lchao gen-api         # 根据 OpenAPI 文档生成接口代码
```

## 指令一览

| 指令 | 别名 | 说明 |
| --- | --- | --- |
| `lchao create [name]` | - | 从模板仓库或本地目录生成项目 |
| `lchao clean [--locks]` | `clear` | 清理依赖、构建产物和缓存 |
| `lchao registry` | `set-npm` | 交互式切换 npm 镜像源 |
| `lchao git-init [url]` | `bind-git` | 绑定远程仓库并提交推送 |
| `lchao gen-api` | `create-api` | 生成 API 请求代码和 TS 接口 |
| `lchao free-port [port]` | `port` | 查看并释放被占用的端口 |
| `lchao tree` | - | 生成目录结构文档 |
| `lchao zip [name]` | - | 打包当前项目为 zip |
| `lchao check` | - | 检查调试代码和待办注释 |

所有指令失败时都会返回非 0 退出码，可以直接用于 CI 流程。

---

### 1. 生成新项目

```bash
lchao create [name]
```

从线上仓库或本地目录拉取 `Vue`、`Nuxt3`、`UniApp` 或 `Admin` 后台管理模板到当前目录或指定目录，不包含 `.git`。

- 不填 `name` 时生成到当前目录，目录需为空。
- 生成过程会先下载/复制到临时目录，失败时自动清理，不会留下半个项目。
- 所有模板均从线上仓库拉取，`Admin` 依次尝试 Gitee、GitHub；也支持传本地目录作为模板源，本地复制会自动跳过 `node_modules`、`dist` 等目录。

### 2. 清理项目缓存

```bash
lchao clean [--locks]
```

删除当前目录下的 `node_modules`、构建产物（`dist`、`build`、`.next` 等）和各类缓存，执行前会列出待删除内容并要求确认。

默认保留 lockfile；需要连 `package-lock.json`、`pnpm-lock.yaml` 等一起删除时加 `--locks`。

### 3. 切换 npm 镜像源

```bash
lchao registry
```

交互式切换镜像源（官方源、淘宝镜像、阿里云镜像），会标出当前正在使用的源，切换后自动复核实际生效地址。

### 4. 绑定 Git 远程仓库

```bash
lchao git-init [url]
```

把当前目录与远程仓库绑定，并自动完成初始化：

- 未初始化时自动 `git init`；
- 缺少提交身份时引导填写用户名和邮箱；
- 自动补全 `.gitignore`（包含 `node_modules/`、`dist/`、`.env`），避免泄露密钥；
- 提交本地文件，远程已有内容时先拉取合并，最后推送并关联上游分支。

### 5. 生成 API 请求代码

```bash
lchao gen-api --url http://127.0.0.1:4523/export/openapi/xxx
```

- `-u, --url`：OpenAPI / Apifox 导出地址，首次使用会自动写入 `createApi/index.json`，之后可省略
- `-d, --dir`：指定项目目录，默认为当前目录
- `-f, --force`：地址与已有配置不一致时直接覆盖（非交互环境必须加）

自动识别 Vue3、Nuxt3、uni-app、Soybean Admin 项目，按接口分组生成请求函数和 TypeScript 接口。

- Vue3 / uni-app：生成到 `src/api/list`（uni 无 `src` 时生成到 `api/list`）
- Nuxt3：生成到 `api/modules`
- Soybean Admin：生成到 `src/service/api`，使用 `request({ url, method, params, data })` 对象配置与 `fetchXxx` 命名；`index.ts` 为手写入口，生成后需手动补充导出

重复执行时只会清理上一次自动生成的文件，手写代码不会被删除。

#### 响应结构配置

`createApi/index.json` 支持以下可选配置，用于适配不同后端的响应包装：

```json
{
  "requestUrl": "http://127.0.0.1:4523/export/openapi/xxx",
  "successCode": 200,
  "codeFields": ["code", "status"],
  "messageFields": ["message", "msg"],
  "dataFields": ["data"]
}
```

- `successCode`：后端约定的成功码（默认 `200`）
- `codeFields` / `messageFields` / `dataFields`：状态码、消息、数据字段名，支持多个候选（不区分大小写）
- 也可以写在 `response` 子节点下：`"response": { "codeFields": [...] }`

生成器会按上述字段识别 `{ code, message, data }` 包装并解包；GET/DELETE 的 requestBody 会被忽略，multipart 生成 `FormData`，二进制响应生成 `Blob`，SSE 生成 `EventSource` 函数。

### 6. 释放被占用的端口

```bash
lchao free-port [port]
```

查看指定端口被哪些进程占用，确认后结束对应进程；不填端口时会提示输入。

### 7. 生成目录结构

```bash
lchao tree
```

在项目根目录生成 `PROJECT_TREE.md`，输出目录树以及目录、文件数量。

### 8. 打包项目

```bash
lchao zip [name]
```

将当前项目打包为 zip，自动排除 `node_modules`、`.git`、构建产物和 `.env` 环境变量文件，`.env.example` 会保留。

### 9. 检查调试代码

```bash
lchao check
```

扫描源码中的 `console.log`、`debugger`、`TODO`、`FIXME` 并列出文件和行号，发现调试代码时返回非 0 退出码，适合提交前或 CI 中检查。

---

## 更新日志

### 2026 年 12 月
- **2026/12/04**: 新增 `free-port`、`tree`、`zip`、`check` 指令；统一指令命名为动词风格并保留旧名别名；`clean` 增加删除确认、lockfile 改为 `--locks` 可选；`zip` 与 `git-init` 强制排除 `.env`；生成 API 时只清理自动生成的文件；失败场景补齐非 0 退出码。

### 2025 年
- **2025/5/12**: 修改 git 请求 TS 报错。
- **2025/4/25**: 优化 GET 参数传递。
- **2025/4/20**: 修改生成后台接口代码。
- **2025/4/17**: 修改生成后台接口代码（多次优化）。
- **2025/4/16**: 修改生成后台接口代码（优化性能和字段映射）。
- **2025/4/15**: 优化接口生成逻辑。
- **2025/3/25**: 增加 Vue3 生成接口代码。
- **2025/3/24**: 配置自动生成接口代码。
- **2025/3/21**: 配置自动生成接口代码（多次调整）。
- **2025/3/05**: 更新 MD 文档。
- **2025/2/27**: 增加项目快速搭建功能和绑定 Git 仓库功能。
- **2025/2/27**: 发布 Chao 脚手架初始版本。
