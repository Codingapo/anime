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
  getAnimeSlug,
  normalizePage,
  normalizeSlug,
  parseInteger
} = require("../utils/scraper.utils");

const STATUS_PATHS = Object.freeze({
  upcoming: "status/not-yet-aired",
  airing: "status/currently-airing",
  finished: "status/finished-airing",
  completed: "status/finished-airing",
  "latest-updated": "latest-updated",
  "new-release": "new-release",
  "most-popular": "most-viewed",
  "most-viewed": "most-viewed",
  movie: "type/movie",
  tv: "type/tv",
  ona: "type/ona",
  ova: "type/ova",
  music: "type/music",
  special: "type/special"
});

function extractTotalPages($, currentPage) {
  let totalPages = currentPage;

  $(
    ".pre-pagination .pagination .page-item a, " +
      ".pagination .page-item a, " +
      ".pagination a, " +
      '[href*="page="], ' +
      "[data-page]"
  ).each((_, element) => {
    const item = $(element);

    const textPage = parseInteger(item.text());
    const dataPage = parseInteger(item.attr("data-page"));

    let hrefPage = 0;
    const href = item.attr("href");

    if (href) {
      try {
        const parsedUrl = new URL(
          href,
          "https://placeholder.local"
        );

        hrefPage = parseInteger(
          parsedUrl.searchParams.get("page")
        );
      } catch {
        const match = String(href).match(
          /[?&]page=(\d+)/i
        );

        hrefPage = match
          ? parseInteger(match[1])
          : 0;
      }
    }

    totalPages = Math.max(
      totalPages,
      textPage,
      dataPage,
      hrefPage
    );
  });

  return Math.max(1, totalPages);
}

function findTitleElement(item) {
  return item
    .find(
      ".name.d-title, " +
        "a.d-title, " +
        ".info .name, " +
        ".title a, " +
        ".film-name a, " +
        ".name"
    )
    .first();
}

function findItemHref(item, titleElement) {
  return (
    titleElement.attr("href") ||
    item
      .find("a.d-title[href]")
      .first()
      .attr("href") ||
    item
      .find(".ani.poster a[href]")
      .first()
      .attr("href") ||
    item
      .find(".film-poster-ahref[href]")
      .first()
      .attr("href") ||
    item
      .find("a[href]")
      .first()
      .attr("href") ||
    ""
  );
}

function extractEpisodeInformation($, item) {
  let sub = parseInteger(
    item
      .find(".ep-status.sub span")
      .last()
      .text()
  );

  let dub = parseInteger(
    item
      .find(".ep-status.dub span")
      .last()
      .text()
  );

  let eps = parseInteger(
    item
      .find(".ep-status.total span")
      .last()
      .text()
  );

  item
    .find(
      ".ep-status, " +
        ".m-item, " +
        ".tick, " +
        ".badge"
    )
    .each((_, element) => {
      const statusElement = $(element);

      const text = cleanText(
        statusElement.text()
      ).toLowerCase();

      const count = parseInteger(text);

      if (!count) {
        return;
      }

      if (
        statusElement.hasClass("sub") ||
        text.includes("sub")
      ) {
        sub = Math.max(sub, count);
        return;
      }

      if (
        statusElement.hasClass("dub") ||
        text.includes("dub")
      ) {
        dub = Math.max(dub, count);
        return;
      }

      if (
        statusElement.hasClass("total") ||
        text.includes("eps") ||
        text.includes("episode")
      ) {
        eps = Math.max(eps, count);
      }
    });

  if (!eps) {
    eps = Math.max(sub, dub);
  }

  return {
    sub: sub || null,
    dub: dub || null,
    eps: eps || null
  };
}

function extractShowType($, item) {
  const candidates = [];

  item
    .find(
      ".meta .right, " +
        ".right, " +
        ".fdi-item, " +
        ".dot"
    )
    .each((_, element) => {
      const value = cleanText(
        $(element).text()
      );

      if (value) {
        candidates.push(value);
      }
    });

  const knownTypes = [
    "TV",
    "Movie",
    "ONA",
    "OVA",
    "Special",
    "Music"
  ];

  for (const candidate of candidates) {
    const matchedType = knownTypes.find(
      (type) =>
        candidate.toLowerCase() ===
        type.toLowerCase()
    );

    if (matchedType) {
      return matchedType;
    }
  }

  const showType = candidates.find((value) => {
    const lower = value.toLowerCase();

    return (
      !/^\d+$/.test(value) &&
      !lower.includes("sub") &&
      !lower.includes("dub") &&
      !lower.includes("episode") &&
      !lower.includes("eps") &&
      !lower.includes("min")
    );
  });

  return showType || "TV";
}

function extractStatusItems($, baseUrl) {
  const results = [];
  const seen = new Set();

  $(
    "#list-items .item, " +
      ".ani.items > .item, " +
      ".ani.items .item, " +
      ".film_list-wrap .flw-item, " +
      ".flw-item, " +
      ".anime-item"
  ).each((_, element) => {
    const outerItem = $(element);

    const innerCandidate = outerItem
      .find(".inner")
      .first();

    const item = innerCandidate.length
      ? innerCandidate
      : outerItem;

    const titleElement = findTitleElement(item);
    const image = item.find("img").first();

    const title =
      cleanText(titleElement.text()) ||
      cleanText(image.attr("alt"));

    const href = findItemHref(
      item,
      titleElement
    );

    const id = getAnimeSlug(
      href,
      baseUrl
    );

    if (!title || !id || seen.has(id)) {
      return;
    }

    if (
      /^(home|genre|type|status|filter|search)$/i.test(
        id
      )
    ) {
      return;
    }

    const dataId =
      cleanText(
        item
          .find(".ani.poster.tip")
          .first()
          .attr("data-tip") ||
          outerItem
            .find(".ani.poster.tip")
            .first()
            .attr("data-tip") ||
          item
            .find("[data-tip]")
            .first()
            .attr("data-tip")
      ) || null;

    const description = cleanText(
      item
        .find(
          ".genre, " +
            ".description, " +
            ".synopsis, " +
            ".film-detail .description"
        )
        .first()
        .text()
    );

    const duration = cleanText(
      item
        .find(
          ".duration, " +
            ".fdi-duration, " +
            "[class*='duration']"
        )
        .first()
        .text()
    );

    const episodes =
      extractEpisodeInformation($, item);

    const poster = extractPosterImage(
      $,
      element,
      baseUrl
    );

    const japaneseTitle =
      cleanText(
        titleElement.attr("data-jp")
      ) ||
      cleanText(
        titleElement.attr("data-jname")
      ) ||
      title;

    seen.add(id);

    results.push({
      id,
      data_id: dataId,
      poster,
      title,
      jname: japaneseTitle,
      description,

      tvInfo: {
        showType: extractShowType($, item),
        duration,
        sub: episodes.sub,
        dub: episodes.dub,
        eps: episodes.eps
      },

      adultContent:
        outerItem.find(
          ".adult, " +
            ".is-adult, " +
            "[data-adult='true']"
        ).length > 0
    });
  });

  return results;
}

function scrapeByStatus(html, options) {
  const {
    baseUrl,
    status,
    page,
    sourceUrl,
    mappedPath
  } = options;

  const $ = cheerio.load(html);

  const data = extractStatusItems(
    $,
    baseUrl
  );

  const totalPages = extractTotalPages(
    $,
    page
  );

  return {
    success: true,
    status,
    currentPage: page,
    source: sourceUrl,
    sourcePath: mappedPath || "filter",
    searchMode: mappedPath
      ? "status"
      : "keyword",
    updatedAt: new Date().toISOString(),

    results: {
      currentPage: page,
      totalPages,
      data
    }
  };
}

function buildStatusUrl(
  baseUrl,
  status,
  page
) {
  const mappedPath =
    STATUS_PATHS[status] || "";

  const url = new URL(
    mappedPath || "filter",
    baseUrl
  );

  if (!mappedPath) {
    url.searchParams.set(
      "keyword",
      status
    );
  }

  url.searchParams.set(
    "page",
    String(page)
  );

  return {
    mappedPath,
    url: url.href
  };
}

async function fetchStatusFromSource(
  baseUrl,
  status,
  page
) {
  const {
    mappedPath,
    url: sourceUrl
  } = buildStatusUrl(
    baseUrl,
    status,
    page
  );

  console.log(
    `[STATUS SCRAPER] Requesting: ${sourceUrl}`
  );

  const response = await axios.get(
    sourceUrl,
    {
      timeout: REQUEST_TIMEOUT,
      maxRedirects: 5,

      headers: {
        ...DEFAULT_HEADERS,
        Referer: baseUrl
      },

      responseType: "text",

      validateStatus(code) {
        return code >= 200 && code < 400;
      }
    }
  );

  const finalUrl =
    response.request?.res?.responseUrl ||
    sourceUrl;

  const finalBaseUrl =
    new URL(finalUrl).origin + "/";

  console.log(
    `[STATUS SCRAPER] Final URL: ${finalUrl}`
  );

  const result = scrapeByStatus(
    response.data,
    {
      baseUrl: finalBaseUrl,
      status,
      page,
      sourceUrl: finalUrl,
      mappedPath
    }
  );

  console.log(
    `[STATUS SCRAPER] Extracted ${result.results.data.length} items`
  );

  if (
    mappedPath &&
    page === 1 &&
    result.results.data.length === 0
  ) {
    const error = new Error(
      `The source returned no items for ${status}`
    );

    error.status = 502;
    throw error;
  }

  return result;
}

async function extractByStatus(
  rawStatus,
  rawPage = 1
) {
  const status = normalizeSlug(rawStatus);
  const page = normalizePage(rawPage);

  if (!status) {
    const error = new Error(
      "A valid status or filter keyword is required"
    );

    error.status = 400;
    throw error;
  }

  const attempts = [];

  for (const baseUrl of ANIKOTO_SOURCES) {
    try {
      return await fetchStatusFromSource(
        baseUrl,
        status,
        page
      );
    } catch (error) {
      console.error(
        `[STATUS SCRAPER] Failed ${baseUrl}:`,
        error.message
      );

      attempts.push({
        source: baseUrl,

        status:
          error.response?.status ||
          error.status ||
          null,

        message: error.message
      });
    }
  }

  const error = new Error(
    `Failed to load status or filter: ${status}`
  );

  error.status = 502;
  error.attempts = attempts;

  throw error;
}

module.exports = {
  STATUS_PATHS,
  scrapeByStatus,
  extractByStatus
};