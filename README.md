<div align="center">
  <img src="public/shuazhihu.svg" width="88" alt="刷知虎图标">
  <h1>刷知虎 · KnowTiger</h1>
  <p><strong>等车还有三分钟，想读点东西，却没想好搜什么。</strong></p>
  <p>打开刷知虎，滑一下换一篇。读到故事转折，可以先猜后续，再看答主原话。想继续读，就回知乎看全文。</p>
  <p>
    <a href="https://knowtiger.liruizhe.cc/"><img alt="线上体验" src="https://img.shields.io/badge/线上体验-刷知虎-3069D9"></a>
    <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-20242B">
    <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6">
    <img alt="Node.js 24+" src="https://img.shields.io/badge/Node.js-24%2B-3C873A">
    <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-3069D9"></a>
  </p>
  <p><a href="#产品体验">产品体验</a> · <a href="#技术实现">技术实现</a> · <a href="#后端与样例">后端与样例</a> · <a href="#本地开发">本地开发</a></p>
  <a href="https://knowtiger.liruizhe.cc/"><img src="docs/assets/live-demo-color.gif" width="760" alt="刷知虎上线实录：桌面端翻阅作者连载、收藏到书架、打开正文"></a>
  <p><sub>线上桌面实录，录制时提亮了封面。</sub></p>
</div>

> [!NOTE]
> 这个仓库提供可独立运行的静态前端和可选后端。前端内置原创素材，后端样例使用模拟的知乎搜索响应与模型输出。两种体验都可在本机直接运行。

## 产品体验

| 入口 | 读者看到什么 |
| --- | --- |
| **推荐** | 一屏交代标题、摘要、作者和出处。线上推荐兼顾近期新作和高赞内容，入选后按原文发布时间展示。 |
| **热榜** | 线上保留知乎前十个问题的原始榜位。有同题回答时可以先读摘要，否则直接打开原问题。 |
| **猜后续** | 故事停在转折处。点任一选项就揭晓答主原话，想了解前因后果可以回知乎读全文。 |
| **作者连载与书架** | 连载正文按篇加载。关掉全文后回到原来的卡片，喜欢和收藏留在当前浏览器。 |

### 「猜后续」怎么用到 AI

线上从推荐里挑有具体情境和转折的故事，用模型生成情境、题干、三个选项和一段用于揭晓的引文。引文需要逐字出现在来源摘要中，题面要保留悬念，题意与引文的对应关系再经复审。证据不足或复审未通过的题目不会发布。读者选完后看到的是答主原话，原文入口保留署名和出处。

静态前端内置一题样例，方便直接检查题面、选项、揭晓和续读。前端会验证题目是否对应作品、选项数量是否正确、引文是否符合发布要求。猜题进度按期次和作品记录。推荐和题目为同一期且提供候选时，题卡可进入第 2、4、6 位，普通卡片的相对顺序保持稳定。[题目校验](src/lib/static-edition.ts) · [题卡排布](src/lib/recommendation-quizzes.ts) · [揭晓交互](src/components/quiz-inline.tsx)

## 技术实现

```mermaid
flowchart LR
    A["Next.js 静态页面"] --> B["读取并校验当期清单"]
    B --> C["首批推荐 · 热榜 · 题目"]
    B --> D["按需读取推荐分页和往期题"]
    E["浏览器已读记录"] --> F["按作品去重，选出未读内容"]
    C --> F
    D --> F
    F --> G["全屏图文流"]
    G --> H["收藏 · 猜题 · 连载全文"]
    H --> I["浏览器书架和阅读进度"]
```

### 01 · 翻篇有明确的停点

移动端用 CSS Scroll Snap 对齐卡片。桌面端将同一次滚轮手势的惯性归到同一页，避免触控板轻扫时连跳几篇。方向键和翻页按钮复用同一套定位逻辑，支持减少动态效果的系统设置。切频道时按作品位置恢复，关闭书架或全文后把焦点还给原来的入口。屏外卡片用 `inert` 从键盘交互里排除。[图文流](src/components/pick-feed.tsx) · [阅读面板](src/components/feed-panel.tsx) · [布局与吸附](src/app/pick-feed.css)

### 02 · 同题换一个回答，依然算看过

阅读队列把卡片 ID 和作品键分开。知乎回答由问题 ID 归并，专栏保留自己的作品标识。因此同一个问题换了回答，推荐也能识别。同源标签页用 `storage` 事件同步已读，`localStorage` 每篇单独写键，`IndexedDB` 保存一份持久记录。恢复存储有超时保护，浏览器禁用存储时还能继续读。[作品标识](src/data/feed-story.ts) · [已读存储](src/components/seen-works.ts) · [推荐会话](src/components/reading-session.ts)

### 03 · 首屏和续读分开加载

清单带首批图文和后续页的内容哈希。一页最多 12 篇，临近队尾才继续拉取。并发读取共用一个清单请求，短时间内复用已验证的结果。旧索引返回 404 时，读取端会刷新清单，用新索引再试一次。画面更新时以当前卡片为锚点，避免内容变动把正在读的那一篇推走。[清单与分页读取](src/components/reading-pages.ts) · [续读与位置恢复](src/components/pick-feed.tsx)

### 04 · 内容类型决定怎么展示和打开

推荐保留摘要及出处，热榜区分「带回答」和「仅问题」。作者连载使用独立的正文 JSON，打开全文时才请求，并校验正文块的结构。数据模型区分原文发布日期、采集时间、日报刊期和导入日期。分享时，题目链接带期次和作品标识，可以直达对应题卡。[卡片模型](src/data/feed-story.ts) · [正文读取](src/components/creator-reader.tsx) · [分享链接](src/lib/feed-presentation.ts)

## 静态数据结构

| 文件或路径 | 读取方式 |
| --- | --- |
| [`public/demo-data/latest.json`](public/demo-data/latest.json) | 示例入口，包含推荐、热榜、当期题目和后续页指针。 |
| `collection/<digest>.json` | 内容分页，使用 `next` 指向下一页。读取端按 64 个十六进制字符检查索引，并限制页大小。 |
| `archive/<digest>.json` | 阅读目录。兼容普通条目数组和压缩索引，压缩格式用共享字典复用题材、日期和页地址。 |
| [`public/demo-data/quiz/`](public/demo-data/quiz/) | 按日期定位的示例题。 |
| [`public/series/`](public/series/) | 按正文哈希命名的连载正文，点击全文时加载。 |

示例清单把十篇推荐放在首批，后续页指针为空。分页、压缩索引和旧索引回退可在自动测试中查看。[数据校验与压缩](src/lib/static-edition.ts) · [分页和归档测试](tests/feed-presentation.test.ts)

## 后端与样例

```mermaid
flowchart LR
    A["知乎搜索 / MCP 热榜"] --> B["校验来源，按作品归并"]
    B --> C["SQLite 候选与已发布版本"]
    C --> D["推荐选题与日刊发布"]
    D --> E["生成题目，核对引文，复审题意"]
    D --> F["生成清单与分片 JSON"]
    E --> F
```

| 模块 | 做了什么 |
| --- | --- |
| **采集与选题** | HTTP 搜索和 MCP 热榜使用不同适配器。搜索前核对额度，同题回答合并，同一组查询的新增量会影响之后的选题计划。日刊给近期内容留出位置，其他位置按赞同数分层补齐。 [搜索批次](scripts/search-discovery.ts) · [日刊选题](scripts/recommendation-shortlist.ts) |
| **题目生成** | 按结构读入模型输出，校验情境和揭晓引文在摘要中的位置，检查题面是否泄露答案，再复审题意。题目保留出题时的作品快照，以便之后的揭晓仍然对应当初的引文。 [生成与校验](src/lib/ai-quiz.ts) · [题目版本](src/lib/quiz-edition.ts) |
| **版本与导出** | SQLite 中分开保存候选、待发版本和已发布版本。发布时在事务内切换当前版本，导出时先写分片，再原子替换 `latest.json`。相同的分片可以复用原文件名。 [版本管理](src/lib/reading-editions.ts) · [静态导出](scripts/publish-static.ts) |
| **本地 API** | Next.js Route Handlers 提供选集、正文、日报和知乎查询入口。静态前端仍可独立部署。 [接口源码](src/app/api/) |

### 跑通后端样例

```bash
npm run backend:demo
```

样例会将同一个模拟问题的两条回答归并为一篇推荐，用模拟模型输出跑过实际的出题校验，再导出推荐和题目 JSON。每次运行创建独立的 SQLite 和导出目录，终端会打印 `.cache/backend-demo-*/data/latest.json` 的实际位置。样例无需访问外部接口。线上真实文章的出处示例见[刷知虎作者的知乎专栏原文](https://zhuanlan.zhihu.com/p/2112171921282487870)。

也可以运行本地 API，直接查看预置热榜响应。

```bash
npm run dev:backend
```

```bash
curl 'http://127.0.0.1:3001/api/collection?index=opening'
curl -H 'Content-Type: application/json' --data '{"kind":"hot"}' http://127.0.0.1:3001/api/zhihu
```

实时采集或模型调用需要自己从相应平台取得访问凭据，在本机运行环境中提供。导出默认写入 `.cache/`，其中连载导出位于 `.cache/creator-export/`。输出文件、SQLite 和本地凭据文件均由 Git 忽略。

## 本地开发

使用 **Node.js 24+**。

```bash
npm ci
npm run dev
```

打开 <http://127.0.0.1:3000>。示例数据和配图随仓库提供，直接启动即可浏览。项目用 Next.js 静态导出，可将 `static-site/out/` 的产物交给静态文件托管。

```bash
npm run typecheck
npm test
npm run build
npm run build:backend
```

测试覆盖同题去重、题卡插位、题目撤回、分页校验、旧索引回退和分享地址。

<details>
<summary><strong>源码从哪里看</strong></summary>

| 目录 | 内容 |
| --- | --- |
| [`static-site/app/`](static-site/app/) | 页面入口、频道与快照加载 |
| [`src/components/`](src/components/) | 图文流、推荐会话、书架、全文和答题 |
| [`src/data/`](src/data/) | 内容模型、连载索引和演示素材 |
| [`src/lib/`](src/lib/) | 阅读排序、分页格式、SQLite、题目校验和版本管理 |
| [`scripts/`](scripts/) | 采集、定时任务、本地演示和静态导出 |
| [`tests/`](tests/) | 数据与交互逻辑测试 |

</details>

## 自动检查与安全反馈

向 main 推送或提交拉取请求时，[CI](.github/workflows/ci.yml) 会使用 Node.js 24 依次执行测试、类型检查、静态站点构建和后端构建。安全问题请按[私密反馈说明](SECURITY.md)提交。

## 许可证

公开仓库中的代码和随附示例采用 [MIT 许可证](LICENSE)。第三方 npm 依赖适用各自的许可证。线上作品按卡片标注保留作者署名与原文链接。
