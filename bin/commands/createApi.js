import fs from 'fs';
import os from 'os';
import path from 'path';
import ora from 'ora';
import axios from 'axios';

// 自动生成文件的标记，清理旧文件时只删除带此标记的文件
const GENERATED_MARKER = '自动生成于 lchao';

export default async function createApi() {
    const currentDir = process.cwd();
    const createApiDir = path.join(currentDir, 'createApi');
    const indexJsonPath = path.join(createApiDir, 'index.json');

    const projectType = detectProjectType(currentDir);
    const isTsSyntax = detectIsTs(currentDir);

    const spinner = ora(`正在生成 API 请求文件夹和文件（检测到 ${projectType.name}），请稍候...`).start();

    try {
        fs.mkdirSync(createApiDir, { recursive: true });

        let requestUrl;
        if (fs.existsSync(indexJsonPath)) {
            const indexJson = JSON.parse(fs.readFileSync(indexJsonPath, 'utf8'));
            requestUrl = indexJson.requestUrl;
            if (!requestUrl || requestUrl.trim() === '') {
                throw new Error('请求地址为空，请先绑定请求地址');
            }
        } else {
            const defaultIndexJson = { requestUrl: '' };
            fs.writeFileSync(indexJsonPath, JSON.stringify(defaultIndexJson, null, 2));
            throw new Error('请求地址为空，请先绑定请求地址');
        }

        const response = await axios.get(requestUrl);
        const apiData = response.data;
        if (!apiData) {
            spinner.fail('requestUrl 地址错误');
            process.exitCode = 1;
            return;
        }

        generateApiFiles(apiData, currentDir, projectType, isTsSyntax, requestUrl);
        spinner.succeed(`API 请求文件夹已生成 → ${projectType.apiDir}`);
    } catch (err) {
        spinner.fail('生成 API 请求文件夹失败');
        process.exitCode = 1;
        console.error('错误详情:', err.message);
        if (err.stack) console.error(err.stack);
        if (err.message.includes('请求地址为空')) {
            console.error('请在 createApi/index.json 文件中绑定 requestUrl。');
        }
    }
}

/* ============================================================
 * 项目类型 & 语言检测
 * ============================================================ */

function detectProjectType(currentDir) {
    let pkg = {};
    const pkgPath = path.join(currentDir, 'package.json');
    if (fs.existsSync(pkgPath)) {
        try { pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')); } catch { /* ignore */ }
    }
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    const has = (name) => Object.keys(deps).some(k => k === name || k.startsWith(name + '/'));

    if (has('nuxt') || fs.existsSync(path.join(currentDir, 'nuxt.config.ts'))) {
        const hasSrcDir = fs.existsSync(path.join(currentDir, 'src'));
        return {
            type: 'nuxt', name: 'Nuxt3',
            apiDir: hasSrcDir ? path.join(currentDir, 'src', 'api', 'modules') : path.join(currentDir, 'api', 'modules'),
            importRequest: "import { http } from '~/api/request'",
            requestVar: 'http', useSecondArgForGet: true, useSecondArgForPost: true,
            pathAlias: '~/', exportStyle: 'named', emitGeneric: true,
            // 模板的 api/request.ts 会自动解包 { code, message, data }，生成的泛型直接用 data 内层类型
            unwrapResponse: true,
        };
    }
    if (has('@dcloudio/uni-app') || has('uni-ajax') || fs.existsSync(path.join(currentDir, 'src', 'manifest.json'))) {
        const hasSrcDir = fs.existsSync(path.join(currentDir, 'src'));
        return {
            type: 'uni', name: 'uni-app',
            apiDir: hasSrcDir ? path.join(currentDir, 'src', 'api', 'list') : path.join(currentDir, 'api', 'list'),
            importRequest: `import requests from '../request'`,
            requestVar: 'requests', useSecondArgForGet: true, useSecondArgForPost: true,
            pathAlias: null, exportStyle: 'named', emitGeneric: true,
        };
    }
    if ((has('vue') && has('vite')) || fs.existsSync(path.join(currentDir, 'vite.config.js')) || fs.existsSync(path.join(currentDir, 'vite.config.ts'))) {
        const hasSrcDir = fs.existsSync(path.join(currentDir, 'src'));
        return {
            type: 'vue3', name: 'Vue3 + Vite',
            apiDir: hasSrcDir ? path.join(currentDir, 'src', 'api', 'list') : path.join(currentDir, 'api', 'list'),
            importRequest: hasSrcDir ? `import requests from '@/api/request.js'` : `import requests from './request.js'`,
            requestVar: 'requests', useSecondArgForGet: false, useSecondArgForPost: true,
            pathAlias: hasSrcDir ? '@/' : null, exportStyle: 'named', emitGeneric: false,
        };
    }
    const hasSrcDir = fs.existsSync(path.join(currentDir, 'src'));
    return {
        type: 'generic', name: '通用(Vue/JS)',
        apiDir: hasSrcDir ? path.join(currentDir, 'src', 'api', 'list') : path.join(currentDir, 'api', 'list'),
        importRequest: `import Request from '../request'`,
        requestVar: 'Request', useSecondArgForGet: false, useSecondArgForPost: true,
        pathAlias: null, exportStyle: 'named', emitGeneric: false,
    };
}

function detectIsTs(currentDir) {
    if (fs.existsSync(path.join(currentDir, 'nuxt.config.ts'))) return true;
    if (fs.existsSync(path.join(currentDir, 'vite.config.ts'))) return true;
    if (fs.existsSync(path.join(currentDir, 'tsconfig.json'))) return true;

    const pkgPath = path.join(currentDir, 'package.json');
    if (fs.existsSync(pkgPath)) {
        try {
            const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
            const deps = { ...pkg.dependencies, ...pkg.devDependencies };
            if (deps['typescript'] || deps['nuxt'] || deps['@dcloudio/types']) return true;
        } catch { /* ignore */ }
    }

    function check(dir, depth = 0) {
        if (depth > 5) return false;
        if (!fs.existsSync(dir)) return false;
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
            if (['node_modules', '.git', '.nuxt', 'dist', '.output', 'createApi'].includes(e.name)) continue;
            const full = path.join(dir, e.name);
            if (e.isDirectory()) { if (check(full, depth + 1)) return true; }
            else if (e.name.endsWith('.ts')) return true;
        }
        return false;
    }
    return check(currentDir);
}

/* ============================================================
 * $ref 解析器（改进版）
 * - pretty print
 * - unknown 替代 any
 * - integer enum
 * - 循环引用用 unknown[]
 * - 检测 ApiResponse 包装结构
 * ============================================================ */

function createRefResolver(apiData, options = {}) {
    const schemas = apiData.components?.schemas || {};
    const indentSize = options.indent || 2;

    /** 把 OpenAPI schema 类型转成 TS 类型字符串（inline 用） */
    function toTsType(schema, depth = 0, seen = new Set()) {
        if (!schema || typeof schema !== 'object') return 'unknown';
        if (depth > 10) return 'unknown[] /* 深度过大 */';

        if (schema.$ref) {
            const refName = schema.$ref.split('/').pop();
            if (seen.has(schema.$ref)) return 'unknown /* 循环引用 */';
            seen.add(schema.$ref);
            return toTsTypeName(refName);
        }
        if (schema.oneOf) {
            return schema.oneOf.map(s => toTsType(s, depth + 1, new Set(seen))).join(' | ');
        }
        if (schema.anyOf) {
            return schema.anyOf.map(s => toTsType(s, depth + 1, new Set(seen))).join(' | ');
        }
        if (schema.allOf) {
            return schema.allOf.map(s => toTsType(s, depth + 1, new Set(seen))).join(' & ');
        }

        switch (schema.type) {
            case 'integer':
            case 'number':
                if (schema.enum && schema.enum.length) {
                    return schema.enum.join(' | ');
                }
                return 'number';
            case 'string':
                if (schema.enum && schema.enum.length) {
                    return schema.enum.map(v => JSON.stringify(v)).join(' | ');
                }
                return 'string';
            case 'boolean':
                return 'boolean';
            case 'array':
                if (!schema.items) return 'unknown[]';
                return `${toTsType(schema.items, depth + 1, new Set(seen))}[]`;
            case 'object':
                if (!schema.properties) {
                    if (schema.additionalProperties) {
                        return `Record<string, ${toTsType(schema.additionalProperties, depth + 1, new Set(seen))}>`;
                    }
                    return 'Record<string, unknown>';
                }
                // 循环引用检测：properties 里出现 $ref 且指向已见的 ref
                const hasLoopRef = Object.values(schema.properties).some(p => {
                    if (p.$ref) return seen.has(p.$ref);
                    return false;
                });
                if (hasLoopRef) return 'unknown /* 自引用 */';
                return toInlineObject(schema, depth + 1, new Set(seen));
            default:
                return 'unknown /* TODO: 手动补全 */';
        }
    }

    function toTsTypeName(refName) {
        return refName.replace(/Response$/, '').replace(/Request$/, '').replace(/DTO$/, '');
    }

    /** pretty-print 的内联对象类型字面量 */
    function toInlineObject(schema, depth = 0, seen = new Set()) {
        if (!schema || !schema.properties) return '{}';
        const required = Array.isArray(schema.required) ? schema.required : [];
        const indent = ' '.repeat(indentSize);
        const innerIndent = ' '.repeat(indentSize * (depth + 1));
        const lines = [];
        for (const key in schema.properties) {
            const field = schema.properties[key];
            const opt = required.includes(key) ? ':' : '?:';
            const type = toTsType(field, depth + 1, new Set(seen));
            lines.push(`${innerIndent}${key}${opt} ${type}`);
        }
        if (!lines.length) return '{}';
        return `{\n${lines.join(';\n')}\n${' '.repeat(indentSize * depth)}}`;
    }

    /** 解析 $ref，返回完整 schema 对象（保留 __refName 标记） */
    function resolve(schema, chain = new Set()) {
        if (!schema || typeof schema !== 'object') return schema;
        if (schema.$ref) {
            if (chain.has(schema.$ref)) return { __cyclic: true };
            chain.add(schema.$ref);
            const refName = schema.$ref.split('/').pop();
            const target = schemas[refName];
            if (!target) return {};
            const resolved = resolve(target, new Set(chain));
            resolved.__refName = refName;
            return resolved;
        }
        const out = { ...schema };
        if (schema.properties) {
            out.properties = {};
            for (const k in schema.properties) {
                out.properties[k] = resolve(schema.properties[k], new Set(chain));
            }
        }
        if (schema.items) out.items = resolve(schema.items, new Set(chain));
        for (const key of ['allOf', 'oneOf', 'anyOf']) {
            if (Array.isArray(schema[key])) {
                out[key] = schema[key].map(s => resolve(s, new Set(chain)));
            }
        }
        return out;
    }

    /** 收集 schema 里引用的所有顶层 $ref 名称 */
    function collectRefNames(schema, result = new Set(), visitedRefs = new Set()) {
        if (!schema || typeof schema !== 'object') return result;
        if (schema.$ref) {
            const refName = schema.$ref.split('/').pop();
            result.add(refName);
            if (visitedRefs.has(schema.$ref)) return result;
            visitedRefs.add(schema.$ref);
            const target = schemas[refName];
            if (target) collectRefNames(target, result, visitedRefs);
        }
        if (schema.properties) {
            for (const k in schema.properties) collectRefNames(schema.properties[k], result, visitedRefs);
        }
        if (schema.items) collectRefNames(schema.items, result, visitedRefs);
        for (const key of ['allOf', 'oneOf', 'anyOf']) {
            if (Array.isArray(schema[key])) {
                for (const sub of schema[key]) collectRefNames(sub, result, visitedRefs);
            }
        }
        return result;
    }

    /** 检测 schema 是否是 ApiResponse 包装结构 { code, message, data } */
    function isApiResponseWrap(schema) {
        if (!schema || schema.type !== 'object' || !schema.properties) return false;
        const keys = Object.keys(schema.properties);
        const hasCode = keys.some(k => /^(code|status|errcode)$/i.test(k));
        const hasMsg = keys.some(k => /^(message|msg|errmsg)$/i.test(k));
        const hasData = keys.some(k => /^data$/i.test(k));
        return hasCode && hasMsg && hasData;
    }

    /** 从 ApiResponse 包装结构里提取 data 字段的 schema */
    function unwrapApiResponse(schema) {
        if (!schema?.properties) return null;
        for (const k in schema.properties) {
            if (/^data$/i.test(k)) return schema.properties[k];
        }
        return null;
    }

    /** 把顶层 schema 定义转成 TS interface 字符串 */
    function schemaToInterface(refName) {
        const schema = schemas[refName];
        if (!schema) return null;
        const resolved = resolve(schema);
        const pretty = toInlineObject(resolved, 0, new Set());
        return `export interface ${toTsTypeName(refName)} ${pretty}`;
    }

    return {
        toTsType, resolve, collectRefNames, schemaToInterface, toTsTypeName, toInlineObject,
        isApiResponseWrap, unwrapApiResponse,
    };
}

/* ============================================================
 * 主生成流程（改进版）
 * - 不硬 rm 目录，只清理不再生成的旧文件
 * - 全局 types.ts 统一顶层 schema + 注入 ApiResponse 泛型
 * - barrel index.ts 自动生成
 * - 生成文件全部 writeFileSync，不清理 createApi 目录和 request.ts
 * ============================================================ */

function generateApiFiles(apiData, currentDir, projectType, isTsSyntax, apiUrl) {
    const apiDir = projectType.apiDir;
    if (!fs.existsSync(apiDir)) {
        fs.mkdirSync(apiDir, { recursive: true });
    }

    const httpMethods = new Set(['get', 'post', 'put', 'delete', 'patch']);
    const resolver = createRefResolver(apiData);
    const folderMap = loadApifoxFolderMap(apiData, apiUrl);

    // 按分组聚合 endpoint（跳过 deprecated）
    const groups = new Map();
    const paths = apiData.paths || {};
    for (const apiPath in paths) {
        const pathItem = paths[apiPath];
        if (!pathItem || typeof pathItem !== 'object') continue;
        for (const method in pathItem) {
            if (!httpMethods.has(method)) continue;
            const item = pathItem[method];
            if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
            if (item.deprecated) continue;

            const groupKey = resolveGroupKey(item, apiPath, method, folderMap);
            if (!groups.has(groupKey)) groups.set(groupKey, []);
            groups.get(groupKey).push({ apiPath, method, item });
        }
    }

    const sortedGroups = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, 'zh-CN'));

    // 全局收集：所有 endpointRefs、所有 inline response interface、所有 params interface
    const globalEndpointRefs = new Set();
    const globalInlineResponses = [];
    const globalParams = [];
    const emittedGlobalInline = new Set();
    const emittedGlobalParams = new Set();
    // 所有将被写入的目标文件绝对路径（用于清理旧文件）
    const generatedFilePaths = new Set();
    // 记录模块文件名（用于 barrel）
    const moduleNames = [];

    const usedFilePaths = new Set();

    for (const [groupKey, endpoints] of sortedGroups) {
        const layout = resolveFileLayout(groupKey);
        const dirPath = path.join(apiDir, ...layout.dirs);
        fs.mkdirSync(dirPath, { recursive: true });

        const ext = isTsSyntax ? 'ts' : 'js';
        let uniqueBase = layout.file;
        let suffix = 2;
        let filePath = path.join(dirPath, `${uniqueBase}.${ext}`);
        while (usedFilePaths.has(filePath)) {
            uniqueBase = `${layout.file}${suffix}`;
            suffix += 1;
            filePath = path.join(dirPath, `${uniqueBase}.${ext}`);
        }
        usedFilePaths.add(filePath);
        generatedFilePaths.add(filePath);
        moduleNames.push(`${uniqueBase}.${ext}`);

        // 计算 request import
        let requestImport;
        if (projectType.type === 'nuxt') {
            requestImport = projectType.importRequest;
        } else if (projectType.pathAlias) {
            requestImport = projectType.importRequest;
        } else {
            const depth = layout.dirs.length;
            requestImport = `import ${projectType.requestVar} from '${'../'.repeat(depth + 1)}request'`;
        }

        // 生成 endpoint 代码
        const funcCodes = [];
        const emittedFuncNames = new Set();
        const endpointRefs = new Set();
        const fileInlineResponses = [];
        const fileParams = [];
        let fileUsesApiResponse = false;

        for (const ep of endpoints) {
            const result = buildEndpointCode(ep, { projectType, resolver, isTsSyntax });
            if (result.usesApiResponseWrap) fileUsesApiResponse = true;

            // 函数名去重（加 method 后缀）
            let funcCode = result.funcCode;
            const m = funcCode.match(/export const (\w+)/);
            let fn = m ? m[1] : null;
            if (fn && emittedFuncNames.has(fn)) {
                const methodSuffix = ep.method.toUpperCase();
                funcCode = funcCode.replace(`export const ${fn}`, `export const ${fn}${methodSuffix}`);
                if (result.paramsInterface && result.paramsInterface.name === fn + 'Params') {
                    result.paramsInterface = {
                        ...result.paramsInterface,
                        name: fn + methodSuffix + 'Params',
                        definition: result.paramsInterface.definition.replace(`interface ${fn}Params`, `interface ${fn}${methodSuffix}Params`),
                    };
                }
                if (result.responseInterface && result.responseInterface.name === fn + 'Res') {
                    result.responseInterface = {
                        ...result.responseInterface,
                        name: fn + methodSuffix + 'Res',
                        definition: result.responseInterface.definition.replace(`interface ${fn}Res`, `interface ${fn}${methodSuffix}Res`),
                    };
                }
                fn = fn + methodSuffix;
            }
            if (fn) emittedFuncNames.add(fn);

            funcCodes.push(funcCode);
            for (const ref of result.responseRefs) {
                endpointRefs.add(ref);
                globalEndpointRefs.add(ref);
            }
            // Params interface：全局去重
            if (isTsSyntax && result.paramsInterface && !emittedGlobalParams.has(result.paramsInterface.name)) {
                emittedGlobalParams.add(result.paramsInterface.name);
                fileParams.push(result.paramsInterface);
                globalParams.push(result.paramsInterface);
            }
            // Response interface：全局去重
            if (isTsSyntax && result.responseInterface && !emittedGlobalInline.has(result.responseInterface.name)) {
                emittedGlobalInline.add(result.responseInterface.name);
                fileInlineResponses.push(result.responseInterface);
                globalInlineResponses.push(result.responseInterface);
            }
        }

        // 计算 types.ts 相对路径
        // apiDir 是 modules (0 层)，子目录如 api 是 1 层 → types.ts 在 modules/types.ts
        // modules/basic.ts → ./types
        // modules/api/wechat.ts → ../types
        let typesRel;
        if (layout.dirs.length === 0) {
            typesRel = './types';
        } else {
            typesRel = `${'../'.repeat(layout.dirs.length)}types`;
        }

        // 收集 types import 的名字
        let typesImport = '';
        if (isTsSyntax && (fileUsesApiResponse || endpointRefs.size > 0 || fileInlineResponses.length > 0 || fileParams.length > 0)) {
            const usedTopLevel = [...endpointRefs].map(r => resolver.toTsTypeName(r));
            const allUsed = [...new Set([...(fileUsesApiResponse ? ['ApiResponse'] : []), ...usedTopLevel])];
            typesImport = `import type { ${allUsed.join(', ')} } from '${typesRel}'`;
        }

        // 组装文件：所有 import 顶置 → 文件头注释 → Params/Res interface → 函数体
        const fileComment = `/**
 * ${layout.chinese || layout.file}
 * ${GENERATED_MARKER} gen-api  |  ${new Date().toISOString().slice(0, 19).replace('T', ' ')}
 */`;

        let fileContent = '';

        // 所有 import 顶置
        fileContent += requestImport + '\n';
        if (typesImport) fileContent += typesImport + '\n';
        fileContent += '\n';

        // 文件头注释
        fileContent += fileComment + '\n';

        // 本文件内联类型定义（只有 params/response interface 才放这里；顶层 schema 已经从 types.ts import 了）
        if (isTsSyntax && fileInlineResponses.length + fileParams.length > 0) {
            const inlineBlocks = [
                ...fileInlineResponses.map(r => r.definition),
                ...fileParams.map(p => p.definition),
            ];
            fileContent += '\n' + inlineBlocks.join('\n\n') + '\n';
        }

        // 函数体
        fileContent += '\n' + funcCodes.join('\n\n') + '\n';
        fs.writeFileSync(filePath, fileContent);
    }

    // ====== 写全局 types.ts（TS 项目） ======
    if (isTsSyntax) {
        const typesPath = path.join(apiDir, 'types.ts');
        generatedFilePaths.add(typesPath);

        const typeBlocks = [];

        // 1. 注入全局 ApiResponse 泛型包装
        typeBlocks.push(`/** 统一响应包装（后端通常返回 { code, message, data }） */
export interface ApiResponse<T = unknown> {
  code: number
  message?: string
  data: T
}`);

        // 2. 所有被引用的顶层 components.schemas
        const refDefs = [...globalEndpointRefs]
            .map(r => resolver.schemaToInterface(r))
            .filter(Boolean);
        for (const d of refDefs) typeBlocks.push(d);

        // 3. 所有 inline response interface
        for (const r of globalInlineResponses) typeBlocks.push(r.definition);

        // 4. 所有 params interface（聚合去重后在这里再写一遍？不，模块文件里已经有了，types.ts 不放 params 避免重复）
        //    但模块文件已经 import type 了 Params... 模块文件内联 Params 是正确的。types.ts 只放跨模块共享的类型。

        const typesContent = `/**
 * 全局共享类型定义
 * ${GENERATED_MARKER} gen-api  |  ${new Date().toISOString().slice(0, 19).replace('T', ' ')}
 * 此文件可以手动修改，下次生成不会覆盖非顶层 schema 的 import
 */

${typeBlocks.join('\n\n')}
`;
        fs.writeFileSync(typesPath, typesContent);
    }

    // ====== 写 barrel index.ts ======
    if (moduleNames.length > 0) {
        const barrelPath = path.join(apiDir, isTsSyntax ? 'index.ts' : 'index.js');
        generatedFilePaths.add(barrelPath);

        let barrelContent = `/**
 * API 统一入口 barrel（自动生成）
 * 可以直接 import * from './api/modules'
 */

${moduleNames
    .filter(n => !n.startsWith('index.'))
    .map(n => `export * from './${n.replace(/\.(ts|js)$/, '')}'`)
    .join('\n')}
`;
        if (isTsSyntax) barrelContent += `
export * from './types'`;
        fs.writeFileSync(barrelPath, barrelContent);
    }

    // ====== 清理旧文件（apiDir 下不再生成的 .ts/.js 文件） ======
    cleanupOldFiles(apiDir, generatedFilePaths);
}

/** 判断文件是否为 lchao 自动生成：只读取文件开头，检查生成标记 */
function isGeneratedFile(filePath) {
    let fd;
    try {
        fd = fs.openSync(filePath, 'r');
        const buf = Buffer.alloc(2048);
        const bytes = fs.readSync(fd, buf, 0, buf.length, 0);
        return buf.toString('utf8', 0, bytes).includes(GENERATED_MARKER);
    } catch {
        return false;
    } finally {
        if (fd !== undefined) fs.closeSync(fd);
    }
}

/** 清理 apiDir 下不再生成的旧文件，只删除带生成标记的文件，用户手写的文件不受影响 */
function cleanupOldFiles(apiDir, keepPaths) {
    if (!fs.existsSync(apiDir)) return;

    function walk(dir) {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, e.name);
            if (e.isDirectory()) {
                walk(full);
                // 子目录清理后如果空了就删掉
                try {
                    if (fs.readdirSync(full).length === 0) fs.rmdirSync(full);
                } catch { /* ignore */ }
                continue;
            }
            if (!['.ts', '.js'].includes(path.extname(e.name).toLowerCase())) continue;
            // 本次生成的文件保留
            if (keepPaths.has(full)) continue;
            // 用户手写的文件没有生成标记，不删除
            if (!isGeneratedFile(full)) continue;
            try { fs.unlinkSync(full); } catch { /* ignore */ }
        }
    }

    walk(apiDir);
}

/* ============================================================
 * 单个 endpoint 代码生成（改进版）
 * - 函数名 operationId → summary 动词 fallback
 * - 空 response → void
 * - ApiResponse<T> 包装自动检测
 * - path 变量 encodeURIComponent
 * - oneOf/allOf/integer enum 支持
 * - any → unknown + TODO
 * ============================================================ */

function buildEndpointCode({ apiPath, method, item }, opts) {
    const { projectType, resolver, isTsSyntax } = opts;
    const requestVar = projectType.requestVar;
    const methodUpper = method.toLowerCase();
    const responseRefs = new Set();

    // ----- 1. 函数名 -----
    // 优先级：operationId > summary 动词推导 > path 推导 + method 后缀
    let funcName;
    if (item.operationId && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(item.operationId)) {
        funcName = item.operationId;
    } else {
        funcName = guessVerbFromSummary(item.summary, item.description)
            || formatString(apiPath) + method.charAt(0).toUpperCase() + method.slice(1).toLowerCase();
    }

    // ----- 2. 路径变量 -----
    const pathVars = (Array.isArray(item.parameters) ? item.parameters : [])
        .filter(p => p && p.name && p.in === 'path')
        .map(p => ({
            name: p.name,
            type: p.schema?.type === 'integer' ? 'number' : 'string',
            required: true,
        }));
    const pathTemplate = apiPath.replace(/\{([^}]+)\}/g, (_, v) => `\${encodeURIComponent(${v})}`);

    // ----- 3. query 参数 -----
    const queryParams = (Array.isArray(item.parameters) ? item.parameters : [])
        .filter(p => p && p.name && p.in === 'query')
        .map(p => ({
            name: p.name,
            type: resolver.toTsType(p.schema),
            required: !!p.required,
            source: 'query',
        }));

    // ----- 4. body 字段 -----
    const requestBodySchema = extractRequestBodySchema(item);
    const bodyFields = requestBodySchema ? collectBodyFields(requestBodySchema, resolver) : [];
    for (const f of bodyFields) f.source = 'body';

    // ----- 5. response 类型 -----
    const responseSchema = item.responses?.['200']?.content?.['application/json']?.schema
        || item.responses?.['default']?.content?.['application/json']?.schema;

    let responseType = 'unknown';
    let responseInterface = null; // inline response { name, definition }
    let usesApiResponseWrap = false;

    if (responseSchema) {
        // 判断是否是 ApiResponse 包装结构
        let schemaForType = responseSchema;
        if (resolver.isApiResponseWrap(responseSchema)) {
            schemaForType = resolver.unwrapApiResponse(responseSchema) || responseSchema;
            // 请求层已自动解包时，泛型直接取 data 内层类型，不再包 ApiResponse<T>
            usesApiResponseWrap = !projectType.unwrapResponse;
        }

        if (schemaForType.$ref) {
            const refName = schemaForType.$ref.split('/').pop();
            responseType = resolver.toTsTypeName(refName);
            resolver.collectRefNames(schemaForType, responseRefs);
            if (usesApiResponseWrap) responseType = `ApiResponse<${responseType}>`;
        } else if (schemaForType.type === 'object' && schemaForType.properties && Object.keys(schemaForType.properties).length > 0) {
            // inline object schema
            const resName = funcName + 'Res';
            responseInterface = {
                name: resName,
                definition: `export interface ${resName} ${resolver.toInlineObject(schemaForType)}`,
            };
            responseType = resName;
            if (usesApiResponseWrap) responseType = `ApiResponse<${responseType}>`;
        } else if (!schemaForType.type && !schemaForType.$ref) {
            // 空 response
            responseType = 'void';
        } else {
            responseType = resolver.toTsType(schemaForType);
            if (usesApiResponseWrap) responseType = `ApiResponse<${responseType}>`;
        }
    } else {
        responseType = 'void';
    }

    // ----- 6. 参数 -----
    const nonPathFields = [...queryParams, ...bodyFields];
    const hasData = nonPathFields.length > 0;

    // ----- 7. 注释 + JSDoc @param -----
    const summary = item.summary || '';
    const desc = item.description && item.description !== summary ? ` - ${item.description}` : '';
    let comment = `/** ${summary}${desc} */`;
    if (isTsSyntax && (hasData || pathVars.length > 0)) {
        const jsdocLines = [`/** ${summary}${desc}`];
        for (const pv of pathVars) jsdocLines.push(` * @param ${pv.name} 路径参数`);
        if (hasData) {
            jsdocLines.push(` * @param data 请求参数`);
            for (const f of nonPathFields) {
                const srcTag = f.source === 'query' ? '(query)' : '(body)';
                jsdocLines.push(` * @param data.${f.name} ${srcTag} ${f.required ? '' : '(可选)'}`);
            }
        }
        jsdocLines.push(` */`);
        comment = jsdocLines.join('\n');
    }

    // ----- 8. 组装参数列表 -----
    const paramList = [];
    for (const pv of pathVars) {
        paramList.push({ name: pv.name, type: isTsSyntax ? pv.type : null });
    }
    let paramsInterface = null;
    if (hasData) {
        const dataTypeName = funcName + 'Params';
        if (isTsSyntax) {
            const fieldsTs = nonPathFields.map(f => {
                const opt = f.required ? ':' : '?:';
                return `  ${f.name}${opt} ${f.type}${f.source === 'query' ? ' // query' : ''}`;
            });
            paramsInterface = {
                name: dataTypeName,
                definition: `export interface ${dataTypeName} {\n${fieldsTs.join('\n')}\n}`,
            };
            paramList.push({ name: 'data', type: dataTypeName });
        } else {
            paramList.push({ name: 'data', type: null });
        }
    }

    const paramsStr = paramList.map(p => p.type ? `${p.name}: ${p.type}` : p.name).join(', ');

    // ----- 9. 组装请求调用 -----
    let callArgs;
    if (methodUpper === 'get' || methodUpper === 'delete') {
        if (hasData) {
            if (projectType.useSecondArgForGet) {
                callArgs = `\`${pathTemplate}\`, data`;
            } else {
                callArgs = `\`${pathTemplate}?\${new URLSearchParams(data)}\``;
            }
        } else {
            callArgs = `\`${pathTemplate}\``;
        }
    } else {
        callArgs = hasData ? `\`${pathTemplate}\`, data` : `\`${pathTemplate}\``;
    }

    // ----- 10. 函数体 -----
    let funcCode;
    if (isTsSyntax && projectType.emitGeneric) {
        funcCode = `${comment}
export const ${funcName} = (${paramsStr}) => ${requestVar}.${methodUpper}<${responseType}>(${callArgs})`;
    } else {
        funcCode = `${comment}
export const ${funcName} = (${paramsStr}) => ${requestVar}.${methodUpper}(${callArgs})`;
    }

    return { funcCode, paramsInterface, responseInterface, responseRefs, usesApiResponseWrap };
}

/* ============================================================
 * 辅助函数
 * ============================================================ */

/** 从 summary 里猜测动词作为函数名（优先级高但没有 operationId 时的 fallback） */
function guessVerbFromSummary(summary, description) {
    const text = (summary || description || '').trim();
    if (!text) return null;

    // 移除结尾的句号和"接口"
    const clean = text.replace(/[。.\?？!！]$/, '').replace(/接口$/, '');

    // 常见中文动词 → 英文
    const verbMap = [
        [/^删除/, 'delete'],
        [/^移除/, 'remove'],
        [/^清空/, 'clear'],
        [/^修改|^更新|^编辑|^变更/, 'update'],
        [/^新增|^添加|^创建|^保存/, 'add'],
        [/^获取|^查询|^查看|^搜索|^列表|^分页/, 'get'],
        [/^下载/, 'download'],
        [/^上传/, 'upload'],
        [/^导出/, 'export'],
        [/^导入/, 'importData'],
        [/^登录/, 'login'],
        [/^退出/, 'logout'],
        [/^切换|^改变/, 'change'],
        [/^重置/, 'reset'],
        [/^复制/, 'copy'],
        [/^生成/, 'generate'],
        [/^发送/, 'send'],
    ];

    for (const [re, verb] of verbMap) {
        if (re.test(clean)) {
            // 尝试提取后面的名词
            const rest = clean.replace(re, '').trim();
            const enWords = rest.match(/[a-zA-Z]+/g);
            if (enWords && enWords.length) {
                return verb + enWords.map((w, i) => i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join('');
            }
            // 没有英文名词，就用动词 + "Item"
            return verb + 'Item';
        }
    }

    // 纯英文 summary
    const enWords = clean.match(/[a-zA-Z]+/g);
    if (enWords && enWords.length) {
        return formatString(clean);
    }

    return null;
}

function extractRequestBodySchema(item) {
    const rb = item.requestBody;
    if (!rb || typeof rb !== 'object') return null;
    const content = rb.content;
    if (!content) return null;
    const preferred = content['application/json']
        || content['multipart/form-data']
        || content['application/x-www-form-urlencoded'];
    return preferred?.schema || null;
}

function collectBodyFields(schema, resolver) {
    if (!schema || typeof schema !== 'object') return [];
    const resolved = schema.$ref ? resolver.resolve(schema) : schema;
    if (!resolved.properties) return [];
    const required = Array.isArray(resolved.required) ? resolved.required : [];
    const fields = [];
    for (const key in resolved.properties) {
        fields.push({
            name: key,
            type: resolver.toTsType(resolved.properties[key]),
            required: required.includes(key),
        });
    }
    return fields;
}

function buildObjectLiteral(fields) {
    const parts = fields.map(f => `${f.required ? '' : '?'}${f.name}: ${f.type}`);
    return `{ ${parts.join('; ')} }`;
}

/* ============================================================
 * Group → 文件名 / 目录 布局（改进：中文 fallback 到 path 英文片段）
 * ============================================================ */

function resolveFileLayout(groupKey) {
    const segments = splitPath(groupKey);
    if (!segments.length) return { dirs: [], file: 'unamed', chinese: null };

    const last = segments[segments.length - 1];
    const { en, zh } = splitEnZh(last);

    if (segments.length === 1) {
        let base = en;
        if (!base) {
            // 没英文 alias，尝试从 groupKey 的 segments 里找英文片段
            base = fallbackEnglishFromPath(groupKey);
        }
        const safeBase = sanitizeFileName(base || 'unamed');
        return { dirs: [], file: safeBase, chinese: zh };
    }

    const dirs = segments.slice(0, -1).map(s => {
        const { en: enS, zh: zhS } = splitEnZh(s);
        const raw = enS || fallbackEnglishFromPath(s) || zhS || s;
        return sanitizeFileName(raw);
    });
    const file = sanitizeFileName(en || fallbackEnglishFromPath(last) || zh || last);
    return { dirs, file, chinese: zh };
}

/** 当 segment 只有中文时，尝试从里面找第一个英文单词，或把整个转拼音首字母（极简 fallback） */
function fallbackEnglishFromPath(text) {
    // 1) 尝试提取所有英文字母组成的单词
    const enWords = String(text || '').match(/[a-zA-Z]+/g);
    if (enWords && enWords.length) {
        return enWords.join('-').toLowerCase();
    }
    // 2) 从 Apifox 的 "(xxx)" alias 提取（之前没匹配的括号形式）
    const aliasMatch = String(text || '').match(/[（(]([a-zA-Z0-9_-]+)[）)]/);
    if (aliasMatch) return aliasMatch[1].toLowerCase();
    // 3) 极简：整个当 'unamed'（避免中文文件名）
    return null;
}

function splitEnZh(segment) {
    const text = String(segment || '').trim();
    if (!text) return { en: null, zh: null };
    const spaceIdx = text.indexOf(' ');
    if (spaceIdx > 0) {
        const left = text.slice(0, spaceIdx).trim();
        const right = text.slice(spaceIdx + 1).trim();
        const leftIsCn = /[\u4e00-\u9fa5]/.test(left);
        const rightIsCn = /[\u4e00-\u9fa5]/.test(right);
        if (leftIsCn && !rightIsCn) return { zh: left, en: right };
        if (!leftIsCn && rightIsCn) return { zh: right, en: left };
        return { zh: text, en: null };
    }
    if (/[\u4e00-\u9fa5]/.test(text)) return { zh: text, en: null };
    return { en: text, zh: null };
}

function sanitizeFileName(name) {
    return String(name || '')
        .replace(/[<>:"|?*\s]/g, '_')
        .replace(/\\/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '')
        .toLowerCase()
        || 'unamed';
}

/* ============================================================
 * OpenAPI 工具函数
 * ============================================================ */

function resolveGroupKey(item, apiPath, method, folderMap) {
    const folder = item?.['x-apifox-folder'];
    if (typeof folder === 'string' && folder.trim()) return folder.trim();

    const tags = Array.isArray(item?.tags) ? item.tags.filter(t => typeof t === 'string' && t.trim()) : [];
    const nested = tags.filter(t => t.includes('/')).sort((a, b) => b.length - a.length);
    if (nested.length) return nested[0].trim();

    const fromTree = folderMap?.get(`${String(method || '').toLowerCase()} ${apiPath}`);
    if (fromTree) return fromTree;

    const withAlias = tags.filter(t => t.includes(' '));
    if (withAlias.length) return withAlias.sort((a, b) => b.length - a.length)[0].trim();
    if (tags[0]) return tags[0].trim();

    return '未分组';
}

function splitPath(input) {
    if (typeof input !== 'string' || !input.trim()) return ['未分组'];
    const segs = [];
    let cur = '';
    for (let i = 0; i < input.length; i++) {
        const ch = input[i];
        if (ch === '\\' && i + 1 < input.length && (input[i + 1] === '/' || input[i + 1] === '\\')) {
            cur += input[i + 1];
            i += 1;
            continue;
        }
        if (ch === '/') {
            if (cur.trim()) segs.push(cur.trim());
            cur = '';
            continue;
        }
        cur += ch;
    }
    if (cur.trim()) segs.push(cur.trim());
    return segs.length ? segs : ['未分组'];
}

function formatString(input) {
    if (typeof input !== 'string') return '';
    const words = input.match(/[a-zA-Z]+/g) || [];
    const formattedWords = words.map((word, index) => {
        if (index === 0) return word.toLowerCase();
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    });
    return formattedWords.join('') || 'api';
}

function getApifoxDataDir() {
    if (process.env.APPDATA) return path.join(process.env.APPDATA, 'apifox');
    if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'apifox');
    return path.join(os.homedir(), '.config', 'apifox');
}

function collectFolderEntries(nodes, parents, map) {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
        if (node?.type === 'apiDetailFolder') {
            collectFolderEntries(node.children, [...parents, node.name], map);
            continue;
        }
        if (node?.type === 'apiDetail' && node.api?.path && node.api?.method) {
            const key = `${String(node.api.method).toLowerCase()} ${node.api.path}`;
            if (parents.length) map.set(key, parents.join('/'));
        }
        if (node?.children) collectFolderEntries(node.children, parents, map);
    }
}

function countFolderMatches(folderMap, pathKeys) {
    let hits = 0;
    for (const key of pathKeys) if (folderMap.has(key)) hits += 1;
    return hits;
}

function loadApifoxFolderMap(apiData, apiUrl) {
    const folderMap = new Map();
    try {
        const dataDir = getApifoxDataDir();
        const treePath = path.join(dataDir, 'data-storage-apiDetailTreeList.json');
        if (!fs.existsSync(treePath)) return folderMap;
        const treeData = JSON.parse(fs.readFileSync(treePath, 'utf8'));
        const pathKeys = new Set();
        const httpMethods = new Set(['get', 'post', 'put', 'delete', 'patch']);
        for (const apiPath of Object.keys(apiData?.paths || {})) {
            const pathItem = apiData.paths[apiPath];
            if (!pathItem || typeof pathItem !== 'object') continue;
            for (const method of Object.keys(pathItem)) {
                if (httpMethods.has(method)) pathKeys.add(`${method} ${apiPath}`);
            }
        }

        let projectId;
        const exportId = String(apiUrl || '').match(/\/export\/openapi\/(\d+)/)?.[1];
        if (exportId) {
            const exportPath = path.join(dataDir, 'data-storage-ApiExportTempStorage.json');
            if (fs.existsSync(exportPath)) {
                const exportData = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
                projectId = exportData?.[exportId]?.projectId;
            }
        }

        const tryProject = (id) => {
            const tree = treeData?.[id] || treeData?.[String(id)];
            if (!tree) return null;
            const map = new Map();
            collectFolderEntries(tree, [], map);
            return map;
        };

        if (projectId) {
            const mapped = tryProject(projectId);
            if (mapped && countFolderMatches(mapped, pathKeys) > 0) return mapped;
        }

        let bestMap = folderMap;
        let bestHits = 0;
        for (const id of Object.keys(treeData || {})) {
            const mapped = tryProject(id);
            if (!mapped) continue;
            const hits = countFolderMatches(mapped, pathKeys);
            if (hits > bestHits) { bestHits = hits; bestMap = mapped; }
        }
        return bestMap;
    } catch {
        return folderMap;
    }
}
