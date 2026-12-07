import fs from 'fs';
import os from 'os';
import path from 'path';
import ora from 'ora';
import axios from 'axios';
import inquirer from 'inquirer';

// 自动生成文件的标记，清理旧文件时只删除带此标记的文件
const GENERATED_MARKER = '自动生成于 lchao';

export default async function createApi(options = {}) {
    const currentDir = resolveWorkDir(options.dir);
    if (!currentDir) {
        process.exitCode = 1;
        return;
    }

    const indexJsonPath = path.join(currentDir, 'createApi', 'index.json');
    const projectType = detectProjectType(currentDir);
    const isTsSyntax = detectIsTs(currentDir);

    let requestUrl;
    try {
        requestUrl = await resolveRequestUrl(indexJsonPath, options);
    } catch (err) {
        console.error('生成 API 请求文件夹失败');
        console.error('错误详情:', err.message);
        process.exitCode = 1;
        return;
    }
    const responseConfig = loadGeneratorConfig(indexJsonPath);

    const spinner = ora(`正在生成 API 请求文件夹和文件（检测到 ${projectType.name}），请稍候...`).start();

    try {
        const response = await axios.get(requestUrl);
        const apiData = response.data;
        if (!apiData) {
            spinner.fail('requestUrl 地址错误');
            process.exitCode = 1;
            return;
        }

        generateApiFiles(apiData, currentDir, projectType, isTsSyntax, requestUrl, responseConfig);
        spinner.succeed(`API 请求文件夹已生成 → ${projectType.apiDir}`);
    } catch (err) {
        spinner.fail('生成 API 请求文件夹失败');
        process.exitCode = 1;
        console.error('错误详情:', err.message);
        if (err.stack) console.error(err.stack);
    }
}

function resolveWorkDir(dir) {
    const target = dir ? path.resolve(process.cwd(), dir) : process.cwd();
    if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
        console.error(`项目目录不存在: ${target}`);
        return null;
    }
    return target;
}

/**
 * 解析请求地址：
 * - --url 优先，并写入 createApi/index.json 供后续复用
 * - 未传 --url 时读取已有配置
 * - 地址不一致时默认询问，加 --force 直接覆盖（非交互环境必须加）
 */
async function resolveRequestUrl(indexJsonPath, options) {
    const force = Boolean(options.force);
    const url = typeof options.url === 'string' ? options.url.trim() : '';

    fs.mkdirSync(path.dirname(indexJsonPath), { recursive: true });

    let indexJson = {};
    if (fs.existsSync(indexJsonPath)) {
        try {
            indexJson = JSON.parse(fs.readFileSync(indexJsonPath, 'utf8'));
        } catch {
            throw new Error(`配置文件解析失败，请检查 ${indexJsonPath}`);
        }
    } else {
        fs.writeFileSync(indexJsonPath, `${JSON.stringify({ requestUrl: '' }, null, 2)}\n`);
    }

    const savedUrl = typeof indexJson.requestUrl === 'string' ? indexJson.requestUrl.trim() : '';

    if (!url) {
        if (!savedUrl) {
            throw new Error(
                '缺少请求地址：请使用 lchao gen-api --url <OpenAPI 地址>，或在 createApi/index.json 中配置 requestUrl'
            );
        }
        return savedUrl;
    }

    if (!/^https?:\/\//i.test(url)) {
        throw new Error('请求地址需以 http:// 或 https:// 开头');
    }

    if (savedUrl && savedUrl !== url && !force) {
        if (!process.stdin.isTTY) {
            throw new Error('请求地址与已有配置不一致，请加 --force 覆盖');
        }
        const { overwrite } = await inquirer.prompt([
            {
                type: 'confirm',
                name: 'overwrite',
                message: `当前请求地址为 ${savedUrl}，是否替换为 ${url}？`,
                default: true
            }
        ]);
        if (!overwrite) {
            console.log('已保留原请求地址');
            return savedUrl;
        }
    }

    if (savedUrl !== url) {
        fs.writeFileSync(
            indexJsonPath,
            `${JSON.stringify({ ...indexJson, requestUrl: url }, null, 2)}\n`
        );
        console.log(`已写入请求地址: ${url}`);
    }
    return url;
}

/**
 * 读取响应结构配置（createApi/index.json），支持根节点或 response / api 子节点：
 * {
 *   "successCode": 200,
 *   "codeFields": ["code", "status"],
 *   "messageFields": ["message", "msg"],
 *   "dataFields": ["data"]
 * }
 */
function loadGeneratorConfig(indexJsonPath) {
    const defaults = {
        successCode: 200,
        codeFields: ['code', 'status', 'errcode'],
        messageFields: ['message', 'msg', 'errmsg'],
        dataFields: ['data'],
    };
    let raw = {};
    try {
        raw = JSON.parse(fs.readFileSync(indexJsonPath, 'utf8'));
    } catch {
        return defaults;
    }

    const source = raw.response && typeof raw.response === 'object'
        ? raw.response
        : raw.api && typeof raw.api === 'object'
            ? raw.api
            : raw;

    const toArray = (value, fallback) => {
        if (Array.isArray(value) && value.length > 0) return value.map(String);
        if (typeof value === 'string' && value.trim()) return [value.trim()];
        return fallback;
    };
    const successCode = Number(source.successCode);

    return {
        successCode: Number.isFinite(successCode) ? successCode : defaults.successCode,
        codeFields: toArray(source.codeFields ?? source.codeField, defaults.codeFields),
        messageFields: toArray(source.messageFields ?? source.messageField, defaults.messageFields),
        dataFields: toArray(source.dataFields ?? source.dataField, defaults.dataFields),
    };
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
            // request<T> 返回 IResponse<T>（{ code, data: T }），泛型直接使用 data 内层类型
            unwrapResponse: true,
        };
    }
    // Soybean Admin：src/service/api + createFlatRequest，调用方式为 request({ url, method, params, data })
    if (fs.existsSync(path.join(currentDir, 'src', 'service', 'request', 'index.ts')) || has('@sa/axios')) {
        return {
            type: 'soybean', name: 'Soybean Admin',
            apiDir: path.join(currentDir, 'src', 'service', 'api'),
            importRequest: `import { request } from '@/service/request'`,
            requestVar: 'request', useSecondArgForGet: false, useSecondArgForPost: true,
            pathAlias: '@/', exportStyle: 'named', emitGeneric: true,
            // 请求层已通过 transform 解包 { code, msg, data }，泛型直接使用 data 内层类型
            unwrapResponse: true,
            // 使用对象配置：request<T>({ url, method, params, data })
            useObjectConfig: true,
            // 统一 fetchXxx 命名，与模板手写接口保持一致
            namePrefix: 'fetch',
            // src/service/api/index.ts 是手写入口，跳过 barrel 自动生成
            skipBarrel: true,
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
    const hasTsConfig = fs.existsSync(path.join(currentDir, 'tsconfig.json'));
    const hasJsConfig = fs.existsSync(path.join(currentDir, 'jsconfig.json'));

    // 只有 jsconfig 没有 tsconfig：纯 JS 项目（如 vue3Template，使用 JSDoc 做类型检查）
    // 需要优先判断，避免项目安装了 typescript 依赖后被误判为 TS 项目
    if (hasJsConfig && !hasTsConfig) return false;

    if (fs.existsSync(path.join(currentDir, 'nuxt.config.ts'))) return true;
    if (fs.existsSync(path.join(currentDir, 'vite.config.ts'))) return true;
    if (hasTsConfig) return true;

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
            // 忽略 .d.ts，避免纯 JS 项目被类型声明文件误判为 TS
            else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) return true;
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
    const responseConfig = options.responseConfig || {};
    const codeFields = new Set((responseConfig.codeFields || ['code', 'status', 'errcode']).map(f => String(f).toLowerCase()));
    const dataFields = new Set((responseConfig.dataFields || ['data']).map(f => String(f).toLowerCase()));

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

    /** 检测 schema 是否是 ApiResponse 包装结构（字段名可配置，message 非必需） */
    function isApiResponseWrap(schema) {
        if (!schema || schema.type !== 'object' || !schema.properties) return false;
        const keys = Object.keys(schema.properties);
        const hasCode = keys.some(k => codeFields.has(k.toLowerCase()));
        const hasData = keys.some(k => dataFields.has(k.toLowerCase()));
        return hasCode && hasData;
    }

    /** 从 ApiResponse 包装结构里提取 data 字段的 schema */
    function unwrapApiResponse(schema) {
        if (!schema?.properties) return null;
        for (const k in schema.properties) {
            if (dataFields.has(k.toLowerCase())) return schema.properties[k];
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

function generateApiFiles(apiData, currentDir, projectType, isTsSyntax, apiUrl, responseConfig = {}) {
    const apiDir = projectType.apiDir;
    if (!fs.existsSync(apiDir)) {
        fs.mkdirSync(apiDir, { recursive: true });
    }

    const httpMethods = new Set(['get', 'post', 'put', 'delete', 'patch']);
    const resolver = createRefResolver(apiData, { responseConfig });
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
    // 是否有接口需要 ApiResponse 包装（Nuxt 请求层已解包，不需要）
    let needsApiResponse = false;
    // 所有将被写入的目标文件绝对路径（用于清理旧文件）
    const generatedFilePaths = new Set();
    // 记录模块文件名（用于 barrel）
    const moduleNames = [];
    // 需要在生成结束后提示手动处理的接口
    const allWarnings = [];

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
        // 子目录模块的 barrel 路径需要带上目录，否则导出路径错误
        moduleNames.push([...layout.dirs, `${uniqueBase}.${ext}`].join('/'));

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
            if (result.warnings?.length) allWarnings.push(...result.warnings);
            if (result.usesApiResponseWrap) {
                fileUsesApiResponse = true;
                needsApiResponse = true;
            }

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
        if (isTsSyntax) {
            const usedTopLevel = [...endpointRefs].map(r => resolver.toTsTypeName(r));
            const allUsed = [...new Set([...(fileUsesApiResponse ? ['ApiResponse'] : []), ...usedTopLevel])];
            // 没有任何跨文件类型时不生成空的 import type { }
            if (allUsed.length > 0) {
                typesImport = `import type { ${allUsed.join(', ')} } from '${typesRel}'`;
            }
        }

        // 组装文件：所有 import 顶置 → 文件头注释 → Params/Res interface → 函数体
        const fileComment = `/**
 * ${layout.chinese || layout.file}
 * ${GENERATED_MARKER} gen-api  |  ${new Date().toISOString().slice(0, 19).replace('T', ' ')}
 */`;

        let fileContent = '';

        // 所有 import 顶置（纯 SSE 文件不会用到请求实例，跳过避免未使用 import）
        const needsRequest = funcCodes.some((code) =>
            new RegExp(`\\b${projectType.requestVar}\\s*[.(<]`).test(code)
        );
        if (needsRequest) fileContent += requestImport + '\n';
        if (typesImport) fileContent += typesImport + '\n';
        if (needsRequest || typesImport) fileContent += '\n';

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

        // 1. 按需注入 ApiResponse 泛型包装（字段名与成功码来自 createApi/index.json）
        if (needsApiResponse) {
            const codeField = responseConfig.codeFields?.[0] || 'code';
            const messageField = responseConfig.messageFields?.[0] || 'message';
            const dataField = responseConfig.dataFields?.[0] || 'data';
            const successCode = responseConfig.successCode ?? 200;
            typeBlocks.push(`/** 统一响应包装（后端约定成功码 ${successCode}） */
export interface ApiResponse<T = unknown> {
  ${codeField}: number
  ${messageField}?: string
  ${dataField}: T
}`);
        }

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
    if (moduleNames.length > 0 && projectType.skipBarrel) {
        const barrelPath = path.join(apiDir, isTsSyntax ? 'index.ts' : 'index.js');
        console.log(
            `\n提示：${projectType.name} 使用手写入口 ${barrelPath}，已跳过 barrel 自动生成，请手动补充导出。`
        );
    }

    if (moduleNames.length > 0 && !projectType.skipBarrel) {
        const barrelPath = path.join(apiDir, isTsSyntax ? 'index.ts' : 'index.js');
        // 只覆盖自动生成的 barrel；用户手写的 index.ts 保持原样
        const barrelIsGenerated = !fs.existsSync(barrelPath)
            || isGeneratedFile(barrelPath)
            || fs.readFileSync(barrelPath, 'utf8').includes('API 统一入口 barrel');

        if (!barrelIsGenerated) {
            console.warn(`检测到手写文件 ${barrelPath}，已跳过自动生成 barrel，请自行维护导出。`);
        } else {
            generatedFilePaths.add(barrelPath);

            let barrelContent = `/**
 * API 统一入口 barrel
 * ${GENERATED_MARKER} gen-api  |  ${new Date().toISOString().slice(0, 19).replace('T', ' ')}
 * 可以直接 import * from './api/modules'
 */

${moduleNames
    .filter(n => !/(^|\/)index\.(ts|js)$/.test(n))
    .map(n => `export * from './${n.replace(/\.(ts|js)$/, '')}'`)
    .join('\n')}
`;
            if (isTsSyntax) barrelContent += `
export * from './types'`;
            fs.writeFileSync(barrelPath, barrelContent);
        }
    }

    // ====== 清理旧文件（apiDir 下不再生成的 .ts/.js 文件） ======
    cleanupOldFiles(apiDir, generatedFilePaths);

    if (allWarnings.length > 0) {
        console.warn('\n以下接口需要手动确认：');
        for (const warning of [...new Set(allWarnings)]) {
            console.warn(`  - ${warning}`);
        }
    }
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

/**
 * 递归收集「已解析 schema」中的 __refName 引用
 *
 * resolver.resolve 会展开 $ref 并丢弃 $ref 字段，只保留 __refName 标记，
 * 因此需要单独递归，避免 types.ts 漏生成嵌套类型。
 */
function collectResolvedRefNames(schema, resolver, result = new Set(), visited = new Set()) {
    if (!schema || typeof schema !== 'object') return result;

    if (schema.__refName && !visited.has(schema.__refName)) {
        visited.add(schema.__refName);
        resolver.collectRefNames({ $ref: `#/components/schemas/${schema.__refName}` }, result);
    }
    if (schema.properties) {
        for (const k in schema.properties) {
            collectResolvedRefNames(schema.properties[k], resolver, result, visited);
        }
    }
    if (schema.items) collectResolvedRefNames(schema.items, resolver, result, visited);
    for (const key of ['allOf', 'oneOf', 'anyOf']) {
        if (Array.isArray(schema[key])) {
            for (const sub of schema[key]) collectResolvedRefNames(sub, resolver, result, visited);
        }
    }

    return result;
}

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

    // 项目要求的统一函数名前缀（如 Soybean 的 fetch）
    if (projectType.namePrefix) {
        const prefix = projectType.namePrefix;
        if (!funcName.toLowerCase().startsWith(prefix.toLowerCase())) {
            funcName = prefix + funcName.charAt(0).toUpperCase() + funcName.slice(1);
        }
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
    const bodyInfo = extractRequestBody(item);
    let bodyFields = [];
    let isMultipart = false;
    const warnings = [];

    if (bodyInfo) {
        if (methodUpper === 'get' || methodUpper === 'delete') {
            // GET/DELETE 不发送 body，避免请求体字段被错误拼进 query
            warnings.push(`${method.toUpperCase()} ${apiPath} 声明了 requestBody，已忽略（GET/DELETE 不发送 body）`);
        } else if (bodyInfo.contentType === 'multipart' && projectType.type === 'uni') {
            warnings.push(`${method.toUpperCase()} ${apiPath} 为 multipart 上传，uni-app 请改用 uni.uploadFile`);
            bodyFields = collectBodyFields(bodyInfo.schema, resolver, false);
            for (const f of bodyFields) f.source = 'body';
        } else {
            isMultipart = bodyInfo.contentType === 'multipart';
            bodyFields = collectBodyFields(bodyInfo.schema, resolver, isMultipart);
            for (const f of bodyFields) f.source = 'body';
        }
    }

    // ----- 5. response 类型（支持任意 2xx、Blob、SSE） -----
    const responseInfo = getResponseInfo(item);
    const responseSchema = responseInfo.schema;
    const isBlob = responseInfo.isBlob && projectType.type !== 'uni';
    const useEventSource = responseInfo.isSse && methodUpper === 'get' && projectType.type !== 'uni';

    if (responseInfo.isBlob && projectType.type === 'uni') {
        warnings.push(`${method.toUpperCase()} ${apiPath} 为文件下载接口，小程序端请改用 uni.downloadFile`);
    }
    if (responseInfo.isSse && projectType.type === 'uni') {
        warnings.push(`${method.toUpperCase()} ${apiPath} 为 SSE 接口，小程序端请改用 uni.connectSocket`);
    } else if (responseInfo.isSse && methodUpper !== 'get') {
        warnings.push(`${method.toUpperCase()} ${apiPath} 为 SSE 接口，仅支持生成 GET EventSource，请手动实现`);
    }
    if (responseInfo.isBlob && !['nuxt', 'vue3', 'uni'].includes(projectType.type)) {
        warnings.push(`${method.toUpperCase()} ${apiPath} 为文件下载接口，请确认请求层已配置 responseType: blob`);
    }

    let responseType = 'unknown';
    let responseInterface = null; // inline response { name, definition }
    let usesApiResponseWrap = false;

    if (isBlob) {
        responseType = 'Blob';
    } else if (responseSchema) {
        // 判断是否是 ApiResponse 包装结构；$ref 指向的包装类型需要先解析
        let schemaForType = responseSchema;
        const resolvedResponse = responseSchema.$ref ? resolver.resolve(responseSchema) : responseSchema;

        if (resolver.isApiResponseWrap(resolvedResponse)) {
            schemaForType = resolver.unwrapApiResponse(resolvedResponse) || responseSchema;
            // 请求层已自动解包时，泛型直接取 data 内层类型，不再包 ApiResponse<T>
            // 只有会输出泛型标注的项目才需要包装类型，避免生成未使用的 import
            usesApiResponseWrap = !projectType.unwrapResponse && isTsSyntax && projectType.emitGeneric;
        }

        // 收集响应里引用到的 schema（含内联对象/数组内的 $ref），否则 types.ts 会漏定义
        resolver.collectRefNames(schemaForType, responseRefs);
        // 解析后的对象不再带 $ref，需要按 __refName 递归补收集
        collectResolvedRefNames(schemaForType, resolver, responseRefs);

        if (schemaForType.$ref) {
            const refName = schemaForType.$ref.split('/').pop();
            responseType = resolver.toTsTypeName(refName);
            resolver.collectRefNames(schemaForType, responseRefs);
            if (usesApiResponseWrap) responseType = `ApiResponse<${responseType}>`;
        } else if (schemaForType.__refName) {
            responseType = resolver.toTsTypeName(schemaForType.__refName);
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
    let funcCode;
    let bodyPrefix = '';
    const generic = isTsSyntax && projectType.emitGeneric ? `<${responseType}>` : '';
    const dataExpr = isTsSyntax ? 'data as any' : 'data';

    if (useEventSource) {
        // SSE：浏览器 EventSource 仅支持 GET，鉴权/跨域场景需手动改写
        const queryLine = hasData ? `  const query = new URLSearchParams(${dataExpr}).toString()\n` : '';
        const eventUrl = hasData
            ? '`' + pathTemplate + '${query ? `?${query}` : \'\'}' + '`'
            : '`' + pathTemplate + '`';
        funcCode = `${comment}
export const ${funcName} = (${paramsStr}) => {
${queryLine}  return new EventSource(${eventUrl})
}`;
        return { funcCode, paramsInterface, responseInterface, responseRefs, usesApiResponseWrap, warnings };
    }

    // 对象配置风格：request<T>({ url, method, params, data })
    if (projectType.useObjectConfig) {
        const queryNames = queryParams.map(p => p.name);
        const bodyNames = bodyFields.map(f => f.name);
        const configLines = [`    url: \`${pathTemplate}\``, `    method: '${methodUpper}'`];

        if (isMultipart) {
            const appendLines = bodyNames
                .map(n => `    if (data.${n} !== undefined && data.${n} !== null) formData.append('${n}', data.${n} as any)`)
                .join('\n');
            bodyPrefix = `  const formData = new FormData()\n${appendLines}\n`;
            configLines.push('    data: formData');
        } else if (methodUpper === 'get' || methodUpper === 'delete') {
            if (hasData) configLines.push('    params: data');
        } else {
            if (queryNames.length) {
                const paramsExpr = queryNames.length === nonPathFields.length
                    ? 'data'
                    : `{ ${queryNames.map(n => `${n}: data.${n}`).join(', ')} }`;
                configLines.push(`    params: ${paramsExpr}`);
            }
            if (bodyNames.length) {
                const bodyExpr = bodyNames.length === nonPathFields.length
                    ? 'data'
                    : `{ ${bodyNames.map(n => `${n}: data.${n}`).join(', ')} }`;
                configLines.push(`    data: ${bodyExpr}`);
            }
        }

        if (isBlob) configLines.push(`    responseType: 'blob'`);

        funcCode = `${comment}
export const ${funcName} = (${paramsStr}) => {
${bodyPrefix}  return ${requestVar}<${responseType}>({
${configLines.join(',\n')}
  })
}`;

        return { funcCode, paramsInterface, responseInterface, responseRefs, usesApiResponseWrap, warnings };
    }

    if (methodUpper === 'get' || methodUpper === 'delete') {
        if (isBlob && projectType.type === 'vue3') {
            callArgs = hasData
                ? `\`${pathTemplate}\`, { params: data, responseType: 'blob' }`
                : `\`${pathTemplate}\`, { responseType: 'blob' }`;
        } else if (isBlob && projectType.type === 'nuxt') {
            callArgs = hasData
                ? `\`${pathTemplate}\`, data, { responseType: 'blob' }`
                : `\`${pathTemplate}\`, undefined, { responseType: 'blob' }`;
        } else if (hasData) {
            if (projectType.useSecondArgForGet) {
                callArgs = `\`${pathTemplate}\`, data`;
            } else {
                callArgs = `\`${pathTemplate}?\${new URLSearchParams(${dataExpr})}\``;
            }
        } else {
            callArgs = `\`${pathTemplate}\``;
        }
    } else if (isMultipart) {
        bodyPrefix = isTsSyntax
            ? '  const formData = new FormData()\n  Object.entries(data as Record<string, unknown>).forEach(([key, value]) => {\n    if (value !== undefined && value !== null) formData.append(key, value as any)\n  })\n'
            : '  const formData = new FormData()\n  Object.entries(data).forEach(([key, value]) => {\n    if (value !== undefined && value !== null) formData.append(key, value)\n  })\n';
        callArgs = `\`${pathTemplate}\`, formData`;
    } else {
        callArgs = hasData ? `\`${pathTemplate}\`, data` : `\`${pathTemplate}\``;
    }

    // ----- 10. 函数体 -----
    if (isMultipart) {
        funcCode = `${comment}
export const ${funcName} = (${paramsStr}) => {
${bodyPrefix}  return ${requestVar}.${methodUpper}${generic}(${callArgs})
}`;
    } else if (isTsSyntax && projectType.emitGeneric) {
        funcCode = `${comment}
export const ${funcName} = (${paramsStr}) => ${requestVar}.${methodUpper}<${responseType}>(${callArgs})`;
    } else {
        funcCode = `${comment}
export const ${funcName} = (${paramsStr}) => ${requestVar}.${methodUpper}(${callArgs})`;
    }

    return { funcCode, paramsInterface, responseInterface, responseRefs, usesApiResponseWrap, warnings };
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

function extractRequestBody(item) {
    const rb = item.requestBody;
    if (!rb || typeof rb !== 'object') return null;
    const content = rb.content;
    if (!content || typeof content !== 'object') return null;
    const types = Object.keys(content);
    if (types.length === 0) return null;

    const pick = (type) => content[type]?.schema || null;
    if (content['multipart/form-data']) {
        return { schema: pick('multipart/form-data'), contentType: 'multipart' };
    }
    if (content['application/json'] || content['*/*']) {
        return { schema: pick('application/json') || pick('*/*'), contentType: 'json' };
    }
    if (content['application/x-www-form-urlencoded']) {
        return { schema: pick('application/x-www-form-urlencoded'), contentType: 'form' };
    }
    const first = types[0];
    return { schema: pick(first), contentType: first.includes('json') ? 'json' : 'binary' };
}

/**
 * 从 responses 中挑选成功响应：
 * - 优先 200，其次其它 2xx（201/202/204 等）
 * - 204 或无 content 视为无响应体
 * - 没有 2xx 时回退 default
 */
function getResponseInfo(item) {
    const responses = item?.responses;
    if (!responses || typeof responses !== 'object') {
        return { status: null, contentType: null, schema: null, isBlob: false, isSse: false };
    }
    const okStatuses = Object.keys(responses)
        .filter((key) => /^2\d\d$/.test(key))
        .sort((a, b) => Number(a) - Number(b));
    const ordered = okStatuses.includes('200')
        ? ['200', ...okStatuses.filter((key) => key !== '200')]
        : okStatuses;

    let picked = null;
    for (const status of ordered) {
        const content = responses[status]?.content;
        if (!content || typeof content !== 'object') continue;
        const contentType = Object.keys(content)[0];
        if (!contentType) continue;
        picked = { status, contentType, schema: content[contentType]?.schema || null };
        break;
    }
    if (!picked && responses.default?.content) {
        const content = responses.default.content;
        const contentType = Object.keys(content)[0];
        if (contentType) {
            picked = { status: 'default', contentType, schema: content[contentType]?.schema || null };
        }
    }
    if (!picked) {
        return {
            status: ordered[ordered.length - 1] || null,
            contentType: null,
            schema: null,
            isBlob: false,
            isSse: false,
        };
    }

    const type = picked.contentType.toLowerCase();
    const isSse = type.includes('text/event-stream');
    const isBlob = !isSse && (
        type.includes('octet-stream')
        || type.includes('application/pdf')
        || type.includes('application/zip')
        || type.startsWith('image/')
        || type.startsWith('audio/')
        || type.startsWith('video/')
        || picked.schema?.format === 'binary'
    );
    return { ...picked, isBlob, isSse };
}

function collectBodyFields(schema, resolver, binaryAsFile = false) {
    if (!schema || typeof schema !== 'object') return [];
    const resolved = schema.$ref ? resolver.resolve(schema) : schema;
    if (!resolved.properties) return [];
    const required = Array.isArray(resolved.required) ? resolved.required : [];
    const fields = [];
    for (const key in resolved.properties) {
        const propSchema = resolved.properties[key];
        const isBinary = propSchema?.format === 'binary';
        fields.push({
            name: key,
            type: binaryAsFile && isBinary ? 'File' : resolver.toTsType(propSchema),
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
