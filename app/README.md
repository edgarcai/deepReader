# DeepReader (A股深度研报阅读器)

DeepReader 是一个专为阅读 A股深度研究报告（Markdown 格式）设计的本地化 Web 阅读器。它通过 Node.js 提供后端支持，前端使用 Vue 3 结合一系列强大的 Markdown 渲染库，提供沉浸式、多主题、支持复杂图表和数学公式的阅读体验。

---

## 🛠 技术栈

### 前端 (Frontend)
- **核心框架**: Vue 3 (CDN 引入，无需构建，轻量级)
- **Markdown 渲染**: `markdown-it`
- **样式与代码高亮**: Vanilla CSS (原生 CSS 变量构建暗色/亮色体系) + `highlight.js`
- **数学公式**: `KaTeX` (支持行内 `$...$` 和块级 `$$...$$` 公式渲染)
- **图表渲染**: `Mermaid.js`
- **图标系统**: Emoji & 纯 CSS

### 后端 (Backend)
- **运行环境**: Node.js (纯原生 `http` 模块，无多余依赖)
- **数据源**: 读取本地文件系统 `../../deepReport/output` 下的 Markdown 文件

---

## 📁 目录结构与核心逻辑说明

```text
app/
├── server.js          # 后端服务启动入口，提供搜索和获取报告内容的 API
├── start.sh           # 快捷启动脚本
├── README.md          # 本文档
└── public/            # 前端静态资源目录
    ├── index.html     # 主页面，包含完整的界面 UI 布局和 CSS 样式
    ├── app.js         # Vue 3 应用主逻辑，包含状态管理、Markdown 处理流程、Mermaid 交互逻辑
    └── styles.js      # 各种阅读主题（阅读样式）的配置文件
```

### 1. `server.js` (后端索引与 API)
负责在启动时扫描数据源目录，解析目录名格式 `企业名称(股票代码)_批次ID`，并构建企业索引列表。自动生成拼音缩写以支持拼音搜索。
- `GET /api/search?q=关键词`：按名称、股票代码或拼音首字母搜索企业。
- `GET /api/report?dir=目录名&file=文件名`：读取并返回指定 Markdown 文件的原始内容。

### 2. `public/app.js` (前端核心交互)
采用 Vue 3 Composition API (`setup()`)。
- **解析引擎工作流**: 请求获取 Markdown -> KaTeX 公式预处理 -> `markdown-it` 解析并生成 HTML -> `applyInlineStyles` 应用当前主题样式 -> `postProcessRenderedContent` (渲染 Mermaid 与公式)。
- **Mermaid 渲染与全屏交互**：
  - 支持渲染 Mermaid 图表，渲染失败会显示错误日志面板。
  - **全屏预览系统**：支持点击放大图表进入全屏模式，响应滚轮缩放（20% ~ 500%）、鼠标拖拽平移、以及一键“自适应窗口”。
  - **图表下载系统**（最新增加）：通过 `downloadMermaidImage()` 将 SVG 转换克隆并附加白色背景，序列化为 base64 data URL 绕过跨域污染，最终利用 Canvas 以 2x 清晰度画出原生 PNG 供一键下载。

### 3. `public/styles.js` (主题样式引擎)
定义在 `window.READER_STYLES` 全局变量上，包含 8 种以上的阅读样式（如金融时报、学术论文、Apple 极简、暗色模式、Claude 等）。
应用层通过字符串正则匹配，向 `markdown-it` 解析出来基础 HTML 标签（如 `h1`, `p`, `table` 等）内联注入这些配置样式。

### 4. `public/index.html` (UI 与样式)
- 使用原生 CSS Variables（CSS 自定义属性）管理应用基础界面（非阅读区）的暗色主题设计。
- `grid` 布局分为左侧公司列表/搜索，中侧报告列表，右侧主阅读区。
- **响应式控制**: 目前专为本地大屏阅读优化，通过 Flexbox 与 Grid 提供流式布局。

---

## 🚀 本地开发与运行指南

### 前置要求
确保本机器已安装 [Node.js](https://nodejs.org/) (推荐 >= 16.x)。
默认配置期望的研报数据路径在 `../../deepReport/output`（请根据实际数据存放位置调整 `server.js` 中的 `REPORT_DIR` 常量）。

### 启动服务
```bash
# 赋予启动脚本执行权限（仅需一次）
chmod +x start.sh

# 运行启动脚本
./start.sh

# 或者直接用 Node 启动
node server.js
```

服务启动后，在浏览器访问：[http://localhost:8899](http://localhost:8899)

---

## 💡 二次开发指南建议

1. **添加新主题**:
   - 打开 `public/styles.js`，按照现有结构增加一个新对象即可。系统会自动在界面的工具栏中生成对应的切换 Chip。
2. **处理 Markdown 新语法**:
   - 如果需解析例如流程图、特殊的 Markdown 卡片等，可以介入 `app.js` 的 `renderMarkdown` 或者引入其他 `markdown-it` 社区插件并挂载到创建实例的过程中。
3. **后端更换数据库存储**:
   - 当前研报是读取本地 `Markdown` 文件。如果你希望改造成数据库存储，只需修改 `server.js` 中 `buildIndex()` 的扫描逻辑以及 `readReport()` 的获取逻辑为对应的 DB/OSS 即可。
4. **前端构建优化**:
   - 当前由于是轻量级本地化工具，直接通过 CDN 引入。若后续需要复杂的包管理（例如使用 Vite+Vue 的 SFC 体系），可将 `public/app.js` 拆分为多组件架构。
