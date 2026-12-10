"use strict";

require("dotenv").config();

const { Pool } = require("pg");

// ============================================================
// DATABASE
// ============================================================

if (!process.env.DATABASE_URL) {
    console.error("Missing DATABASE_URL in .env");
    process.exit(1);
}

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,

    // Keep connections low so we don't put unnecessary load
    // on the database.
    max: 2,

    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
});

// ============================================================
// API
// ============================================================

const API_BASE =
    "https://movie.supaplay.fun/get-tv-series";

const PER_PAGE = 50;
const CHANNEL_ID = 1;
const GENRE = "Animation";
const COUNTRY = "All";
const YEAR = "All";
const CLASSIFY = "All";

// ============================================================
// RATE LIMITING
// ============================================================

// Wait 5 seconds between successful pages.
//
// 50 records/page + 5 seconds means we aren't hammering
// the API with requests.
const PAGE_DELAY_MS = 5000;

// Retry delay after a failed request.
const RETRY_DELAY_MS = 10000;

// Number of attempts for a failed page.
const MAX_RETRIES = 3;

// If a page still fails after all retries, continue to the
// next page rather than stopping the entire importer.
const SKIP_FAILED_PAGE = true;

// ============================================================
// HELPERS
// ============================================================

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Convert API duration in seconds to something like:
 *
 * 3900 -> "65m"
 * 5400 -> "90m"
 */
function formatDuration(seconds) {
    if (
        seconds === null ||
        seconds === undefined ||
        seconds === ""
    ) {
        return null;
    }

    const value = Number(seconds);

    if (!Number.isFinite(value) || value <= 0) {
        return null;
    }

    const minutes = Math.round(value / 60);

    return `${minutes}m`;
}

/**
 * Extract year from:
 *
 * 1982-08-17 -> 1982
 */
function extractYear(date) {
    if (!date) {
        return null;
    }

    const match = String(date).match(/^(\d{4})/);

    if (!match) {
        return null;
    }

    return Number(match[1]);
}

/**
 * Convert:
 *
 * Animation,Adventure,Family
 *
 * into:
 *
 * Animation, Adventure, Family
 */
function cleanGenre(genre) {
    if (!genre) {
        return null;
    }

    return String(genre)
        .split(",")
        .map(x => x.trim())
        .filter(Boolean)
        .join(", ");
}

/**
 * Make sure URLs are clean.
 */
function cleanUrl(url) {
    if (!url) {
        return null;
    }

    const value = String(url).trim();

    if (!value) {
        return null;
    }

    return value;
}

// ============================================================
// API REQUEST
// ============================================================

async function fetchPage(page) {

    const url = new URL(API_BASE);

    url.searchParams.set("page", String(page));
    url.searchParams.set("perPage", String(PER_PAGE));
    url.searchParams.set("channelId", String(CHANNEL_ID));
    url.searchParams.set("genre", GENRE);
    url.searchParams.set("country", COUNTRY);
    url.searchParams.set("year", YEAR);
    url.searchParams.set("classify", CLASSIFY);

    console.log("");
    console.log("=================================================");
    console.log(`Fetching page ${page}`);
    console.log(url.toString());
    console.log("=================================================");

    const response = await fetch(url, {
        method: "GET",

        headers: {
            "Accept": "application/json",
            "User-Agent": "Animapo-Anime-Importer/1.0",
        },

        signal: AbortSignal.timeout(30000),
    });

    if (!response.ok) {
        throw new Error(
            `HTTP ${response.status} ${response.statusText}`
        );
    }

    const json = await response.json();

    if (!json || json.code !== 0) {
        throw new Error(
            `API returned an error: ${JSON.stringify(json)}`
        );
    }

    if (!json.data) {
        throw new Error("API response has no data object");
    }

    return json;
}

// ============================================================
// CONVERT API ITEM
// ============================================================

function convertAnime(item) {

    /*
     * VERY IMPORTANT:
     *
     * Do NOT use:
     *
     * Number(item.subjectId)
     *
     * because IDs such as:
     *
     * 7579709886142235472
     *
     * are larger than JavaScript's safe integer range.
     *
     * Keep subjectId as a string.
     *
     * PostgreSQL will convert the parameter into BIGINT.
     */

    const id = String(item.subjectId);

    const title =
        item.title
            ? String(item.title).trim()
            : null;

    const releaseDate =
        item.releaseDate
            ? String(item.releaseDate).trim()
            : null;

    const year = extractYear(releaseDate);

    const duration =
        formatDuration(item.duration);

    const score =
        item.imdbRatingValue !== undefined &&
        item.imdbRatingValue !== null &&
        item.imdbRatingValue !== ""
            ? Number(item.imdbRatingValue)
            : null;

    const genre =
        cleanGenre(item.genre);

    const poster =
        cleanUrl(item.cover?.url);

    const slug =
        item.detailPath
            ? String(item.detailPath).trim()
            : null;

    /*
     * subtitles is sometimes a string.
     *
     * Example:
     *
     * "English"
     *
     * or:
     *
     * ""
     */
    const hasSub =
        typeof item.subtitles === "string"
            ? item.subtitles.trim().length > 0
            : Boolean(item.subtitles);

    /*
     * dubs is an array in your example.
     */
    const hasDub =
        Array.isArray(item.dubs) &&
        item.dubs.length > 0;

    /*
     * This endpoint is get-tv-series, so use TV.
     */
    const type = "TV";

    /*
     * We don't have a reliable status field in this API
     * response, so don't invent one.
     */
    const status = null;

    /*
     * subjectType is retained only if you later want it.
     * Your current anime table doesn't have a column for it.
     */

    return {
        id,
        slug,
        title,

        alternative: null,
        native_title: null,

        titles: title,

        description:
            item.description
                ? String(item.description)
                : null,

        poster,

        background_image: null,

        season: null,

        year,

        aired: releaseDate,

        duration,

        status,

        score:
            Number.isFinite(score)
                ? score
                : null,

        rating: null,

        /*
         * The API does not provide MAL ID.
         */
        mal_id: null,

        /*
         * Your API subjectId is already being used
         * as the primary anime.id.
         *
         * Therefore we don't duplicate it in ani_id.
         */
        ani_id: null,

        /*
         * This endpoint does not tell us episode count.
         */
        total_episodes: null,

        is_sub: hasSub ? 1 : 0,

        is_dub: hasDub ? 1 : 0,

        source: "moviebox",

        type,

        genre,

        studio: null,
    };
}

// ============================================================
// DATABASE UPSERT
// ============================================================

async function saveAnime(anime) {

    const query = `
        INSERT INTO public.anime (
            id,
            slug,
            title,
            alternative,
            native_title,
            titles,
            description,
            poster,
            background_image,
            season,
            year,
            aired,
            duration,
            status,
            score,
            rating,
            mal_id,
            ani_id,
            total_episodes,
            updated_at,
            created_at,
            is_sub,
            is_dub,
            source,
            type,
            genre,
            studio
        )
        VALUES (
            $1,
            $2,
            $3,
            $4,
            $5,
            $6,
            $7,
            $8,
            $9,
            $10,
            $11,
            $12,
            $13,
            $14,
            $15,
            $16,
            $17,
            $18,
            $19,
            NOW(),
            NOW(),
            $20,
            $21,
            $22,
            $23,
            $24,
            $25
        )

        ON CONFLICT (id)
        DO UPDATE SET

            slug = COALESCE(EXCLUDED.slug, public.anime.slug),

            title = COALESCE(
                EXCLUDED.title,
                public.anime.title
            ),

            titles = COALESCE(
                EXCLUDED.titles,
                public.anime.titles
            ),

            description = COALESCE(
                EXCLUDED.description,
                public.anime.description
            ),

            poster = COALESCE(
                EXCLUDED.poster,
                public.anime.poster
            ),

            year = COALESCE(
                EXCLUDED.year,
                public.anime.year
            ),

            aired = COALESCE(
                EXCLUDED.aired,
                public.anime.aired
            ),

            duration = COALESCE(
                EXCLUDED.duration,
                public.anime.duration
            ),

            score = COALESCE(
                EXCLUDED.score,
                public.anime.score
            ),

            is_sub = EXCLUDED.is_sub,

            is_dub = EXCLUDED.is_dub,

            source = COALESCE(
                EXCLUDED.source,
                public.anime.source
            ),

            type = COALESCE(
                EXCLUDED.type,
                public.anime.type
            ),

            genre = COALESCE(
                EXCLUDED.genre,
                public.anime.genre
            ),

            updated_at = NOW()
    `;

    const values = [
        anime.id,
        anime.slug,
        anime.title,
        anime.alternative,
        anime.native_title,
        anime.titles,
        anime.description,
        anime.poster,
        anime.background_image,
        anime.season,
        anime.year,
        anime.aired,
        anime.duration,
        anime.status,
        anime.score,
        anime.rating,
        anime.mal_id,
        anime.ani_id,
        anime.total_episodes,
        anime.is_sub,
        anime.is_dub,
        anime.source,
        anime.type,
        anime.genre,
        anime.studio,
    ];

    await pool.query(query, values);
}

// ============================================================
// PROCESS PAGE
// ============================================================

async function processPage(page) {

    let json = null;

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {

        try {

            json = await fetchPage(page);

            break;

        } catch (error) {

            console.error(
                `Page ${page} failed. Attempt ${attempt}/${MAX_RETRIES}`
            );

            console.error(error.message);

            if (attempt < MAX_RETRIES) {

                console.log(
                    `Waiting ${RETRY_DELAY_MS / 1000}s before retry...`
                );

                await sleep(RETRY_DELAY_MS);
            }
        }
    }

    if (!json) {

        console.error(
            `Page ${page} could not be retrieved.`
        );

        if (SKIP_FAILED_PAGE) {
            console.log(
                `Skipping page ${page} and continuing.`
            );

            return {
                success: false,
                skipped: true,
                nextPage: page + 1,
                hasMore: true,
            };
        }

        throw new Error(
            `Could not retrieve page ${page}`
        );
    }

    const items =
        Array.isArray(json.data?.items)
            ? json.data.items
            : [];

    const pager =
        json.data?.pager || {};

    console.log(
        `Page ${page}: ${items.length} items`
    );

    let inserted = 0;
    let failed = 0;

    for (const item of items) {

        try {

            if (!item.subjectId) {
                console.warn(
                    "Skipping item without subjectId:",
                    item.title
                );

                failed++;
                continue;
            }

            const anime = convertAnime(item);

            await saveAnime(anime);

            inserted++;

            console.log(
                `✓ ${anime.id} | ${anime.title}`
            );

        } catch (error) {

            failed++;

            console.error(
                `✗ Failed: ${item.title || "Unknown title"}`
            );

            console.error(error.message);
        }
    }

    console.log("");
    console.log(`Page ${page} complete.`);
    console.log(`Saved/updated: ${inserted}`);
    console.log(`Failed: ${failed}`);
    console.log(`API hasMore: ${pager.hasMore}`);
    console.log(`API nextPage: ${pager.nextPage}`);

    let nextPage = null;

    if (pager.nextPage !== undefined &&
        pager.nextPage !== null &&
        pager.nextPage !== "") {

        nextPage = Number(pager.nextPage);

    } else {

        nextPage = page + 1;
    }

    return {
        success: true,
        skipped: false,
        nextPage,
        hasMore: Boolean(pager.hasMore),
    };
}

// ============================================================
// MAIN IMPORT LOOP
// ============================================================

async function main() {

    console.log("");
    console.log("==============================================");
    console.log("        ANIME IMPORTER STARTING");
    console.log("==============================================");
    console.log("");

    console.log(`Items per page: ${PER_PAGE}`);
    console.log(`Page delay: ${PAGE_DELAY_MS / 1000}s`);
    console.log(`Max retries: ${MAX_RETRIES}`);
    console.log("");

    let page = 1;

    let totalProcessed = 0;

    while (true) {

        let result;

        try {

            result = await processPage(page);

        } catch (error) {

            console.error("");
            console.error(
                "Fatal importer error:"
            );

            console.error(error);

            break;
        }

        if (result.success) {
            totalProcessed++;
        }

        /*
         * API says there are no more pages.
         */
        if (!result.hasMore) {

            console.log("");
            console.log(
                "=============================================="
            );

            console.log(
                "No more pages."
            );

            console.log(
                `Pages processed: ${totalProcessed}`
            );

            console.log(
                "=============================================="
            );

            break;
        }

        /*
         * Protect against a broken API returning the same page.
         */
        if (
            !result.nextPage ||
            result.nextPage <= page
        ) {

            console.error(
                `Invalid next page received: ${result.nextPage}`
            );

            console.error(
                "Stopping to avoid an infinite loop."
            );

            break;
        }

        page = result.nextPage;

        console.log("");
        console.log(
            `Waiting ${PAGE_DELAY_MS / 1000}s before page ${page}...`
        );

        await sleep(PAGE_DELAY_MS);
    }

    await pool.end();

    console.log("");
    console.log("Importer finished.");
}

// ============================================================
// START
// ============================================================

main().catch(async error => {

    console.error(error);

    await pool.end();

    process.exit(1);
});