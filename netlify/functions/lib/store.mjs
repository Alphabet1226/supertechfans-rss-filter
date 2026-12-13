import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";
import { purgeCache } from "@netlify/functions";
import { defaultConfig, sanitizeConfig } from "./filter.mjs";

const STORE_NAME = "rss-filter-config";
const CONFIG_KEY = "rules-v2";
export const RSS_CACHE_TAG = "rss-feed";

export function getEnv(key) {
  try {
    if (typeof Netlify !== "undefined" && Netlify?.env?.get) {
      return Netlify.env.get(key) || "";
    }
  } catch {
    // Outside Netlify runtime
  }
  return process.env[key] || "";
}

function getConfigStore() {
  return getStore({ name: STORE_NAME, consistency: "strong" });
}

export async function loadRulesConfig() {
  try {
    const store = getConfigStore();
    const raw = await store.get(CONFIG_KEY, { type: "json", consistency: "strong" });
    if (raw === null) return defaultConfig();
    return sanitizeConfig(raw);
  } catch (err) {
    // Allow local unit testing without Blobs runtime when explicitly enabled
    if (process.env.LOCAL_MEMORY_STORE === "1") {
      return globalThis.__LOCAL_RULES_CONFIG || defaultConfig();
    }
    throw err;
  }
}

export async function saveRulesConfig(rawConfig) {
  const clean = sanitizeConfig({
    ...rawConfig,
    updatedAt: new Date().toISOString(),
  });

  if (process.env.LOCAL_MEMORY_STORE === "1") {
    globalThis.__LOCAL_RULES_CONFIG = clean;
    return clean;
  }

  const store = getConfigStore();
  await store.setJSON(CONFIG_KEY, clean);
  return clean;
}

export async function purgeRssCache() {
  try {
    await purgeCache({ tags: [RSS_CACHE_TAG] });
    return true;
  } catch {
    // Local dev or ambient token unavailable
    return false;
  }
}

export function verifyAdminPasscode(req) {
  const expected = getEnv("ADMIN_PASSCODE");
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error: "服务端尚未配置 ADMIN_PASSCODE 环境变量，请先在 Netlify 控制台设置管理密码。",
    };
  }

  const provided = (req.headers.get("x-admin-key") || "").trim();
  if (!provided) {
    return { ok: false, status: 401, error: "请输入管理密码" };
  }

  const expectedHash = crypto.createHash("sha256").update(expected).digest();
  const providedHash = crypto.createHash("sha256").update(provided).digest();
  if (!crypto.timingSafeEqual(expectedHash, providedHash)) {
    return { ok: false, status: 401, error: "管理密码不正确" };
  }

  return { ok: true };
}
