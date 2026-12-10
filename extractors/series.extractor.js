"use strict";

const axios = require("axios");
const cheerio = require("cheerio");

const {
  ANIKOTO_BASE,
  ANIKOTO_API_BASE,
  EMBED_BASE,
  DEFAULT_HEADERS,
  SERIES_REQUEST_TIMEOUT
} = require("../config/anikoto.config");

const {
  cleanText,
  absoluteUrl,
  parseInteger
} = require("../utils/scraper.utils");

const http = axios.create({
  timeout: SERIES_REQUEST_TIMEOUT,
  maxRedirects: 5,
  headers: DEFAULT_HEADERS,

  validateStatus(status) {
    return status >= 200 && status < 500;
  }
});

function createHttpError(message, status = 500, extra = {}) {
  const error = new Error(message);

  error.status = status;

  Object.assign(error, extra);

  return error;
}

// Returns only path + query + hash, e.g. "/watch/some-anime/ep-1"
function toRelativeUrl(url) {
  if (!url) return null;

  try {
    const parsed = new URL(String(url), ANIKOTO_BASE);
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

function safeSlug(value) {
  let slug = String(value || "").trim();

  try {
    slug = decodeURIComponent(slug);
  } catch {
    // Keep the original value.
  }

  return slug
    .replace(/^\/+|\/+$/g, "")
    .replace(/^watch\//i, "")
    .replace(/\/ep-\d+.*$/i, "")
    .replace(/[^a-zA-Z0-9_-]/g, "");
}

function decodeHtml(value) {
  if (!value) {
    return "";
  }

  return String(value)
    .replace(/&amp;|&#38;/g, "&")
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function normalizeId(value) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  const normalized = String(value).trim();

  return normalized || null;
}

function replaceEmbedDomain(url) {
  if (!url) {
    return null;
  }

  try {
    const parsed = new URL(String(url));

    if (/^(?:www\.)?megaplay\.buzz$/i.test(parsed.hostname)) {
      const replacement = new URL(EMBED_BASE);

      parsed.protocol = replacement.protocol;
      parsed.host = replacement.host;

      return parsed.href;
    }

    return parsed.href;
  } catch {
    return String(url).replace(
      /^https?:\/\/(?:www\.)?megaplay\.buzz/i,
      EMBED_BASE
    );
  }
}

// Embed URLs point to the player domain, so they stay absolute.
function buildEmbedUrl(embedId, language) {
  const normalizedId = normalizeId(embedId);

  const normalizedLanguage =
    String(language || "sub").toLowerCase() === "dub"
      ? "dub"
      : "sub";

  if (!normalizedId) {
    return null;
  }

  return (
    `${EMBED_BASE}/stream/s-2/` +
    `${encodeURIComponent(normalizedId)}/` +
    `${normalizedLanguage}`
  );
}

// Relative watch path, e.g. "/watch/some-anime/ep-3"
function buildWatchUrl(slug, episodeNumber) {
  return (
    `/watch/${encodeURIComponent(slug)}` +
    `/ep-${encodeURIComponent(episodeNumber)}`
  );
}

function parseNullableCount(value) {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    typeof value === "boolean"
  ) {
    return null;
  }

  if (typeof value === "object") {
    const nestedCandidates = [
      value.count,
      value.total,
      value.episodes,
      value.value
    ];

    for (const candidate of nestedCandidates) {
      const parsed = parseNullableCount(candidate);

      if (parsed !== null) {
        return parsed;
      }
    }

    return null;
  }

  const match = String(value).match(/\d+/);

  if (!match) {
    return null;
  }

  const parsed = Number(match[0]);

  return Number.isFinite(parsed)
    ? Math.max(0, parsed)
    : null;
}

function readLanguageCount(language, ...sources) {
  const lang = language === "dub" ? "dub" : "sub";
  const counts = [];

  for (const source of sources) {
    if (!source || typeof source !== "object") {
      continue;
    }

    const candidates = [
      source[`is_${lang}`],
      source[`${lang}_count`],
      source[`${lang}_episodes`],
      source[`episodes_${lang}`],
      source[lang],
      source.tvInfo?.[lang],
      source.tv_info?.[lang],
      source.language_counts?.[lang],
      source.languageCounts?.[lang]
    ];

    for (const candidate of candidates) {
      const parsed = parseNullableCount(candidate);

      if (parsed !== null) {
        counts.push(parsed);
      }
    }
  }

  if (!counts.length) {
    return null;
  }

  return Math.max(...counts);
}

function parseBooleanLike(value) {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "number") {
    return Number.isFinite(value)
      ? value > 0
      : null;
  }

  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim().toLowerCase();

  if (!normalized) {
    return null;
  }

  if (
    [
      "true",
      "yes",
      "available",
      "enabled",
      "on"
    ].includes(normalized)
  ) {
    return true;
  }

  if (
    [
      "false",
      "no",
      "unavailable",
      "disabled",
      "off",
      "none",
      "null"
    ].includes(normalized)
  ) {
    return false;
  }

  if (/^\d+$/.test(normalized)) {
    return Number(normalized) > 0;
  }

  return null;
}

function getEpisodeLanguageUrl(episode, language) {
  const lang = language === "dub" ? "dub" : "sub";
  const embedUrl = episode?.embed_url;

  const candidates = [
    embedUrl && typeof embedUrl === "object"
      ? embedUrl[lang]
      : null,

    episode?.[`${lang}_url`],
    episode?.[`embed_${lang}_url`],
    episode?.[`${lang}Url`],
    episode?.streams?.[lang]?.url,
    episode?.sources?.[lang]?.url
  ];

  for (const candidate of candidates) {
    if (
      typeof candidate === "string" &&
      candidate.trim()
    ) {
      return replaceEmbedDomain(candidate.trim());
    }
  }

  return null;
}

function getEpisodeLanguageEmbedId(episode, language) {
  const lang = language === "dub" ? "dub" : "sub";

  const candidates = [
    episode?.[`episode_${lang}_embed_id`],
    episode?.[`${lang}_embed_id`],
    episode?.[`embed_id_${lang}`],
    episode?.[`${lang}_episode_embed_id`],
    episode?.[`${lang}_episode_id`],
    episode?.streams?.[lang]?.embed_id,
    episode?.sources?.[lang]?.embed_id
  ];

  for (const candidate of candidates) {
    const normalized = normalizeId(candidate);

    if (normalized) {
      return normalized;
    }
  }

  return null;
}

function getGenericEpisodeEmbedId(episode) {
  const candidates = [
    episode?.episode_embed_id,
    episode?.embed_id,
    episode?.episodeId,
    episode?.episode_id
  ];

  for (const candidate of candidates) {
    const normalized = normalizeId(candidate);

    if (normalized) {
      return normalized;
    }
  }

  return null;
}

function readEpisodeLanguageFlag(episode, language) {
  const lang = language === "dub" ? "dub" : "sub";

  const candidates = [
    episode?.[`has_${lang}`],
    episode?.[`is_${lang}`],
    episode?.[`${lang}_available`],
    episode?.[`available_${lang}`],
    episode?.availability?.[lang],
    episode?.available_languages?.[lang],
    episode?.languages?.[lang]
  ];

  for (const candidate of candidates) {
    const parsed = parseBooleanLike(candidate);

    if (parsed !== null) {
      return parsed;
    }
  }

  const languageList = Array.isArray(episode?.languages)
    ? episode.languages
    : Array.isArray(episode?.available_languages)
      ? episode.available_languages
      : null;

  if (languageList) {
    const normalizedLanguages = languageList.map((item) => {
      return String(item || "")
        .trim()
        .toLowerCase();
    });

    return normalizedLanguages.includes(lang);
  }

  return null;
}

function resolveLanguageAvailability({
  episode,
  language,
  episodeNumber,
  languageCount,
  directUrl,
  specificEmbedId,
  genericEmbedId
}) {
  /*
   * A direct language URL or a language-specific ID is the
   * strongest confirmation that the language exists.
   */
  if (directUrl || specificEmbedId) {
    return true;
  }

  /*
   * Check fields such as has_dub, is_dub, has_sub and is_sub.
   */
  const explicitFlag = readEpisodeLanguageFlag(
    episode,
    language
  );

  if (explicitFlag !== null) {
    return explicitFlag;
  }

  /*
   * Anime APIs commonly return:
   *
   * is_sub: 12
   * is_dub: 8
   *
   * This means episodes 1-12 are subbed and episodes 1-8
   * are dubbed.
   */
  if (languageCount !== null) {
    return (
      episodeNumber > 0 &&
      episodeNumber <= languageCount
    );
  }

  /*
   * A generic embed ID can safely be treated as sub because
   * sub is the primary/default release on Anikoto.
   */
  if (language === "sub") {
    return Boolean(genericEmbedId);
  }

  /*
   * Important:
   * Never create a dub URL using only a generic embed ID.
   *
   * This fixes the problem where every anime and every
   * episode was incorrectly reported as having a dub.
   */
  return false;
}

function normalizeApiEpisode(
  episode,
  slug,
  availability = {}
) {
  const number = Number(
    episode?.number ??
      episode?.episode ??
      episode?.episode_number ??
      0
  );

  const safeNumber = Number.isFinite(number)
    ? number
    : 0;

  const genericEmbedId =
    getGenericEpisodeEmbedId(episode);

  const specificSubEmbedId =
    getEpisodeLanguageEmbedId(
      episode,
      "sub"
    );

  const specificDubEmbedId =
    getEpisodeLanguageEmbedId(
      episode,
      "dub"
    );

  const directSubUrl =
    getEpisodeLanguageUrl(
      episode,
      "sub"
    );

  const directDubUrl =
    getEpisodeLanguageUrl(
      episode,
      "dub"
    );

  const subCount =
    parseNullableCount(
      availability.subCount
    );

  const dubCount =
    parseNullableCount(
      availability.dubCount
    );

  const hasSub =
    resolveLanguageAvailability({
      episode,
      language: "sub",
      episodeNumber: safeNumber,
      languageCount: subCount,
      directUrl: directSubUrl,
      specificEmbedId: specificSubEmbedId,
      genericEmbedId
    });

  const hasDub =
    resolveLanguageAvailability({
      episode,
      language: "dub",
      episodeNumber: safeNumber,
      languageCount: dubCount,
      directUrl: directDubUrl,
      specificEmbedId: specificDubEmbedId,
      genericEmbedId
    });

  const subEmbedId = hasSub
    ? specificSubEmbedId || genericEmbedId
    : null;

  const dubEmbedId = hasDub
    ? specificDubEmbedId || genericEmbedId
    : null;

  const subUrl = hasSub
    ? directSubUrl ||
      buildEmbedUrl(
        subEmbedId,
        "sub"
      )
    : null;

  const dubUrl = hasDub
    ? directDubUrl ||
      buildEmbedUrl(
        dubEmbedId,
        "dub"
      )
    : null;

  return {
    id: episode?.id ?? null,

    title: decodeHtml(
      episode?.title ||
        `Episode ${safeNumber}`
    ),

    jp_title: decodeHtml(
      episode?.jp_title ||
        episode?.title ||
        `Episode ${safeNumber}`
    ),

    number: safeNumber,

    watch: buildWatchUrl(
      slug,
      safeNumber
    ),

    episode_embed_id:
      genericEmbedId ||
      subEmbedId ||
      dubEmbedId,

    sub_embed_id: subEmbedId,
    dub_embed_id: dubEmbedId,

    has_sub: Boolean(subUrl),
    has_dub: Boolean(dubUrl),

    embed_url: {
      sub: subUrl,
      dub: dubUrl
    },

    updated_at:
      episode?.updated_at || null
  };
}

function normalizeApiAnime(anime) {
  if (
    !anime ||
    typeof anime !== "object"
  ) {
    return null;
  }

  return {
    ...anime,
    poster: anime.poster || null
  };
}

async function fetchWatchPage(slug) {
  const url =
    `${ANIKOTO_BASE}/watch/` +
    `${encodeURIComponent(slug)}/ep-1`;

  const response = await http.get(url, {
    headers: {
      Referer: `${ANIKOTO_BASE}/`
    },

    responseType: "text"
  });

  if (
    response.status < 200 ||
    response.status >= 300
  ) {
    throw createHttpError(
      `Watch page failed with HTTP ${response.status}`,
      502,
      {
        sourceUrl: url
      }
    );
  }

  if (
    typeof response.data !== "string" ||
    !response.data.trim()
  ) {
    throw createHttpError(
      "Watch page returned empty HTML",
      502,
      {
        sourceUrl: url
      }
    );
  }

  const finalUrl =
    response.request?.res?.responseUrl ||
    url;

  return {
    url: finalUrl,
    html: response.data
  };
}

function extractSeriesIdFromWatchPage(
  html,
  pageUrl = ANIKOTO_BASE
) {
  const $ = cheerio.load(html);

  const rawId =
    $("#watch-main").attr("data-id") ||
    $("[data-id]")
      .first()
      .attr("data-id") ||
    "";

  const title =
    cleanText(
      $("h1.title")
        .first()
        .text()
    ) ||
    cleanText(
      $("meta[property='og:title']")
        .attr("content")
    ) ||
    "";

  const rawPoster =
    $("meta[property='og:image']")
      .attr("content") ||
    $(".binfo .poster img")
      .first()
      .attr("data-src") ||
    $(".binfo .poster img")
      .first()
      .attr("src") ||
    "";

  const numericId = Number(
    String(rawId).replace(/\D/g, "")
  );

  if (!numericId) {
    return null;
  }

  return {
    id: numericId,
    title,

    poster: rawPoster
      ? absoluteUrl(pageUrl, rawPoster)
      : ""
  };
}

async function fetchSeriesFromAnikotoApi(
  seriesId
) {
  const url =
    `${ANIKOTO_API_BASE}/series/` +
    `${encodeURIComponent(seriesId)}`;

  const response = await http.get(url, {
    headers: {
      Accept: "application/json",
      Referer: `${ANIKOTO_BASE}/`
    }
  });

  if (
    response.status < 200 ||
    response.status >= 300
  ) {
    throw createHttpError(
      `anikotoapi.site failed with HTTP ${response.status}`,
      502,
      {
        sourceUrl: url
      }
    );
  }

  let json = response.data;

  if (typeof json === "string") {
    try {
      json = JSON.parse(json);
    } catch {
      throw createHttpError(
        "anikotoapi.site returned invalid JSON",
        502,
        {
          sourceUrl: url
        }
      );
    }
  }

  if (
    !json ||
    json.ok !== true ||
    !json.data
  ) {
    throw createHttpError(
      "anikotoapi.site returned invalid data",
      502,
      {
        sourceUrl: url
      }
    );
  }

  return json;
}

function normalizeSeriesApiResponse(
  apiJson,
  requestedSlug
) {
  const anime = normalizeApiAnime(
    apiJson.data.anime
  );

  const slug =
    safeSlug(
      anime?.slug ||
        requestedSlug
    ) ||
    requestedSlug;

  /*
   * Read the real number of subbed and dubbed episodes.
   *
   * For example:
   * is_sub: 24
   * is_dub: 12
   */
  const subCount = readLanguageCount(
    "sub",
    anime,
    apiJson.data
  );

  const dubCount = readLanguageCount(
    "dub",
    anime,
    apiJson.data
  );

  const episodes = Array.isArray(
    apiJson.data.episodes
  )
    ? apiJson.data.episodes
        .map((episode) => {
          return normalizeApiEpisode(
            episode,
            slug,
            {
              subCount,
              dubCount
            }
          );
        })
        .sort((a, b) => {
          return a.number - b.number;
        })
    : [];

  return {
    ok: true,
    source: "anikotoapi.site",

    anikoto_domains: Array.isArray(
      apiJson.anikoto_domains
    )
      ? apiJson.anikoto_domains
      : [],

    language_availability: {
      sub_episodes: subCount,
      dub_episodes: dubCount
    },

    anime,
    episodes
  };
}

function extractTotalEpisodes($) {
  const candidates = [];

  $(".bmeta .meta div").each(
    (_, element) => {
      const text = cleanText(
        $(element).text()
      );

      if (
        /^episodes\s*:/i.test(text)
      ) {
        candidates.push(
          parseInteger(text)
        );
      }
    }
  );

  candidates.push(
    parseInteger(
      $(".ep-status.total span")
        .last()
        .text()
    ),

    parseInteger(
      $(".ep-status.total")
        .last()
        .text()
    )
  );

  $(
    "[data-number], " +
      "[data-episode], " +
      ".episode-item, " +
      ".ep-item"
  ).each((_, element) => {
    const item = $(element);

    candidates.push(
      parseInteger(
        item.attr("data-number")
      ),

      parseInteger(
        item.attr("data-episode")
      ),

      parseInteger(
        item.text()
      )
    );
  });

  return Math.max(
    0,
    ...candidates.filter(
      Number.isFinite
    )
  );
}

function fallbackFromWatchPage(
  html,
  slug,
  extracted,
  pageUrl = ANIKOTO_BASE
) {
  const $ = cheerio.load(html);

  const title =
    cleanText(
      $("h1.title")
        .first()
        .text()
    ) ||
    extracted?.title ||
    slug;

  const jpTitle =
    cleanText(
      $("h1.title")
        .first()
        .attr("data-jp")
    ) ||
    cleanText(
      $("h1.title")
        .first()
        .attr("data-jname")
    ) ||
    title;

  const rawPoster =
    $("meta[property='og:image']")
      .attr("content") ||
    extracted?.poster ||
    "";

  const poster = rawPoster
    ? absoluteUrl(pageUrl, rawPoster)
    : null;

  const total =
    extractTotalEpisodes($);

  const episodes = [];

  for (
    let number = 1;
    number <= total;
    number += 1
  ) {
    episodes.push({
      id: null,
      title: `Episode ${number}`,
      jp_title: `Episode ${number}`,
      number,

      watch: buildWatchUrl(
        slug,
        number
      ),

      episode_embed_id: null,
      sub_embed_id: null,
      dub_embed_id: null,

      has_sub: false,
      has_dub: false,

      embed_url: {
        sub: null,
        dub: null
      },

      updated_at: null
    });
  }

  return {
    ok: true,
    source: "watch-page-fallback",

    anikoto_domains: [
      new URL(ANIKOTO_BASE).hostname
    ],

    language_availability: {
      sub_episodes: null,
      dub_episodes: null
    },

    anime: {
      id: extracted?.id || null,
      title,
      alternative: title,
      native: jpTitle,
      slug,
      poster,

      episodes: total
        ? String(total)
        : null
    },

    episodes
  };
}

async function extractSeries(rawSlug) {
  const slug = safeSlug(rawSlug);

  if (!slug) {
    throw createHttpError(
      "Invalid slug",
      400
    );
  }

  const watchPage =
    await fetchWatchPage(slug);

  const extracted =
    extractSeriesIdFromWatchPage(
      watchPage.html,
      watchPage.url
    );

  if (!extracted?.id) {
    throw createHttpError(
      "Could not extract series ID from watch page",
      502,
      {
        slug,
        watch_url: watchPage.url
      }
    );
  }

  try {
    const apiJson =
      await fetchSeriesFromAnikotoApi(
        extracted.id
      );

    const normalized =
      normalizeSeriesApiResponse(
        apiJson,
        slug
      );

    return {
      slug,
      series_id: extracted.id,
      watch_url: toRelativeUrl(watchPage.url),
      ...normalized
    };
  } catch (apiError) {
    const fallback =
      fallbackFromWatchPage(
        watchPage.html,
        slug,
        extracted,
        watchPage.url
      );

    return {
      slug,
      series_id: extracted.id,
      watch_url: toRelativeUrl(watchPage.url),

      warning:
        "anikotoapi.site failed, used fallback",

      api_error: apiError.message,

      ...fallback
    };
  }
}

module.exports = {
  safeSlug,
  decodeHtml,
  normalizeId,
  replaceEmbedDomain,
  buildEmbedUrl,
  buildWatchUrl,
  parseNullableCount,
  readLanguageCount,
  parseBooleanLike,
  getEpisodeLanguageUrl,
  getEpisodeLanguageEmbedId,
  getGenericEpisodeEmbedId,
  readEpisodeLanguageFlag,
  resolveLanguageAvailability,
  normalizeApiEpisode,
  normalizeApiAnime,
  fetchWatchPage,
  extractSeriesIdFromWatchPage,
  fetchSeriesFromAnikotoApi,
  normalizeSeriesApiResponse,
  fallbackFromWatchPage,
  extractSeries
};