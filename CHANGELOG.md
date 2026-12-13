# Changelog

## 2026-12-13 - v1.0.0

- 初始化零依赖 Netlify Function RSS 过滤器（`netlify/functions/rss.mjs`、`netlify/functions/lib/filter.mjs`）。
- 支持对 `https://supertechfans.com/cn/index.xml` 按单段文字（`<p>`、顶部导读 `<li>`、HN 评论 `<li>`）精准关键词/正则拦截，保持每日合并版 `<item>` 输出。
- 支持白名单放行词（`allow`）、Unicode 连字符归一化（兼容 `GPT‑6.3` 与 `GPT-6.3`）、可选空新闻收起（`pruneEmpty`）、占位提示（`marker`）、标题统计（`stats`）及环境变量默认词库。
- 配置 Netlify CDN 持久缓存与精准 `Netlify-Vary` 参数键。
- 新增零依赖单页规则生成器与最新一期实时预览界面（`public/index.html`）。
