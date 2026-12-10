"use strict";

const axios = require("axios");
const cheerio = require("cheerio");

const {
  ANIKOTO_SOURCES,
  DEFAULT_HEADERS,
  REQUEST_TIMEOUT
} = require("../config/anikoto.config");

const {
  cleanText,
  extractPosterImage,
  parseInteger,
  normalizeSlug,
  getAnimeSlug,
  normalizePage
} = require("../utils/scraper.utils");

// Returns only path + query + hash, e.g. "/watch/some-anime"
function relativeUrl(baseUrl, href) {
  if (!href) return null;

  try {
    const parsed = new URL(href, baseUrl);
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

function extractTotalPages($, currentPage) {
  let totalPages = currentPage;

  $(
    ".pagination a, .pagination .page-link, .pre-pagination a, " +
      '[href*="page="], [data-page]'
  ).each((_, element) => {
    const item = $(element);
    const textPage = parseInteger(item.text());
    const dataPage = parseInteger(item.attr("data-page"));
    let hrefPage = 0;

    const href = item.attr("href");
    if (href) {
      try {
        hrefPage = normalizePage(new URL(href, "https://placeholder.local").searchParams.get("page"));
      } catch {
        const match = href.match(/[?&]page=(\d+)/i);
        hrefPage = match ? normalizePage(match[1]) : 0;
      }
    }

    totalPages = Math.max(totalPages, textPage, dataPage, hrefPage);
  });

  return Math.max(1, totalPages);
}

function extractFallbackEpisodeCounts($, item) {
  let sub = 0;
  let dub = 0;
  let eps = 0;

  item.find(".m-item, .tick, .film-poster-ahref + div span").each((_, element) => {
    const statusItem = $(element);
    const text = cleanText(statusItem.text()).toLowerCase();
    const count = parseInteger(text);

    if (!count) return;

    if (text.includes("sub")) sub = Math.max(sub, count);
    if (text.includes("dub")) dub = Math.max(dub, count);
    if (text.includes("eps") || text.includes("episode")) eps = Math.max(eps, count);
  });

  return { sub, dub, eps };
}

function extractCategoryItems($, baseUrl) {
  const results = [];
  const seen = new Set();

  $(
    ".ani.items > .item, " +
      ".ani.items .item, " +
      ".film_list-wrap .flw-item, " +
      ".flw-item, " +
      ".anime-item"
  ).each((_, element) => {
    const item = $(element);
    const nameElement = item
      .find(".info .name, a.d-title, .title a, .film-name a, .name")
      .first();

    const title =
      cleanText(nameElement.text()) ||
      cleanText(item.find("img").first().attr("alt"));

    const href =
      item.find("a.d-title[href]").first().attr("href") ||
      item.find(".ani.poster a[href]").first().attr("href") ||
      item.find(".film-poster-ahref[href]").first().attr("href") ||
      nameElement.attr("href") ||
      item.find("a[href]").first().attr("href") ||
      "";

    const id = getAnimeSlug(href, baseUrl);

    if (!title || !id || seen.has(id)) return;
    if (/^(genre|type|home|search)$/i.test(id)) return;

    let sub = parseInteger(item.find(".ep-status.sub span").last().text());
    let dub = parseInteger(item.find(".ep-status.dub span").last().text());
    let eps = parseInteger(item.find(".ep-status.total span").last().text());

    if (!sub && !dub && !eps) {
      const fallback = extractFallbackEpisodeCounts($, item);
      sub = fallback.sub;
      dub = fallback.dub;
      eps = fallback.eps;
    }

    const showType =
      cleanText(item.find(".meta .right").first().text()) ||
      cleanText(item.find(".fdi-item").first().text()) ||
      cleanText(item.find(".dot").last().text()) ||
      "TV";

    seen.add(id);
    results.push({
      id,
      data_id:
        cleanText(item.find("[data-tip]").first().attr("data-tip")) || null,
      poster: extractPosterImage($, element, baseUrl),
      title,
      jname:
        cleanText(nameElement.attr("data-jp")) ||
        cleanText(nameElement.attr("data-jname")) ||
        title,
      url: relativeUrl(baseUrl, href),
      description: cleanText(
        item.find(".description, .synopsis, .film-detail .description").first().text()
      ),
      tvInfo: {
        showType,
        duration: cleanText(
          item.find(".duration, .fdi-duration, [class*='duration']").first().text()
        ),
        sub,
        dub,
        eps
      },
      adultContent: false
    });
  });

  return results;
}

function scrapeGenre(html, options) {
  const { baseUrl, genre, page, sourceUrl } = options;
  const $ = cheerio.load(html);
  const data = extractCategoryItems($, baseUrl);
  const totalPages = extractTotalPages($, page);

  return {
    success: true,
    genre,
    currentPage: page,
    source: sourceUrl, // change to a relative path if you want the domain gone here too
    updatedAt: new Date().toISOString(),
    results: {
      currentPage: page,
      totalPages,
      data
    }
  };
}

async function fetchGenreFromSource(baseUrl, genre, page) {
  const sourceUrl = new URL(`genre/${encodeURIComponent(genre)}?page=${page}`, baseUrl).href;

  const response = await axios.get(sourceUrl, {
    timeout: REQUEST_TIMEOUT,
    maxRedirects: 5,
    headers: {
      ...DEFAULT_HEADERS,
      Referer: baseUrl
    },
    responseType: "text",
    validateStatus: (status) => status >= 200 && status < 400
  });

  const finalUrl = response.request?.res?.responseUrl || sourceUrl;
  const finalBaseUrl = new URL(finalUrl).origin + "/";

  const result = scrapeGenre(response.data, {
    baseUrl: finalBaseUrl,
    genre,
    page,
    sourceUrl: finalUrl
  });

  if (!result.results.data.length) {
    const error = new Error("The source returned no genre items");
    error.status = 502;
    throw error;
  }

  return result;
}

async function extractGenre(rawGenre, rawPage = 1) {
  const genre = normalizeSlug(rawGenre);
  const page = normalizePage(rawPage);

  if (!genre) {
    const error = new Error("A valid genre slug is required");
    error.status = 400;
    throw error;
  }

  const attempts = [];

  for (const baseUrl of ANIKOTO_SOURCES) {
    try {
      return await fetchGenreFromSource(baseUrl, genre, page);
    } catch (error) {
      attempts.push({
        source: baseUrl,
        status: error.response?.status || error.status || null,
        message: error.message
      });
    }
  }

  const error = new Error(`Failed to load genre: ${genre}`);
  error.status = 502;
  error.attempts = attempts;
  throw error;
}

module.exports = {
  scrapeGenre,
  extractGenre
};