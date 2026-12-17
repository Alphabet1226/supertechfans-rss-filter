export const UPSTREAM_FEED_URL = "https://supertechfans.com/cn/index.xml";

const MAX_RULES = 200;
const MAX_PATTERN_LENGTH = 200;

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "-",
  mdash: "-",
  hellip: "...",
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
};

export function decodeEntities(input = "") {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    const lower = entity.toLowerCase();
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)
      ? NAMED_ENTITIES[lower]
      : full;
  });
}

export function encodeXmlText(input = "") {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function encodeXmlAttr(input = "") {
  return encodeXmlText(input).replace(/"/g, "&quot;");
}

export function normalizeForMatch(input = "") {
  return input
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, "-")
    .replace(/[\u00A0\s]+/g, " ")
    .trim();
}

export function htmlToPlainText(html = "") {
  const withoutTags = html.replace(/<[^>]+>/g, " ");
  return normalizeForMatch(decodeEntities(withoutTags));
}

export const SCAN_SCOPES = ["title", "title_lead", "title_body", "all"];

export function resolveScanScope(opts = {}) {
  if (typeof opts.scanScope === "string" && SCAN_SCOPES.includes(opts.scanScope)) {
    return opts.scanScope;
  }
  if (opts.titleOnly) return "title";
  if (opts.includeComments) return "all";
  return "title_body";
}

export function defaultConfig() {
  return {
    version: 2,
    updatedAt: null,
    rules: [],
    allowRules: [],
    options: {
      scanScope: "title_body",
      includeComments: false,
      titleOnly: false,
      renumber: true,
      caseSensitive: false,
      statsInTitle: false,
    },
  };
}

function normalizeRuleEntry(entry, idx = 0) {
  if (typeof entry === "string") {
    const pattern = entry.trim();
    if (!pattern) return null;
    return {
      id: `r_${idx}_${Math.random().toString(36).slice(2, 8)}`,
      pattern,
      enabled: true,
    };
  }
  if (entry && typeof entry === "object") {
    const pattern = String(entry.pattern || "").trim();
    if (!pattern || pattern.length > MAX_PATTERN_LENGTH) return null;
    return {
      id: String(entry.id || `r_${idx}_${Math.random().toString(36).slice(2, 8)}`),
      pattern,
      enabled: entry.enabled !== false,
    };
  }
  return null;
}

export function sanitizeConfig(raw) {
  const base = defaultConfig();
  if (!raw || typeof raw !== "object") return base;

  const seenRules = new Set();
  const rules = [];
  if (Array.isArray(raw.rules)) {
    for (let i = 0; i < raw.rules.length; i += 1) {
      const normalized = normalizeRuleEntry(raw.rules[i], i);
      if (!normalized) continue;
      if (seenRules.has(normalized.pattern)) continue;
      seenRules.add(normalized.pattern);
      rules.push(normalized);
      if (rules.length >= MAX_RULES) break;
    }
  }

  const seenAllow = new Set();
  const allowRules = [];
  if (Array.isArray(raw.allowRules)) {
    for (let i = 0; i < raw.allowRules.length; i += 1) {
      const normalized = normalizeRuleEntry(raw.allowRules[i], i);
      if (!normalized) continue;
      if (seenAllow.has(normalized.pattern)) continue;
      seenAllow.add(normalized.pattern);
      allowRules.push(normalized);
      if (allowRules.length >= MAX_RULES) break;
    }
  }

  const opts = raw.options && typeof raw.options === "object" ? raw.options : {};
  const scanScope = resolveScanScope(opts);
  return {
    version: 2,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
    rules,
    allowRules,
    options: {
      scanScope,
      includeComments: scanScope === "all",
      titleOnly: scanScope === "title",
      renumber: opts.renumber !== false,
      caseSensitive: Boolean(opts.caseSensitive),
      statsInTitle: Boolean(opts.statsInTitle),
    },
  };
}

/**
 * Compile a list of rules into matchers.
 * Supported syntax:
 *   - Plain keyword: "终端" (case-insensitive & dash-normalized)
 *   - AND combo: "AI+融资" (matches only when ALL terms appear in the story)
 *   - Regex: "/GPT-\\d|Claude/i"
 */
export function compileRules(entries, { caseSensitive = false } = {}) {
  const compiled = [];
  const invalid = [];

  for (const item of entries || []) {
    const enabled = typeof item === "string" ? true : item?.enabled !== false;
    if (!enabled) continue;
    const raw = (typeof item === "string" ? item : item?.pattern || "").trim();
    if (!raw || raw.length > MAX_PATTERN_LENGTH) {
      if (raw) invalid.push({ raw, reason: "规则长度超过上限" });
      continue;
    }

    const regexMatch = raw.match(/^\/(.+)\/([a-z]*)$/i);
    if (regexMatch) {
      const [, pattern, rawFlags] = regexMatch;
      const safeFlags = Array.from(
        new Set(
          (rawFlags || (caseSensitive ? "" : "i"))
            .split("")
            .filter((f) => f === "i" || f === "u" || f === "m")
        )
      ).join("");
      try {
        const regex = new RegExp(pattern, safeFlags);
        compiled.push({
          raw,
          type: "regex",
          findMatch(text) {
            regex.lastIndex = 0;
            const m = regex.exec(text);
            return m ? m[0] : null;
          },
        });
      } catch (err) {
        invalid.push({ raw, reason: err instanceof Error ? err.message : "无效正则表达式" });
      }
      continue;
    }

    // AND combo syntax: term1 + term2 (only when "+" separates non-empty terms,
    // and avoid breaking literal C++ where "+" has no surrounding term on the right)
    const comboParts = raw
      .split(/\s*\+\s*/)
      .map((p) => normalizeForMatch(p))
      .filter(Boolean);

    if (comboParts.length >= 2 && !/\+\+/.test(raw)) {
      const needles = comboParts.map((p) => (caseSensitive ? p : p.toLowerCase()));
      compiled.push({
        raw,
        type: "combo",
        needles,
        findMatch(text) {
          const haystack = caseSensitive ? text : text.toLowerCase();
          for (const needle of needles) {
            if (!haystack.includes(needle)) return null;
          }
          return comboParts.join(" + ");
        },
      });
      continue;
    }

    const normalized = normalizeForMatch(raw);
    if (!normalized) continue;
    const needle = caseSensitive ? normalized : normalized.toLowerCase();
    compiled.push({
      raw,
      type: "keyword",
      needle,
      findMatch(text) {
        const haystack = caseSensitive ? text : text.toLowerCase();
        const pos = haystack.indexOf(needle);
        if (pos === -1) return null;
        return text.slice(pos, pos + normalized.length);
      },
    });
  }

  return { compiled, invalid };
}

function findMatchingRule(text, compiledRules) {
  for (const rule of compiledRules) {
    const matchedTerm = rule.findMatch(text);
    if (matchedTerm !== null) {
      return { rule: rule.raw, matchedTerm };
    }
  }
  return null;
}

function extractStoryTitle(h2Html) {
  if (!h2Html) return "";
  const cleaned = h2Html.replace(/<a\b[^>]*class="anchor"[^>]*>[\s\S]*?<\/a>/gi, "");
  return htmlToPlainText(cleaned);
}

function extractStoryNumber(h2Html) {
  const title = extractStoryTitle(h2Html);
  const m = title.match(/^(\d+)\.\s*/);
  return m ? Number.parseInt(m[1], 10) : null;
}

function extractHrefList(html) {
  const urls = [];
  const re = /href="([^"]+)"/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    urls.push(decodeEntities(m[1]));
  }
  return urls.join(" ");
}

function renumberH2(sectionHtml, newNumber) {
  return sectionHtml.replace(
    /(<h2\b[^>]*>\s*)(\d+)(\.\s*)/i,
    `$1${newNumber}$3`
  );
}

function buildExcerpt(text, term) {
  if (!text) return "";
  if (!term) return text.slice(0, 140);
  const firstTerm = term.split(" + ")[0];
  const lowerText = text.toLowerCase();
  const idx = lowerText.indexOf(firstTerm.toLowerCase());
  if (idx === -1) return text.slice(0, 140);
  const start = Math.max(0, idx - 36);
  const end = Math.min(text.length, idx + firstTerm.length + 74);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  return `${prefix}${text.slice(start, end)}${suffix}`;
}

/**
 * Filter a single daily <item>'s decoded HTML <description> by whole story block:
 * - Each story block = its <ol><li> overview + its entire <h2>..<ul> block (title, link, summary, HN stats, comments).
 * - If any active block rule matches (and no allow rule matches), remove the ENTIRE story block and its <ol><li>.
 * - Never drops the day's <item> (merged daily edition).
 */
export function filterDescriptionHtml(descriptionHtml, options = {}) {
  const {
    blockRules = [],
    allowRules = [],
    scanScope: explicitScope,
    includeComments = false,
    titleOnly = false,
    renumber = true,
  } = options;

  const scanScope = resolveScanScope({ scanScope: explicitScope, includeComments, titleOnly });
  const scanLead = scanScope !== "title";
  const scanBody = scanScope === "title_body" || scanScope === "all";
  const scanComments = scanScope === "all";

  const firstH2Index = descriptionHtml.search(/<h2\b/i);
  const preambleRaw = firstH2Index === -1 ? descriptionHtml : descriptionHtml.slice(0, firstH2Index);
  const bodyRaw = firstH2Index === -1 ? "" : descriptionHtml.slice(firstH2Index);

  const rawSections = bodyRaw
    ? bodyRaw.split(/(?=<h2\b)/i).filter((part) => part.trim().length > 0)
    : [];

  // Extract top <ol> <li> entries mapped by 1-based position
  const olMatch = preambleRaw.match(/<ol\b[^>]*>([\s\S]*?)<\/ol>/i);
  const olItems = [];
  if (olMatch) {
    const liRe = /<li\b[^>]*>[\s\S]*?<\/li>/gi;
    let m;
    while ((m = liRe.exec(olMatch[1])) !== null) {
      olItems.push(m[0]);
    }
  }

  const totalStories = rawSections.length;
  const blockedStories = [];
  const keptStories = [];
  const removedStoryNumbers = new Set();

  let nextNumber = 1;
  const keptSectionHtmls = [];

  for (let idx = 0; idx < rawSections.length; idx += 1) {
    const sectionHtml = rawSections[idx];
    const h2Match = sectionHtml.match(/<h2\b[^>]*>[\s\S]*?<\/h2>/i);
    const h2Html = h2Match ? h2Match[0] : "";
    const storyTitle = extractStoryTitle(h2Html) || `第 ${idx + 1} 篇`;
    const storyNum = extractStoryNumber(h2Html) ?? idx + 1;

    const leadHtml = olItems[storyNum - 1] || "";

    // Split section into main article part (before <h3> HN metadata/comments) and comments part
    const h3Index = sectionHtml.search(/<h3\b/i);
    const mainPartHtml = h3Index === -1 ? sectionHtml : sectionHtml.slice(0, h3Index);
    const commentsPartHtml = h3Index === -1 ? "" : sectionHtml.slice(h3Index);

    const leadText = htmlToPlainText(leadHtml);
    const mainText = scanBody ? htmlToPlainText(mainPartHtml) : "";
    const mainUrls = scanBody ? extractHrefList(mainPartHtml) : "";
    const commentsText = scanComments ? htmlToPlainText(commentsPartHtml) : "";

    const primaryParts = [storyTitle];
    if (scanLead && leadText) primaryParts.push(leadText);
    if (scanBody && mainText) primaryParts.push(mainText);
    if (scanBody && mainUrls) primaryParts.push(mainUrls);
    const primaryText = primaryParts.join(" \n ");
    const scanText = scanComments && commentsText
      ? `${primaryText} \n ${commentsText}`
      : primaryText;

    let hit = null;
    let hitLocation = "标题";
    let excerptSource = storyTitle;

    if (blockRules.length > 0) {
      const allowed = findMatchingRule(scanText, allowRules);
      if (!allowed) {
        const titleHit = findMatchingRule(storyTitle, blockRules);
        if (titleHit) {
          hit = titleHit;
          hitLocation = "标题";
          excerptSource = storyTitle;
        } else if (scanLead && leadText) {
          const leadHit = findMatchingRule(leadText, blockRules);
          if (leadHit) {
            hit = leadHit;
            hitLocation = "顶部导读";
            excerptSource = leadText;
          }
        }
        if (!hit && scanBody) {
          const bodyHit = mainText ? findMatchingRule(mainText, blockRules) : null;
          if (bodyHit) {
            hit = bodyHit;
            hitLocation = "正文段落";
            excerptSource = mainText;
          } else if (mainUrls) {
            const urlHit = findMatchingRule(mainUrls, blockRules);
            if (urlHit) {
              hit = urlHit;
              hitLocation = "原文链接";
              excerptSource = mainUrls;
            }
          }
        }
        if (!hit && scanComments && commentsText) {
          const commentHit = findMatchingRule(commentsText, blockRules);
          if (commentHit) {
            hit = commentHit;
            hitLocation = "HN 评论区";
            excerptSource = commentsText;
          }
        }
        // Fallback for cross-field AND combo rules (e.g. term1 in title + term2 in lead/body)
        if (!hit && scanScope !== "title") {
          const combinedHit = findMatchingRule(scanText, blockRules);
          if (combinedHit) {
            hit = combinedHit;
            hitLocation = scanLead && !scanBody ? "标题 + 顶部导读" : "标题/正文组合";
            excerptSource = leadText || mainText || storyTitle;
          }
        }
      }
    }

    if (hit) {
      removedStoryNumbers.add(storyNum);
      blockedStories.push({
        originalIndex: storyNum,
        title: storyTitle,
        lead: leadText,
        rule: hit.rule,
        matchedTerm: hit.matchedTerm,
        location: hitLocation,
        excerpt: buildExcerpt(excerptSource, hit.matchedTerm),
      });
      continue;
    }

    const finalSectionHtml = renumber ? renumberH2(sectionHtml, nextNumber) : sectionHtml;
    keptStories.push({
      originalIndex: storyNum,
      displayIndex: renumber ? nextNumber : storyNum,
      title: storyTitle,
      lead: leadText,
    });
    keptSectionHtmls.push(finalSectionHtml);
    nextNumber += 1;
  }

  // Rebuild top <ol> keeping only non-removed story leads
  let preambleFiltered = preambleRaw;
  if (olMatch && removedStoryNumbers.size > 0) {
    const keptLis = olItems.filter((_, i) => !removedStoryNumbers.has(i + 1));
    const replacementOl = keptLis.length > 0 ? `<ol>\n${keptLis.join("\n")}\n</ol>` : "";
    preambleFiltered = preambleRaw.replace(/<ol\b[^>]*>[\s\S]*?<\/ol>/i, () => replacementOl);
  }

  let combined = `${preambleFiltered}\n${keptSectionHtmls.join("\n")}`
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (totalStories > 0 && keptStories.length === 0) {
    const h1Match = preambleRaw.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/i);
    const h1Html = h1Match ? `${h1Match[0]}\n` : "";
    combined = `${h1Html}<p>本期全部 ${totalStories} 篇文章均已命中当前屏蔽规则并被过滤。</p>`;
  }

  return {
    html: combined,
    stats: {
      totalStories,
      blockedCount: blockedStories.length,
      keptCount: keptStories.length,
    },
    blockedStories,
    keptStories,
  };
}

function unwrapXmlContent(rawInner) {
  const cdataMatch = rawInner.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  if (cdataMatch) return cdataMatch[1];
  return decodeEntities(rawInner);
}

/**
 * Filter full upstream RSS XML using a structured config object.
 */
export function filterRssXml(xmlString, rawConfig = {}, { selfUrl = "" } = {}) {
  const cfg = sanitizeConfig(rawConfig);
  const { scanScope, includeComments, titleOnly, renumber, caseSensitive, statsInTitle } = cfg.options;

  const blockCompiled = compileRules(cfg.rules, { caseSensitive });
  const allowCompiled = compileRules(cfg.allowRules, { caseSensitive });
  const invalidRules = [...blockCompiled.invalid, ...allowCompiled.invalid];

  const itemsPreview = [];
  let totalStoriesAcrossFeed = 0;
  let totalBlockedAcrossFeed = 0;

  let outputXml = xmlString.replace(/<item\b[^>]*>[\s\S]*?<\/item>/gi, (itemXml) => {
    const titleMatch = itemXml.match(/<title>([\s\S]*?)<\/title>/i);
    const linkMatch = itemXml.match(/<link>([\s\S]*?)<\/link>/i);
    const pubDateMatch = itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
    const descMatch = itemXml.match(/<description>([\s\S]*?)<\/description>/i);

    const originalTitle = titleMatch ? unwrapXmlContent(titleMatch[1]).trim() : "";
    const link = linkMatch ? unwrapXmlContent(linkMatch[1]).trim() : "";
    const pubDate = pubDateMatch ? unwrapXmlContent(pubDateMatch[1]).trim() : "";

    if (!descMatch) {
      itemsPreview.push({
        title: originalTitle,
        link,
        pubDate,
        stats: { totalStories: 0, blockedCount: 0, keptCount: 0 },
        blockedStories: [],
        keptStories: [],
        filteredHtml: "",
      });
      return itemXml;
    }

    const decodedDescHtml = unwrapXmlContent(descMatch[1]);
    const filtered = filterDescriptionHtml(decodedDescHtml, {
      blockRules: blockCompiled.compiled,
      allowRules: allowCompiled.compiled,
      scanScope,
      includeComments,
      titleOnly,
      renumber,
    });

    totalStoriesAcrossFeed += filtered.stats.totalStories;
    totalBlockedAcrossFeed += filtered.stats.blockedCount;

    itemsPreview.push({
      title: originalTitle,
      link,
      pubDate,
      stats: filtered.stats,
      blockedStories: filtered.blockedStories,
      keptStories: filtered.keptStories,
      filteredHtml: filtered.html,
    });

    const encodedDesc = encodeXmlText(filtered.html);
    let nextItemXml = itemXml.replace(
      /<description>[\s\S]*?<\/description>/i,
      () => `<description>${encodedDesc}</description>`
    );

    if (statsInTitle && filtered.stats.blockedCount > 0 && titleMatch) {
      const nextTitle = `${originalTitle}（保留 ${filtered.stats.keptCount}/${filtered.stats.totalStories} 篇）`;
      nextItemXml = nextItemXml.replace(
        /<title>[\s\S]*?<\/title>/i,
        () => `<title>${encodeXmlText(nextTitle)}</title>`
      );
    }

    return nextItemXml;
  });

  if (blockCompiled.compiled.length > 0) {
    outputXml = outputXml.replace(
      /(<channel\b[^>]*>[\s\S]*?<title>)([\s\S]*?)(<\/title>)/i,
      (_, open, channelTitle, close) => `${open}${channelTitle.trim()} · 已过滤${close}`
    );
  }

  if (selfUrl) {
    outputXml = outputXml.replace(
      /<atom:link\b[^>]*rel="self"[^>]*\/?>/i,
      () => `<atom:link href="${encodeXmlAttr(selfUrl)}" rel="self" type="application/rss+xml" />`
    );
  }

  return {
    xml: outputXml,
    meta: {
      upstream: UPSTREAM_FEED_URL,
      updatedAt: cfg.updatedAt,
      activeRuleCount: blockCompiled.compiled.length,
      activeAllowCount: allowCompiled.compiled.length,
      invalidRules,
      options: cfg.options,
      totalItems: itemsPreview.length,
      totalStories: totalStoriesAcrossFeed,
      totalBlocked: totalBlockedAcrossFeed,
    },
    items: itemsPreview,
  };
}
