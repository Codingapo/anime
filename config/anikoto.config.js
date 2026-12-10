"use strict";

function removeTrailingSlash(value) {
  return String(value || "").replace(/\/+$/g, "");
}

const ANIKOTO_BASE = removeTrailingSlash(
  process.env.ANIKOTO_BASE || "https://anikototv.bz"
);

const ANIKOTO_FALLBACK_BASE = removeTrailingSlash(
  process.env.ANIKOTO_FALLBACK_BASE || "https://anikoto.cz"
);

const ANIKOTO_API_BASE = removeTrailingSlash(
  process.env.ANIKOTO_API_BASE || "https://anikotoapi.site"
);

const EMBED_BASE = removeTrailingSlash(
  process.env.EMBED_BASE || "https://supaplay.fun"
);

const WATCH_BASE = removeTrailingSlash(
  process.env.WATCH_BASE || "https://animapotv.fun"
);

const ANIKOTO_SOURCES = [
  `${ANIKOTO_BASE}/`,
  `${ANIKOTO_FALLBACK_BASE}/`
];

const DEFAULT_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36",

  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9," +
    "application/json;q=0.8,image/avif,image/webp,image/apng,*/*;q=0.7",

  "Accept-Language": "en-US,en;q=0.9",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
  "Upgrade-Insecure-Requests": "1"
};

const REQUEST_TIMEOUT = 25000;
const SERIES_REQUEST_TIMEOUT = 15000;

module.exports = {
  ANIKOTO_BASE,
  ANIKOTO_FALLBACK_BASE,
  ANIKOTO_API_BASE,
  EMBED_BASE,
  WATCH_BASE,
  ANIKOTO_SOURCES,
  DEFAULT_HEADERS,
  REQUEST_TIMEOUT,
  SERIES_REQUEST_TIMEOUT
};