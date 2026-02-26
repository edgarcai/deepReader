/**
 * DeepReader 前端应用
 * 基于 Vue 3 的 A股深度研报在线阅读器
 * 支持 Markdown 渲染、Mermaid 图表、KaTeX 公式、多样式主题
 */

const { createApp, ref, reactive, computed, watch, onMounted, nextTick } = Vue;

// ========== API 配置 ==========
const API_BASE = '';

// ========== Markdown-It 初始化 ==========

/**
 * 配置 markdown-it 实例
 * 启用 HTML 内嵌、代码高亮等特性
 * @returns {MarkdownIt} 配置好的 markdown-it 实例
 */
function createMarkdownRenderer() {
    const md = window.markdownit({
        html: true,
        linkify: true,
        typographer: true,
        highlight: function (str, lang) {
            // Mermaid 代码块特殊处理：不做高亮，保留原文
            if (lang && lang.toLowerCase() === 'mermaid') {
                return `<div class="mermaid-placeholder" data-mermaid="${encodeURIComponent(str)}"></div>`;
            }
            // LaTeX/math 代码块
            if (lang && ['latex', 'tex', 'math'].includes(lang.toLowerCase())) {
                return `<div class="katex-block" data-latex="${encodeURIComponent(str)}"></div>`;
            }
            // 常规代码高亮
            if (lang && hljs.getLanguage(lang)) {
                try {
                    const highlighted = hljs.highlight(str, { language: lang }).value;
                    return `<pre style="position: relative;"><div style="position: absolute; top: 8px; right: 12px; font-size: 11px; color: rgba(255,255,255,0.3); font-family: monospace;">${lang}</div><code class="hljs language-${lang}">${highlighted}</code></pre>`;
                } catch (e) { /* fallthrough */ }
            }
            // 自动检测
            try {
                const result = hljs.highlightAuto(str);
                return `<pre><code class="hljs">${result.value}</code></pre>`;
            } catch (e) { /* fallthrough */ }
            return `<pre><code>${md.utils.escapeHtml(str)}</code></pre>`;
        }
    });

    return md;
}

// ========== Mermaid 初始化 ==========

/**
 * 初始化 Mermaid 渲染引擎
 * 配置深色主题并设置安全选项
 */
function initMermaid() {
    if (window.mermaid) {
        window.mermaid.initialize({
            startOnLoad: false,
            theme: 'default',
            securityLevel: 'loose',
            fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif',
            logLevel: 'error',
            flowchart: {
                useMaxWidth: true,
                htmlLabels: true,
                curve: 'basis'
            },
            sequence: {
                useMaxWidth: true,
                showSequenceNumbers: true
            },
            gantt: {
                useMaxWidth: true
            }
        });
    }
}

// ========== Vue 应用 ==========
const app = createApp({
    setup() {
        // ===== 状态 =====
        const searchQuery = ref('');
        const totalCompanies = ref(0);
        const filteredCompanies = ref([]);
        const selectedCompany = ref(null);
        const selectedReport = ref(null);
        const renderedHtml = ref('');
        const loading = ref(false);
        const activeStyle = ref('report-default');
        const fontSize = ref(16);
        const sidebarOpen = ref(false);
        const showLogModal = ref(false);
        const mermaidErrors = reactive([]);
        const toast = reactive({ show: false, message: '', type: 'success' });
        const styles = ref(window.READER_STYLES || {});

        // DOM refs
        const readerContent = ref(null);
        const readerContainer = ref(null);
        const mermaidViewport = ref(null);
        const mermaidFullscreenContent = ref(null);

        // Mermaid 全屏预览状态
        const mermaidFullscreen = reactive({
            show: false,
            svgHtml: '',
            zoom: 100,
            offsetX: 0,
            offsetY: 0,
            dragging: false,
            dragStartX: 0,
            dragStartY: 0,
            dragOffsetX: 0,
            dragOffsetY: 0,
        });

        // Markdown 渲染器
        let md = null;

        // 搜索防抖定时器
        let searchTimer = null;

        // ===== 计算属性 =====

        /**
         * 计算当前活动样式的容器 CSS
         */
        const containerStyle = computed(() => {
            const s = styles.value[activeStyle.value];
            if (!s) return '';
            // 合并字体大小覆盖
            let css = s.styles.container || '';
            css = css.replace(/font-size:\s*\d+px/g, `font-size: ${fontSize.value}px`);
            return css;
        });

        /**
         * 计算 Mermaid 全屏预览的 CSS transform
         */
        const mermaidFullscreenTransform = computed(() => {
            const s = mermaidFullscreen.zoom / 100;
            const x = mermaidFullscreen.offsetX;
            const y = mermaidFullscreen.offsetY;
            return `transform: scale(${s}) translate(${x}px, ${y}px);`;
        });

        // ===== 方法 =====

        /**
         * 搜索企业（带防抖）
         */
        function handleSearch() {
            if (searchTimer) clearTimeout(searchTimer);
            searchTimer = setTimeout(() => {
                fetchCompanies(searchQuery.value);
            }, 200);
        }

        /**
         * 从后端 API 获取企业列表
         * @param {string} query - 搜索关键词
         */
        async function fetchCompanies(query = '') {
            try {
                const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(query)}&limit=100`);
                const data = await res.json();
                filteredCompanies.value = data.results || [];
                totalCompanies.value = data.total || 0;
            } catch (e) {
                console.error('获取企业列表失败:', e);
                showToast('获取企业列表失败', 'error');
            }
        }

        /**
         * 选中企业
         * @param {object} company - 企业对象
         */
        function selectCompany(company) {
            selectedCompany.value = company;
            selectedReport.value = null;
            renderedHtml.value = '';
            // 自动加载第一篇报告
            if (company.reports && company.reports.length > 0) {
                loadReport(company.reports[0]);
            }
        }

        /**
         * 加载并渲染报告
         * @param {string} reportName - 报告文件名
         */
        async function loadReport(reportName) {
            if (!selectedCompany.value) return;

            selectedReport.value = reportName;
            loading.value = true;
            renderedHtml.value = '';

            try {
                const dir = selectedCompany.value.dir;
                const res = await fetch(
                    `${API_BASE}/api/report?dir=${encodeURIComponent(dir)}&file=${encodeURIComponent(reportName)}`
                );
                const data = await res.json();

                if (data.error) {
                    showToast(`加载失败: ${data.error}`, 'error');
                    loading.value = false;
                    return;
                }

                // 渲染 Markdown
                const html = renderMarkdown(data.content);
                renderedHtml.value = html;
                loading.value = false;

                // 等 DOM 更新后执行后处理
                await nextTick();
                await postProcessRenderedContent();
                scrollToTop();

            } catch (e) {
                console.error('加载报告失败:', e);
                showToast('加载报告失败', 'error');
                loading.value = false;
            }
        }

        /**
         * 渲染 Markdown 文本为 HTML
         * 应用当前选中的样式主题
         * @param {string} markdownText - Markdown 原文
         * @returns {string} 带样式的 HTML
         */
        function renderMarkdown(markdownText) {
            if (!md) return '';

            // 预处理 LaTeX 公式
            let text = preprocessLatex(markdownText);

            // markdown-it 渲染
            let html = md.render(text);

            // 应用内联样式
            html = applyInlineStyles(html);

            return html;
        }

        /**
         * LaTeX 公式预处理
         * 将 Markdown 中的 LaTeX 分隔符转换为标记
         * @param {string} text - Markdown 文本
         * @returns {string} 处理后的文本
         */
        function preprocessLatex(text) {
            // 处理 $$ ... $$ 块级公式：先替换为占位符避免被 markdown-it 破坏
            text = text.replace(/\$\$([\s\S]*?)\$\$/g, (match, formula) => {
                return `\n<div class="katex-block" data-latex="${encodeURIComponent(formula.trim())}"></div>\n`;
            });

            // 处理 $ ... $ 行内公式
            text = text.replace(/(?<![\\$])\$([^\$\n]+?)\$(?!\$)/g, (match, formula) => {
                return `<span class="katex-inline" data-latex="${encodeURIComponent(formula.trim())}"></span>`;
            });

            return text;
        }

        /**
         * 对渲染后的 HTML 应用内联样式
         * 根据当前活动主题替换各 HTML 元素的样式
         * @param {string} html - 原始 HTML
         * @returns {string} 带内联样式的 HTML
         */
        function applyInlineStyles(html) {
            const currentStyle = styles.value[activeStyle.value];
            if (!currentStyle) return html;
            const s = currentStyle.styles;

            // 为各 HTML 元素添加内联样式
            const tagMap = {
                h1: s.h1, h2: s.h2, h3: s.h3, h4: s.h4, h5: s.h5, h6: s.h6,
                p: s.p, strong: s.strong, em: s.em, a: s.a,
                ul: s.ul, ol: s.ol, li: s.li,
                blockquote: s.blockquote,
                code: s.code, pre: s.pre,
                hr: s.hr, img: s.img,
                table: s.table, th: s.th, td: s.td, tr: s.tr,
            };

            for (const [tag, style] of Object.entries(tagMap)) {
                if (!style) continue;
                // 替换 <tag> 和 <tag ...>
                const regex = new RegExp(`<${tag}(\\s|>)`, 'gi');
                html = html.replace(regex, (match, after) => {
                    if (after === '>') {
                        return `<${tag} style="${style}">`;
                    }
                    return `<${tag} style="${style}" ${after}`;
                });
                // 处理已有 style 的情况 - 合并样式
                const existingStyleRegex = new RegExp(`<${tag}([^>]*?)style="([^"]*)"`, 'gi');
                // 简化处理：跳过已有 style 的，因为上面已经添加了
            }

            return html;
        }

        /**
         * 渲染完成后的后处理
         * 处理 Mermaid 图表和 KaTeX 公式
         */
        async function postProcessRenderedContent() {
            const container = readerContainer.value;
            if (!container) return;

            // 1. 渲染 Mermaid 图表
            await renderMermaidDiagrams(container);

            // 2. 渲染 KaTeX 公式
            renderKaTeXFormulas(container);
        }

        /**
         * 渲染所有 Mermaid 占位符为图表
         * @param {HTMLElement} container - 渲染容器
         */
        async function renderMermaidDiagrams(container) {
            const placeholders = container.querySelectorAll('.mermaid-placeholder');
            if (placeholders.length === 0) return;

            const reportSource = selectedCompany.value
                ? `${selectedCompany.value.name}(${selectedCompany.value.code}) - ${selectedReport.value}`
                : '未知来源';

            for (let i = 0; i < placeholders.length; i++) {
                const placeholder = placeholders[i];
                const code = decodeURIComponent(placeholder.getAttribute('data-mermaid') || '');

                if (!code.trim()) continue;

                try {
                    const id = `mermaid-${Date.now()}-${i}`;
                    const { svg } = await window.mermaid.render(id, code.trim());

                    // 创建包装容器
                    const wrapper = document.createElement('div');
                    wrapper.className = 'mermaid-container';
                    wrapper.innerHTML = svg;
                    wrapper.setAttribute('data-mermaid-index', String(i));
                    // 绑定点击事件：打开全屏预览
                    wrapper.addEventListener('click', () => {
                        openMermaidFullscreen(wrapper.innerHTML);
                    });
                    placeholder.replaceWith(wrapper);

                } catch (error) {
                    // 记录错误日志
                    const errorLog = {
                        source: reportSource,
                        time: new Date().toLocaleString('zh-CN'),
                        error: error.message || String(error),
                        code: code.substring(0, 500) + (code.length > 500 ? '...' : '')
                    };
                    mermaidErrors.push(errorLog);
                    console.warn(`[Mermaid 渲染失败] ${reportSource}:`, error.message);

                    // 显示错误提示
                    const errorDiv = document.createElement('div');
                    errorDiv.className = 'mermaid-error';
                    errorDiv.innerHTML = `
            <div class="mermaid-error-title">⚠️ Mermaid 图表渲染失败</div>
            <div class="mermaid-error-msg">${escapeHtml(error.message || '未知错误')}</div>
          `;
                    placeholder.replaceWith(errorDiv);
                }
            }
        }

        /**
         * 渲染所有 KaTeX 公式
         * @param {HTMLElement} container - 渲染容器
         */
        function renderKaTeXFormulas(container) {
            if (!window.katex) return;

            // 渲染块级公式
            const blocks = container.querySelectorAll('.katex-block');
            blocks.forEach(block => {
                const latex = decodeURIComponent(block.getAttribute('data-latex') || '');
                if (!latex.trim()) return;

                try {
                    block.innerHTML = window.katex.renderToString(latex.trim(), {
                        displayMode: true,
                        throwOnError: false,
                        trust: true,
                    });
                } catch (e) {
                    block.innerHTML = `<span style="color: var(--color-danger);">公式渲染失败: ${escapeHtml(e.message)}</span>`;
                }
            });

            // 渲染行内公式
            const inlines = container.querySelectorAll('.katex-inline');
            inlines.forEach(span => {
                const latex = decodeURIComponent(span.getAttribute('data-latex') || '');
                if (!latex.trim()) return;

                try {
                    span.innerHTML = window.katex.renderToString(latex.trim(), {
                        displayMode: false,
                        throwOnError: false,
                        trust: true,
                    });
                } catch (e) {
                    span.innerHTML = `<span style="color: var(--color-danger);">[公式错误]</span>`;
                }
            });

            // 额外用 auto-render 处理可能遗漏的公式
            if (window.renderMathInElement) {
                try {
                    window.renderMathInElement(container, {
                        delimiters: [
                            { left: '$$', right: '$$', display: true },
                            { left: '$', right: '$', display: false },
                            { left: '\\(', right: '\\)', display: false },
                            { left: '\\[', right: '\\]', display: true },
                        ],
                        throwOnError: false,
                    });
                } catch (e) {
                    console.warn('auto-render KaTeX 失败:', e);
                }
            }
        }

        /**
         * 设置阅读样式
         * @param {string} styleKey - 样式键名
         */
        function setStyle(styleKey) {
            activeStyle.value = styleKey;
            localStorage.setItem('deepreader-style', styleKey);
            // 重新渲染
            if (selectedReport.value && selectedCompany.value) {
                loadReport(selectedReport.value);
            }
        }

        /**
         * 调整字体大小
         * @param {number} delta - 变化量（正数增大，负数减小）
         */
        function changeFontSize(delta) {
            const newSize = fontSize.value + delta;
            if (newSize >= 12 && newSize <= 24) {
                fontSize.value = newSize;
                localStorage.setItem('deepreader-fontsize', String(newSize));
            }
        }

        /**
         * 获取报告图标
         * @param {string} name - 报告文件名
         * @returns {string} emoji 图标
         */
        function getReportIcon(name) {
            if (name.includes('深度')) return '📊';
            if (name.includes('投资')) return '💰';
            if (name.includes('财务') || name.includes('估值')) return '📈';
            if (name.includes('产业链')) return '🔗';
            if (name.includes('品类')) return '🏷️';
            if (name.includes('商业模式')) return '🏢';
            if (name.includes('政策')) return '📋';
            if (name.includes('技术')) return '⚙️';
            return '📄';
        }

        /**
         * 获取报告显示名称（去除 .md 后缀）
         * @param {string} name - 文件名
         * @returns {string} 显示名称
         */
        function getReportDisplayName(name) {
            return name.replace(/\.md$/i, '');
        }

        /**
         * 滚动阅读区到顶部
         */
        function scrollToTop() {
            if (readerContent.value) {
                readerContent.value.scrollTop = 0;
            }
        }

        /**
         * 显示 Toast 提示
         * @param {string} message - 提示消息
         * @param {string} type - 类型 (success/error)
         */
        function showToast(message, type = 'success') {
            toast.show = true;
            toast.message = message;
            toast.type = type;
            setTimeout(() => { toast.show = false; }, 3000);
        }

        /**
         * HTML 转义
         * @param {string} str - 原始字符串
         * @returns {string} 转义后的字符串
         */
        function escapeHtml(str) {
            const div = document.createElement('div');
            div.textContent = str;
            return div.innerHTML;
        }

        // ===== Mermaid 全屏预览方法 =====

        /**
         * 打开 Mermaid 图表全屏预览
         * @param {string} svgHtml - SVG 内容的 HTML 字符串
         */
        function openMermaidFullscreen(svgHtml) {
            mermaidFullscreen.svgHtml = svgHtml;
            mermaidFullscreen.zoom = 100;
            mermaidFullscreen.offsetX = 0;
            mermaidFullscreen.offsetY = 0;
            mermaidFullscreen.dragging = false;
            mermaidFullscreen.show = true;
            // 等待 DOM 渲染完毕后自动适应窗口
            nextTick(() => {
                mermaidZoomFit();
            });
        }

        /**
         * 关闭 Mermaid 全屏预览
         */
        function closeMermaidFullscreen() {
            mermaidFullscreen.show = false;
            mermaidFullscreen.svgHtml = '';
        }

        /**
         * 调整 Mermaid 全屏预览缩放
         * @param {number} delta - 缩放变化量（百分比）
         */
        function mermaidZoom(delta) {
            const newZoom = mermaidFullscreen.zoom + delta;
            mermaidFullscreen.zoom = Math.max(20, Math.min(500, newZoom));
        }

        /**
         * 重置 Mermaid 全屏预览到 100% 缩放
         */
        function mermaidZoomReset() {
            mermaidFullscreen.zoom = 100;
            mermaidFullscreen.offsetX = 0;
            mermaidFullscreen.offsetY = 0;
        }

        /**
         * 自动适应窗口大小
         */
        function mermaidZoomFit() {
            const content = mermaidFullscreenContent.value;
            const viewport = mermaidViewport.value;
            if (!content || !viewport) return;

            // 先重置到 100% 测量原始大小
            mermaidFullscreen.zoom = 100;
            mermaidFullscreen.offsetX = 0;
            mermaidFullscreen.offsetY = 0;

            nextTick(() => {
                const svg = content.querySelector('svg');
                if (!svg) return;

                const svgRect = svg.getBoundingClientRect();
                const vpRect = viewport.getBoundingClientRect();
                const padding = 80; // 预留边距

                const ratioW = (vpRect.width - padding) / svgRect.width;
                const ratioH = (vpRect.height - padding) / svgRect.height;
                const fitRatio = Math.min(ratioW, ratioH, 5); // 最大不超过 500%

                mermaidFullscreen.zoom = Math.round(fitRatio * 100);
            });
        }

        /**
         * 下载 Mermaid 图表为 PNG 图片
         * 使用 Canvas API 将 SVG 渲染为高清 PNG 并触发浏览器下载
         */
        async function downloadMermaidImage() {
            const content = mermaidFullscreenContent.value;
            if (!content) return;

            const svg = content.querySelector('svg');
            if (!svg) {
                showToast('未找到可导出的图表', 'error');
                return;
            }

            try {
                showToast('正在生成图片...', 'success');

                // 克隆 SVG 并确保设置了宽高属性
                const clonedSvg = svg.cloneNode(true);
                const svgRect = svg.getBoundingClientRect();
                const svgWidth = svgRect.width || svg.viewBox?.baseVal?.width || 800;
                const svgHeight = svgRect.height || svg.viewBox?.baseVal?.height || 600;

                clonedSvg.setAttribute('width', svgWidth);
                clonedSvg.setAttribute('height', svgHeight);
                clonedSvg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
                clonedSvg.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');

                // 添加白色背景
                const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
                bgRect.setAttribute('width', '100%');
                bgRect.setAttribute('height', '100%');
                bgRect.setAttribute('fill', '#ffffff');
                clonedSvg.insertBefore(bgRect, clonedSvg.firstChild);

                // 序列化 SVG 并转为 base64 data URL（避免 Tainted Canvas 安全错误）
                const serializer = new XMLSerializer();
                const svgString = serializer.serializeToString(clonedSvg);
                const svgBase64 = btoa(unescape(encodeURIComponent(svgString)));
                const svgDataUrl = `data:image/svg+xml;base64,${svgBase64}`;

                // 使用 Image + Canvas 生成 PNG（2x 分辨率）
                const scale = 2;
                const canvas = document.createElement('canvas');
                canvas.width = svgWidth * scale;
                canvas.height = svgHeight * scale;
                const ctx = canvas.getContext('2d');
                ctx.scale(scale, scale);

                const img = new Image();
                img.onload = () => {
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, svgWidth, svgHeight);
                    ctx.drawImage(img, 0, 0, svgWidth, svgHeight);

                    // 触发下载
                    canvas.toBlob((blob) => {
                        if (!blob) {
                            showToast('图片生成失败', 'error');
                            return;
                        }
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        const timestamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
                        a.download = `mermaid-diagram-${timestamp}.png`;
                        a.href = url;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        URL.revokeObjectURL(url);
                        showToast('图片已保存 ✓', 'success');
                    }, 'image/png');
                };

                img.onerror = () => {
                    showToast('SVG 渲染失败，请重试', 'error');
                };

                img.src = svgDataUrl;

            } catch (e) {
                console.error('下载图表失败:', e);
                showToast('下载失败: ' + e.message, 'error');
            }
        }

        /**
         * 鼠标滚轮缩放 Mermaid 预览
         * @param {WheelEvent} e - 滚轮事件
         */
        function handleMermaidWheel(e) {
            const delta = e.deltaY > 0 ? -10 : 10;
            mermaidZoom(delta);
        }

        /**
         * 开始拖拽 Mermaid 全屏预览
         * @param {MouseEvent} e - 鼠标按下事件
         */
        function startMermaidDrag(e) {
            mermaidFullscreen.dragging = true;
            mermaidFullscreen.dragStartX = e.clientX;
            mermaidFullscreen.dragStartY = e.clientY;
            mermaidFullscreen.dragOffsetX = mermaidFullscreen.offsetX;
            mermaidFullscreen.dragOffsetY = mermaidFullscreen.offsetY;
        }

        /**
         * 拖拽移动 Mermaid 全屏预览
         * @param {MouseEvent} e - 鼠标移动事件
         */
        function doMermaidDrag(e) {
            if (!mermaidFullscreen.dragging) return;
            const scale = mermaidFullscreen.zoom / 100;
            const dx = (e.clientX - mermaidFullscreen.dragStartX) / scale;
            const dy = (e.clientY - mermaidFullscreen.dragStartY) / scale;
            mermaidFullscreen.offsetX = mermaidFullscreen.dragOffsetX + dx;
            mermaidFullscreen.offsetY = mermaidFullscreen.dragOffsetY + dy;
        }

        /**
         * 结束拖拽 Mermaid 全屏预览
         */
        function endMermaidDrag() {
            mermaidFullscreen.dragging = false;
        }

        /**
         * 复制 Mermaid 日志代码到剪贴板
         * @param {string} code - 要复制的代码
         */
        function copyLogCode(code) {
            if (navigator.clipboard && window.isSecureContext) {
                // HTTPS or localhost
                navigator.clipboard.writeText(code).then(() => {
                    showToast('已复制代码', 'success');
                }).catch(err => {
                    console.error('复制失败:', err);
                    fallbackCopyTextToClipboard(code);
                });
            } else {
                fallbackCopyTextToClipboard(code);
            }
        }

        /**
         * 复制所有 Mermaid 日志信息到剪贴板
         */
        function copyAllLogs() {
            if (!mermaidErrors || mermaidErrors.length === 0) {
                showToast('没有可复制的错误日志', 'error');
                return;
            }

            // 组装所有日志为纯文本
            let text = `=== Mermaid 渲染错误日志 (${mermaidErrors.length}条) ===\n\n`;
            mermaidErrors.forEach((log, i) => {
                text += `[${i + 1}] 来源: ${log.source}\n`;
                text += `    时间: ${log.time}\n`;
                text += `    错误: ${log.error}\n`;
                if (log.code) {
                    text += `    代码:\n      ${log.code.replace(/\n/g, '\n      ')}\n`;
                }
                text += `\n`;
            });

            if (navigator.clipboard && window.isSecureContext) {
                navigator.clipboard.writeText(text).then(() => {
                    showToast('已复制全部错误日志', 'success');
                }).catch(err => {
                    console.error('复制失败:', err);
                    fallbackCopyTextToClipboard(text);
                });
            } else {
                fallbackCopyTextToClipboard(text);
            }
        }

        function fallbackCopyTextToClipboard(text) {
            const textArea = document.createElement("textarea");
            textArea.value = text;
            // 避免滚动到页面底部
            textArea.style.top = "0";
            textArea.style.left = "0";
            textArea.style.position = "fixed";
            document.body.appendChild(textArea);
            textArea.focus();
            textArea.select();

            try {
                const successful = document.execCommand('copy');
                if (successful) {
                    showToast('已复制代码', 'success');
                } else {
                    showToast('复制失败，请手动选择复制', 'error');
                }
            } catch (err) {
                console.error('复制异常:', err);
                showToast('您的浏览器不支持快速复制', 'error');
            }
            document.body.removeChild(textArea);
        }

        // ===== 键盘快捷键 =====
        function handleKeydown(e) {
            // ESC: 优先关闭全屏预览，其次关闭日志弹窗，再清除搜索
            if (e.key === 'Escape') {
                if (mermaidFullscreen.show) {
                    closeMermaidFullscreen();
                    return;
                }
                if (showLogModal.value) {
                    showLogModal.value = false;
                    return;
                }
                searchQuery.value = '';
                fetchCompanies('');
            }
            // Ctrl/Cmd + K: 聚焦搜索
            if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
                e.preventDefault();
                document.getElementById('search-input')?.focus();
            }
        }

        // ===== 生命周期 =====
        onMounted(async () => {
            // 初始化 markdown-it
            md = createMarkdownRenderer();

            // 初始化 Mermaid
            initMermaid();

            // 恢复用户偏好
            const savedStyle = localStorage.getItem('deepreader-style');
            if (savedStyle && styles.value[savedStyle]) {
                activeStyle.value = savedStyle;
            }
            const savedFontSize = localStorage.getItem('deepreader-fontsize');
            if (savedFontSize) {
                fontSize.value = parseInt(savedFontSize) || 16;
            }

            // 加载企业列表
            await fetchCompanies('');

            // 注册键盘事件
            document.addEventListener('keydown', handleKeydown);
        });

        return {
            // State
            searchQuery,
            totalCompanies,
            filteredCompanies,
            selectedCompany,
            selectedReport,
            renderedHtml,
            loading,
            activeStyle,
            fontSize,
            sidebarOpen,
            showLogModal,
            mermaidErrors,
            toast,
            styles,
            mermaidFullscreen,
            // Refs
            readerContent,
            readerContainer,
            mermaidViewport,
            mermaidFullscreenContent,
            // Computed
            containerStyle,
            mermaidFullscreenTransform,
            // Methods
            handleSearch,
            selectCompany,
            loadReport,
            setStyle,
            changeFontSize,
            getReportIcon,
            getReportDisplayName,
            showToast,
            copyLogCode,
            copyAllLogs,
            openMermaidFullscreen,
            closeMermaidFullscreen,
            mermaidZoom,
            mermaidZoomReset,
            mermaidZoomFit,
            handleMermaidWheel,
            startMermaidDrag,
            doMermaidDrag,
            endMermaidDrag,
            downloadMermaidImage,
        };
    }
});

app.mount('#app');
