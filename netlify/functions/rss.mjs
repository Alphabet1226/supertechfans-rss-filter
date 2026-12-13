import { UPSTREAM_FEED_URL, filterRssXml, sanitizeConfig } from "./lib/filter.mjs";
import { RSS_CACHE_TAG, loadRulesConfig, verifyAdminPasscode } from "./lib/store.mjs";

async function fetchUpstreamRss() {
  const upstreamRes = await fetch(UPSTREAM_FEED_URL, {
    headers: {
      "User-Agent": "SuperTechFans-RSS-Filter/2.0 (+https://supertechfans.com/cn/index.xml)",
      Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
    },
    signal: AbortSignal.timeout(12000),
  });

  if (!upstreamRes.ok) {
    throw new Error(`上游 RSS 响应异常 (HTTP ${upstreamRes.status})`);
  }

  return upstreamRes.text();
}

export default async (req) => {
  const url = new URL(req.url);
  const isPreview = url.pathname === "/api/preview";

  if (isPreview) {
    const auth = verifyAdminPasscode(req);
    if (!auth.ok) {
      return new Response(JSON.stringify({ ok: false, error: auth.error }), {
        status: auth.status,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    let previewConfig;
    if (req.method === "POST") {
      try {
        const body = await req.json();
        previewConfig = sanitizeConfig(body?.config ?? body);
      } catch {
        return new Response(JSON.stringify({ ok: false, error: "预览配置 JSON 格式错误" }), {
          status: 400,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      }
    } else {
      previewConfig = await loadRulesConfig();
    }

    try {
      const upstreamXml = await fetchUpstreamRss();
      const result = filterRssXml(upstreamXml, previewConfig, {
        selfUrl: `${url.origin}/rss.xml`,
      });
      return new Response(
        JSON.stringify({
          ok: true,
          meta: result.meta,
          items: result.items,
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
          },
        }
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "预览拉取失败";
      return new Response(JSON.stringify({ ok: false, error: message }), {
        status: 502,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }
  }

  // Public RSS endpoint: /rss.xml and /feed.xml
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  let rulesConfig;
  try {
    rulesConfig = await loadRulesConfig();
  } catch (err) {
    const message = err instanceof Error ? err.message : "读取过滤规则失败";
    return new Response(`Rules storage error: ${message}`, {
      status: 500,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  let upstreamXml;
  try {
    upstreamXml = await fetchUpstreamRss();
  } catch (err) {
    const message = err instanceof Error ? err.message : "拉取上游 RSS 失败";
    return new Response(`Upstream RSS error: ${message}`, {
      status: 502,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  const selfUrl = `${url.origin}/rss.xml`;
  const result = filterRssXml(upstreamXml, rulesConfig, { selfUrl });

  const headers = {
    "Content-Type": "application/rss+xml; charset=utf-8",
    "Cache-Control": "public, max-age=120",
    "Netlify-CDN-Cache-Control": "public, durable, max-age=600, stale-while-revalidate=1800",
    "Netlify-Cache-Tag": RSS_CACHE_TAG,
    "X-Filter-Rules-Count": String(result.meta.activeRuleCount),
    "X-Filter-Blocked-Stories": String(result.meta.totalBlocked),
  };

  if (req.method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }

  return new Response(result.xml, { status: 200, headers });
};

export const config = {
  path: ["/rss.xml", "/feed.xml", "/api/preview"],
  method: ["GET", "HEAD", "POST"],
};
