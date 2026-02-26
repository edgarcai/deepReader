/**
 * DeepReader 后端服务
 * 负责扫描报告目录、构建企业索引、提供文件读取 API
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

// ============== 配置 ==============
const PORT = 8899;
const REPORT_DIR = path.resolve(__dirname, '../../deepReport/output');
const STATIC_DIR = path.resolve(__dirname, './public');

// ============== 拼音映射（简化版，覆盖常用汉字） ==============

/**
 * 获取汉字的拼音首字母（简化版本）
 * 基于 Unicode 编码范围进行粗略映射
 * @param {string} char - 单个汉字
 * @returns {string} 拼音首字母
 */
function getPinyinInitial(char) {
    const code = char.charCodeAt(0);
    if (code < 0x4e00 || code > 0x9fff) return char.toLowerCase();

    // 基于 GB2312 拼音排序的 Unicode 分界点
    const pinyinMap = [
        [0x5475, 'a'], [0x5f46, 'b'], [0x6532, 'c'], [0x6B50, 'd'],
        [0x7026, 'e'], [0x7690, 'f'], [0x79B3, 'g'], [0x7F55, 'h'],
        [0x8233, 'j'], [0x8536, 'k'], [0x895E, 'l'], [0x8C30, 'm'],
        [0x8F5F, 'n'], [0x9088, 'o'], [0x928E, 'p'], [0x9481, 'q'],
        [0x9647, 'r'], [0x9946, 's'], [0x9D72, 't'], [0x9F44, 'w'],
        [0x9F44, 'x'], [0x9F44, 'y'], [0x9FA5, 'z']
    ];

    for (let i = pinyinMap.length - 1; i >= 0; i--) {
        if (code >= pinyinMap[i][0]) return pinyinMap[i][1];
    }
    return 'a';
}

/**
 * 获取中文字符串的拼音首字母缩写
 * @param {string} str - 中文字符串
 * @returns {string} 拼音首字母组合
 */
function getPinyinAbbr(str) {
    let result = '';
    for (const char of str) {
        if (/[\u4e00-\u9fff]/.test(char)) {
            result += getPinyinInitial(char);
        } else if (/[a-zA-Z0-9]/.test(char)) {
            result += char.toLowerCase();
        }
    }
    return result;
}

// ============== 企业索引构建 ==============

/** @type {Array<{name: string, code: string, dir: string, reports: string[], pinyinAbbr: string}>} */
let companyIndex = [];

/**
 * 扫描报告目录，构建企业索引
 * 解析目录名格式：企业名称(股票代码)_批次ID
 * 合并同一企业的不同批次报告，保留最新批次
 */
function buildIndex() {
    console.log(`[索引] 开始扫描报告目录: ${REPORT_DIR}`);
    const startTime = Date.now();

    if (!fs.existsSync(REPORT_DIR)) {
        console.error(`[错误] 报告目录不存在: ${REPORT_DIR}`);
        return;
    }

    const dirs = fs.readdirSync(REPORT_DIR, { withFileTypes: true })
        .filter(d => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'scripts');

    // 按企业+代码分组，保留最新批次
    const companyMap = new Map();

    for (const dir of dirs) {
        // 解析目录名：企业名称(代码)_批次ID
        const match = dir.name.match(/^(.+?)\((\d+)\)_(.+)$/);
        if (!match) continue;

        const [, name, code, batchId] = match;
        const key = `${name}_${code}`;

        // 读取报告文件列表
        const reportDir = path.join(REPORT_DIR, dir.name);
        let reports = [];
        try {
            const reportOrder = [
                '企业品类分析报告',
                '商业模式分析报告',
                '产业链分析报告',
                '产业关键技术分析报告',
                '行业政策报告',
                '组织、财务分析与估值报告',
                '投资要点分析报告',
                '深度研究报告'
            ];

            function getReportSortIndex(filename) {
                for (let i = 0; i < reportOrder.length; i++) {
                    if (filename.includes(reportOrder[i])) {
                        return i;
                    }
                }
                return 999;
            }

            reports = fs.readdirSync(reportDir)
                .filter(f => f.endsWith('.md'))
                .sort((a, b) => {
                    const idxA = getReportSortIndex(a);
                    const idxB = getReportSortIndex(b);
                    if (idxA !== idxB) {
                        return idxA - idxB;
                    }
                    return a.localeCompare(b);
                });
        } catch (e) {
            continue;
        }

        if (reports.length === 0) continue;

        // 获取目录修改时间用于判断最新批次
        let mtime = 0;
        try {
            mtime = fs.statSync(reportDir).mtimeMs;
        } catch (e) { }

        const existing = companyMap.get(key);
        if (!existing || mtime > existing.mtime) {
            companyMap.set(key, {
                name,
                code,
                dir: dir.name,
                reports,
                pinyinAbbr: getPinyinAbbr(name),
                mtime
            });
        }
    }

    companyIndex = Array.from(companyMap.values())
        .map(({ mtime, ...rest }) => rest)
        .sort((a, b) => a.code.localeCompare(b.code));

    const elapsed = Date.now() - startTime;
    console.log(`[索引] 扫描完成: ${companyIndex.length} 家企业, 耗时 ${elapsed}ms`);
}

// ============== HTTP 服务 ==============

/** MIME 类型映射 */
const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
};

/**
 * 设置 CORS 响应头
 * @param {http.ServerResponse} res 
 */
function setCorsHeaders(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

/**
 * 发送 JSON 响应
 * @param {http.ServerResponse} res
 * @param {object} data 
 * @param {number} status 
 */
function sendJSON(res, data, status = 200) {
    setCorsHeaders(res);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
}

/**
 * 提供静态文件服务
 * @param {http.ServerResponse} res 
 * @param {string} filePath 
 */
function serveStatic(res, filePath) {
    const ext = path.extname(filePath);
    const mime = MIME_TYPES[ext] || 'application/octet-stream';

    fs.readFile(filePath, (err, data) => {
        if (err) {
            res.writeHead(404);
            res.end('Not Found');
            return;
        }
        res.writeHead(200, { 'Content-Type': mime });
        res.end(data);
    });
}

/**
 * 搜索企业（支持名称、代码、拼音首字母）
 * @param {string} query - 搜索关键词
 * @param {number} limit - 最大返回数量
 * @returns {Array} 匹配结果
 */
function searchCompanies(query, limit = 50) {
    if (!query || query.trim() === '') {
        // 返回前 limit 条
        return companyIndex.slice(0, limit);
    }

    const q = query.trim().toLowerCase();
    const results = [];

    for (const company of companyIndex) {
        if (results.length >= limit) break;

        // 按股票代码匹配
        if (company.code.includes(q)) {
            results.push({ ...company, matchType: 'code' });
            continue;
        }

        // 按企业名称匹配
        if (company.name.toLowerCase().includes(q)) {
            results.push({ ...company, matchType: 'name' });
            continue;
        }

        // 按拼音首字母匹配
        if (company.pinyinAbbr.includes(q)) {
            results.push({ ...company, matchType: 'pinyin' });
            continue;
        }
    }

    // 排序：代码匹配 > 名称匹配 > 拼音匹配
    const priority = { code: 0, name: 1, pinyin: 2 };
    results.sort((a, b) => priority[a.matchType] - priority[b.matchType]);

    return results;
}

/**
 * 读取报告 Markdown 文件内容
 * @param {string} dirName - 目录名
 * @param {string} reportName - 报告文件名
 * @returns {string|null} Markdown 内容
 */
function readReport(dirName, reportName) {
    // 安全检查：防止路径遍历
    if (dirName.includes('..') || reportName.includes('..')) {
        return null;
    }

    const filePath = path.join(REPORT_DIR, dirName, reportName);

    if (!fs.existsSync(filePath)) {
        return null;
    }

    try {
        return fs.readFileSync(filePath, 'utf-8');
    } catch (e) {
        console.error(`[错误] 读取文件失败: ${filePath}`, e.message);
        return null;
    }
}

/**
 * HTTP 请求路由处理
 */
const server = http.createServer((req, res) => {
    const parsedUrl = url.parse(req.url, true);
    const pathname = parsedUrl.pathname;

    // CORS 预检
    if (req.method === 'OPTIONS') {
        setCorsHeaders(res);
        res.writeHead(204);
        res.end();
        return;
    }

    // API 路由
    if (pathname === '/api/search') {
        const query = parsedUrl.query.q || '';
        const limit = parseInt(parsedUrl.query.limit) || 50;
        const results = searchCompanies(query, limit);
        sendJSON(res, { total: companyIndex.length, results });
        return;
    }

    if (pathname === '/api/report') {
        const dir = parsedUrl.query.dir;
        const file = parsedUrl.query.file;
        if (!dir || !file) {
            sendJSON(res, { error: '缺少参数' }, 400);
            return;
        }
        const content = readReport(dir, file);
        if (content === null) {
            sendJSON(res, { error: '文件不存在' }, 404);
            return;
        }
        sendJSON(res, { content });
        return;
    }

    if (pathname === '/api/stats') {
        sendJSON(res, {
            totalCompanies: companyIndex.length,
            reportDir: REPORT_DIR
        });
        return;
    }

    // 静态文件服务
    let filePath = pathname === '/' ? '/index.html' : pathname;
    filePath = path.join(STATIC_DIR, filePath);

    // 确保在 public 目录内
    if (!filePath.startsWith(STATIC_DIR)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
    }

    serveStatic(res, filePath);
});

// ============== 启动 ==============
buildIndex();

server.listen(PORT, () => {
    console.log(`\n🚀 DeepReader 服务已启动`);
    console.log(`   地址: http://localhost:${PORT}`);
    console.log(`   企业: ${companyIndex.length} 家`);
    console.log(`   目录: ${REPORT_DIR}\n`);
});
