"use strict";

function cleanText(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .replace(/&#039;|&#x27;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, "&")
    .replace(/&nbsp;/gi, " ")
    .trim();
}

function absoluteUrl(baseUrl, value) {
  if (!value) return "";

  try {
    return new URL(String(value).trim(), baseUrl).href;
  } catch {
    return String(value).trim();
  }
}

function extractBackgroundImage(styleValue, baseUrl) {
  if (!styleValue) return "";

  const match = String(styleValue).match(/url\(\s*['"]?(.*?)['"]?\s*\)/i);
  return match && match[1] ? absoluteUrl(baseUrl, match[1]) : "";
}

function firstSrcFromSrcset(srcset) {
  if (!srcset) return "";

  return String(srcset)
    .split(",")
    .map((part) => part.trim().split(/\s+/)[0])
    .find(Boolean) || "";
}

function extractPosterImage($, element, baseUrl) {
  const item = $(element);
  const image = item.find("img").first();

  const rawImage =
    image.attr("data-src") ||
    image.attr("data-lazy-src") ||
    image.attr("data-original") ||
    image.attr("data-url") ||
    firstSrcFromSrcset(image.attr("data-srcset")) ||
    firstSrcFromSrcset(image.attr("srcset")) ||
    image.attr("src") ||
    "";

  if (rawImage && !/^data:image\/(?:gif|svg\+xml)/i.test(rawImage)) {
    return absoluteUrl(baseUrl, rawImage);
  }

  const styledElement = item
    .find('[style*="background-image"], [style*="background:"]')
    .first();

  return extractBackgroundImage(styledElement.attr("style"), baseUrl);
}

function parseInteger(value) {
  const match = cleanText(value).match(/\d+/);
  return match ? Number.parseInt(match[0], 10) : 0;
}

function parseEpisodeValue(item, selector) {
  const values = [];

  item.find(selector).each((_, element) => {
    const value = parseInteger(item.constructor(element).text());
    if (Number.isFinite(value)) values.push(value);
  });

  return values.length ? Math.max(...values) : 0;
}

function normalizeSlug(value) {
  let decoded = "";

  try {
    decoded = decodeURIComponent(String(value || ""));
  } catch {
    decoded = String(value || "");
  }

  return decoded
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

function getAnimeSlug(href, baseUrl) {
  if (!href) return "";

  try {
    const url = new URL(href, baseUrl);
    const ignoredSegments = new Set([
      "anime",
      "details",
      "watch",
      "series"
    ]);

    const segments = url.pathname
      .split("/")
      .map((segment) => segment.trim())
      .filter(Boolean)
      .filter((segment) => !ignoredSegments.has(segment.toLowerCase()));

    while (segments.length && /^ep-\d+$/i.test(segments[segments.length - 1])) {
      segments.pop();
    }

    return cleanText(segments[segments.length - 1] || "");
  } catch {
    return String(href)
      .split("?")[0]
      .replace(/^https?:\/\/[^/]+/i, "")
      .replace(/^\/+|\/+$/g, "")
      .replace(/\/ep-\d+$/i, "")
      .split("/")
      .pop() || "";
  }
}

function normalizePage(value) {
  const page = Number.parseInt(String(value || "1"), 10);
  return Number.isFinite(page) && page > 0 ? Math.min(page, 10000) : 1;
}

module.exports = {
  cleanText,
  absoluteUrl,
  extractBackgroundImage,
  extractPosterImage,
  parseInteger,
  parseEpisodeValue,
  normalizeSlug,
  getAnimeSlug,
  normalizePage
};
