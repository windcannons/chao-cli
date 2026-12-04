// 扫描/打包时统一忽略的目录
export const IGNORED_DIRS = new Set([
    'node_modules',
    '.git',
    '.svn',
    'dist',
    'build',
    '.next',
    '.nuxt',
    '.output',
    '.svelte-kit',
    '.angular',
    'coverage',
    '.nyc_output',
    '.cache',
    '.vite',
    '.turbo',
    '.parcel-cache',
    '.idea'
]);

// 扫描/打包时统一忽略的系统文件
export const IGNORED_FILES = new Set([
    '.DS_Store',
    'Thumbs.db',
    'desktop.ini'
]);
