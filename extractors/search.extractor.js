"use strict";

const axios = require("axios");
const cheerio = require("cheerio");

const {
  ANIKOTO_SOURCES,
  DEFAULT_HEADERS,
  REQUEST_TIMEOUT
} = require("../config/anikoto.config");

const {
  normalizePage
} = require("../utils/scraper.utils");

const {
  extractAnimeList,
  extractTotalPages
} = require("./anime-list.extractor");

/*
|--------------------------------------------------------------------------
| Search start-source state
|--------------------------------------------------------------------------
|
| 0 = Anikoto starts
| 1 = Movie SupaPlay starts
|
| This is intentionally kept in memory so consecutive searches
| alternate which source appears first.
|
*/

let lastStartingSource =
  Math.random() < 0.5 ? 1 : 0;


/*
|--------------------------------------------------------------------------
| Normalize search keyword
|--------------------------------------------------------------------------
*/

function normalizeSearchKeyword(value) {
  let keyword = String(value || "");

  try {
    keyword =
      decodeURIComponent(keyword);
  } catch {
    // Keep original value if decoding fails.
  }

  return keyword
    .replace(/\+/g, " ")
    .replace(
      /[\u0000-\u001F\u007F]/g,
      " "
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}


/*
|--------------------------------------------------------------------------
| Build search URL
|--------------------------------------------------------------------------
*/

function buildSearchUrl(
  baseUrl,
  keyword,
  page
) {
  const url = new URL(
    "filter",
    baseUrl
  );

  url.searchParams.set(
    "keyword",
    keyword
  );

  url.searchParams.set(
    "page",
    String(page)
  );

  return url.href;
}


/*
|--------------------------------------------------------------------------
| Scrape Anikoto search
|--------------------------------------------------------------------------
*/

function scrapeSearch(
  html,
  options
) {
  const {
    baseUrl,
    keyword,
    page,
    sourceUrl
  } = options;

  const $ = cheerio.load(html);

  const data = extractAnimeList(
    $,
    baseUrl
  );

  const totalPages =
    extractTotalPages($, page);

  return {
    success: true,
    keyword,
    query: keyword,
    currentPage: page,
    source: sourceUrl,
    updatedAt:
      new Date().toISOString(),

    results: {
      currentPage: page,
      totalPages,
      data
    }
  };
}


/*
|--------------------------------------------------------------------------
| Movie SupaPlay search
|--------------------------------------------------------------------------
*/

async function fetchSearchFromMovieSupaPlay(
  keyword,
  page
) {
  const sourceUrl =
    "https://movie.supaplay.fun/search";

  console.log(
    `[SEARCH MOVIE] Requesting: ${sourceUrl}`
  );

  const response = await axios.post(
    sourceUrl,
    {
      keyword,
      page,
      perPage: 24,
      subjectType: 0
    },
    {
      timeout: REQUEST_TIMEOUT,

      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0"
      },

      validateStatus(code) {
        return (
          code >= 200 &&
          code < 400
        );
      }
    }
  );

  const raw = response.data;

  if (
    !raw ||
    raw.code !== 0 ||
    !raw.data ||
    !Array.isArray(raw.data.items)
  ) {
    throw new Error(
      "Invalid Movie SupaPlay search response"
    );
  }

  const pager =
    raw.data.pager || {};

  const currentPage =
    Number(
      pager.page ?? page
    );

  const perPage =
    Number(
      pager.perPage ?? 24
    );

  const totalCount =
    Number(
      pager.totalCount ??
      raw.data.items.length
    );

  const totalPages =
    perPage > 0
      ? Math.ceil(
          totalCount / perPage
        )
      : 1;

  const data =
    raw.data.items.map((item) => {

      const subjectType =
        Number(
          item.subjectType
        );

      /*
       * Movie SupaPlay:
       *
       * subjectType 2 = TV/series
       * otherwise = Movie
       */

      const showType =
        subjectType === 2
          ? "TV"
          : "Movie";

      let episodes = 1;

      if (showType === "TV") {
        episodes = Number(
          item.episodes ??
          item.episodeCount ??
          item.eps ??
          0
        );

        if (
          !Number.isFinite(episodes) ||
          episodes < 0
        ) {
          episodes = 0;
        }
      }

      return {
        /*
         * detailPath becomes ID
         */

        id: String(
          item.detailPath ??
          ""
        ),

        /*
         * subjectId becomes data_id
         */

        data_id: String(
          item.subjectId ??
          ""
        ),

        /*
         * cover.url becomes poster
         */

        poster:
          item.cover?.url ??
          "",

        title:
          item.title ??
          "",

        jname:
          item.title ??
          "",

        description:
          item.genre ??
          item.description ??
          "",

        tvInfo: {
          showType,

          duration:
            item.duration ??
            "",

          sub: null,

          dub: null,

          eps: episodes
        },

        adultContent:
          Boolean(
            item.webHighRisk
          )
      };
    });

  console.log(
    `[SEARCH MOVIE] Extracted ` +
    `${data.length} items for "${keyword}"`
  );

  return {
    success: true,

    keyword,

    query: keyword,

    currentPage,

    source: sourceUrl,

    updatedAt:
      new Date().toISOString(),

    results: {
      currentPage,

      totalPages,

      data
    }
  };
}


/*
|--------------------------------------------------------------------------
| Fetch search from Anikoto source
|--------------------------------------------------------------------------
*/

async function fetchSearchFromSource(
  baseUrl,
  keyword,
  page
) {
  const sourceUrl =
    buildSearchUrl(
      baseUrl,
      keyword,
      page
    );

  console.log(
    `[SEARCH SCRAPER] Requesting: ${sourceUrl}`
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
        return (
          code >= 200 &&
          code < 400
        );
      }
    }
  );

  const finalUrl =
    response.request?.res?.responseUrl ||
    sourceUrl;

  const finalBaseUrl =
    new URL(finalUrl).origin + "/";

  console.log(
    `[SEARCH SCRAPER] Final URL: ${finalUrl}`
  );

  const result =
    scrapeSearch(
      response.data,
      {
        baseUrl: finalBaseUrl,
        keyword,
        page,
        sourceUrl: finalUrl
      }
    );

  console.log(
    `[SEARCH SCRAPER] Extracted ` +
    `${result.results.data.length} ` +
    `items for "${keyword}"`
  );

  return result;
}


/*
|--------------------------------------------------------------------------
| Shuffle array
|--------------------------------------------------------------------------
|
| Creates a new shuffled array without modifying
| the original result arrays.
|
*/

function shuffleArray(array) {
  const result = [...array];

  for (
    let i = result.length - 1;
    i > 0;
    i--
  ) {
    const j =
      Math.floor(
        Math.random() * (i + 1)
      );

    [
      result[i],
      result[j]
    ] = [
      result[j],
      result[i]
    ];
  }

  return result;
}


/*
|--------------------------------------------------------------------------
| Mix results
|--------------------------------------------------------------------------
|
| The starting source alternates between searches.
|
| Example:
|
| Search 1:
| Anikoto
| Movie
| Anikoto
| Movie
|
| Search 2:
| Movie
| Anikoto
| Movie
| Anikoto
|
| Each source is also shuffled before mixing.
|
*/

function mixResults(
  anikotoData,
  movieData
) {
  const anikoto =
    shuffleArray(
      anikotoData
    );

  const movie =
    shuffleArray(
      movieData
    );

  const mixed = [];

  let anikotoIndex = 0;
  let movieIndex = 0;

  /*
   * Alternate the starting source.
   */

  const startingSource =
    lastStartingSource === 0
      ? 1
      : 0;

  /*
   * Save this search's starting
   * source so the next search
   * starts with the opposite one.
   */

  lastStartingSource =
    startingSource;

  let currentSource =
    startingSource;

  while (
    anikotoIndex < anikoto.length ||
    movieIndex < movie.length
  ) {

    /*
     * Anikoto
     */

    if (currentSource === 0) {

      if (
        anikotoIndex <
        anikoto.length
      ) {
        mixed.push(
          anikoto[
            anikotoIndex++
          ]
        );

        currentSource = 1;
        continue;
      }

      /*
       * Anikoto exhausted.
       * Add remaining Movie results.
       */

      while (
        movieIndex <
        movie.length
      ) {
        mixed.push(
          movie[
            movieIndex++
          ]
        );
      }

      break;
    }


    /*
     * Movie SupaPlay
     */

    if (currentSource === 1) {

      if (
        movieIndex <
        movie.length
      ) {
        mixed.push(
          movie[
            movieIndex++
          ]
        );

        currentSource = 0;
        continue;
      }

      /*
       * Movie results exhausted.
       * Add remaining Anikoto results.
       */

      while (
        anikotoIndex <
        anikoto.length
      ) {
        mixed.push(
          anikoto[
            anikotoIndex++
          ]
        );
      }

      break;
    }
  }

  return mixed;
}


/*
|--------------------------------------------------------------------------
| Main search
|--------------------------------------------------------------------------
*/

async function searchAnime(
  rawKeyword,
  rawPage = 1
) {
  const keyword =
    normalizeSearchKeyword(
      rawKeyword
    );

  const page =
    normalizePage(
      rawPage
    );


  /*
   |--------------------------------------------------------------------------
   | VALIDATE
   |--------------------------------------------------------------------------
   */

  if (!keyword) {
    const error =
      new Error(
        "Search keyword is required"
      );

    error.status = 400;

    throw error;
  }

  if (keyword.length < 2) {
    const error =
      new Error(
        "Search keyword must contain " +
        "at least 2 characters"
      );

    error.status = 400;

    throw error;
  }


  /*
   |--------------------------------------------------------------------------
   | SEARCH BOTH SOURCES
   |--------------------------------------------------------------------------
   */

  const results =
    await Promise.allSettled([

      /*
       * EXISTING ANIKOTO SEARCH
       *
       * DO NOT CHANGE THIS.
       */

      (async () => {

        const attempts = [];

        for (
          const baseUrl
          of ANIKOTO_SOURCES
        ) {

          try {

            return await fetchSearchFromSource(
              baseUrl,
              keyword,
              page
            );

          } catch (error) {

            console.error(
              `[SEARCH SCRAPER] Failed ` +
              `${baseUrl}: ${error.message}`
            );

            attempts.push({
              source: baseUrl,

              status:
                error.response?.status ||
                error.status ||
                null,

              message:
                error.message
            });
          }
        }

        const error =
          new Error(
            `Failed to search for: ${keyword}`
          );

        error.status = 502;

        error.attempts =
          attempts;

        throw error;
      })(),


      /*
       * MOVIE SUPAPLAY SEARCH
       */

      fetchSearchFromMovieSupaPlay(
        keyword,
        page
      )

    ]);


  /*
   |--------------------------------------------------------------------------
   | COLLECT RESULTS
   |--------------------------------------------------------------------------
   */

  let anikotoResult =
    null;

  let movieResult =
    null;


  if (
    results[0].status ===
    "fulfilled"
  ) {

    anikotoResult =
      results[0].value;

  } else {

    console.error(
      "[SEARCH] Anikoto search failed:",
      results[0].reason?.message
    );
  }


  if (
    results[1].status ===
    "fulfilled"
  ) {

    movieResult =
      results[1].value;

  } else {

    console.error(
      "[SEARCH] Movie SupaPlay search failed:",
      results[1].reason?.message
    );
  }


  /*
   |--------------------------------------------------------------------------
   | IF BOTH SOURCES FAILED
   |--------------------------------------------------------------------------
   */

  if (
    !anikotoResult &&
    !movieResult
  ) {

    const error =
      new Error(
        `Failed to search for: ${keyword}`
      );

    error.status = 502;

    throw error;
  }


  /*
   |--------------------------------------------------------------------------
   | SOURCE DATA
   |--------------------------------------------------------------------------
   */

  const anikotoData =
    anikotoResult
      ?.results
      ?.data || [];

  const movieData =
    movieResult
      ?.results
      ?.data || [];


  /*
   |--------------------------------------------------------------------------
   | RANDOM MIX
   |--------------------------------------------------------------------------
   |
   | This prevents Anikoto from always
   | appearing first.
   |
   */

  const data =
    mixResults(
      anikotoData,
      movieData
    );


  /*
   |--------------------------------------------------------------------------
   | COMBINED PAGINATION
   |--------------------------------------------------------------------------
   */

  const anikotoTotalPages =
    Number(
      anikotoResult
        ?.results
        ?.totalPages ||
      1
    );

  const movieTotalPages =
    Number(
      movieResult
        ?.results
        ?.totalPages ||
      1
    );

  const totalPages =
    Math.max(
      anikotoTotalPages,
      movieTotalPages
    );


  /*
   |--------------------------------------------------------------------------
   | FINAL RESPONSE
   |--------------------------------------------------------------------------
   */

  return {
    success: true,

    keyword,

    query: keyword,

    currentPage: page,

    source:
      "anikoto + movie.supaplay.fun",

    updatedAt:
      new Date().toISOString(),

    results: {
      currentPage: page,

      totalPages,

      data
    }
  };
}


/*
|--------------------------------------------------------------------------
| EXPORTS
|--------------------------------------------------------------------------
*/

module.exports = {
  normalizeSearchKeyword,
  buildSearchUrl,
  scrapeSearch,
  searchAnime
};