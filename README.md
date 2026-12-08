# 你看

《你看》是知乎推荐流里的 AI 发现卡片体验。电脑端点推荐栏右侧的「刷新」，手机端从推荐流顶部下拉并松手。「我的」可以揭晓隐藏的问号。

[查看正式作品与演示视频](https://www.zhihu.com/hackathon/project/120290?activity_code=zhihu_hackathon_2026_p3)

## 本地源码预览

使用 Node.js 20。在仓库根目录执行：

```sh
cd web
npm ci
npm start
```

打开 [本机首页](http://127.0.0.1:4178/)。`npm run build` 生成 `web/dist/` 静态网站。随包目录提供 240 条公开推荐题名和出处。十张正式发现、完整阅读和作品视频请从正式作品页体验。

如需运行本地 API 示例，回到仓库根目录执行 `npm ci --prefix api` 和 `npm run start:api`，再启动前端。示例计数限于当前服务实例。正式发布的内容目录与线上服务配置由部署环境提供。

## 源码目录

- `web/source/` 是当前推荐流、发现、阅读、导览和「我的」的实现。
- `web/public/` 保存源码预览所需的界面、看山与品牌资源。
- `catalog.json` 保存公开推荐题名和出处。
- `api/` 保存本地 API 示例。
- `public/` 和 `tests/` 保存先前独立预览的源码与回归测试，可以用 `npm test` 运行。
- `licenses/` 和资源目录附有字体与依赖许可。知乎及刘看山标识用于参赛作品展示。
