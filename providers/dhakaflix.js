/**
 * DhakaFlix BDIX Local Scraper for Nuvio
 *
 * Optimised for sub-second / <1.5s typical responses on Android QuickJS & Hermes:
 * - Concurrent reachability probes start at t=0 alongside TMDB lookup
 * - 24-hour in-memory TMDB title/year cache
 * - Year- & category-narrowed parallel searches (year, year-1, year+1) with root fallback
 * - Early finish: resolves 250 ms after the first server returns valid streams
 * - 2500 ms per-request timeout, 2800 ms hard deadline fallback
 * - Dead-host tracking only on connection errors or failed reachability probes
 * - Plain ES2016/ES2020 Promise chains (no generator transpilation needed)
 */
"use strict";

// =============================================================================
// CONFIGURATION
// =============================================================================

// WARNING: This file lives in a public GitHub repository, so this TMDB API key
// is publicly visible. Replace it with your own free TMDB v3 API key from:
// https://www.themoviedb.org/settings/api
var TMDB_API_KEY = "e80ea2a38c45dc7aaccf08b1babcd3a7";

var TMDB_BASE_URL = "https://api.themoviedb.org/3";

var USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

var TIMING_CONFIG = {
  perRequestTimeoutMs: 2500,
  overallDeadlineMs: 2800,
  earlyFinishGraceMs: 250,
  probeTimeoutMs: 1200,
  tmdbCacheTtlMs: 24 * 60 * 60 * 1000,
  searchCacheTtlMs: 5 * 60 * 1000,
  deadHostTtlMs: 60 * 1000,
  hostAliveTtlMs: 60 * 1000
};

var SERVERS = {
  df14: {
    id: "14",
    name: "DhakaFlix 14",
    mainUrl: "http://172.16.50.14",
    serverName: "DHAKA-FLIX-14",
    mediaTypes: ["movie", "tv"],
    moviePaths: {
      yearTemplates: [
        "/DHAKA-FLIX-14/English Movies (1080p)/({YEAR}) 1080p/",
        "/DHAKA-FLIX-14/Hindi Movies/({YEAR})/",
        "/DHAKA-FLIX-14/SOUTH INDIAN MOVIES/Hindi Dubbed/({YEAR})/",
        "/DHAKA-FLIX-14/SOUTH INDIAN MOVIES/South Movies/{YEAR}/"
      ],
      staticPaths: [
        "/DHAKA-FLIX-14/Animation Movies (1080p)/",
        "/DHAKA-FLIX-14/Animation Movies/",
        "/DHAKA-FLIX-14/IMDb Top-250 Movies/"
      ]
    },
    tvPaths: {
      staticPaths: [
        "/DHAKA-FLIX-14/KOREAN TV & WEB Series/"
      ]
    }
  },
  df7: {
    id: "7",
    name: "DhakaFlix 7",
    mainUrl: "http://172.16.50.7",
    serverName: "DHAKA-FLIX-7",
    mediaTypes: ["movie"],
    moviePaths: {
      yearTemplates: [
        "/DHAKA-FLIX-7/English Movies/({YEAR})/",
        "/DHAKA-FLIX-7/Kolkata Bangla Movies/({YEAR})/"
      ],
      staticPaths: [
        "/DHAKA-FLIX-7/3D Movies/",
        "/DHAKA-FLIX-7/Foreign Language Movies/Japanese Language/",
        "/DHAKA-FLIX-7/Foreign Language Movies/Korean Language/",
        "/DHAKA-FLIX-7/Foreign Language Movies/Bangla Dubbing Movies/",
        "/DHAKA-FLIX-7/Foreign Language Movies/Pakistani Movie/",
        "/DHAKA-FLIX-7/Foreign Language Movies/Chinese Language/"
      ]
    }
  },
  df9: {
    id: "9",
    name: "DhakaFlix 9",
    mainUrl: "http://172.16.50.9",
    serverName: "DHAKA-FLIX-9",
    mediaTypes: ["movie", "tv"],
    moviePaths: {
      yearTemplates: [],
      staticPaths: [
        "/DHAKA-FLIX-9/Documentary/",
        "/DHAKA-FLIX-9/"
      ]
    },
    tvPaths: {
      staticPaths: [
        "/DHAKA-FLIX-9/Anime & Cartoon TV Series/",
        "/DHAKA-FLIX-9/KOREAN TV & WEB Series/",
        "/DHAKA-FLIX-9/Documentary/"
      ]
    }
  },
  df12: {
    id: "12",
    name: "DhakaFlix 12",
    mainUrl: "http://172.16.50.12",
    serverName: "DHAKA-FLIX-12",
    mediaTypes: ["tv"],
    partitions: [
      { test: /^[0-9]/, href: "/DHAKA-FLIX-12/TV-WEB-Series/TV Series ★  0  —  9/" },
      { test: /^[A-L]/i, href: "/DHAKA-FLIX-12/TV-WEB-Series/TV Series ♥  A  —  L/" },
      { test: /^[M-R]/i, href: "/DHAKA-FLIX-12/TV-WEB-Series/TV Series ♦  M  —  R/" },
      { test: /^[S-Z]/i, href: "/DHAKA-FLIX-12/TV-WEB-Series/TV Series ♦  S  —  Z/" }
    ],
    defaultSearchHref: "/DHAKA-FLIX-12/TV-WEB-Series/"
  }
};

// =============================================================================
// PRECOMPILED REGEXES & LOOKUP TABLES
// =============================================================================

var VIDEO_EXT_RE = /\.(mkv|mp4|m4v|avi|webm)(?:[?#].*)?$/i;
var STRIP_EXT_RE = /\.(mkv|mp4|m4v|avi|webm|ts)$/i;
var LEADING_NUM_RE = /^\d{1,3}\.\s*/;
var UNSAFE_FILENAME_CHARS_RE = /[:?*"<>|]/g;
var PUNCT_RE = /[^\w\s]/g;
var MULTI_SPACE_RE = /\s+/g;
var YEAR_RE = /\b(19\d{2}|20\d{2})\b/g;

var SEASON_FOLDER_RE = /(?:season|series|s)\s*0*(\d+)/i;
var EP_SXXEXX_RE = /[sS]0*(\d+)[.\s_-]*[eE]0*(\d+)/;
var EP_X_RE = /\b0*(\d+)[xX]0*(\d+)\b/;
var EP_TAG_RE = /(?:ep|episode|e)[.\s_-]*0*(\d+)\b/i;
var EP_BARE_NUM_RE = /(?:^|[\s._\-\[])0*(\d{1,3})(?:[\s._\-\]]|$)/;

var TR_RE = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
var A_HREF_RE = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i;
var A_GLOBAL_RE = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
var FB_SIZE_RE = /<td[^>]*class=["'][^"']*fb-s[^"']*["'][^>]*>([\s\S]*?)<\/td>/i;
var FOLDER_ALT_RE = /alt=["']folder["']/i;
var FOLDER_CLASS_RE = /class=["'][^"']*folder[^"']*["']/i;
var TAG_STRIP_RE = /<[^>]+>/g;
var LAST_SEGMENT_RE = /.*\/([^\/]+)(?:\/[^\/]*)*$/;
var ORIGIN_PATH_RE = /^(https?:\/\/[^\/]+)(\/[^?]*)?(\?.*)?$/;
var SIZE_STR_RE = /^([0-9.]+)\s*([KMGT]?B?)$/i;

var BOUNDARY_MARKERS_RE = /^(2160p|1080p|1080i|720p|480p|576p|4k|uhd|fhd|hd|sd|cam|hdcam|telesync|bluray|bdrip|brrip|webrip|webdl|web|hdtv|dvdrip|remux|hevc|x265|h265|x264|h264|dual|multi|esub|series|season|complete|repack|proper|extended|imax|unrated|10bit|hdr|hdr10|aac|ddp|dts|hindi|english|bengali|bangla|korean|japanese|tamil|telugu)$/i;
var STOP_WORDS = { the: 1, a: 1, an: 1, of: 1, and: 1, in: 1, to: 1, for: 1, with: 1, by: 1 };

var RES_RANK = { "4K": 40, "1080p": 30, "720p": 20, "HD": 15, "480p": 10, "CAM": 1 };
var SOURCE_RANK = { "REMUX": 6, "BluRay": 5, "WEB-DL": 4, "WEBRip": 3, "HDRip": 2, "DVDRip": 1 };

// =============================================================================
// IN-MEMORY CACHES & REACHABILITY STATE
// =============================================================================

var tmdbCache = new Map();
var searchCache = new Map();
var deadHosts = new Map();
var aliveHosts = new Map();
var lastTimings = null;

function getCache(cache, key) {
  var entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function setCache(cache, key, value, ttlMs, maxEntries) {
  if (cache.size >= maxEntries) {
    var oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { value: value, expiresAt: Date.now() + ttlMs });
}

function isHostDead(mainUrl) {
  var until = deadHosts.get(mainUrl);
  if (!until) return false;
  if (Date.now() > until) {
    deadHosts.delete(mainUrl);
    return false;
  }
  return true;
}

function isHostAliveRecently(mainUrl) {
  var until = aliveHosts.get(mainUrl);
  if (!until) return false;
  if (Date.now() > until) {
    aliveHosts.delete(mainUrl);
    return false;
  }
  return true;
}

function markHostDead(mainUrl) {
  aliveHosts.delete(mainUrl);
  deadHosts.set(mainUrl, Date.now() + TIMING_CONFIG.deadHostTtlMs);
}

function markHostAlive(mainUrl) {
  deadHosts.delete(mainUrl);
  aliveHosts.set(mainUrl, Date.now() + TIMING_CONFIG.hostAliveTtlMs);
}

function isTimeoutError(err) {
  if (!err) return false;
  if (err.isTimeout) return true;
  var name = err.name || "";
  var msg = String(err.message || "");
  return (
    name === "AbortError" ||
    name === "TimeoutError" ||
    /timeout|timed out|aborted/i.test(msg)
  );
}

// =============================================================================
// NETWORK HELPERS (QuickJS / Hermes Safe)
// =============================================================================

function allSettledCompat(promises) {
  return Promise.all(
    promises.map(function (p) {
      return Promise.resolve(p).then(
        function (value) { return { status: "fulfilled", value: value }; },
        function (reason) { return { status: "rejected", reason: reason }; }
      );
    })
  );
}

function fetchWithTimeout(url, options, timeoutMs, runContext) {
  if (timeoutMs <= 0) {
    var dErr = new Error("Deadline exceeded");
    dErr.isTimeout = true;
    return Promise.reject(dErr);
  }

  return new Promise(function (resolve, reject) {
    var settled = false;
    var controller = null;
    var timer = null;

    var reqOptions = {};
    if (options) {
      for (var k in options) {
        if (Object.prototype.hasOwnProperty.call(options, k)) {
          reqOptions[k] = options[k];
        }
      }
    }

    if (typeof AbortController !== "undefined") {
      try {
        controller = new AbortController();
        reqOptions.signal = controller.signal;
      } catch (e) {
        controller = null;
      }
    }

    reqOptions.headers = Object.assign(
      { "User-Agent": USER_AGENT, "Accept": "*/*" },
      reqOptions.headers || {}
    );

    var abortEntry = null;
    if (runContext && controller) {
      abortEntry = {
        abort: function () {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { controller.abort(); } catch (e) {}
          var cErr = new Error("Cancelled by early finish");
          cErr.isCancelled = true;
          reject(cErr);
        }
      };
      runContext.activeRequests.add(abortEntry);
    }

    function cleanup() {
      clearTimeout(timer);
      if (runContext && abortEntry) {
        runContext.activeRequests.delete(abortEntry);
      }
    }

    timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      cleanup();
      if (controller) {
        try { controller.abort(); } catch (e) {}
      }
      var tErr = new Error("Request timeout (" + timeoutMs + "ms)");
      tErr.isTimeout = true;
      reject(tErr);
    }, timeoutMs);

    fetch(url, reqOptions)
      .then(function (res) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(res);
      })
      .catch(function (err) {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      });
  });
}

/**
 * Cheap HEAD reachability probe (runs in parallel with TMDB at t=0).
 * Marks host dead on connection failure or probe timeout, never blocks healthy servers.
 */
function probeHost(server, timings, runContext) {
  if (isHostDead(server.mainUrl) || isHostAliveRecently(server.mainUrl)) {
    return Promise.resolve(!isHostDead(server.mainUrl));
  }

  var tStart = Date.now();
  var probeUrl = server.mainUrl + "/" + server.serverName + "/";

  return fetchWithTimeout(
    probeUrl,
    { method: "HEAD" },
    TIMING_CONFIG.probeTimeoutMs,
    runContext
  )
    .then(function (res) {
      var ms = Date.now() - tStart;
      if (res && res.status >= 500) {
        markHostDead(server.mainUrl);
        timings.probes[server.id] = { ms: ms, ok: false, status: res.status };
        return false;
      }
      markHostAlive(server.mainUrl);
      timings.probes[server.id] = { ms: ms, ok: true, status: res ? res.status : 200 };
      return true;
    })
    .catch(function (err) {
      var ms = Date.now() - tStart;
      if (!err || !err.isCancelled) {
        markHostDead(server.mainUrl);
        timings.probes[server.id] = { ms: ms, ok: false, error: err ? err.message : "probe failed" };
      }
      return false;
    });
}

// =============================================================================
// TMDB RESOLUTION (24-HOUR IN-MEMORY CACHE)
// =============================================================================

function resolveTmdb(tmdbId, type, deadlineAt, timings, runContext) {
  var cacheKey = type + ":" + tmdbId;
  var cached = getCache(tmdbCache, cacheKey);
  if (cached) {
    timings.tmdbMs = 0;
    timings.tmdbCached = true;
    return Promise.resolve(cached);
  }

  var tStart = Date.now();
  var remaining = deadlineAt - tStart;
  var timeoutMs = Math.min(TIMING_CONFIG.perRequestTimeoutMs, remaining);
  var url = TMDB_BASE_URL + "/" + type + "/" + encodeURIComponent(String(tmdbId)) + "?api_key=" + TMDB_API_KEY;

  return fetchWithTimeout(url, { method: "GET" }, timeoutMs, runContext)
    .then(function (res) {
      if (!res.ok) {
        throw new Error("TMDB HTTP " + res.status);
      }
      return res.json();
    })
    .then(function (data) {
      timings.tmdbMs = Date.now() - tStart;
      if (!data) return null;

      var title = type === "tv" ? (data.name || data.original_name || "") : (data.title || data.original_title || "");
      var originalTitle = type === "tv" ? (data.original_name || "") : (data.original_title || "");
      var dateStr = type === "tv" ? data.first_air_date : data.release_date;
      var year = dateStr ? String(dateStr).split("-")[0] : "";

      if (!title) return null;
      var meta = {
        title: title,
        originalTitle: originalTitle,
        year: year,
        originalLanguage: (data.original_language || "").toLowerCase()
      };
      setCache(tmdbCache, cacheKey, meta, TIMING_CONFIG.tmdbCacheTtlMs, 500);
      return meta;
    })
    .catch(function () {
      timings.tmdbMs = Date.now() - tStart;
      return null;
    });
}

// =============================================================================
// URL, QUERY & TITLE HELPERS
// =============================================================================

function sanitizePrimaryQuery(title) {
  if (!title) return "";
  return title
    .replace(UNSAFE_FILENAME_CHARS_RE, " ")
    .replace(MULTI_SPACE_RE, " ")
    .trim();
}

function buildFallbackQuery(meta, primaryQuery) {
  if (!meta || !meta.title) return "";

  var stripped = meta.title
    .replace(/&/g, " and ")
    .replace(PUNCT_RE, " ")
    .replace(MULTI_SPACE_RE, " ")
    .trim();

  if (stripped && stripped.toLowerCase() !== primaryQuery.toLowerCase()) {
    return stripped;
  }

  if (meta.originalTitle && meta.originalTitle !== meta.title && /^[\x00-\x7F]+$/.test(meta.originalTitle)) {
    var cleanOrig = sanitizePrimaryQuery(meta.originalTitle);
    if (cleanOrig && cleanOrig.toLowerCase() !== primaryQuery.toLowerCase()) {
      return cleanOrig;
    }
  }

  if (meta.year && primaryQuery.indexOf(meta.year) === -1) {
    return primaryQuery + " " + meta.year;
  }

  return "";
}

function nameFromUrl(href) {
  if (!href) return "";
  var decoded = href;
  try { decoded = decodeURIComponent(href); } catch (e) {}
  var match = decoded.match(LAST_SEGMENT_RE);
  return match && match[1] ? match[1] : decoded;
}

function safeEncodeUriSegment(segment) {
  if (!segment) return "";
  var decoded = segment;
  try { decoded = decodeURIComponent(segment); } catch (e) {}
  return encodeURIComponent(decoded).replace(/[!'()*]/g, function (c) {
    return "%" + c.charCodeAt(0).toString(16).toUpperCase();
  });
}

function normalizeStreamUrl(baseUrl, rawPath) {
  if (!rawPath) return "";
  var fullUrl = /^https?:\/\//i.test(rawPath)
    ? rawPath
    : baseUrl.replace(/\/+$/, "") + "/" + rawPath.replace(/^\/+/, "");

  var sanitized = fullUrl.replace(/#/g, "%23");
  var match = sanitized.match(ORIGIN_PATH_RE);
  if (!match) return sanitized;

  var origin = match[1];
  var pathname = match[2] || "/";
  var search = match[3] || "";
  var encodedPath = pathname.split("/").map(safeEncodeUriSegment).join("/");
  return origin + encodedPath + search;
}

function isVideoFile(pathOrName) {
  return Boolean(pathOrName && VIDEO_EXT_RE.test(pathOrName));
}

function cleanFileName(fileName) {
  if (!fileName) return "Direct Stream";
  var name = fileName;
  try { name = decodeURIComponent(fileName); } catch (e) {}
  return name.replace(STRIP_EXT_RE, "").replace(/[._]/g, " ").replace(MULTI_SPACE_RE, " ").trim();
}

function tokenize(str) {
  return String(str || "")
    .toLowerCase()
    .replace(PUNCT_RE, " ")
    .split(MULTI_SPACE_RE)
    .filter(Boolean);
}

function isTitleMatch(candidateName, targetTitle, targetYear, mediaType) {
  if (!candidateName || !targetTitle) return false;

  var cleaned = candidateName
    .replace(STRIP_EXT_RE, "")
    .replace(LEADING_NUM_RE, "");

  var targetTokens = tokenize(targetTitle);
  if (targetTokens.length === 0) return false;

  var targetSet = {};
  var sigTarget = [];
  for (var i = 0; i < targetTokens.length; i++) {
    targetSet[targetTokens[i]] = true;
    if (!STOP_WORDS[targetTokens[i]]) sigTarget.push(targetTokens[i]);
  }
  var reqTokens = sigTarget.length > 0 ? sigTarget : targetTokens;

  var candTokens = tokenize(cleaned);
  var prefixTokens = [];
  for (var j = 0; j < candTokens.length; j++) {
    var tok = candTokens[j];
    if (!targetSet[tok]) {
      if (/^(19\d{2}|20\d{2})$/.test(tok)) break;
      if (/^s\d+(?:e\d+)?$/i.test(tok) || /^\d+x\d+$/i.test(tok)) break;
      if (BOUNDARY_MARKERS_RE.test(tok)) break;
    }
    prefixTokens.push(tok);
  }

  for (var k = 0; k < reqTokens.length; k++) {
    if (prefixTokens.indexOf(reqTokens[k]) === -1) return false;
  }

  if (mediaType === "movie" && targetYear) {
    var years = candidateName.match(YEAR_RE);
    if (years && years.length > 0) {
      var tgt = parseInt(targetYear, 10);
      var closeYear = false;
      for (var y = 0; y < years.length; y++) {
        if (Math.abs(parseInt(years[y], 10) - tgt) <= 1) {
          closeYear = true;
          break;
        }
      }
      if (!closeYear) return false;
    }
  }

  var remaining = prefixTokens.slice();
  for (var m = 0; m < targetTokens.length; m++) {
    var idx = remaining.indexOf(targetTokens[m]);
    if (idx !== -1) remaining.splice(idx, 1);
  }
  for (var n = 0; n < remaining.length; n++) {
    if (!STOP_WORDS[remaining[n]]) return false;
  }

  return true;
}

function scoreFolderMatch(name, title, year) {
  var score = 0;
  var lower = name.toLowerCase();
  if (lower.indexOf(title.toLowerCase()) !== -1) score += 50;
  if (year && lower.indexOf(year) !== -1) score += 30;
  if (lower.indexOf("2160p") !== -1 || lower.indexOf("4k") !== -1) score += 15;
  else if (lower.indexOf("1080p") !== -1) score += 10;
  if (lower.indexOf("bluray") !== -1) score += 5;
  return score;
}

// =============================================================================
// TV SEASON & EPISODE MATCHING
// =============================================================================

function matchesSeasonFolder(folderName, targetSeason) {
  if (!folderName) return false;
  var m = folderName.match(SEASON_FOLDER_RE);
  return Boolean(m && parseInt(m[1], 10) === targetSeason);
}

function matchesEpisodeFile(fileName, targetSeason, targetEpisode, isInSeasonFolder) {
  if (!fileName) return false;

  var m1 = fileName.match(EP_SXXEXX_RE);
  if (m1) {
    return parseInt(m1[1], 10) === targetSeason && parseInt(m1[2], 10) === targetEpisode;
  }

  var m2 = fileName.match(EP_X_RE);
  if (m2) {
    return parseInt(m2[1], 10) === targetSeason && parseInt(m2[2], 10) === targetEpisode;
  }

  if (isInSeasonFolder) {
    var m3 = fileName.match(EP_TAG_RE);
    if (m3) return parseInt(m3[1], 10) === targetEpisode;

    var m4 = fileName.match(EP_BARE_NUM_RE);
    if (m4) return parseInt(m4[1], 10) === targetEpisode;
  }

  return false;
}

// =============================================================================
// METADATA PARSER & STREAM BUILDER
// =============================================================================

function parseSizeToBytes(sizeInput) {
  if (typeof sizeInput === "number" && !isNaN(sizeInput) && sizeInput > 0) {
    return Math.round(sizeInput);
  }
  if (typeof sizeInput !== "string") return null;

  var clean = sizeInput.trim().replace(/,/g, "");
  var match = clean.match(SIZE_STR_RE);
  if (!match) return null;

  var val = parseFloat(match[1]);
  if (isNaN(val) || val <= 0) return null;

  var unit = (match[2] || "").toUpperCase();
  if (unit === "TB" || unit === "T") return Math.round(val * 1099511627776);
  if (unit === "GB" || unit === "G") return Math.round(val * 1073741824);
  if (unit === "MB" || unit === "M") return Math.round(val * 1048576);
  if (unit === "KB" || unit === "K") return Math.round(val * 1024);
  if (val > 100000) return Math.round(val);
  return null;
}

function formatBytes(bytes) {
  if (typeof bytes !== "number" || isNaN(bytes) || bytes <= 0) return null;
  var gb = bytes / 1073741824;
  if (gb >= 1) return parseFloat(gb >= 10 ? gb.toFixed(1) : gb.toFixed(2)) + " GB";
  var mb = bytes / 1048576;
  if (mb >= 1) return Math.round(mb) + " MB";
  return Math.round(bytes / 1024) + " KB";
}

function parseMediaMetadata(filePathOrUrl, sizeInput) {
  var fullPath = filePathOrUrl || "";
  try { fullPath = decodeURIComponent(fullPath); } catch (e) {}

  var rawFileName = nameFromUrl(fullPath);
  var fullLower = fullPath.toLowerCase();
  var fileLower = rawFileName.toLowerCase();

  var resolution = "HD";
  if (/\b(2160p|4k|uhd)\b/i.test(fullLower)) resolution = "4K";
  else if (/\b(1080p|1080i|fhd)\b/i.test(fullLower)) resolution = "1080p";
  else if (/\b720p\b/i.test(fullLower)) resolution = "720p";
  else if (/\b(480p|576p|sd)\b/i.test(fullLower)) resolution = "480p";
  else if (/\b(cam|hdcam|telesync)\b/i.test(fullLower)) resolution = "CAM";

  var source = null;
  if (/\b(remux|bdremux)\b/i.test(fileLower)) source = "REMUX";
  else if (/\b(bluray|blu[- ]ray|bdrip|brrip)\b/i.test(fileLower)) source = "BluRay";
  else if (/\b(web[- ]dl|webdl|amzn[- ]web|nf[- ]web|dsnp[- ]web|hmax[- ]web)\b/i.test(fileLower)) source = "WEB-DL";
  else if (/\b(webrip|web[- ]rip)\b/i.test(fileLower)) source = "WEBRip";
  else if (/\b(hdrip|hdtv)\b/i.test(fileLower)) source = "HDRip";
  else if (/\b(dvdrip|dvd[- ]rip|dvd)\b/i.test(fileLower)) source = "DVDRip";

  var videoCodec = null;
  if (/\b(av1|av01)\b/i.test(fileLower)) videoCodec = "AV1";
  else if (/\b(x265|h265|h\.265|hevc)\b/i.test(fileLower)) videoCodec = "HEVC";
  else if (/\b(x264|h264|h\.264|avc)\b/i.test(fileLower)) videoCodec = "x264";

  var tags = [];
  if (/\b(10bit|10[- ]bit)\b/i.test(fileLower)) tags.push("10bit");
  if (/\b(dv|dovi|dolby[- ]vision)\b/i.test(fileLower)) tags.push("DV");
  if (/\b(hdr10\+|hdr10plus)\b/i.test(fileLower)) tags.push("HDR10+");
  else if (/\bhdr10\b/i.test(fileLower)) tags.push("HDR10");
  else if (/\bhdr\b/i.test(fileLower)) tags.push("HDR");

  var audio = null;
  if (/\b(truehd|true[- ]hd)\b/i.test(fileLower)) audio = "TrueHD";
  else if (/\b(dts[- ]?hd[- .]?ma|dtshd)\b/i.test(fileLower)) audio = "DTS-HD MA";
  else if (/\b(ddp\b|dd\+|ddplus|eac3)\b/i.test(fileLower)) audio = "DDP";
  else if (/\b(dd\b|ac3)\b/i.test(fileLower)) audio = "AC3";
  else if (/\bflac\b/i.test(fileLower)) audio = "FLAC";
  else if (/\baac\b/i.test(fileLower)) audio = "AAC";

  if (/\batmos\b/i.test(fileLower)) {
    audio = audio ? audio + " Atmos" : "Atmos";
  }

  var isDual = /\b(dual[- ]audio|dual)\b/i.test(fullLower);
  var isMulti = /\b(multi[- ]audio|multi)\b/i.test(fullLower);
  var sizeBytes = parseSizeToBytes(sizeInput);
  var formattedSize = sizeBytes ? formatBytes(sizeBytes) : (typeof sizeInput === "string" && sizeInput.trim() ? sizeInput.trim() : null);

  return {
    resolution: resolution,
    source: source,
    videoCodec: videoCodec,
    extraTags: tags,
    audio: audio,
    audioLabel: isDual ? "Dual Audio" : (isMulti ? "Multi Audio" : null),
    filename: cleanFileName(rawFileName),
    sizeBytes: sizeBytes,
    formattedSize: formattedSize
  };
}

function buildStreamObject(server, fileHref, sizeInput) {
  var meta = parseMediaMetadata(fileHref, sizeInput);
  var directUrl = normalizeStreamUrl(server.mainUrl, fileHref);

  var line1Parts = [meta.resolution];
  if (meta.source) line1Parts.push(meta.source);
  if (meta.videoCodec) line1Parts.push(meta.videoCodec);
  if (meta.extraTags.length > 0) line1Parts.push(meta.extraTags.join(" "));

  var line2Parts = [];
  if (meta.formattedSize) line2Parts.push(meta.formattedSize);
  if (meta.audio) line2Parts.push(meta.audio);
  if (meta.audioLabel) line2Parts.push(meta.audioLabel);

  var titleLines = ["[" + server.name + "] " + line1Parts.join(" • ")];
  if (line2Parts.length > 0) titleLines.push(line2Parts.join(" • "));
  if (meta.filename) titleLines.push(meta.filename);

  var streamObj = {
    name: "DhakaFlix " + meta.resolution,
    provider: server.name,
    title: titleLines.join("\n"),
    url: directUrl,
    quality: meta.resolution,
    headers: {
      "User-Agent": USER_AGENT,
      "Referer": server.mainUrl + "/"
    },
    behaviorHints: {
      filename: meta.filename
    },
    _sortMeta: {
      source: meta.source,
      sizeBytes: meta.sizeBytes || 0
    }
  };

  if (meta.formattedSize) streamObj.size = meta.formattedSize;
  if (meta.sizeBytes) streamObj.behaviorHints.videoSize = meta.sizeBytes;

  return streamObj;
}

function sortStreams(streams) {
  if (!streams || streams.length <= 1) return streams || [];
  return streams.slice().sort(function (a, b) {
    var aRes = RES_RANK[a.quality] || 0;
    var bRes = RES_RANK[b.quality] || 0;
    if (bRes !== aRes) return bRes - aRes;

    var aSrc = (a._sortMeta && SOURCE_RANK[a._sortMeta.source]) || 0;
    var bSrc = (b._sortMeta && SOURCE_RANK[b._sortMeta.source]) || 0;
    if (bSrc !== aSrc) return bSrc - aSrc;

    var aSize = (a._sortMeta && a._sortMeta.sizeBytes) || 0;
    var bSize = (b._sortMeta && b._sortMeta.sizeBytes) || 0;
    return bSize - aSize;
  });
}

function finalizeStreams(streams) {
  var sorted = sortStreams(streams);
  for (var i = 0; i < sorted.length; i++) {
    delete sorted[i]._sortMeta;
  }
  return sorted;
}

// =============================================================================
// H5AI SEARCH & NARROWED PATH ROUTING
// =============================================================================

function getServerSearchHref(server, title) {
  if (server.partitions && title) {
    var trimmed = title.trim();
    for (var i = 0; i < server.partitions.length; i++) {
      if (server.partitions[i].test.test(trimmed)) {
        return server.partitions[i].href;
      }
    }
    return server.defaultSearchHref || "/" + server.serverName + "/";
  }
  return "/" + server.serverName + "/";
}

function getNarrowedSearchHrefs(server, type, query, yearStr) {
  var rootHref = "/" + server.serverName + "/";
  var seen = {};
  var hrefs = [];

  function addHref(h) {
    if (h && !seen[h]) {
      seen[h] = true;
      hrefs.push(h);
    }
  }

  if (type === "tv") {
    if (server.partitions) {
      addHref(getServerSearchHref(server, query));
      return hrefs;
    }
    if (server.tvPaths && server.tvPaths.staticPaths) {
      for (var t = 0; t < server.tvPaths.staticPaths.length; t++) {
        addHref(server.tvPaths.staticPaths[t]);
      }
      return hrefs;
    }
    return [rootHref];
  }

  // Movie narrowed paths
  var mp = server.moviePaths;
  if (!mp) return [rootHref];

  var yearNum = yearStr ? parseInt(yearStr, 10) : NaN;
  if (!isNaN(yearNum) && yearNum >= 1900 && mp.yearTemplates) {
    var years = [yearNum, yearNum - 1, yearNum + 1];
    for (var i = 0; i < mp.yearTemplates.length; i++) {
      var tmpl = mp.yearTemplates[i];
      for (var y = 0; y < years.length; y++) {
        addHref(tmpl.replace("{YEAR}", String(years[y])));
      }
    }
  }

  if (mp.staticPaths) {
    for (var s = 0; s < mp.staticPaths.length; s++) {
      addHref(mp.staticPaths[s]);
    }
  }

  // If year wasn't available and there are no static paths, use root
  return hrefs.length > 0 ? hrefs : [rootHref];
}

function searchPath(server, query, searchHref, deadlineAt, runContext) {
  var cacheKey = server.id + "|" + searchHref + "|" + query.toLowerCase();
  var cached = getCache(searchCache, cacheKey);
  if (cached) {
    return Promise.resolve({ items: cached, cached: true, error: null, timedOut: false });
  }

  var timeoutMs = Math.min(TIMING_CONFIG.perRequestTimeoutMs, deadlineAt - Date.now());
  if (timeoutMs <= 0) {
    return Promise.resolve({ items: [], cached: false, error: "deadline", timedOut: true });
  }

  var url = server.mainUrl + "/" + server.serverName + "/";
  var body = JSON.stringify({
    action: "get",
    search: {
      href: searchHref,
      pattern: query,
      ignorecase: true
    }
  });

  return fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Referer": url
      },
      body: body
    },
    timeoutMs,
    runContext
  )
    .then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    })
    .then(function (data) {
      var items = data && Array.isArray(data.search) ? data.search : [];
      markHostAlive(server.mainUrl);
      setCache(searchCache, cacheKey, items, TIMING_CONFIG.searchCacheTtlMs, 250);
      return { items: items, cached: false, error: null, timedOut: false };
    })
    .catch(function (err) {
      if (err && err.isCancelled) {
        return { items: [], cached: false, error: "cancelled", timedOut: false };
      }
      if (isTimeoutError(err)) {
        // Do NOT mark host dead simply because a search timed out / was slow
        return { items: [], cached: false, error: err.message, timedOut: true };
      }
      // Genuine connection / network error -> mark host dead
      markHostDead(server.mainUrl);
      return { items: [], cached: false, error: err ? err.message : "network error", timedOut: false };
    });
}

function resolveRelativeHref(baseHref, relHref) {
  if (relHref.charAt(0) === "/") return relHref;
  if (/^https?:\/\//i.test(relHref)) {
    var m = relHref.match(/^https?:\/\/[^\/]+(\/.*)$/);
    return m ? m[1] : relHref;
  }
  var cleanBase = baseHref.charAt(baseHref.length - 1) === "/" ? baseHref : baseHref + "/";
  return cleanBase + relHref;
}

function isParentEntry(rawText, rawHref, baseHref) {
  var lower = rawText.toLowerCase();
  return (
    rawText === ".." ||
    rawText === "../" ||
    lower === "parent directory" ||
    rawHref === ".." ||
    rawHref === "../" ||
    rawHref.slice(-4) === "/../" ||
    rawHref === baseHref
  );
}

function parseDirectoryHtml(html, baseHref) {
  var folders = [];
  var files = [];
  TR_RE.lastIndex = 0;
  var trMatch;
  var foundTr = false;

  while ((trMatch = TR_RE.exec(html)) !== null) {
    foundTr = true;
    var row = trMatch[1];
    var aMatch = row.match(A_HREF_RE);
    if (!aMatch) continue;

    var rawHref = aMatch[1];
    var rawText = aMatch[2].replace(TAG_STRIP_RE, "").trim();
    if (isParentEntry(rawText, rawHref, baseHref)) continue;

    var resolved = resolveRelativeHref(baseHref, rawHref);
    var isFolder = FOLDER_ALT_RE.test(row) || FOLDER_CLASS_RE.test(row) || resolved.slice(-1) === "/";

    if (isFolder) {
      folders.push({ name: rawText || nameFromUrl(resolved), href: resolved });
    } else if (isVideoFile(resolved)) {
      var sizeMatch = row.match(FB_SIZE_RE);
      var rawSize = sizeMatch ? sizeMatch[1].replace(TAG_STRIP_RE, "").trim() : null;
      files.push({
        name: rawText || nameFromUrl(resolved),
        href: resolved,
        size: rawSize
      });
    }
  }

  if (!foundTr || (folders.length === 0 && files.length === 0)) {
    A_GLOBAL_RE.lastIndex = 0;
    var aMatch2;
    while ((aMatch2 = A_GLOBAL_RE.exec(html)) !== null) {
      var href2 = aMatch2[1];
      var text2 = aMatch2[2].replace(TAG_STRIP_RE, "").trim();
      if (isParentEntry(text2, href2, baseHref)) continue;
      var resolved2 = resolveRelativeHref(baseHref, href2);
      if (isVideoFile(resolved2)) {
        files.push({ name: text2 || nameFromUrl(resolved2), href: resolved2, size: null });
      } else if (resolved2.slice(-1) === "/" && resolved2.indexOf("?C=") === -1 && resolved2.indexOf("?N=") === -1) {
        folders.push({ name: text2 || nameFromUrl(resolved2), href: resolved2 });
      }
    }
  }

  return { folders: folders, files: files };
}

function fetchDirectoryEntries(server, folderHref, deadlineAt, runContext) {
  var timeoutMs = Math.min(TIMING_CONFIG.perRequestTimeoutMs, deadlineAt - Date.now());
  if (timeoutMs <= 100) return Promise.resolve({ folders: [], files: [] });

  var url = normalizeStreamUrl(server.mainUrl, folderHref);
  return fetchWithTimeout(
    url,
    {
      method: "GET",
      headers: { "Referer": server.mainUrl + "/" }
    },
    timeoutMs,
    runContext
  )
    .then(function (res) {
      if (!res.ok) return { folders: [], files: [] };
      return res.text().then(function (html) {
        return parseDirectoryHtml(html, folderHref);
      });
    })
    .catch(function () {
      return { folders: [], files: [] };
    });
}

// =============================================================================
// STREAM EXTRACTION PER SERVER
// =============================================================================

function pushStream(server, fileHref, sizeInput, collected, seenUrls) {
  var stream = buildStreamObject(server, fileHref, sizeInput);
  if (stream.url && !seenUrls.has(stream.url)) {
    seenUrls.add(stream.url);
    collected.push(stream);
    return true;
  }
  return false;
}

function extractMovieFromItems(server, items, meta, deadlineAt, collected, seenUrls, runContext) {
  var added = 0;
  var candidateFolders = [];

  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    if (!item || !item.href) continue;
    var rawName = nameFromUrl(item.href);

    if (isVideoFile(item.href)) {
      if (isTitleMatch(rawName, meta.title, meta.year, "movie")) {
        if (pushStream(server, item.href, item.size, collected, seenUrls)) {
          added++;
        }
      }
    } else if (item.size == null || item.href.slice(-1) === "/") {
      if (isTitleMatch(rawName, meta.title, meta.year, "movie")) {
        candidateFolders.push({
          href: item.href,
          score: scoreFolderMatch(rawName, meta.title, meta.year)
        });
      }
    }
  }

  if (added > 0 || candidateFolders.length === 0 || deadlineAt - Date.now() <= 200) {
    return Promise.resolve(added);
  }

  candidateFolders.sort(function (a, b) { return b.score - a.score; });
  var topFolders = candidateFolders.slice(0, 2);

  return allSettledCompat(
    topFolders.map(function (f) { return fetchDirectoryEntries(server, f.href, deadlineAt, runContext); })
  ).then(function (results) {
    var folderAdded = 0;
    for (var r = 0; r < results.length; r++) {
      if (results[r].status !== "fulfilled" || !results[r].value) continue;
      var files = results[r].value.files || [];
      for (var f = 0; f < files.length; f++) {
        if (isVideoFile(files[f].href)) {
          if (pushStream(server, files[f].href, files[f].size, collected, seenUrls)) {
            folderAdded++;
          }
        }
      }
    }
    return added + folderAdded;
  });
}

function pathMatchesTitle(href, targetTitle) {
  var decoded = href;
  try { decoded = decodeURIComponent(href); } catch (e) {}
  var parts = decoded.split("/").filter(Boolean);
  var checked = 0;
  for (var i = parts.length - 2; i >= 0 && checked < 2; i--) {
    var seg = parts[i];
    if (SEASON_FOLDER_RE.test(seg)) continue;
    checked++;
    if (isTitleMatch(seg, targetTitle, null, "tv")) return true;
  }
  return false;
}

function addMatchingEpisodes(server, files, targetSeason, targetEpisode, isInSeasonFolder, collected, seenUrls) {
  var added = 0;
  for (var i = 0; i < files.length; i++) {
    if (matchesEpisodeFile(files[i].name, targetSeason, targetEpisode, isInSeasonFolder)) {
      if (pushStream(server, files[i].href, files[i].size, collected, seenUrls)) {
        added++;
      }
    }
  }
  return added;
}

function extractTvFromItems(server, items, meta, targetSeason, targetEpisode, deadlineAt, collected, seenUrls, runContext) {
  var added = 0;
  var seasonFolders = [];
  var showFolders = [];

  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    if (!item || !item.href) continue;
    var rawName = nameFromUrl(item.href);

    if (isVideoFile(item.href)) {
      if (
        matchesEpisodeFile(rawName, targetSeason, targetEpisode, false) &&
        (isTitleMatch(rawName, meta.title, null, "tv") || pathMatchesTitle(item.href, meta.title))
      ) {
        if (pushStream(server, item.href, item.size, collected, seenUrls)) {
          added++;
        }
      }
      continue;
    }

    if (item.size == null || item.href.slice(-1) === "/") {
      if (matchesSeasonFolder(rawName, targetSeason) && pathMatchesTitle(item.href, meta.title)) {
        seasonFolders.push({ href: item.href });
      } else if (isTitleMatch(rawName, meta.title, null, "tv")) {
        showFolders.push({
          href: item.href,
          score: scoreFolderMatch(rawName, meta.title, meta.year)
        });
      }
    }
  }

  if (added > 0 || deadlineAt - Date.now() <= 200) {
    return Promise.resolve(added);
  }

  if (seasonFolders.length > 0) {
    return allSettledCompat(
      seasonFolders.slice(0, 2).map(function (sf) {
        return fetchDirectoryEntries(server, sf.href, deadlineAt, runContext);
      })
    ).then(function (results) {
      var seasonAdded = 0;
      for (var r = 0; r < results.length; r++) {
        if (results[r].status !== "fulfilled" || !results[r].value) continue;
        seasonAdded += addMatchingEpisodes(server, results[r].value.files || [], targetSeason, targetEpisode, true, collected, seenUrls);
      }
      return added + seasonAdded;
    });
  }

  if (showFolders.length === 0) return Promise.resolve(added);

  showFolders.sort(function (a, b) { return b.score - a.score; });
  return fetchDirectoryEntries(server, showFolders[0].href, deadlineAt, runContext).then(function (entries) {
    var folders = entries.folders || [];
    var files = entries.files || [];

    var targetFolder = null;
    for (var i = 0; i < folders.length; i++) {
      if (matchesSeasonFolder(folders[i].name, targetSeason)) {
        targetFolder = folders[i];
        break;
      }
    }

    if (targetFolder && deadlineAt - Date.now() > 150) {
      return fetchDirectoryEntries(server, targetFolder.href, deadlineAt, runContext).then(function (seasonEntries) {
        return added + addMatchingEpisodes(server, seasonEntries.files || [], targetSeason, targetEpisode, true, collected, seenUrls);
      });
    }

    if (folders.length === 0 && files.length > 0) {
      return added + addMatchingEpisodes(server, files, targetSeason, targetEpisode, false, collected, seenUrls);
    }

    return added;
  });
}

function extractItems(server, items, meta, type, targetSeason, targetEpisode, deadlineAt, collected, seenUrls, runContext) {
  if (!items || items.length === 0) return Promise.resolve(0);
  if (type === "movie") {
    return extractMovieFromItems(server, items, meta, deadlineAt, collected, seenUrls, runContext);
  }
  return extractTvFromItems(server, items, meta, targetSeason, targetEpisode, deadlineAt, collected, seenUrls, runContext);
}

function mergeSearchOutcomes(outcomes) {
  var merged = [];
  var seenHrefs = {};
  var allCached = outcomes.length > 0;
  var hadConnectionErr = false;
  var hadTimeout = false;
  var lastErr = null;

  for (var i = 0; i < outcomes.length; i++) {
    var o = outcomes[i];
    if (!o.cached) allCached = false;
    if (o.timedOut) hadTimeout = true;
    else if (o.error && o.error !== "cancelled") {
      hadConnectionErr = true;
      lastErr = o.error;
    }
    var items = o.items || [];
    for (var j = 0; j < items.length; j++) {
      var item = items[j];
      if (item && item.href && !seenHrefs[item.href]) {
        seenHrefs[item.href] = true;
        merged.push(item);
      }
    }
  }

  return {
    items: merged,
    allCached: allCached,
    hadConnectionErr: hadConnectionErr,
    hadTimeout: hadTimeout,
    lastErr: lastErr
  };
}

function processServer(server, query, meta, type, targetSeason, targetEpisode, deadlineAt, collected, seenUrls, timings, runContext, onServerStreams) {
  if (runContext.finished || isHostDead(server.mainUrl)) {
    if (isHostDead(server.mainUrl)) {
      timings.servers[server.id] = { ms: 0, skipped: "dead-host" };
    }
    return Promise.resolve();
  }

  var tStart = Date.now();
  var rootHref = "/" + server.serverName + "/";
  var narrowedHrefs = getNarrowedSearchHrefs(server, type, query, meta.year);
  var isAlreadyRoot = narrowedHrefs.length === 1 && narrowedHrefs[0] === rootHref;

  return Promise.all(
    narrowedHrefs.map(function (href) {
      return searchPath(server, query, href, deadlineAt, runContext);
    })
  )
    .then(function (outcomes) {
      var summary = mergeSearchOutcomes(outcomes);
      return extractItems(
        server,
        summary.items,
        meta,
        type,
        targetSeason,
        targetEpisode,
        deadlineAt,
        collected,
        seenUrls,
        runContext
      ).then(function (addedCount) {
        if (addedCount > 0) {
          timings.servers[server.id] = {
            ms: Date.now() - tStart,
            cached: summary.allCached,
            items: summary.items.length,
            streams: addedCount,
            narrowedPaths: narrowedHrefs.length,
            status: "ok"
          };
          onServerStreams();
          return;
        }

        // Only fall back to root search if narrowed searches found 0 valid streams
        if (
          runContext.finished ||
          isAlreadyRoot ||
          isHostDead(server.mainUrl) ||
          deadlineAt - Date.now() <= 250
        ) {
          timings.servers[server.id] = {
            ms: Date.now() - tStart,
            cached: summary.allCached,
            items: summary.items.length,
            streams: 0,
            narrowedPaths: narrowedHrefs.length,
            status: summary.hadTimeout ? "timeout" : (summary.hadConnectionErr ? "error" : "ok"),
            error: summary.lastErr || (summary.hadTimeout ? "Request timeout" : undefined)
          };
          return;
        }

        return searchPath(server, query, rootHref, deadlineAt, runContext).then(function (rootOutcome) {
          var rootItems = rootOutcome.items || [];
          return extractItems(
            server,
            rootItems,
            meta,
            type,
            targetSeason,
            targetEpisode,
            deadlineAt,
            collected,
            seenUrls,
            runContext
          ).then(function (rootAdded) {
            timings.servers[server.id] = {
              ms: Date.now() - tStart,
              cached: summary.allCached && rootOutcome.cached,
              items: summary.items.length + rootItems.length,
              streams: rootAdded,
              usedRootFallback: true,
              status: rootOutcome.timedOut ? "timeout" : (rootOutcome.error ? "error" : "ok"),
              error: rootOutcome.error || undefined
            };
            if (rootAdded > 0) onServerStreams();
          });
        });
      });
    });
}

// =============================================================================
// PUBLIC ENTRY POINT
// =============================================================================

function getStreams(tmdbId, mediaType, season, episode) {
  var t0 = Date.now();
  var deadlineAt = t0 + TIMING_CONFIG.overallDeadlineMs;
  var timings = {
    tmdbMs: 0,
    tmdbCached: false,
    probes: {},
    servers: {},
    parseMs: 0,
    totalMs: 0,
    earlyFinish: false,
    deadlineHit: false
  };

  if (!tmdbId) {
    lastTimings = timings;
    return Promise.resolve([]);
  }

  var type = mediaType === "tv" || mediaType === "series" ? "tv" : "movie";
  var targetSeason = null;
  var targetEpisode = null;

  if (type === "tv") {
    targetSeason = parseInt(season, 10);
    targetEpisode = parseInt(episode, 10);
    if (isNaN(targetSeason) || isNaN(targetEpisode)) {
      lastTimings = timings;
      return Promise.resolve([]);
    }
  }

  var relevantServers = [];
  var serverKeys = Object.keys(SERVERS);
  for (var i = 0; i < serverKeys.length; i++) {
    var srv = SERVERS[serverKeys[i]];
    if (srv.mediaTypes.indexOf(type) !== -1) {
      relevantServers.push(srv);
    }
  }

  if (relevantServers.length === 0) {
    lastTimings = timings;
    return Promise.resolve([]);
  }

  var collected = [];
  var seenUrls = new Set();
  var runContext = {
    finished: false,
    activeRequests: new Set()
  };

  var deadlineTimer = null;
  var graceTimer = null;

  return new Promise(function (resolve) {
    function finish(reason) {
      if (runContext.finished) return;
      runContext.finished = true;

      if (deadlineTimer) {
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
      }
      if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }

      if (reason === "deadline") timings.deadlineHit = true;
      if (reason === "early") timings.earlyFinish = true;

      // Cancel any in-flight requests from slower servers immediately
      runContext.activeRequests.forEach(function (req) {
        req.abort();
      });
      runContext.activeRequests.clear();

      var pStart = Date.now();
      var output = finalizeStreams(collected);
      timings.parseMs = Date.now() - pStart;
      timings.totalMs = Date.now() - t0;
      lastTimings = timings;
      resolve(output);
    }

    function scheduleEarlyFinish() {
      if (runContext.finished || graceTimer || collected.length === 0) return;
      var remaining = deadlineAt - Date.now();
      var waitMs = Math.min(TIMING_CONFIG.earlyFinishGraceMs, Math.max(0, remaining));
      graceTimer = setTimeout(function () {
        finish("early");
      }, waitMs);
    }

    // Hard 2800ms fallback deadline
    deadlineTimer = setTimeout(function () {
      finish("deadline");
    }, Math.max(0, deadlineAt - Date.now()));

    // Start earlier: fire cheap HEAD reachability probes concurrently with TMDB
    for (var p = 0; p < relevantServers.length; p++) {
      probeHost(relevantServers[p], timings, runContext);
    }

    resolveTmdb(tmdbId, type, deadlineAt, timings, runContext)
      .then(function (meta) {
        if (runContext.finished || !meta || !meta.title || Date.now() >= deadlineAt) {
          finish("done");
          return;
        }

        var primaryQuery = sanitizePrimaryQuery(meta.title);
        if (!primaryQuery) {
          finish("done");
          return;
        }

        var activeServers = relevantServers.filter(function (s) {
          if (isHostDead(s.mainUrl)) {
            timings.servers[s.id] = { ms: 0, skipped: "dead-host" };
            return false;
          }
          return true;
        });

        if (activeServers.length === 0) {
          finish("done");
          return;
        }

        return allSettledCompat(
          activeServers.map(function (srv) {
            return processServer(
              srv,
              primaryQuery,
              meta,
              type,
              targetSeason,
              targetEpisode,
              deadlineAt,
              collected,
              seenUrls,
              timings,
              runContext,
              scheduleEarlyFinish
            );
          })
        ).then(function () {
          if (runContext.finished) return;
          if (collected.length > 0 || deadlineAt - Date.now() <= 250) {
            finish("done");
            return;
          }

          var fallbackQuery = buildFallbackQuery(meta, primaryQuery);
          if (!fallbackQuery) {
            finish("done");
            return;
          }

          return allSettledCompat(
            activeServers.map(function (srv) {
              return processServer(
                srv,
                fallbackQuery,
                meta,
                type,
                targetSeason,
                targetEpisode,
                deadlineAt,
                collected,
                seenUrls,
                timings,
                runContext,
                scheduleEarlyFinish
              );
            })
          ).then(function () {
            finish("done");
          });
        });
      })
      .catch(function () {
        finish("error");
      });
  });
}

function getLastTimings() {
  return lastTimings;
}

function _resetState() {
  tmdbCache.clear();
  searchCache.clear();
  deadHosts.clear();
  aliveHosts.clear();
  lastTimings = null;
}

module.exports = {
  getStreams: getStreams,
  getLastTimings: getLastTimings,
  _resetState: _resetState,
  _internals: {
    SERVERS: SERVERS,
    TIMING_CONFIG: TIMING_CONFIG,
    normalizeStreamUrl: normalizeStreamUrl,
    parseDirectoryHtml: parseDirectoryHtml,
    isTitleMatch: isTitleMatch,
    matchesSeasonFolder: matchesSeasonFolder,
    matchesEpisodeFile: matchesEpisodeFile,
    parseMediaMetadata: parseMediaMetadata,
    sanitizePrimaryQuery: sanitizePrimaryQuery,
    buildFallbackQuery: buildFallbackQuery,
    getServerSearchHref: getServerSearchHref,
    getNarrowedSearchHrefs: getNarrowedSearchHrefs,
    isHostDead: isHostDead
  }
};
