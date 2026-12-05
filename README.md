<div align="center">
  <img src="public/shuazhihu.svg" width="88" alt="刷知虎图标">
  <h1>刷知虎 · 开源演示</h1>
  <p>每次只读一篇。上下翻页，把喜欢的留在书架。</p>
  <p>
    <img alt="Node.js 24+" src="https://img.shields.io/badge/Node.js-24%2B-3C873A">
    <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-20242B">
    <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6">
    <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-3069D9"></a>
  </p>
  <p><a href="#快速开始">快速开始</a> · <a href="#有哪些功能">有哪些功能</a> · <a href="#目录结构">目录结构</a></p>
  <a href="https://knowtiger.pages.dev/"><img src="docs/assets/live-demo-color.gif" width="760" alt="刷知虎上线实录：桌面端翻阅作者连载、收藏到书架、打开正文"></a>
</div>

## 快速开始

使用 **Node.js 24 或更新版本**，在仓库根目录运行

```bash
npm ci
npm run dev
```

打开 <http://127.0.0.1:3000>。页面、插画、故事和题目都随仓库提供，无需配置即可体验。

### 构建静态页面

```bash
npm run build
```

构建结果在 `static-site/out/`，可用任意静态文件托管服务运行。页面从同源读取演示素材。

## 有哪些功能

| 功能 | 怎么体验 |
| --- | --- |
| 图文推荐和热榜 | 用触屏、滚轮或方向键逐篇切换 |
| 我的书架 | 用「喜欢」或「收藏」留下想读的故事 |
| 作者连载 | 打开「站内阅读全文」，读完后关掉回到原篇 |
| 猜后续 | 选一个猜测，再揭开后续和原文片段 |

书架、已读和猜题进度保存在当前浏览器。仓库内置的故事、作者署名、榜单和插画均为原创演示素材。上方 GIF 录自线上站点，录制时提亮了封面。

## 目录结构

| 路径 | 内容 |
| --- | --- |
| [`static-site/app/`](static-site/app/) | Next.js 页面入口 |
| [`src/components/`](src/components/) | 图文流、书架、连载和答题界面 |
| [`public/demo-data/`](public/demo-data/) | 图文卡片和示例题 |
| [`public/series/`](public/series/) | 示例连载正文 |
| [`tests/`](tests/) | 静态数据、分页与推荐交互的逻辑测试 |

```bash
npm run typecheck
npm test
```

代码和随附示例采用 [MIT 许可证](LICENSE)。第三方 npm 依赖适用各自的许可证。
