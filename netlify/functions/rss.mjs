import { UPSTREAM_FEED_URL, filterRssXml, parseRuleList } from "./lib/filter.mjs";

function getEnv(key) {
  try {
    if (typeof Netlify !== "undefined" && Netlify?.env?.get) {
      return Netlify.env.get(key) || "";
    }
  } catch {
    // Fallback outside Netlify runtime
  }
  return process.env[key] || "";
}

function parseBool(value, fallback = false) {
  if (value === null || value === undefined || value === "") return fallback;
  const v = String(value).trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

function collectParam(searchParams, keys) {
  const values = [];
  for (const key of keys) {
    for (const v of searchParams.getAll(key)) {
      if (v && v.trim()) values.push(v);
    }
  }
  return values;
}

export default async (req) => {
  const url = new URL(req.url);
  const { searchParams, pathname } = url;

  const isPreview = pathname === "/api/preview";
  const mergeDefault = parseBool(searchParams.get("mergeDefault"), false);

  const queryBlock = collectParam(searchParams, ["block", "exclude", "kw"]);
  const queryBlockSection = collectParam(searchParams, ["blockSection", "storyBlock"]);
  const queryAllow = collectParam(searchParams, ["allow", "keep"]);

  const envBlock = getEnv("DEFAULT_BLOCK_KEYWORDS");
  const envBlockSection = getEnv("DEFAULT_BLOCK_SECTION_KEYWORDS");
  const envAllow = getEnv("DEFAULT_ALLOW_KEYWORDS");

  const block =
    queryBlock.length > 0
      ? mergeDefault && envBlock
        ? [envBlock, ...queryBlock]
        : queryBlock
      : envBlock
        ? [envBlock]
        : [];

  const blockSection =
    queryBlockSection.length > 0
      ? mergeDefault && envBlockSection
        ? [envBlockSection, ...queryBlockSection]
        : queryBlockSection
      : envBlockSection
        ? [envBlockSection]
        : [];

  const allow =
    queryAllow.length > 0
      ? mergeDefault && envAllow
        ? [envAllow, ...queryAllow]
        : queryAllow
      : envAllow
        ? [envAllow]
        : [];

  const rawMode = (searchParams.get("mode") || getEnv("DEFAULT_MODE") || "paragraph")
    .trim()
    .toLowerCase();
  const mode = rawMode === "section" || rawMode === "story" ? "section" : "paragraph";

  const pruneEmpty = parseBool(
    searchParams.get("pruneEmpty"),
    parseBool(getEnv("DEFAULT_PRUNE_EMPTY"), false)
  );
  const caseSensitive = parseBool(searchParams.get("case"), false);
  const marker = parseBool(searchParams.get("marker"), false);
  const statsInTitle = parseBool(searchParams.get("stats"), false);

  let upstreamXml = "";
  try {
    const upstreamRes = await fetch(UPSTREAM_FEED_URL, {
      headers: {
        "User-Agent": "SuperTechFans-RSS-Filter/1.0 (+https://supertechfans.com/cn/index.xml)",
        Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
      },
      signal: AbortSignal.timeout(12000),
    });

    if (!upstreamRes.ok) {
      return new Response(
        `Upstream RSS fetch failed with status ${upstreamRes.status}`,
        {
          status: 502,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
          },
        }
      );
    }

    upstreamXml = await upstreamRes.text();
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown upstream fetch error";
    return new Response(`Upstream RSS fetch error: ${message}`, {
      status: 502,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  const result = filterRssXml(upstreamXml, {
    block: parseRuleList(block),
    blockSection: parseRuleList(blockSection),
    allow: parseRuleList(allow),
    mode,
    pruneEmpty,
    caseSensitive,
    marker,
    statsInTitle,
    selfUrl: isPreview ? `${url.origin}/rss.xml${url.search}` : url.toString(),
  });

  const varyHeader =
    "query=block|exclude|kw|blockSection|storyBlock|allow|keep|mode|pruneEmpty|case|marker|stats|mergeDefault";

  if (isPreview) {
    const previewLimit = Math.min(
      Math.max(Number.parseInt(searchParams.get("limit") || "1", 10) || 1, 1),
      5
    );
    const payload = {
      meta: result.meta,
      items: result.items.slice(0, previewLimit),
    };
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=60",
        "Netlify-CDN-Cache-Control": "public, durable, max-age=300, stale-while-revalidate=900",
        "Netlify-Vary": `${varyHeader}|limit`,
      },
    });
  }

  const headers = {
    "Content-Type": "application/rss+xml; charset=utf-8",
    "Cache-Control": "public, max-age=120",
    "Netlify-CDN-Cache-Control": "public, durable, max-age=600, stale-while-revalidate=1800",
    "Netlify-Vary": varyHeader,
    "X-Filter-Mode": result.meta.mode,
    "X-Filter-Blocked-Count": String(result.meta.totalBlocked),
  };

  if (req.method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }

  return new Response(result.xml, { status: 200, headers });
};

export const config = {
  path: ["/rss.xml", "/feed.xml", "/api/preview"],
  method: ["GET", "HEAD"],
};
