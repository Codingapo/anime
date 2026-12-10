"use strict";

const {
  cleanText,
  extractPosterImage,
  getAnimeSlug,
  parseInteger
} = require("../utils/scraper.utils");

const LIST_ITEM_SELECTOR = [
  "#list-items > .item",
  "#list-items .item",
  ".ani.items > .item",
  ".ani.items .item",
  ".film_list-wrap .flw-item",
  ".flw-item",
  ".anime-item"
].join(", ");

function extractTotalPages($, currentPage = 1) {
  let totalPages = Math.max(
    1,
    parseInteger(currentPage) || 1
  );

  $(
    ".pre-pagination .pagination .page-item a, " +
      ".pre-pagination .pagination a, " +
      ".pagination .page-item a, " +
      ".pagination a, " +
      '[href*="page="], ' +
      "[data-page]"
  ).each((_, element) => {
    const item = $(element);

    const textPage = parseInteger(
      item.text()
    );

    const dataPage = parseInteger(
      item.attr("data-page")
    );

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

  return totalPages;
}

function findTitleElement(item) {
  return item
    .find(
      ".name.d-title, " +
        "a.d-title, " +
        ".info .name, " +
        ".title a, " +
        ".film-name a, " +
        ".film-name, " +
        ".name"
    )
    .first();
}

function findItemHref(
  item,
  titleElement
) {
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

function maximumNumberFromSelector(
  $,
  item,
  selector
) {
  let maximum = 0;

  item.find(selector).each((_, element) => {
    maximum = Math.max(
      maximum,
      parseInteger($(element).text())
    );
  });

  return maximum;
}

function extractEpisodeInformation(
  $,
  item
) {
  let sub = maximumNumberFromSelector(
    $,
    item,
    ".ep-status.sub span, " +
      ".ep-status.sub, " +
      ".tick-sub, " +
      ".tick-item.tick-sub"
  );

  let dub = maximumNumberFromSelector(
    $,
    item,
    ".ep-status.dub span, " +
      ".ep-status.dub, " +
      ".tick-dub, " +
      ".tick-item.tick-dub"
  );

  let eps = maximumNumberFromSelector(
    $,
    item,
    ".ep-status.total span, " +
      ".ep-status.total, " +
      ".tick-eps, " +
      ".tick-item.tick-eps"
  );

  item
    .find(
      ".ep-status, " +
        ".ep-status span, " +
        ".m-item, " +
        ".m-item span, " +
        ".tick, " +
        ".tick-item, " +
        ".badge, " +
        ".right"
    )
    .each((_, element) => {
      const statusElement = $(element);

      const text = cleanText(
        statusElement.text()
      );

      const lowerText =
        text.toLowerCase();

      const count = parseInteger(text);

      if (!count) {
        return;
      }

      const isSub =
        statusElement.hasClass("sub") ||
        statusElement.hasClass(
          "tick-sub"
        ) ||
        statusElement.closest(
          ".ep-status.sub"
        ).length > 0 ||
        lowerText.includes("sub");

      const isDub =
        statusElement.hasClass("dub") ||
        statusElement.hasClass(
          "tick-dub"
        ) ||
        statusElement.closest(
          ".ep-status.dub"
        ).length > 0 ||
        lowerText.includes("dub");

      const isTotal =
        statusElement.hasClass("total") ||
        statusElement.hasClass(
          "tick-eps"
        ) ||
        statusElement.closest(
          ".ep-status.total"
        ).length > 0 ||
        lowerText.includes("episode") ||
        lowerText.includes("eps");

      if (isSub) {
        sub = Math.max(sub, count);
      }

      if (isDub) {
        dub = Math.max(dub, count);
      }

      if (isTotal) {
        eps = Math.max(eps, count);
      }

      if (
        !isSub &&
        !isDub &&
        !isTotal &&
        /\b(tv|movie|ona|ova|special|music)\b/i.test(
          text
        )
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
  const knownTypes = [
    "TV",
    "Movie",
    "ONA",
    "OVA",
    "Special",
    "Music"
  ];

  const candidates = [];

  item
    .find(
      ".meta .right, " +
        ".right, " +
        ".fdi-item, " +
        ".dot, " +
        ".type"
    )
    .each((_, element) => {
      const value = cleanText(
        $(element).text()
      );

      if (value) {
        candidates.push(value);
      }
    });

  for (const candidate of candidates) {
    const matchedType =
      knownTypes.find((type) => {
        return new RegExp(
          `\\b${type}\\b`,
          "i"
        ).test(candidate);
      });

    if (matchedType) {
      return matchedType;
    }
  }

  return "TV";
}

function extractAnimeList(
  $,
  baseUrl
) {
  const results = [];
  const seen = new Set();

  $(LIST_ITEM_SELECTOR).each(
    (_, element) => {
      const outerItem = $(element);

      const innerCandidate =
        outerItem.find(".inner").first();

      const item =
        innerCandidate.length
          ? innerCandidate
          : outerItem;

      const titleElement =
        findTitleElement(item);

      const image =
        item.find("img").first();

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

      if (
        !title ||
        !id ||
        seen.has(id)
      ) {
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
              .attr("data-tip") ||
            outerItem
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
        extractEpisodeInformation(
          $,
          item
        );

      seen.add(id);

      results.push({
        id,
        data_id: dataId,

        poster: extractPosterImage(
          $,
          element,
          baseUrl
        ),

        title,

        jname:
          cleanText(
            titleElement.attr("data-jp")
          ) ||
          cleanText(
            titleElement.attr(
              "data-jname"
            )
          ) ||
          title,

        description,

        tvInfo: {
          showType: extractShowType(
            $,
            item
          ),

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
    }
  );

  return results;
}

module.exports = {
  LIST_ITEM_SELECTOR,
  extractTotalPages,
  extractAnimeList
};