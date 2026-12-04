# 欢迎使用 Chao 的脚手架

Chao 脚手架是一个用于快速生成项目、管理依赖、绑定 Git 仓库和生成 API 请求文件的工具集。支持多种常用的开发操作，提高开发效率。

## 指令列表

### 1. 生成新项目

**指令：**

```bash
lchao create
```

**描述：** 从线上仓库生成项目到当前目录（不包含 `.git`）。

执行此命令后，脚手架会从指定的线上仓库生成新项目，并自动设置目录结构。

---



### 2. 清理项目缓存

**指令：**

```bash
lchao clean [--locks]
```

**描述：** 删除当前目录下的 `node_modules`、构建产物和缓存目录。默认保留 lockfile，加 `--locks` 才会一并删除 `package-lock.json`、`pnpm-lock.yaml` 等。

执行后会先列出将被删除的内容并要求确认。

**别名：** `lchao clear`

---



### 3. 切换 npm 镜像源

**指令：**

```bash
lchao registry
```

**描述：** 交互式切换 npm 镜像源。

执行此命令后，你将被引导选择要使用的 npm 镜像源，例如 `淘宝镜像` 或 `官方源`。

**别名：** `lchao set-npm`

---



### 4. 绑定 Git 远程仓库

**指令：**

```bash
lchao git-init [url]
```

**描述：** 绑定线上仓库地址到当前项目，自动补全 `.gitignore`（含 `.env`），并提交、推送到远程仓库。

执行此命令后，你可以选择绑定远程 Git 仓库地址，方便后续的代码推送。

**别名：** `lchao bind-git`

---



### 5. 生成 API 请求结构和 TS 接口

**指令：**

```bash
lchao gen-api
```

**描述：** 生成 API 请求结构和 TypeScript 接口文件。

执行此命令后，会根据项目需求生成一个基础的 API 请求文件和相应的 TypeScript 接口，便于开发时的类型检查和代码提示。重复执行时只会清理上一次自动生成的文件，手写文件不会被删除。

**别名：** `lchao create-api`

---



### 6. 显示支持的指令列表

**指令：**

```bash
lchao --help
```

**描述：** 显示当前支持的所有指令及其描述；`lchao <command> --help` 查看单个指令的详细用法。

**输出示例：**

```bash
Usage: lchao [options] [command]

Options:
  -V, --version    output the version number
  -h, --help       display help for command

Commands:
  create [name]       从线上仓库生成项目到当前目录或指定目录（不包含 .git）
  clean|clear         清理依赖、构建产物和缓存（lockfile 需 --locks 才会删除）
  registry|set-npm    交互式切换 npm 镜像源
  git-init|bind-git   绑定线上仓库地址，并把本地项目提交、推送上去
  gen-api|create-api  生成 API 请求结构和 TS 接口
  free-port|port      查看并释放被占用的端口
  tree                在项目根目录生成目录结构 Markdown 文档
  zip [name]          打包当前项目为 zip，排除依赖、构建产物和 .env
  check               检查 console.log、debugger、TODO、FIXME
  help [command]      display help for command
```

---



## 使用指南

1. **安装**  
   确保你已经安装了 `Node.js` 和 `npm`，然后在项目中运行以下命令来安装该脚手架工具：

   ```bash
   npm install -g chao-cli
   ```

2. **初始化新项目**  
   使用 `lchao create` 命令生成新项目。

3. **清理缓存**  
   使用 `lchao clean` 清理项目中的 `node_modules` 和构建产物；需要连 lockfile 一起删除时加 `--locks`。

4. **切换镜像源**  
   使用 `lchao registry` 命令交互式选择需要使用的 npm 镜像源。

5. **绑定 Git 仓库**  
   使用 `lchao git-init` 将 Git 仓库与项目绑定。

6. **生成 API 请求文件**  
   使用 `lchao gen-api` 生成 API 请求结构和接口文件。

---



## 开发者文档

### 更新日志

### 2025年4月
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
- **2025/5/12**: 修改git请求ts报错
