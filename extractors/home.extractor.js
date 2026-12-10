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
  absoluteUrl,
  extractBackgroundImage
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

function getEpisodeValue(item, selector) {
  const value = cleanText(item.find(selector).first().text());
  return value || null;
}

function extractMeta($, baseUrl) {
  const title = cleanText($("title").first().text());
  const description =
    $('meta[name="description"]').attr("content") ||
    $('meta[property="og:description"]').attr("content") ||
    "";
  const ogTitle = $('meta[property="og:title"]').attr("content") || "";
  const ogImage = $('meta[property="og:image"]').attr("content") || "";
  const favicon =
    $('link[rel="shortcut icon"]').attr("href") ||
    $('link[rel="icon"]').attr("href") ||
    "";

  return {
    title,
    description: cleanText(description),
    ogTitle: cleanText(ogTitle),
    ogImage: absoluteUrl(baseUrl, ogImage),
    favicon: absoluteUrl(baseUrl, favicon)
  };
}

function extractNavigationLinks($, selector, baseUrl) {
  const seen = new Set();
  const links = [];

  $(selector).each((_, element) => {
    const link = $(element);
    const name = cleanText(link.text());
    const href = link.attr("href");
    const url = relativeUrl(baseUrl, href);

    if (!name || !url || seen.has(url)) return;

    seen.add(url);
    links.push({ name, url });
  });

  return links;
}

function extractHeroSlider($, baseUrl) {
  const items = [];

  // Only real slides (ignore the swiper loop duplicates)
  $("#hotest .swiper-slide:not(.swiper-slide-duplicate)").each((_, element) => {
    const item = $(element);

    const titleEl = item.find("h2.ak-title, .ak-title").first();
    const title = cleanText(titleEl.text());
    if (!title) return;

    // Parse the detail spans (TV, date, rating, eps, …)
    const details = {};
    item.find(".ak-detail .it").each((__, el) => {
      const text = cleanText($(el).text());
      if (!text) return;

      if (/TV|Movie|ONA|OVA|Special/i.test(text)) {
        details.type = text;
      } else if (/\d+(\.\d+)?/.test(text) && !/eps?/i.test(text) && text.length < 6) {
        details.rating = text;
      } else if (/eps?/i.test(text)) {
        details.episodes = text;
      } else if (/\d{4}|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec/i.test(text)) {
        details.date = text;
      }
    });

    const watchLink = item.find(".ak-btns a, a.btn-primary").first();
    const img = item.find(".cover img").first();

    items.push({
      title,
      japaneseTitle: cleanText(titleEl.attr("data-jp")),
      spotlight: cleanText(item.find(".ak-sub").first().text()), // e.g. "#4 Spotlight"
      type: details.type || null,
      rating: details.rating || null,
      episodes: details.episodes || null,
      date: details.date || null,
      synopsis: cleanText(item.find(".ak-desc").first().text()),
      url: relativeUrl(baseUrl, watchLink.attr("href")),
      image: absoluteUrl(
        baseUrl,
        img.attr("src") || img.attr("data-src") || img.attr("data-lazy-src")
      )
    });
  });

  return items;
}

function extractAnimeGrid($, selector, baseUrl) {
  const items = [];

  $(`${selector} .ani.items > .item`).each((_, element) => {
    const item = $(element);
    const posterBox = item.find(".ani.poster").first();
    const mainLink = item.find("a[href]").first();
    const nameLink = item.find(".info .name").first();
    const image = item.find("img").first();
    const title = cleanText(nameLink.text()) || cleanText(image.attr("alt"));

    if (!title) return;

    items.push({
      id: cleanText(posterBox.attr("data-tip")),
      title,
      japaneseTitle: cleanText(nameLink.attr("data-jp")),
      url: relativeUrl(baseUrl, mainLink.attr("href")),
      poster: absoluteUrl(
        baseUrl,
        image.attr("data-src") || image.attr("data-lazy-src") || image.attr("src")
      ),
      type: cleanText(item.find(".meta .right").first().text()),
      episodes: {
        sub: getEpisodeValue(item, ".ep-status.sub span"),
        dub: getEpisodeValue(item, ".ep-status.dub span"),
        total: getEpisodeValue(item, ".ep-status.total span")
      }
    });
  });

  return items;
}

function extractTopTable($, tableName, baseUrl) {
  const items = [];

  $(`.top-table[data-name="${tableName}"] .scaff.items > a.item`).each(
    (_, element) => {
      const item = $(element);
      const nameElement = item.find(".name").first();
      const title = cleanText(nameElement.text());

      if (!title) return;

      const meta = [];
      item.find(".meta .dot").each((__, metaElement) => {
        const value = cleanText($(metaElement).text());
        if (value) meta.push(value);
      });

      const image = item.find("img").first();

      items.push({
        id: cleanText(item.find(".poster").first().attr("data-tip")),
        title,
        japaneseTitle: cleanText(nameElement.attr("data-jp")),
        url: relativeUrl(baseUrl, item.attr("href")),
        poster: absoluteUrl(
          baseUrl,
          image.attr("data-src") || image.attr("data-lazy-src") || image.attr("src")
        ),
        episodes: {
          sub: getEpisodeValue(item, ".ep-status.sub span"),
          dub: getEpisodeValue(item, ".ep-status.dub span")
        },
        meta
      });
    }
  );

  return items;
}

function scrapeHome(html, baseUrl) {
  const $ = cheerio.load(html);

  return {
    success: true,
    source: baseUrl, // change to "/home" if you want the domain gone here too
    updatedAt: new Date().toISOString(),
    meta: extractMeta($, baseUrl),
    navigation: {
      genres: extractNavigationLinks(
        $,
        '#menu a[href^="/genre/"], a[href*="/genre/"]',
        baseUrl
      ),
      types: extractNavigationLinks(
        $,
        '#menu a[href^="/type/"], a[href*="/type/"]',
        baseUrl
      )
    },
    sections: {
      hotest: extractHeroSlider($, baseUrl),
      latestEpisode: extractAnimeGrid($, "#recent-update", baseUrl),
      upcomingAnime: extractAnimeGrid($, "#upcoming-anime", baseUrl),
      newRelease: extractTopTable($, "new-release", baseUrl),
      newlyAdded: extractTopTable($, "new-added", baseUrl),
      justCompleted: extractTopTable($, "completed", baseUrl)
    }
  };
}

async function fetchHomeFromSource(baseUrl) {
  const homeUrl = new URL("home", baseUrl).href;
  const response = await axios.get(homeUrl, {
    timeout: REQUEST_TIMEOUT,
    maxRedirects: 5,
    headers: {
      ...DEFAULT_HEADERS,
      Referer: baseUrl
    },
    responseType: "text",
    validateStatus: (status) => status >= 200 && status < 400
  });

  const finalUrl = response.request?.res?.responseUrl || homeUrl;
  return scrapeHome(response.data, finalUrl);
}

async function fetchAnikotoHome() {
  const attempts = [];

  for (const baseUrl of ANIKOTO_SOURCES) {
    try {
      return await fetchHomeFromSource(baseUrl);
    } catch (error) {
      attempts.push({
        source: baseUrl,
        status: error.response?.status || null,
        message: error.message
      });
    }
  }

  const error = new Error("All homepage sources failed");
  error.attempts = attempts;
  throw error;
}

module.exports = {
  scrapeHome,
  fetchAnikotoHome
};