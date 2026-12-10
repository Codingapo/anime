"use strict";

const path = require("path");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const axios = require("axios");

const { createClient } = require("@supabase/supabase-js");

// ============================================================
// ALLOWED FRONTEND DOMAINS
// ============================================================

const allowedOrigins = new Set([
    "https://animapo.fun",
    "https://www.animapo.fun",
    "https://animapotv.fun",
    "https://www.animapotv.fun"
]);

// ============================================================
// SUPABASE CONFIG
// ============================================================
// IMPORTANT:
// Put these in your environment instead of hard-coding secrets.
//
// SUPABASE_URL2=...
// SUPABASE2_KEY=...
// SUPABASE_URL=...           SUPA=https://hkqyjtvpfyezcrxoybwj.supabase.co

// SUPABASE_SERVICE=...
// ============================================================

const SUPABASE_URL2 = process.env.SUPABASE_URL2  || "https://stntpgbkfutkidfmiusd.supabase.co"  ;
const SUPABASE2_KEY = process.env.SUPABASE2_KEY   ||   "sb_secret_gqfOYEkc2vfpeKK9Sr0LYw_j4RLZu8i"  ;

const SUPABASE_URL = process.env.SUPA || "https://hkqyjtvpfyezcrxoybwj.supabase.co"    ;
const SUPABASE_SERVICE = process.env.SUPABASE_SERVICE  || "sb_secret_8S3Yoq5yGxB_PqePG4FVjQ_FVaHKWMd" ;

// Validate Supabase configuration

if (!SUPABASE_URL2 || !SUPABASE2_KEY) {
    throw new Error(
        "SUPABASE_URL2 and SUPABASE2_KEY are required"
    );
}

// ============================================================
// SUPABASE #2
// ============================================================

const supabase2 = createClient(
    SUPABASE_URL2,
    SUPABASE2_KEY,
    {
        auth: {
            autoRefreshToken: false,
            persistSession: false
        }
    }
);

// ============================================================
// SUPABASE #1
// ============================================================

const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_SERVICE,
    {
        auth: {
            autoRefreshToken: false,
            persistSession: false
        }
    }
);

// ============================================================
// EXTRACTORS
// ============================================================

const {
    fetchAnikotoHome
} = require("./extractors/home.extractor");

const {
    extractGenre
} = require("./extractors/genre.extractor");

const {
    STATUS_PATHS,
    extractByStatus
} = require("./extractors/status.extractor");

const {
    searchAnime
} = require("./extractors/search.extractor");

const {
    extractSeries
} = require("./extractors/series.extractor");

// ============================================================
// EXPRESS
// ============================================================

const app = express();

const PORT = Number.parseInt(
    process.env.PORT || "3007",
    10
);

app.disable("x-powered-by");

// Since nginx / Cloudflare is in front of Node
app.set("trust proxy", 1);

// ============================================================
// SECURITY HEADERS
// ============================================================

app.use(
    helmet({
        crossOriginResourcePolicy: false
    })
);

// ============================================================
// CORS
// ============================================================
//
// DO NOT use:
// app.use(cors());
//
// That would allow every website to make browser
// cross-origin requests to your API.
//
// ============================================================

const corsOptions = {
    origin: function (origin, callback) {

        // Allow requests with no Origin.
        // CORS itself will not grant browser access to another
        // website because there is no matching Access-Control-Allow-Origin.
        if (!origin) {
            return callback(null, false);
        }

        if (allowedOrigins.has(origin)) {
            return callback(null, true);
        }

        // Don't throw an Express error.
        // Simply don't grant CORS permission.
        return callback(null, false);
    },

    methods: [
        "GET",
        "POST",
        "PUT",
        "PATCH",
        "DELETE",
        "OPTIONS"
    ],

    allowedHeaders: [
        "Content-Type",
        "Authorization",
        "X-Requested-With"
    ],

    credentials: false,

    maxAge: 86400
};

app.use("/api", cors(corsOptions));

// ============================================================
// BODY PARSERS
// ============================================================

app.use(
    express.json({
        limit: "10mb"
    })
);

app.use(
    express.urlencoded({
        extended: true,
        limit: "10mb"
    })
);

// ============================================================
// STATIC FILES
// ============================================================

app.use(
    express.static(
        path.join(__dirname, "public")
    )
);

// ============================================================
// GENERAL API RATE LIMIT
// ============================================================

const apiLimiter = rateLimit({
    windowMs: 60 * 1000,

    // Maximum requests per IP per minute
    max: 120,

    standardHeaders: true,
    legacyHeaders: false,

    message: {
        success: false,
        message: "Too many requests. Please try again later."
    }
});

app.use("/api", apiLimiter);

// ============================================================
// STRICT ORIGIN PROTECTION
// ============================================================
//
// CORS protects browsers.
//
// This middleware additionally checks Origin and Referer
// before allowing sensitive API endpoints.
//
// ============================================================
function requireAllowedDomain(req, res, next) {

    const origin = req.get("Origin");

    // If Origin exists, it MUST be one of ours.
    if (origin && !allowedOrigins.has(origin)) {
        return res.status(403).json({
            success: false,
            message: "Forbidden"
        });
    }

    // If Referer exists, validate it.
    const referer = req.get("Referer");

    if (referer) {
        try {

            const refererOrigin =
                new URL(referer).origin;

            if (!allowedOrigins.has(refererOrigin)) {
                return res.status(403).json({
                    success: false,
                    message: "Forbidden"
                });
            }

        } catch {
            return res.status(403).json({
                success: false,
                message: "Hambi aku zamiwa"
            });
        }
    }

    next();
}
// ============================================================
// SENSITIVE ENDPOINT RATE LIMIT
// ============================================================

const sourceLimiter = rateLimit({
    windowMs: 60 * 1000,

    // Much stricter than normal API endpoints
    max: 30,

    standardHeaders: true,
    legacyHeaders: false,

    message: {
        success: false,
        message: "Too many source requests."
    }
});

// ============================================================
// HELPERS
// ============================================================

function sendOk(
    res,
    data,
    status = 200
) {
    return res.status(status).json({
        success: true,
        data
    });
}

function sendError(
    res,
    message,
    status = 500,
    extra = {}
) {
    return res.status(status).json({
        success: false,
        message,
        ...extra
    });
}

function setApiCache(
    res,
    maxAge = 90,
    staleWhileRevalidate = 180
) {
    res.set(
        "Cache-Control",
        `public, max-age=${maxAge}, ` +
        `stale-while-revalidate=` +
        `${staleWhileRevalidate}`
    );
}

// ============================================================
// EXTERNAL APIS
// ============================================================

const SUPAPLAY_API = "https://supaplay.fun";
const SERIES_API = "https://anime.supaplay.fun/api";

// ============================================================
// GENERAL HELPERS
// ============================================================

function clean(value) {

    if (
        value === null ||
        value === undefined
    ) {
        return "";
    }

    return String(value).trim();
}

function numberOrNull(value) {

    if (
        value === null ||
        value === undefined ||
        value === "" ||
        Number.isNaN(Number(value))
    ) {
        return null;
    }

    return Number(value);
}

function booleanOrNumber(value) {

    if (typeof value === "boolean") {
        return value ? 1 : 0;
    }

    const n = Number(value);

    return Number.isFinite(n)
        ? n
        : 0;
}

// ============================================================
// SERIES API
// ============================================================

// Fetches complete series data from the local Series API using the provided slug.
async function fetchSeries(slug) {
    const url = `/api/series/${encodeURIComponent(slug)}`;

    const response = await axios.get(url, {
        timeout: 20000,
        headers: {
            Accept: "application/json",
            "User-Agent": "AnimapoSync/1.0"
        }
    });

    if (!response.data) {
        throw new Error("Series API returned an empty response");
    }

    if (!response.data.success) {
        throw new Error(response.data.error || "Series API returned success=false");
    }

    return response.data;
}
// Finds an anime ID in database #1 using its slug.
async function getSubjectIdBySlug(slug) {
    if (!slug || typeof slug !== "string") {
        throw new Error("A valid slug is required");
    }

    const { data, error } = await supabase
        .from("anime")
        .select("id")
        .eq("slug", slug)
        .maybeSingle();

    if (error) {
        throw new Error(`Failed to find anime by slug "${slug}": ${error.message}`);
    }

    if (!data) {
        return null;
    }

    return String(data.id);
}

// Inserts or updates anime data in database #1 using the API series_id as the anime ID.
async function upsertAnime(anime) {
    const slug = clean(anime.slug);

    if (!slug) {
        throw new Error("Anime slug is missing");
    }

    const seriesId = numberOrNull(anime.id);

    if (!seriesId) {
        throw new Error(`Anime series_id is missing for slug: ${slug}`);
    }

    const { data: existing, error: findError } = await supabase
        .from("anime")
        .select("id, slug")
        .eq("id", seriesId)
        .maybeSingle();

    if (findError) {
        throw findError;
    }

    const row = {
        id: clean(anime.id),
        slug,
        title: clean(anime.title),
        alternative: clean(anime.alternative),
        native_title: clean(anime.native),
        titles: [
            anime.title,
            anime.alternative,
            anime.native
        ].map(clean).filter(Boolean).join(", "),
        description: clean(anime.description),
        poster: clean(anime.poster),
        background_image: clean(anime.background_image || anime.background),
        season: clean(anime.season),
        year: numberOrNull(anime.year),
        aired: clean(anime.aired),
        duration: clean(anime.duration),
        status: clean(anime.status),
        score: clean(anime.score),
        rating: clean(anime.rating),
        mal_id: numberOrNull(anime.mal_id),
        ani_id: numberOrNull(anime.ani_id),
        total_episodes: numberOrNull(anime.totalEpisodes ?? anime.episodes),
        is_sub: booleanOrNumber(anime.subCount ?? anime.is_sub),
        is_dub: booleanOrNumber(anime.dubCount ?? anime.is_dub),
        source: clean(anime.source),
        type: clean(anime.showType ?? anime.type),
        genre: Array.isArray(anime.genres)
            ? anime.genres.join(", ")
            : Array.isArray(anime.terms_by_type?.genre)
                ? anime.terms_by_type.genre.join(", ")
                : clean(anime.genres),
        studio: Array.isArray(anime.studios)
            ? anime.studios.join(", ")
            : Array.isArray(anime.terms_by_type?.studios)
                ? anime.terms_by_type.studios.join(", ")
                : clean(anime.studios),
        updated_at: new Date().toISOString()
    };

    if (existing) {
        const { data, error } = await supabase
            .from("anime")
            .update(row)
            .eq("id", seriesId)
            .select()
            .single();

        if (error) {
            throw error;
        }

        return {
            id: seriesId,
            created: false,
            data
        };
    }

    const { data, error } = await supabase
        .from("anime")
        .insert(row)
        .select()
        .single();

    if (error) {
        throw error;
    }

    return {
        id: seriesId,
        created: true,
        data
    };
}

// Checks both databases for an episode and inserts it into database #2 only when missing from both.
async function upsertEpisode(animeId, episode) {
    const embedId = clean(episode.episode_embed_id);
    const episodeNumber = numberOrNull(episode.number);

    if (!embedId) {
        return {
            skipped: true,
            reason: "missing episode_embed_id"
        };
    }

    if (episodeNumber === null) {
        return {
            skipped: true,
            reason: "missing episode number"
        };
    }

    const row = {
        anime_id: animeId,
        episode_number: episodeNumber,
        title: clean(episode.title),
        jp_title: clean(episode.jname),
        episode_embed_id: embedId,
        stream_on_sub: clean(episode.embed_url?.sub) ? "yes" : "no",
        stream_on_dub: clean(episode.embed_url?.dub) ? "yes" : "no"
    };

    let { data: existingDb1, error: db1Error } = await supabase
        .from("episodes")
        .select("id, anime_id, episode_number, episode_embed_id")
        .eq("anime_id", animeId)
        .eq("episode_number", episodeNumber)
        .maybeSingle();

    if (db1Error) {
        throw db1Error;
    }

    if (!existingDb1) {
        const result = await supabase
            .from("episodes")
            .select("id, anime_id, episode_number, episode_embed_id")
            .eq("episode_embed_id", embedId)
            .maybeSingle();

        if (result.error) {
            throw result.error;
        }

        existingDb1 = result.data;
    }

    if (existingDb1) {
        return {
            id: existingDb1.id,
            created: false,
            exists: true,
            database: 1,
            data: existingDb1
        };
    }

    let { data: existingDb2, error: db2Error } = await supabase2
        .from("episodes")
        .select("id, anime_id, episode_number, episode_embed_id")
        .eq("anime_id", animeId)
        .eq("episode_number", episodeNumber)
        .maybeSingle();

    if (db2Error) {
        throw db2Error;
    }

    if (!existingDb2) {
        const result = await supabase2
            .from("episodes")
            .select("id, anime_id, episode_number, episode_embed_id")
            .eq("episode_embed_id", embedId)
            .maybeSingle();

        if (result.error) {
            throw result.error;
        }

        existingDb2 = result.data;
    }

    if (existingDb2) {
        return {
            id: existingDb2.id,
            created: false,
            exists: true,
            database: 2,
            data: existingDb2
        };
    }

    const { data, error: insertError } = await supabase2
        .from("episodes")
        .insert(row)
        .select()
        .single();

    if (insertError) {
        if (
            insertError.code === "23505" ||
            String(insertError.message || "").toLowerCase().includes("duplicate")
        ) {
            const duplicate = await supabase2
                .from("episodes")
                .select("*")
                .eq("episode_embed_id", embedId)
                .maybeSingle();

            if (duplicate.error) {
                throw duplicate.error;
            }

            if (duplicate.data) {
                return {
                    id: duplicate.data.id,
                    created: false,
                    exists: true,
                    database: 2,
                    data: duplicate.data
                };
            }
        }

        throw insertError;
    }

    return {
        id: data.id,
        created: true,
        exists: false,
        database: 2,
        data
    };
}

async function upsertEpisodeLookup(
    episode,
    episodeResult,
    anime,
    root,
    type
) {
    const episodeEmbedId = clean(
        episode.episode_embed_id
    );

    if (!episodeEmbedId) {
        return {
            skipped: true,
            reason: "missing episode_embed_id"
        };
    }

    const episodeNumber = clean(
        episode.number
    );

    if (!episodeNumber) {
        return {
            skipped: true,
            reason: "missing episode number"
        };
    }

    const animeResult = anime || {};

    const anilistId = numberOrNull(
        animeResult.ani_id ??
        animeResult.anilist_id ??
        root?.ani_id ??
        root?.anilist_id
    );

    const malId = numberOrNull(
        animeResult.mal_id ??
        root?.mal_id
    );

    const episodeId = numberOrNull(
        episodeResult?.id
    );

    /*
     * ==================================================
     * DATABASE #1
     * ==================================================
     */

    let { data: existingDb1, error: db1Error } =
        await supabase
            .from("episode_lookup")
            .select("*")
            .eq("episode_embed_id", episodeEmbedId)
            .eq("type", type)
            .maybeSingle();

    if (db1Error) {
        throw db1Error;
    }

    if (existingDb1) {
        console.log(
            `[LOOKUP] ${episodeEmbedId} ${type} found in database #1`
        );

        return {
            created: false,
            exists: true,
            database: 1,
            data: existingDb1
        };
    }

    /*
     * ==================================================
     * DATABASE #2
     * ==================================================
     */

    let { data: existingDb2, error: db2Error } =
        await supabase2
            .from("episode_lookup")
            .select("*")
            .eq("episode_embed_id", episodeEmbedId)
            .eq("type", type)
            .maybeSingle();

    if (db2Error) {
        throw db2Error;
    }

    if (existingDb2) {
        console.log(
            `[LOOKUP] ${episodeEmbedId} ${type} found in database #2`
        );

        return {
            created: false,
            exists: true,
            database: 2,
            data: existingDb2
        };
    }

    /*
     * ==================================================
     * MISSING FROM BOTH DATABASES
     * ==================================================
     */

    console.log(
        `[LOOKUP] ${episodeEmbedId} ${type} missing from both databases`
    );

    const now = new Date().toISOString();

    const row = {
        episode_embed_id: episodeEmbedId,
        type,
        anilist_id: anilistId,
        mal_id: malId,
        episode_id: episodeId,
        episode_number: episodeNumber,
        created_at: now,
        updated_at: now
    };

    console.log(
        `[LOOKUP] Inserting ${episodeEmbedId} ${type} into database #2`
    );

    const {
        data,
        error: insertError
    } = await supabase2
        .from("episode_lookup")
        .insert(row)
        .select()
        .single();

    if (insertError) {

        /*
         * Race-condition protection.
         */

        if (
            insertError.code === "23505" ||
            String(insertError.message || "")
                .toLowerCase()
                .includes("duplicate")
        ) {

            const duplicate =
                await supabase2
                    .from("episode_lookup")
                    .select("*")
                    .eq("episode_embed_id", episodeEmbedId)
                    .eq("type", type)
                    .maybeSingle();

            if (duplicate.error) {
                throw duplicate.error;
            }

            if (duplicate.data) {
                return {
                    created: false,
                    exists: true,
                    database: 2,
                    data: duplicate.data
                };
            }
        }

        throw insertError;
    }

    console.log(
        `[LOOKUP] Created ${episodeEmbedId} ${type} in database #2`
    );

    return {
        created: true,
        exists: false,
        database: 2,
        data
    };
}
async function insertAnimeIfMissing(anime, root = {}) {

    const slug = clean(
        anime.slug ||
        root.slug
    );

    if (!slug) {
        throw new Error(
            "Anime slug is missing"
        );
    }

    /*
     * --------------------------------------------------
     * GET SERIES ID
     * --------------------------------------------------
     *
     * Prefer root.series_id when available.
     *
     * Example:
     * root.series_id = 8989
     * root.anime.id  = 8989
     */

    const seriesId = numberOrNull(
        root.series_id ??
        anime.id
    );

    if (!seriesId) {
        throw new Error(
            `Anime series_id is missing for slug: ${slug}`
        );
    }

    /*
     * --------------------------------------------------
     * CHECK DATABASE #1
     * --------------------------------------------------
     */

    const {
        data: existingDb1,
        error: findDb1Error
    } = await supabase
        .from("anime")
        .select("id, slug")
        .eq("id", seriesId)
        .maybeSingle();

    if (findDb1Error) {
        console.error(
            "[ANIME] Database #1 lookup failed:",
            findDb1Error
        );

        throw findDb1Error;
    }

    /*
     * Anime already exists in DATABASE #1.
     *
     * Do NOT update it.
     * Do NOT insert into database #2.
     */

    if (existingDb1) {

        console.log(
            `[ANIME] ${slug} (${seriesId}) already exists in database #1`
        );

        return {
            id: seriesId,
            created: false,
            exists: true,
            database: 1,
            data: existingDb1
        };
    }

    /*
     * --------------------------------------------------
     * CHECK DATABASE #2
     * --------------------------------------------------
     *
     * Database #2 is the fallback database.
     *
     * This prevents duplicate anime from being inserted
     * if it already exists there.
     */

    const {
        data: existingDb2,
        error: findDb2Error
    } = await supabase2
        .from("anime")
        .select("id, slug")
        .eq("id", seriesId)
        .maybeSingle();

    if (findDb2Error) {
        console.error(
            "[ANIME] Database #2 lookup failed:",
            findDb2Error
        );

        throw findDb2Error;
    }

    /*
     * Anime already exists in DATABASE #2.
     *
     * Do NOT insert it again.
     */

    if (existingDb2) {

        console.log(
            `[ANIME] ${slug} (${seriesId}) already exists in database #2`
        );

        return {
            id: seriesId,
            created: false,
            exists: true,
            database: 2,
            data: existingDb2
        };
    }

    /*
     * --------------------------------------------------
     * BUILD ANIME ROW
     * --------------------------------------------------
     */

    const row = {

        id: seriesId,

        slug,

        title:
            clean(anime.title),

        alternative:
            clean(anime.alternative),

        native_title:
            clean(anime.native),

        titles:
            [
                anime.title,
                anime.alternative,
                anime.native
            ]
                .map(clean)
                .filter(Boolean)
                .join(", "),

        description:
            clean(anime.description),

        poster:
            clean(anime.poster),

        background_image:
            clean(
                anime.background_image ||
                anime.background ||
                anime.poster
            ),

        season:
            clean(anime.season),

        year:
            numberOrNull(anime.year),

        aired:
            clean(anime.aired),

        duration:
            clean(anime.duration),

        status:
            clean(anime.status),

        score:
            clean(anime.score),

        rating:
            clean(anime.rating),

        mal_id:
            numberOrNull(anime.mal_id),

        ani_id:
            numberOrNull(anime.ani_id),

        total_episodes:
            numberOrNull(
                anime.totalEpisodes ??
                anime.episodes ??
                root.episodes?.length
            ),

        is_sub:
            booleanOrNumber(
                anime.subCount ??
                anime.is_sub
            ),

        is_dub:
            booleanOrNumber(
                anime.dubCount ??
                anime.is_dub
            ),

        source:
            clean(anime.source),

        type:
            clean(
                anime.showType ??
                anime.type ??
                anime.terms_by_type?.type?.[0]
            ),

        genre:
            Array.isArray(anime.genres)
                ? anime.genres.join(", ")
                : Array.isArray(
                    anime.terms_by_type?.genre
                )
                    ? anime.terms_by_type.genre.join(", ")
                    : clean(anime.genres),

        studio:
            Array.isArray(anime.studios)
                ? anime.studios.join(", ")
                : Array.isArray(
                    anime.terms_by_type?.studios
                )
                    ? anime.terms_by_type.studios.join(", ")
                    : clean(anime.studios),

        updated_at:
            new Date().toISOString()
    };

    console.log(
        "[ANIME] Not found in either database."
    );

    console.log(
        `[ANIME] Inserting ${slug} (${seriesId}) into database #2`
    );

    console.log(
        JSON.stringify(row, null, 2)
    );

    /*
     * --------------------------------------------------
     * INSERT INTO DATABASE #2
     * --------------------------------------------------
     */

    const {
        data,
        error
    } = await supabase2
        .from("anime")
        .insert(row)
        .select()
        .single();

    /*
     * --------------------------------------------------
     * HANDLE INSERT ERROR
     * --------------------------------------------------
     *
     * This protects against a race condition:
     *
     * Process A checks DB #2 -> doesn't exist
     * Process B checks DB #2 -> doesn't exist
     * Process A inserts
     * Process B tries to insert
     *
     * If database #2 has a UNIQUE constraint on id,
     * process B will receive a duplicate-key error.
     *
     * Instead of crashing, check the row again and
     * return the existing anime.
     */

    if (error) {

        /*
         * PostgreSQL duplicate key error.
         */

        if (
            error.code === "23505" ||
            String(error.message || "")
                .toLowerCase()
                .includes("duplicate")
        ) {

            console.log(
                `[ANIME] ${slug} (${seriesId}) was inserted into database #2 by another process`
            );

            const {
                data: duplicateAnime,
                error: duplicateLookupError
            } = await supabase2
                .from("anime")
                .select("*")
                .eq("id", seriesId)
                .maybeSingle();

            if (duplicateLookupError) {
                throw duplicateLookupError;
            }

            if (duplicateAnime) {

                return {
                    id: seriesId,
                    created: false,
                    exists: true,
                    database: 2,
                    data: duplicateAnime
                };
            }
        }

        console.error(
            "[ANIME] Insert into database #2 failed:",
            error
        );

        throw error;
    }

    /*
     * --------------------------------------------------
     * SUCCESS
     * --------------------------------------------------
     */

    console.log(
        `[ANIME] Created ${slug} (${seriesId}) in database #2`
    );

    return {
        id: seriesId,
        created: true,
        exists: false,
        database: 2,
        data
    };
}
async function streamExists(episodeEmbedId, type) {
    const { data, error } = await supabase
        .from('episode_streams')
        .select('id')
        .eq('episode_embed_id', episodeEmbedId)
        .eq('type', type)
        .limit(1);

    if (error) {
        throw error;
    }

    return data?.length > 0;
}

async function triggerZ2(episodeEmbedId, type) {
    const url =
        `${SUPAPLAY_API}/api/episode-cache/` +
        `${encodeURIComponent(episodeEmbedId)}/` +
        `${encodeURIComponent(type)}`;

    const response = await axios.get(url, {
        timeout: 30000,
        headers: {
            Accept: 'application/json',
            'User-Agent': 'AnimapoSync/1.0'
        }
    });

    if (!response.data?.success) {
        throw new Error(
            `z-2 ${type} failed for ${episodeEmbedId}`
        );
    }

    return response.data;
}

async function syncSeries(slug) {

    console.log(`Starting sync: ${slug}`);

    const payload =
        await fetchSeries(slug);

    const root =
        payload.data;

    if (!root?.anime) {
        throw new Error(
            "Series API did not return anime data"
        );
    }

    const anime =
        root.anime;

    const episodes =
        Array.isArray(root.episodes)
            ? root.episodes
            : [];

    /*
     * --------------------------------------------------
     * INSERT ANIME ONLY IF MISSING
     * --------------------------------------------------
     */

    const animeResult =
        await insertAnimeIfMissing(
            anime,
            root
        );

    const animeId =
        animeResult.id;

    console.log(
        `[ANIME] ${
            animeResult.created
                ? "Created"
                : "Already exists"
        }: ${animeId}`
    );

    /*
     * Continue processing episodes even when
     * the anime already exists.
     */

    const results = [];

    for (const episode of episodes) {

        const episodeResult =
            await upsertEpisode(
                animeId,
                episode
            );

        // ... your existing episode/stream code
    }

    return {
        success: true,

        anime: {
            id: animeId,

            slug:
                animeResult.data.slug,

            action:
                animeResult.created
                    ? "created"
                    : "exists"
        },

        episodes: {
            discovered:
                episodes.length,

            processed:
                results.length
        },

        results
    };
}

async function handleStatusRequest(
  req,
  res,
  next,
  forcedStatus = null
) {
  try {
    const status =
      forcedStatus ||
      req.params.status;

    const data =
      await extractByStatus(
        status,
        req.query.page
      );

    setApiCache(res, 90, 180);

    return res.json(data);
  } catch (error) {
    return next(error);
  }
}

async function handleSearchRequest(
  req,
  res,
  next,
  forcedKeyword = null
) {
  try {
    const keyword =
      forcedKeyword ||
      req.query.keyword ||
      req.query.q ||
      "";

    const data = await searchAnime(
      keyword,
      req.query.page
    );

    setApiCache(res, 60, 120);

    return res.json(data);
  } catch (error) {
    return next(error);
  }
}

app.get("/", (req, res) => {
  return res.sendFile(
    path.join(
      __dirname,
      "index.html"
    )
  );
});

app.get(
  "/api/home",
  async (req, res, next) => {
    try {
      const data =
        await fetchAnikotoHome();

      setApiCache(res, 60, 120);

      return res.json(data);
    } catch (error) {
      return next(error);
    }
  }
);

app.get(
  "/api/search",
  (req, res, next) => {
    return handleSearchRequest(
      req,
      res,
      next
    );
  }
);
/*
app.get(
  "/api/search/:keyword",
  (req, res, next) => {
    return handleSearchRequest(
      req,
      res,
      next,
      req.params.keyword
    );
  }
);
*/

app.get(
  "/api/genre",
  (req, res) => {
    return sendError(
      res,
      "Genre slug is required",
      400,
      {
        example:
          "/api/genre/action?page=1"
      }
    );
  }
);
app.get("/watch-order/:id",
     sourceLimiter,
    requireAllowedDomain,
    async (req, res) => {
    const { id } = req.params;

    try {
        const response = await axios.get(
            `https://anikototv.to/api/watch-order/${id}`,
            {
                headers: {
                    "Accept": "application/json, text/javascript, */*; q=0.01",
                    "Referer": "https://anikototv.to/",
                    "User-Agent":
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
                    "X-Requested-With": "XMLHttpRequest"
                }
            }
        );

        res.json(response.data);
    } catch (error) {
        res.status(error.response?.status || 500).json({
            success: false,
            error: error.message,
            data: error.response?.data || null
        });
    }
});
app.get(
  "/api/genre/:genre",
  async (req, res, next) => {
    try {
      const data =
        await extractGenre(
          req.params.genre,
          req.query.page
        );

      setApiCache(res, 90, 180);

      return res.json(data);
    } catch (error) {
      return next(error);
    }
  }
);

app.get(
  "/api/category/:genre",
  async (req, res, next) => {
    try {
      const data =
        await extractGenre(
          req.params.genre,
          req.query.page
        );

      setApiCache(res, 90, 180);

      return res.json(data);
    } catch (error) {
      return next(error);
    }
  }
);
app.get(
    "/api/series/:slug",
    async (req, res) => {

        const slug =
            String(req.params.slug || "").trim();

        if (!slug) {
            return sendError(
                res,
                "Anime slug is required",
                400
            );
        }

        try {

            let data;

            /*
             * --------------------------------------------------
             * FIRST: Try the normal Anikoto extractor
             * --------------------------------------------------
             */
        
     try {

    data =
        await extractSeries(slug);

    data._syncFromSupaplay = true;

} catch (error) {

                const message =
                    String(
                        error?.message || ""
                    );

                const status =
                    Number.isInteger(error?.status)
                        ? error.status
                        : 500;

                const notFound =
                    status === 404 ||
                    /HTTP 404/i.test(message) ||
                    /not found/i.test(message);

                if (!notFound) {
                    throw error;
                }




                
                /*
                 * --------------------------------------------------
                 * FALLBACK TO H5 API
                 * --------------------------------------------------
                 */
                data =
                    await extractSeriesFromH5(slug);
            }


            /*
             * --------------------------------------------------
             * DATABASE SYNCHRONIZATION
             * --------------------------------------------------
             */
         
if (data?._syncFromSupaplay === true) {

    try {

        /*
         * The API structure is:
         *
         * data
         * ├── series_id
         * ├── anime
         * │   ├── id
         * │   ├── title
         * │   ├── poster
         * │   ├── description
         * │   └── ...
         * └── episodes
         *
         * Therefore we MUST pass data.anime,
         * not data itself.
         */

        const anime = {
            ...(data.anime || {}),

            id:
                data.series_id ??
                data.anime?.id,

            slug:
                data.slug ||
                data.anime?.slug ||
                slug
        };

        console.log(
            "[ANIME] Data being inserted:",
            JSON.stringify(anime, null, 2)
        );

        const result =
            await insertAnimeIfMissing(
                anime,
                data
            );

        if (result.created) {

            console.log(
                `[ANIME] Created: ${slug} (${result.id})`
            );

            /*
             * Start episode/stream synchronization
             * in the background.
             */
            startSeriesSync(slug);

        } else {

            console.log(
                `[ANIME] Already exists: ${slug} (${result.id})`
            );
        }

    } catch (error) {

        console.error(
            `[ANIME] Failed to insert ${slug}:`,
            error
        );
    }
}
            /*
             * --------------------------------------------------
             * CACHE
             * --------------------------------------------------
             */
            setApiCache(
                res,
                120,
                300
            );


            /*
             * --------------------------------------------------
             * RETURN
             * --------------------------------------------------
             */
            return sendOk(
                res,
                data
            );

        } catch (error) {

            const status =
                Number.isInteger(error?.status) &&
                error.status >= 400 &&
                error.status < 600
                    ? error.status
                    : 500;

            return sendError(
                res,

                error?.message ||
                    "Failed to fetch series",

                status,

                {
                    slug,

                    watch_url:
                        error?.watch_url,

                    source_url:
                        error?.sourceUrl
                }
            );
        }
    }
);
app.get(
  "/api/status",
  (req, res) => {
    return sendError(
      res,
      "Status is required",
      400,
      {
        statuses:
          Object.keys(STATUS_PATHS),

        examples: [
          "/api/status/upcoming?page=1",
          "/api/status/airing?page=1",
          "/api/status/most-viewed?page=1"
        ]
      }
    );
  }
);

app.get(
  "/api/status/:status",
  (req, res, next) => {
    return handleStatusRequest(
      req,
      res,
      next
    );
  }
);

const directStatusRoutes = {
  "/api/upcoming": "upcoming",
  "/api/airing": "airing",
  "/api/finished": "finished",
  "/api/completed": "completed",

  "/api/latest-updated":
    "latest-updated",

  "/api/new-release":
    "new-release",

  "/api/most-popular":
    "most-popular",

  "/api/most-viewed":
    "most-viewed",

  "/api/movie": "movie",
  "/api/tv": "tv",
  "/api/ona": "ona",
  "/api/ova": "ova",
  "/api/music": "music",
  "/api/special": "special"
};

for (
  const [route, status]
  of Object.entries(
    directStatusRoutes
  )
) {
  app.get(
    route,
    (req, res, next) => {
      return handleStatusRequest(
        req,
        res,
        next,
        status
      );
    }
  );
}


// Prevent the same anime from being synchronized
// multiple times simultaneously.
const activeSeriesSyncs = new Set();

async function syncSeries(slug, existingData = null) {

    console.log(`Starting sync: ${slug}`);

    let root;

    if (existingData) {

        root = existingData;

        console.log(
            `[SYNC] Using existing API response: ${slug}`
        );

    } else {

        const payload =
            await fetchSeries(slug);

        root =
            payload.data;
    }

    if (!root?.anime) {
        throw new Error(
            "Series API did not return anime data"
        );
    }

    const anime =
        root.anime;

    const episodes =
        Array.isArray(root.episodes)
            ? root.episodes
            : [];

    const animeResult =
        await insertAnimeIfMissing(
            anime,
            root
        );

    const animeId =
        animeResult.id;

    console.log(
        `[ANIME] ${
            animeResult.created
                ? "Created"
                : "Already exists"
        }: ${animeId}`
    );

    const results = [];

for (const episode of episodes) {

    try {

        /*
         * ==============================================
         * CHECK / CREATE EPISODE
         * ==============================================
         */

        const episodeResult =
            await upsertEpisode(
                animeId,
                episode
            );

        /*
         * ==============================================
         * CHECK / CREATE SUB LOOKUP
         * ==============================================
         */

        let subLookup = null;

        if (
            clean(episode.embed_url?.sub)
        ) {

            subLookup =
                await upsertEpisodeLookup(
                    episode,
                    episodeResult.data,
                    anime,
                    root,
                    "sub"
                );
        }

        /*
         * ==============================================
         * CHECK / CREATE DUB LOOKUP
         * ==============================================
         */

        let dubLookup = null;

        if (
            clean(episode.embed_url?.dub)
        ) {

            dubLookup =
                await upsertEpisodeLookup(
                    episode,
                    episodeResult.data,
                    anime,
                    root,
                    "dub"
                );
        }

        results.push({
            episode_number:
                episode.number,

            episode_embed_id:
                episode.episode_embed_id,

            episode:
                episodeResult,

            sub_lookup:
                subLookup,

            dub_lookup:
                dubLookup
        });

    } catch (error) {

        console.error(
            `[EPISODE] Failed E${episode.number}:`,
            error
        );

        results.push({
            episode_number:
                episode.number,

            episode_embed_id:
                episode.episode_embed_id,

            error:
                error.message
        });
    }
}
    return {
        success: true,

        anime: {
            id: animeId,

            slug:
                animeResult.data.slug,

            action:
                animeResult.created
                    ? "created"
                    : "exists"
        },

        episodes: {
            discovered:
                episodes.length,

            processed:
                results.length
        },

        results
    };
}

/*
|--------------------------------------------------------------------------
| GET SUBJECT ID FROM OUR DATABASE USING SLUG
|--------------------------------------------------------------------------
|
| anime.slug
|     ↓
| anime.id
|     ↓
| subjectId
|
*/

async function getSubjectIdBySlug(slug) {

    if (!slug || typeof slug !== "string") {
        throw new Error("A valid slug is required");
    }

    const { data, error } = await supabase
        .from("anime")
        .select("id")
        .eq("slug", slug)
        .maybeSingle();

    if (error) {
        throw new Error(
            `Failed to find anime "${slug}": ${error.message}`
        );
    }

    if (!data) {
        return null;
    }

    // IMPORTANT:
    // These IDs are larger than JavaScript's safe integer range.
    // Always keep them as strings.
    return String(data.id);
}


/*
|--------------------------------------------------------------------------
| H5 REQUEST HEADERS
|--------------------------------------------------------------------------
*/

const H5_HEADERS = {
    Accept: "application/json",

    "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
        "AppleWebKit/537.36 (KHTML, like Gecko) " +
        "Chrome/131.0.0.0 Safari/537.36"
};


/*
|--------------------------------------------------------------------------
| PRIMARY H5 ENDPOINT
|--------------------------------------------------------------------------
|
| Uses:
|
| https://h5-api.aoneroom.com/wefeed-h5api-bff/detail
|
| ?detailPath=SLUG
|
*/
/*
async function requestPrimaryH5(slug) {

    const url =
        "https://h5-api.aoneroom.com/wefeed-h5api-bff/detail" +
        `?detailPath=${encodeURIComponent(slug)}`;

    const response = await axios.get(url, {
        timeout: 15000,
        headers: H5_HEADERS
    });

    const body = response.data;

    if (
        !body ||
        body.code !== 0 ||
        !body.data ||
        !body.data.subject
    ) {
        const error =
            new Error("Primary H5 API series not found");

        error.status = 404;

        throw error;
    }

    return body.data;
}
*/
async function requestPrimaryH5(slug) {
  const url =
    "https://h5-api.aoneroom.com/wefeed-h5api-bff/detail" +
    `?detailPath=${encodeURIComponent(slug)}`;

  // 1. OPTIONS preflight
  await axios({
    method: "OPTIONS",
    url,
    timeout: 10000,
    validateStatus: () => true,
    headers: {
      Accept: "*/*",
      "Accept-Encoding": "gzip, deflate, br, zstd",
      "Accept-Language": "en-US,en;q=0.9",
      "Access-Control-Request-Headers":
        "x-client-info,x-no-high-risk-restrict,x-source,x-vip-restrict,x-watch-restrict",
      "Access-Control-Request-Method": "GET",
      Connection: "keep-alive",
      Origin: "https://mzfi.me",
      Referer:
        "https://mzfi.me/spa/videoPlayPage/movies/runner-QOMZhgKwwg?id=223695587521217720&detailSe=&detailEp=&lang=en&type=%2Fmovie%2Fdetail&page_from=home_Popular+Movie",
      "Sec-Fetch-Dest": "empty",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Site": "cross-site",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36",
    },
  });

  // 2. Real GET
  const response = await axios.get(url, {
    timeout: 15000,
    headers: {
      accept: "application/json",
      "Accept-Encoding": "gzip, deflate, br, zstd",
      "Accept-Language": "en-US,en;q=0.9",
      Connection: "keep-alive",
      Origin: "https://mzfi.me",
      Referer:
        "https://mzfi.me/spa/videoPlayPage/movies/runner-QOMZhgKwwg?id=223695587521217720&detailSe=&detailEp=&lang=en&type=%2Fmovie%2Fdetail&page_from=home_Popular+Movie",
      "sec-ch-ua":
        '"Google Chrome";v="153", "Not_A Brand";v="8", "Chromium";v="153"',
      "sec-ch-ua-mobile": "?0",
      "sec-ch-ua-platform": '"Windows"',
      "Sec-Fetch-Dest": "empty",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Site": "cross-site",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36",
      "x-client-info": JSON.stringify({ timezone: "Africa/Johannesburg" }),
      "x-no-high-risk-restrict": "0",
      "x-source": "null",
      "x-vip-restrict": "1",
      "x-watch-restrict": "0",
    },
  });

  const body = response.data;

  if (!body || body.code !== 0 || !body.data || !body.data.subject) {
    const error = new Error("Primary H5 API series not found");
    error.status = 404;
    throw error;
  }

  return body.data;
}
/*
|--------------------------------------------------------------------------
| FALLBACK H5 ENDPOINT
|--------------------------------------------------------------------------
|
| Requires subjectId.
|
| https://h5.aoneroom.com/wefeed-h5-bff/web/subject/detail
| ?subjectId=...
|
*/

async function requestFallbackH5(subjectId) {

    if (!subjectId) {
        throw new Error(
            "subjectId is required for fallback H5 request"
        );
    }

    const url =
        "https://h5.aoneroom.com/wefeed-h5-bff/web/subject/detail" +
        `?subjectId=${encodeURIComponent(subjectId)}`;

    const response = await axios.get(url, {
        timeout: 15000,
        headers: H5_HEADERS
    });

    const body = response.data;

    if (
        !body ||
        !body.subject ||
        !body.subject.subjectId
    ) {
        const error =
            new Error("Fallback H5 API series not found");

        error.status = 404;

        throw error;
    }

    return body;
}


/*
|--------------------------------------------------------------------------
| CREATE EPISODES
|--------------------------------------------------------------------------
|
| We intentionally IGNORE resolutions.
|
| We only use:
|
| season.se
| season.maxEp
|
| Example:
|
| Season 1 = 11 episodes
| Season 2 = 10 episodes
| Season 3 = 10 episodes
|
*/
function buildEpisodes({
    slug,
    seasons,
    subjectId,
    useSubjectId,
    subjectType
}) {
    const episodes = [];

    /*
     * --------------------------------------------------
     * MOVIE
     * --------------------------------------------------
     */
    if (Number(subjectType) === 1) {
        const mwUrl =
            `https://supaplay.fun/jw/${encodeURIComponent(slug)}`;

        const jwUrl =
            `https://supaplay.fun/mw/${encodeURIComponent(slug)}`;

        const finalMwUrl =
            useSubjectId
                ? `${mwUrl}?subjectId=${encodeURIComponent(subjectId)}`
                : mwUrl;

        const finalJwUrl =
            useSubjectId
                ? `${jwUrl}?subjectId=${encodeURIComponent(subjectId)}`
                : jwUrl;

        episodes.push({
            season: 1,
            episode_number: 1,
            title: 'Episode 1',
            jp_title: 'Episode 1',
            watch: `/watch/${slug}/ep-1`,
            embed_url: {
                "hd-1": finalMwUrl,
                "hd-2": finalJwUrl
            },
            updated_at: new Date().toISOString()
        });

        return episodes;
    }

    /*
     * --------------------------------------------------
     * SERIES
     * --------------------------------------------------
     */
    for (const season of Array.isArray(seasons) ? seasons : []) {
        const seasonNumber =
            Number(season.se) ||
            Number(season.season) ||
            1;

        const maxEp =
            Number(season.maxEp) ||
            Number(season.episodes) ||
            0;

        for (
            let episodeNumber = 1;
            episodeNumber <= maxEp;
            episodeNumber++
        ) {
            const mwUrl =
                `https://supaplay.fun/mw/${encodeURIComponent(slug)}/${seasonNumber}/${episodeNumber}`;

            const jwUrl =
                `https://supaplay.fun/jw/${encodeURIComponent(slug)}/${seasonNumber}/${episodeNumber}`;

            const finalMwUrl =
                useSubjectId
                    ? `${mwUrl}?subjectId=${encodeURIComponent(subjectId)}`
                    : mwUrl;

            const finalJwUrl =
                useSubjectId
                    ? `${jwUrl}?subjectId=${encodeURIComponent(subjectId)}`
                    : jwUrl;

            episodes.push({
                season: seasonNumber,
                episode_number: episodeNumber,
                title: `Episode ${episodeNumber}`,
                jp_title: `Episode ${episodeNumber}`,
                watch:
                    `/watch/${slug}/s-${seasonNumber}/ep-${episodeNumber}`,
                embed_url: {
                    "hd-1": finalMwUrl,
                    "hd-2": finalJwUrl
                },
                updated_at: new Date().toISOString()
            });
        }
    }

    /*
     * --------------------------------------------------
     * FALLBACK
     * --------------------------------------------------
     *
     * If no episodes were created, create Episode 1.
     *
     * This is especially useful when a movie comes through
     * with incomplete/missing season data.
     */
    if (episodes.length === 0) {
        const mwUrl =
            `https://supaplay.fun/jw/${encodeURIComponent(slug)}`;

        const jwUrl =
            `https://supaplay.fun/mw/${encodeURIComponent(slug)}`;

        const finalMwUrl =
            useSubjectId
                ? `${mwUrl}?subjectId=${encodeURIComponent(subjectId)}`
                : mwUrl;

        const finalJwUrl =
            useSubjectId
                ? `${jwUrl}?subjectId=${encodeURIComponent(subjectId)}`
                : jwUrl;

        episodes.push({
            season: 1,
            episode_number: 1,
            title: 'Episode 1',
            jp_title: 'Episode 1',
            watch: `/watch/${slug}/ep-1`,
            embed_url: {
                "hd-1": finalMwUrl,
                "hd-2": finalJwUrl
            },
            updated_at: new Date().toISOString()
        });
    }

    return episodes;
}
/*
|--------------------------------------------------------------------------
| CONVERT H5 DATA
|--------------------------------------------------------------------------
*/

function convertH5Series(
    data,
    slug,
    options = {}
) {

    const useSubjectId =
        Boolean(options.useSubjectId);

    const subject =
        data.subject || {};

    const resource =
        data.resource || {};

    const metadata =
        data.metadata || {};


    /*
     * --------------------------------------------------
     * SUBJECT ID
     * --------------------------------------------------
     */

    const subjectId =
        String(
            subject.subjectId || ""
        );


    /*
     * --------------------------------------------------
     * SUBJECT TYPE
     * --------------------------------------------------
     */

    const subjectType =
        Number(subject.subjectType) || 2;


    /*
     * --------------------------------------------------
     * SEASONS
     * --------------------------------------------------
     */

    const seasons =
        Array.isArray(resource.seasons)
            ? resource.seasons
            : [];


    /*
     * --------------------------------------------------
     * EPISODES
     * --------------------------------------------------
     */

    const episodes =
        buildEpisodes({
            slug,
            seasons,
            subjectId,
            useSubjectId
        });


    /*
     * --------------------------------------------------
     * LANGUAGE COUNTS
     * --------------------------------------------------
     */

    const subEpisodes =
        episodes.filter(
            episode => episode.has_sub
        ).length;

    const dubEpisodes =
        episodes.filter(
            episode => episode.has_dub
        ).length;


    /*
     * --------------------------------------------------
     * TITLE
     * --------------------------------------------------
     */

    const title =
        subject.title ||
        metadata.title ||
        slug;


    /*
     * --------------------------------------------------
     * YEAR
     * --------------------------------------------------
     */

    let year = null;

    if (subject.releaseDate) {

        const parsedYear =
            Number(
                String(subject.releaseDate).slice(0, 4)
            );

        if (
            Number.isInteger(parsedYear)
        ) {
            year = parsedYear;
        }
    }


    /*
     * --------------------------------------------------
     * GENRE
     * --------------------------------------------------
     */

    const genres =
        typeof subject.genre === "string"
            ? subject.genre
                .split(",")
                .map(value => value.trim())
                .filter(Boolean)
            : [];


    /*
     * --------------------------------------------------
     * SEASON SUMMARY
     * --------------------------------------------------
     *
     * This is useful for your API/frontend.
     *
     * Example:
     *
     * [
     *   { season: 1, episodes: 11 },
     *   { season: 2, episodes: 10 }
     * ]
     */

    const seasonSummary =
        seasons.map(season => ({
            season:
                Number(season.se) || 1,

            episodes:
                Number(season.maxEp) || 0
        }));
const languages =
    Array.isArray(subject.dubs)
        ? subject.dubs
        : [];

    /*
     * --------------------------------------------------
     * FINAL RESPONSE
     * --------------------------------------------------
     */

    return {

        slug,

        series_id:
            subjectId,

        subjectId,

        subjectType,

        /*
         * Tells us which H5 endpoint succeeded.
         */
        h5_source:
            useSubjectId
                ? "fallback-subject-id"
                : "primary-detail-path",

        watch_url:
            episodes.length > 0
                ? episodes[0].watch
                : `/watch/${slug}/ep-1`,

        ok: true,

        source:
            "aoneroom-h5",

        anikoto_domains: [],


        /*
         * --------------------------------------------------
         * SEASON INFORMATION
         * --------------------------------------------------
         */

        seasons:
            seasonSummary,

        season_count:
            seasonSummary.length,


        /*
         * --------------------------------------------------
         * LANGUAGE AVAILABILITY
         * --------------------------------------------------
         */

        language_availability: {

            sub_episodes:
                subEpisodes,

            dub_episodes:
                dubEpisodes

        },
        
   languages:

        languages.map(dub => ({
            subjectId:
                String(dub.subjectId || ""),

            lanName:
                dub.lanName || "",

            lanCode:
                dub.lanCode || "",

            original:
                Boolean(dub.original),

            type:
                Number(dub.type) || 0,

            detailPath:
                dub.detailPath || ""
        })),
        
        /*
         * --------------------------------------------------
         * ANIME
         * --------------------------------------------------
         */

        anime: {

            id:
                subjectId,

            title,

            alternative:
                title,

            titles:
                title,

            native:
                "",

            slug,

            poster:
                subject.cover?.url ||
                "",

            is_dub:
                dubEpisodes,

            is_sub:
                subEpisodes,

            description:
                subject.description ||
                "",

            aired:
                subject.releaseDate ||
                "",

            season:
                "",

            year,

            duration:
                subject.duration ||
                "0",

            status:
                "",

            score:
                subject.imdbRatingValue ||
                "",

            rating:
                "",

            mal_id:
                "",

            ani_id:
                "",

            episodes:
                String(episodes.length),

            /*
             * Total episode count across all seasons.
             */

            total_episodes:
                episodes.length,

            /*
             * All genres.
             */

            genre:
                genres,

            background_image:
                metadata.image ||
                subject.stills?.url ||
                subject.cover?.url ||
                "",

            updated_at:
                new Date().toISOString(),

            next_air_schedule_time:
                null,

            next_air_ep:
                null,

            terms_by_type: {

                genre:
                    genres,

                producers: [],

                studios: [],

                type: [
                    subjectType === 2
                        ? "TV"
                        : ""
                ].filter(Boolean)

            }

        },

        episodes

    };
}


/*
|--------------------------------------------------------------------------
| MAIN FUNCTION
|--------------------------------------------------------------------------
|
| 1. Try slug-based H5 endpoint.
|
| 2. If it works:
|      subjectId = H5 subjectId
|      URLs DO NOT contain ?subjectId=
|
| 3. If it fails:
|      find anime.id using slug
|      call subjectId H5 endpoint
|      URLs INCLUDE ?subjectId=
|
*/

async function extractSeriesFromH5(slug) {

    if (!slug || typeof slug !== "string") {
        const error =
            new Error("Slug is required");

        error.status = 400;

        throw error;
    }


    /*
     * ======================================================
     * STEP 1
     * ======================================================
     *
     * Try primary endpoint.
     */

    try {

        const data =
            await requestPrimaryH5(slug);


        /*
         * Primary worked.
         *
         * No subjectId parameter is needed
         * in Supaplay URLs.
         */

        return convertH5Series(
            data,
            slug,
            {
                useSubjectId: false
            }
        );

    } catch (primaryError) {

        /*
         * Primary failed.
         *
         * Continue to fallback.
         */

        console.warn(
            `[H5] Primary endpoint failed for ${slug}. ` +
            `Trying subjectId fallback...`
        );
    }


    /*
     * ======================================================
     * STEP 2
     * ======================================================
     *
     * Get subjectId from our anime table.
     */

    const subjectId =
        await getSubjectIdBySlug(slug);


    if (!subjectId) {

        const error =
            new Error(
                `Anime "${slug}" was not found in database, ` +
                `so fallback H5 cannot be requested`
            );

        error.status = 404;

        throw error;
    }


    /*
     * ======================================================
     * STEP 3
     * ======================================================
     *
     * Call:
     *
     * h5.aoneroom.com/.../subject/detail?subjectId=...
     */

    try {

        const data =
            await requestFallbackH5(subjectId);


        /*
         * Fallback worked.
         *
         * Supaplay URLs MUST contain subjectId.
         */

        return convertH5Series(
            data,
            slug,
            {
                useSubjectId: true
            }
        );

    } catch (fallbackError) {

        const error =
            new Error(
                `Both H5 endpoints failed for "${slug}"`
            );

        error.status =
            fallbackError.status || 404;

        error.cause =
            fallbackError;

        throw error;
    }
}
app.get(
  "/api/health",
  (req, res) => {
    return res.json({
      success: true,
      message: "Server is running",
      homepage: "/",

      endpoints: {
        home: "/api/home",

        search:
          "/api/search?keyword=" +
          "one+piece&page=1",

        searchAlias:
          "/api/search/" +
          "one%20piece?page=1",

        genre:
          "/api/genre/action?page=1",

        categoryAlias:
          "/api/category/action?page=1",

        status:
          "/api/status/upcoming?page=1",

        airing:
          "/api/airing?page=1",

        completed:
          "/api/completed?page=1",

        latestUpdated:
          "/api/latest-updated?page=1",

        mostViewed:
          "/api/most-viewed?page=1",

        movie:
          "/api/movie?page=1",

        series:
          "/api/series/" +
          "one-piece-odmau"
      },

      availableStatuses:
        Object.keys(STATUS_PATHS),

      timestamp:
        new Date().toISOString()
    });
  }
);

app.use((req, res) => {
  return sendError(
    res,
    "Route not found",
    404,
    {
      path: req.originalUrl
    }
  );
});

app.use(
  (error, req, res, next) => {
    void next;

    const status =
      Number.isInteger(
        error.status
      ) &&
      error.status >= 400 &&
      error.status < 600
        ? error.status
        : 500;

    console.error(
      `[${new Date().toISOString()}] ` +
        `${req.method} ` +
        `${req.originalUrl}`
    );

    console.error(error);

    return res.status(status).json({
      success: false,

      error:
        error.message ||
        "Internal server error",

      attempts:
        Array.isArray(
          error.attempts
        )
          ? error.attempts
          : undefined
    });
  }
);

app.listen(
  PORT,
  "0.0.0.0",
  () => {
    console.log(
      `Server running on ` +
        `http://0.0.0.0:${PORT}`
    );

    console.log(
      `Homepage: ` +
        `http://localhost:${PORT}/`
    );

    console.log(
      `Home API: ` +
        `http://localhost:${PORT}` +
        `/api/home`
    );

    console.log(
      `Search API: ` +
        `http://localhost:${PORT}` +
        `/api/search?keyword=` +
        `one+piece&page=1`
    );

    console.log(
      `Genre API: ` +
        `http://localhost:${PORT}` +
        `/api/genre/action?page=1`
    );

    console.log(
      `Status API: ` +
        `http://localhost:${PORT}` +
        `/api/status/upcoming?page=1`
    );

    console.log(
      `Series API: ` +
        `http://localhost:${PORT}` +
        `/api/series/one-piece-odmau`
    );
  }
);