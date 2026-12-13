# SuperTechFans HN 精准单段拦截 RSS

为 [SuperTechFans Hacker News 中文每日摘要](https://supertechfans.com/cn/index.xml) 提供**每日合并版 + 精确到单段文字（`<p>` / `<li>`）**的关键词/正则拦截，并实时输出标准 RSS 2.0 订阅源。

## 特性

- **不按天拦截**：保持每天 1 条 `<item>` 的合并输出，绝不误伤当天其他文章。
- **精确到单段文字**：默认按单个自然段 `<p>`、顶部导读 `<li>` 与 HN 评论条目 `<li>` 逐段过滤，命中哪一段只删那一段。
- **支持正则与白名单**：支持普通关键词（自动统一大小写与 Unicode 连字符如 `GPT‑6.3` / `GPT-6.3`）、`/regex/i` 正则，以及 `allow` 白名单放行词。
- **零构建依赖**：纯标准 ES Module Netlify Function，无需 `node_modules`。
- **内置可视配置与实时预览页**：访问首页 `/` 即可增删关键词、实时预览最新一期拦截清单并一键复制 RSS 链接。

## 参数说明

订阅地址：`https://<你的站点>.netlify.app/rss.xml`

| 参数 | 说明 | 示例 |
| --- | --- | --- |
| `block` | 拦截关键词（逗号分隔，支持 `/正则/i`） | `?block=OpenAI,加密货币,/GPT-\d/i` |
| `allow` | 白名单放行词（命中时强制保留该段） | `&allow=开源,本地` |
| `mode` | `paragraph`（默认，单段拦截）或 `section`（整条新闻块拦截） | `&mode=paragraph` |
| `pruneEmpty` | `1` 时若某条新闻正文段全被删空则收起其标题骨架（默认 `0`） | `&pruneEmpty=1` |
| `marker` | `1` 时在原位保留「已拦截 1 段」占位提示（默认 `0` 静默删除） | `&marker=1` |
| `stats` | `1` 时在每日标题末尾附带拦截段数（默认 `0`） | `&stats=1` |
| `case` | `1` 时区分大小写（默认 `0` 不区分） | `&case=1` |

### 免参数默认词库（可选）

可在 Netlify 控制台 **Environment variables** 中配置以下变量（作用域勾选 Functions），配置后直接订阅 `/rss.xml` 即可生效：

- `DEFAULT_BLOCK_KEYWORDS`：默认拦截词（逗号分隔）
- `DEFAULT_ALLOW_KEYWORDS`：默认白名单放行词（逗号分隔）
- `DEFAULT_MODE`：`paragraph`（默认）或 `section`
- `DEFAULT_PRUNE_EMPTY`：`0`（默认）或 `1`
