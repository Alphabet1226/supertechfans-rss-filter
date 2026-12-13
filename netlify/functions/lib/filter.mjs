export const UPSTREAM_FEED_URL = "https://supertechfans.com/cn/index.xml";

const MAX_RULES = 100;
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

export function parseRuleList(rawValues) {
  const list = Array.isArray(rawValues) ? rawValues : [rawValues];
  const tokens = [];

  for (const raw of list) {
    if (!raw || typeof raw !== "string") continue;
    let current = "";
    let inRegex = false;
    let escaped = false;

    for (let i = 0; i < raw.length; i += 1) {
      const ch = raw[i];
      if (escaped) {
        current += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\" && inRegex) {
        current += ch;
        escaped = true;
        continue;
      }
      if (ch === "/" && (!inRegex ? current.trim() === "" : true)) {
        inRegex = !inRegex;
        current += ch;
        continue;
      }
      if (!inRegex && (ch === "," || ch === "，" || ch === "\n" || ch === "\r" || ch === ";" || ch === "；")) {
        const trimmed = current.trim();
        if (trimmed) tokens.push(trimmed);
        current = "";
        continue;
      }
      current += ch;
    }
    const tail = current.trim();
    if (tail) tokens.push(tail);
  }

  return Array.from(new Set(tokens)).slice(0, MAX_RULES);
}

export function compileRules(rawList, { caseSensitive = false } = {}) {
  const compiled = [];
  const invalid = [];

  for (const raw of rawList) {
    if (!raw || raw.length > MAX_PATTERN_LENGTH) {
      if (raw) invalid.push({ raw, reason: "pattern too long" });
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
          test(text) {
            regex.lastIndex = 0;
            return regex.test(text);
          },
        });
      } catch (err) {
        invalid.push({ raw, reason: err instanceof Error ? err.message : "invalid regex" });
      }
      continue;
    }

    const normalized = normalizeForMatch(raw);
    if (!normalized) continue;
    const needle = caseSensitive ? normalized : normalized.toLowerCase();
    compiled.push({
      raw,
      type: "keyword",
      needle,
      test(text) {
        const haystack = caseSensitive ? text : text.toLowerCase();
        return haystack.includes(needle);
      },
    });
  }

  return { compiled, invalid };
}

function findFirstMatchingRule(text, rules) {
  for (const rule of rules) {
    if (rule.test(text)) return rule.raw;
  }
  return null;
}

function isPureLinkParagraph(pHtml) {
  const inner = pHtml.replace(/^<p\b[^>]*>/i, "").replace(/<\/p>$/i, "").trim();
  return /^<a\b[^>]*>[\s\S]*?<\/a>$/i.test(inner);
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

function makeMatchText(fragmentHtml) {
  const plain = htmlToPlainText(fragmentHtml);
  const hrefs = extractHrefList(fragmentHtml);
  return hrefs ? `${plain} ${hrefs}` : plain;
}

/**
 * Filter a single <item>'s decoded HTML <description>.
 * - Default mode: "paragraph" -> intercepts ONLY matching <p> and <li> blocks.
 * - Optional mode: "section" -> intercepts an entire story block (<h2>...next <h2>) + matching <ol><li>.
 * - Always keeps the daily <item> intact (merged daily digest).
 */
export function filterDescriptionHtml(descriptionHtml, options = {}) {
  const {
    blockRules = [],
    blockSectionRules = [],
    allowRules = [],
    mode = "paragraph",
    pruneEmpty = false,
    marker = false,
  } = options;

  const blockedEntries = [];
  let totalBlocks = 0;
  let keptBlocks = 0;

  if (blockRules.length === 0 && blockSectionRules.length === 0) {
    return {
      html: descriptionHtml,
      stats: { totalBlocks: 0, blockedCount: 0, keptBlocks: 0, blockedStories: 0 },
      blockedEntries,
    };
  }

  // Split into preamble (<h1> + <ol>...</ol>) and story sections starting at <h2
  const firstH2Index = descriptionHtml.search(/<h2\b/i);
  let preamble = firstH2Index === -1 ? descriptionHtml : descriptionHtml.slice(0, firstH2Index);
  const body = firstH2Index === -1 ? "" : descriptionHtml.slice(firstH2Index);

  const rawSections = body
    ? body.split(/(?=<h2\b)/i).filter((part) => part.trim().length > 0)
    : [];

  const removedStoryIndices = new Set();
  let blockedStories = 0;
  const processedSections = [];

  for (let idx = 0; idx < rawSections.length; idx += 1) {
    const sectionHtml = rawSections[idx];
    const h2Match = sectionHtml.match(/<h2\b[^>]*>[\s\S]*?<\/h2>/i);
    const h2Html = h2Match ? h2Match[0] : "";
    const storyTitle = extractStoryTitle(h2Html) || `Story #${idx + 1}`;
    const storyNum = extractStoryNumber(h2Html) ?? idx + 1;

    // Whole-story interception if mode === "section" or explicit blockSectionRules match
    const activeSectionRules = mode === "section" ? [...blockRules, ...blockSectionRules] : blockSectionRules;
    if (activeSectionRules.length > 0) {
      const fullSectionText = makeMatchText(sectionHtml);
      const sectionAllow = findFirstMatchingRule(fullSectionText, allowRules);
      const sectionHit = sectionAllow ? null : findFirstMatchingRule(fullSectionText, activeSectionRules);
      if (sectionHit) {
        removedStoryIndices.add(storyNum);
        blockedStories += 1;
        totalBlocks += 1;
        blockedEntries.push({
          kind: "story",
          storyTitle,
          rule: sectionHit,
          text: storyTitle,
        });
        if (marker) {
          processedSections.push(
            `<p><em>[已按关键词「${encodeXmlText(sectionHit)}」拦截整条新闻：${encodeXmlText(storyTitle)}]</em></p>`
          );
        }
        continue;
      }
    }

    if (mode === "section") {
      totalBlocks += 1;
      keptBlocks += 1;
      processedSections.push(sectionHtml);
      continue;
    }

    // Paragraph-level interception inside this story section:
    // Matches every <p>...</p> and every <li>...</li> individually.
    let bodyParagraphTotal = 0;
    let bodyParagraphBlocked = 0;
    let sectionTotal = 0;
    let sectionKept = 0;
    const sectionBlocked = [];

    let updatedSection = sectionHtml.replace(/<p\b[^>]*>[\s\S]*?<\/p>/gi, (pHtml) => {
      const pureLink = isPureLinkParagraph(pHtml);
      const matchText = makeMatchText(pHtml);
      sectionTotal += 1;
      if (!pureLink) bodyParagraphTotal += 1;

      const allowHit = findFirstMatchingRule(matchText, allowRules);
      const blockHit = allowHit ? null : findFirstMatchingRule(matchText, blockRules);

      if (blockHit) {
        if (!pureLink) bodyParagraphBlocked += 1;
        sectionBlocked.push({
          kind: pureLink ? "link" : "paragraph",
          storyTitle,
          rule: blockHit,
          text: htmlToPlainText(pHtml),
        });
        return marker
          ? `<p><em>[已拦截 1 段 · 命中「${encodeXmlText(blockHit)}」]</em></p>`
          : "";
      }

      sectionKept += 1;
      return pHtml;
    });

    updatedSection = updatedSection.replace(/<ul\b[^>]*>[\s\S]*?<\/ul>/gi, (ulHtml) => {
      let liKept = 0;
      const filteredUl = ulHtml.replace(/<li\b[^>]*>[\s\S]*?<\/li>/gi, (liHtml) => {
        const matchText = makeMatchText(liHtml);
        sectionTotal += 1;

        const allowHit = findFirstMatchingRule(matchText, allowRules);
        const blockHit = allowHit ? null : findFirstMatchingRule(matchText, blockRules);

        if (blockHit) {
          sectionBlocked.push({
            kind: "comment",
            storyTitle,
            rule: blockHit,
            text: htmlToPlainText(liHtml),
          });
          if (marker) {
            liKept += 1;
            return `<li><em>[已拦截 1 条评论 · 命中「${encodeXmlText(blockHit)}」]</em></li>`;
          }
          return "";
        }

        liKept += 1;
        sectionKept += 1;
        return liHtml;
      });

      return liKept === 0 ? "" : filteredUl;
    });

    if (pruneEmpty && bodyParagraphTotal > 0 && bodyParagraphBlocked === bodyParagraphTotal) {
      removedStoryIndices.add(storyNum);
      blockedStories += 1;
      totalBlocks += sectionBlocked.length;
      blockedEntries.push(...sectionBlocked);
      if (marker) {
        processedSections.push(
          `<p><em>[该条新闻正文段落已全部拦截，已自动收起：${encodeXmlText(storyTitle)}]</em></p>`
        );
      }
      continue;
    }

    totalBlocks += sectionTotal;
    keptBlocks += sectionKept;
    blockedEntries.push(...sectionBlocked);
    processedSections.push(updatedSection);
  }

  // Filter top <ol>...</ol> summary list
  preamble = preamble.replace(/<ol\b[^>]*>[\s\S]*?<\/ol>/gi, (olHtml) => {
    let olIndex = 0;
    let olKept = 0;
    const filteredOl = olHtml.replace(/<li\b[^>]*>[\s\S]*?<\/li>/gi, (liHtml) => {
      olIndex += 1;
      totalBlocks += 1;

      if (removedStoryIndices.has(olIndex)) {
        blockedEntries.push({
          kind: "lead",
          storyTitle: `顶部导读 #${olIndex}`,
          rule: "关联新闻已收起",
          text: htmlToPlainText(liHtml),
        });
        if (marker) {
          olKept += 1;
          return `<li><em>[已随正文拦截第 ${olIndex} 条导读]</em></li>`;
        }
        return "";
      }

      if (mode === "paragraph") {
        const matchText = makeMatchText(liHtml);
        const allowHit = findFirstMatchingRule(matchText, allowRules);
        const blockHit = allowHit ? null : findFirstMatchingRule(matchText, blockRules);

        if (blockHit) {
          blockedEntries.push({
            kind: "lead",
            storyTitle: `顶部导读 #${olIndex}`,
            rule: blockHit,
            text: htmlToPlainText(liHtml),
          });
          if (marker) {
            olKept += 1;
            return `<li><em>[已拦截 1 条导读 · 命中「${encodeXmlText(blockHit)}」]</em></li>`;
          }
          return "";
        }
      }

      olKept += 1;
      keptBlocks += 1;
      return liHtml;
    });

    return olKept === 0 ? "" : filteredOl;
  });

  // Also filter any stray <p> in preamble (for non-HN posts if ever present)
  if (mode === "paragraph" && rawSections.length === 0) {
    preamble = preamble.replace(/<p\b[^>]*>[\s\S]*?<\/p>/gi, (pHtml) => {
      const matchText = makeMatchText(pHtml);
      totalBlocks += 1;
      const allowHit = findFirstMatchingRule(matchText, allowRules);
      const blockHit = allowHit ? null : findFirstMatchingRule(matchText, blockRules);
      if (blockHit) {
        blockedEntries.push({
          kind: "paragraph",
          storyTitle: "正文",
          rule: blockHit,
          text: htmlToPlainText(pHtml),
        });
        return marker ? `<p><em>[已拦截 1 段 · 命中「${encodeXmlText(blockHit)}」]</em></p>` : "";
      }
      keptBlocks += 1;
      return pHtml;
    });
  }

  let combined = `${preamble}${processedSections.join("\n")}`
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (!combined) {
    combined = "<p>本期所有段落均已按当前关键词规则过滤。</p>";
  }

  return {
    html: combined,
    stats: {
      totalBlocks,
      blockedCount: blockedEntries.length,
      keptBlocks,
      blockedStories,
    },
    blockedEntries,
  };
}

function unwrapXmlContent(rawInner) {
  const cdataMatch = rawInner.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  if (cdataMatch) return cdataMatch[1];
  return decodeEntities(rawInner);
}

/**
 * Filter full upstream RSS XML and return filtered RSS XML + preview metadata.
 */
export function filterRssXml(xmlString, options = {}) {
  const {
    block = [],
    blockSection = [],
    allow = [],
    mode = "paragraph",
    pruneEmpty = false,
    caseSensitive = false,
    marker = false,
    statsInTitle = false,
    selfUrl = "",
  } = options;

  const blockCompiled = compileRules(parseRuleList(block), { caseSensitive });
  const sectionCompiled = compileRules(parseRuleList(blockSection), { caseSensitive });
  const allowCompiled = compileRules(parseRuleList(allow), { caseSensitive });

  const invalidRules = [
    ...blockCompiled.invalid,
    ...sectionCompiled.invalid,
    ...allowCompiled.invalid,
  ];

  const itemsPreview = [];
  let totalBlockedAcrossFeed = 0;
  let totalBlocksAcrossFeed = 0;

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
        stats: { totalBlocks: 0, blockedCount: 0, keptBlocks: 0, blockedStories: 0 },
        blockedEntries: [],
        filteredHtml: "",
      });
      return itemXml;
    }

    const decodedDescHtml = unwrapXmlContent(descMatch[1]);
    const filtered = filterDescriptionHtml(decodedDescHtml, {
      blockRules: blockCompiled.compiled,
      blockSectionRules: sectionCompiled.compiled,
      allowRules: allowCompiled.compiled,
      mode,
      pruneEmpty,
      marker,
    });

    totalBlockedAcrossFeed += filtered.stats.blockedCount;
    totalBlocksAcrossFeed += filtered.stats.totalBlocks;

    itemsPreview.push({
      title: originalTitle,
      link,
      pubDate,
      stats: filtered.stats,
      blockedEntries: filtered.blockedEntries,
      filteredHtml: filtered.html,
    });

    const encodedDesc = encodeXmlText(filtered.html);
    let nextItemXml = itemXml.replace(
      /<description>[\s\S]*?<\/description>/i,
      () => `<description>${encodedDesc}</description>`
    );

    if (statsInTitle && filtered.stats.blockedCount > 0 && titleMatch) {
      const unitLabel = mode === "section" ? "条" : "段";
      const nextTitle = `${originalTitle}（已拦截 ${filtered.stats.blockedCount} ${unitLabel}）`;
      nextItemXml = nextItemXml.replace(
        /<title>[\s\S]*?<\/title>/i,
        () => `<title>${encodeXmlText(nextTitle)}</title>`
      );
    }

    return nextItemXml;
  });

  // Update channel title subtly if rules are active
  const hasRules = blockCompiled.compiled.length > 0 || sectionCompiled.compiled.length > 0;
  if (hasRules) {
    outputXml = outputXml.replace(
      /(<channel\b[^>]*>[\s\S]*?<title>)([\s\S]*?)(<\/title>)/i,
      (_, open, channelTitle, close) => `${open}${channelTitle.trim()} · 关键词过滤版${close}`
    );
  }

  // Update atom:link self href to point to this Netlify endpoint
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
      mode,
      pruneEmpty,
      caseSensitive,
      marker,
      statsInTitle,
      activeBlockRules: blockCompiled.compiled.map((r) => r.raw),
      activeBlockSectionRules: sectionCompiled.compiled.map((r) => r.raw),
      activeAllowRules: allowCompiled.compiled.map((r) => r.raw),
      invalidRules,
      totalItems: itemsPreview.length,
      totalBlocks: totalBlocksAcrossFeed,
      totalBlocked: totalBlockedAcrossFeed,
    },
    items: itemsPreview,
  };
}
