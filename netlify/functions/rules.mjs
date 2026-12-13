import { loadRulesConfig, purgeRssCache, saveRulesConfig, verifyAdminPasscode } from "./lib/store.mjs";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export default async (req) => {
  const auth = verifyAdminPasscode(req);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status);
  }

  if (req.method === "GET") {
    try {
      const config = await loadRulesConfig();
      return jsonResponse({ ok: true, config });
    } catch (err) {
      const message = err instanceof Error ? err.message : "读取规则失败";
      return jsonResponse({ ok: false, error: message }, 500);
    }
  }

  if (req.method === "PUT" || req.method === "POST") {
    let payload;
    try {
      payload = await req.json();
    } catch {
      return jsonResponse({ ok: false, error: "请求体不是合法 JSON" }, 400);
    }

    try {
      const saved = await saveRulesConfig(payload?.config ?? payload);
      const purged = await purgeRssCache();
      return jsonResponse({ ok: true, config: saved, cachePurged: purged });
    } catch (err) {
      const message = err instanceof Error ? err.message : "保存规则失败";
      return jsonResponse({ ok: false, error: message }, 500);
    }
  }

  return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
};

export const config = {
  path: "/api/rules",
  method: ["GET", "PUT", "POST"],
};
