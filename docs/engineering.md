# 实现与验证

[作品首页](../README.md) · [直接体验](https://bp7tiejjz80l.aiworks.site/) · [产品机制](discovery.md)

## 三种可复核的范围

| 入口或证据 | 可以核对的能力 |
| --- | --- |
| 正式体验 | 线上目录有 240 条普通推荐与 10 张正式发现。选取、阅读和收藏回访可从作品入口体验。2026 年 12 月 9 日只读核验中，运行状态返回 `chatAvailable: false`。这一发行版的交流框展示一轮预设回信，不参与后续匹配。 |
| 公开源码本地预览 | 随包 `catalog.json` 有 240 条公开普通推荐题名和出处，发现数组为空。本地能检查界面和普通流，正式发现内容由发布环境提供。 |
| 已完成的知乎直答联调 | 作品说明保留了相同初始历史、相同库存下的对照。授权「长期写作」和「动画影响音乐学习」线索时，下一次分别出现长期连载与贝斯学习；未授权、无有效新线索、找不到合适候选时，按原库存继续。另核验了撤回与独立访客隔离。 [正式作品说明第 4 节](https://www.zhihu.com/hackathon/project/120290?activity_code=zhihu_hackathon_2026_p3) |

## 本地运行

需要 Node.js 20。进入 `web/` 安装固定依赖，启动 Vite 预览。

```sh
cd web
npm ci
npm start
```

打开 [本地预览](http://127.0.0.1:4178/)。在 `web/` 执行 `npm run build` 生成 `web/dist/`。也可以在仓库根目录执行 `npm ci --prefix web`，再用 `npm run build` 构建。

可选的本地 API 示例从根目录启动。

```sh
npm ci --prefix api
npm run start:api
```

API 默认监听 `127.0.0.1:4179`。Vite 将本地开发请求从 `/api` 转发到这个端口。示例计数限于当前服务实例，正式目录和实时服务需要相应发布环境。体验正式发现请打开线上作品。

## 从体验进入源码

| 要核对的行为 | 入口 |
| --- | --- |
| 普通流分页、发现机会、间隔、去重、授权线索的消费 | [`web/source/model.mjs`](../web/source/model.mjs) |
| 推荐、阅读、原位交流、草稿和收藏回访 | [`web/source/app.mjs`](../web/source/app.mjs) |
| 来源、审批状态和发现库存的准入 | [`api/approved-catalog.mjs`](../api/approved-catalog.mjs) |
| 本地目录、运行状态、计数与交流请求的接口 | [`api/server.mjs`](../api/server.mjs) |
| 独立预览回归与目录契约 | [`tests/model.test.mjs`](../tests/model.test.mjs) · [`tests/contract.test.mjs`](../tests/contract.test.mjs) |

在仓库根目录运行 `npm test`。本轮在 Node.js 20.20.2 通过 20 项回归并完成 Vite 构建。回归覆盖独立预览的状态机、目录契约与模拟模型响应。正式网页使用 `web/source/`，可结合上表核验其状态机。使用真实知乎直答的结果以正式说明中的联调回执为准。自然使用频率、开放库存持续生产与长期效果仍需产品验证。

README 中的封面和机制图来自已发布的作品说明。知乎及刘看山标识用于参赛作品展示。字体与依赖许可见 [`licenses/`](../licenses/)。
