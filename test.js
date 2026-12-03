/**
 * Test Harness for DhakaFlix Nuvio Local Scraper
 *
 * Usage:
 *   node test.js          # Run manifest, syntax, and mocked fetch tests + timings
 *   node test.js --live   # Also run live tests against TMDB & 172.16.50.x
 */
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const provider = require("./providers/dhakaflix.js");
const {
  normalizeStreamUrl,
  parseDirectoryHtml,
  isTitleMatch,
  matchesSeasonFolder,
  matchesEpisodeFile,
  sanitizePrimaryQuery,
  getServerSearchHref,
  getNarrowedSearchHrefs,
  isHostDead,
  SERVERS,
  TIMING_CONFIG
} = provider._internals;

let passed = 0;
let failed = 0;

function testSync(name, fn) {
  try {
    fn();
    console.log("  PASS:", name);
    passed++;
  } catch (err) {
    console.error("  FAIL:", name, "-", err.message);
    failed++;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log("  PASS:", name);
    passed++;
  } catch (err) {
    console.error("  FAIL:", name, "-", err.message);
    failed++;
  }
}

function formatTimings(label, timings) {
  const probeParts = Object.keys(timings.probes || {}).map((id) => {
    const p = timings.probes[id];
    return `p${id}=${p.ms}ms(${p.ok ? "ok" : "fail"})`;
  });
  const srvParts = Object.keys(timings.servers || {}).map((id) => {
    const s = timings.servers[id];
    if (s.skipped) return `srv${id}=skipped(${s.skipped})`;
    if (s.cached) return `srv${id}=${s.ms}ms(cached,${s.streams || 0}st)`;
    if (s.status === "error" || s.status === "timeout") return `srv${id}=${s.ms}ms(${s.status})`;
    return `srv${id}=${s.ms}ms(${s.items || 0}it/${s.streams || 0}st${s.usedRootFallback ? ",root" : ""})`;
  });
  const flags = [];
  if (timings.earlyFinish) flags.push("EARLY FINISH");
  if (timings.deadlineHit) flags.push("DEADLINE HIT");

  console.log(
    `    [Timings: ${label}] tmdb=${timings.tmdbMs}ms${timings.tmdbCached ? "(cached)" : ""} | ` +
      (probeParts.length ? `probes=[${probeParts.join(", ")}] | ` : "") +
      `${srvParts.join(", ") || "no-servers"} | parse=${timings.parseMs}ms | total=${timings.totalMs}ms` +
      (flags.length ? ` [${flags.join(",")}]` : "")
  );
}

const RECORDED_INCEPTION_14 = {
  search: [
    {
      href: "/DHAKA-FLIX-14/English%20Movies%20%281080p%29/%282010%29%201080p/Inception%20%282010%29%201080p/",
      time: 1745673158000,
      size: null,
      managed: true,
      fetched: false
    },
    {
      href: "/DHAKA-FLIX-14/English%20Movies%20%281080p%29/%282010%29%201080p/Inception%20%282010%29%201080p/Inception.2010.1080p.BluRay.10bit.HEVC.6CH.MkvCage.ws.mkv",
      time: 1745673251000,
      size: 3760093288
    },
    {
      href: "/DHAKA-FLIX-14/IMDb%20Top-250%20Movies/014.%20Inception%20%282010%29%201080p%20%5BDual%20Audio%5D/Inception%20%282010%29%201080p%20BluRay%20x265%20HEVC%20ESub%20%5BDual%20Audio%5D%5BHindi%205.1%2BEnglish%205.1%5D%20-mkvC.mkv",
      time: 1744273231000,
      size: 2910000000
    }
  ]
};

const RECORDED_INCEPTION_7 = {
  search: [
    {
      href: "/DHAKA-FLIX-7/English%20Movies/%282010%29/Inception%20%282010%29%20720p%20%5BDual%20Audio%5D/",
      time: 1636006964000,
      size: null,
      managed: true,
      fetched: false
    },
    {
      href: "/DHAKA-FLIX-7/English%20Movies/%282010%29/Inception%20%282010%29%20720p%20%5BDual%20Audio%5D/Inception%20%282010%29%20720p%20BluRay%20x264%20ESub%20%5BDual%20Audio%5D%5BHindi%205.1%2BEnglish%205.1%5D%20-mkvC.mkv",
      time: 1635890386000,
      size: 1649989537
    }
  ]
};

const RECORDED_INCEPTION_HTML =
  '<!DOCTYPE html><html><body><table><tr><th class="fb-n">Name</th><th class="fb-s">Size</th></tr>' +
  '<tr><td class="fb-i"><img src="/_h5ai/public/images/fallback/folder-parent.png" alt="folder-parent"/></td><td class="fb-n"><a href="..">Parent Directory</a></td><td class="fb-d"></td><td class="fb-s"></td></tr>' +
  '<tr><td class="fb-i"><img src="/_h5ai/public/images/fallback/file.png" alt="file"/></td><td class="fb-n"><a href="/DHAKA-FLIX-14/English%20Movies%20%281080p%29/%282010%29%201080p/Inception%20%282010%29%201080p/anz.jpg">anz.jpg</a></td><td class="fb-d">2025-04-26 13:12</td><td class="fb-s">102 KB</td></tr>' +
  '<tr><td class="fb-i"><img src="/_h5ai/public/images/fallback/file.png" alt="file"/></td><td class="fb-n"><a href="/DHAKA-FLIX-14/English%20Movies%20%281080p%29/%282010%29%201080p/Inception%20%282010%29%201080p/Inception.2010.2160p.UHD.BluRay.x265.mkv">Inception.2010.2160p.UHD.BluRay.x265.mkv</a></td><td class="fb-d">2025-04-26 13:14</td><td class="fb-s">12400000 KB</td></tr>' +
  "</table></body></html>";

const RECORDED_BREAKING_BAD_12 = {
  search: [
    {
      href: "/DHAKA-FLIX-12/TV-WEB-Series/TV%20Series%20%E2%99%A5%20%20A%20%20%E2%80%94%20%20L/Breaking%20Bad%20%28TV%20Series%202008%E2%80%932013%29%201080p%20%5BDual%20Audio%5D/",
      time: 1755208878000,
      size: null
    },
    {
      href: "/DHAKA-FLIX-12/TV-WEB-Series/TV%20Series%20%E2%99%A5%20%20A%20%20%E2%80%94%20%20L/Breaking%20Bad%20%28TV%20Series%202008%E2%80%932013%29%201080p%20%5BDual%20Audio%5D/Season%201/Breaking%20Bad%20S01E01%20%201080p%20BluRay%20x265%20HEVC%20ESub%20%5BDual%20Audio%5D%5BHindi%202.0%2BEnglish%205.1%5D%20-MsMod.mkv",
      time: 1693251807000,
      size: 1083306563
    },
    {
      href: "/DHAKA-FLIX-12/TV-WEB-Series/TV%20Series%20%E2%99%A5%20%20A%20%20%E2%80%94%20%20L/Breaking%20Bad%20%28TV%20Series%202008%E2%80%932013%29%201080p%20%5BDual%20Audio%5D/Season%201/Breaking%20Bad%20S01E02%20%201080p%20BluRay%20x265%20HEVC%20ESub%20%5BDual%20Audio%5D%5BHindi%202.0%2BEnglish%205.1%5D%20-MsMod.mkv",
      time: 1693251808000,
      size: 1190000000
    },
    {
      href: "/DHAKA-FLIX-12/TV-WEB-Series/TV%20Series%20%E2%99%A5%20%20A%20%20%E2%80%94%20%20L/Breaking%20Bad%20%28TV%20Series%202008%E2%80%932013%29%201080p%20%5BDual%20Audio%5D/Season%201/Breaking%20Bad%20S01E03%20%20720p%20BluRay%20x264.mkv",
      time: 1693251809000,
      size: 620000000
    }
  ]
};

function makeJsonResponse(obj, delayMs = 0) {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve({
        ok: true,
        status: 200,
        json: async () => obj,
        text: async () => JSON.stringify(obj)
      });
    }, delayMs);
  });
}

function makeHeadResponse(status = 200, delayMs = 20) {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve({ ok: status < 400, status, text: async () => "" });
    }, delayMs);
  });
}

async function runTests() {
  console.log("=== Manifest, Syntax & Config Checks ===");

  testSync("manifest.json is valid JSON and filename points to existing file", () => {
    const manifestPath = path.join(__dirname, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    assert.ok(manifest.version);
    assert.ok(Array.isArray(manifest.scrapers) && manifest.scrapers.length > 0);
    const entry = manifest.scrapers[0];
    assert.strictEqual(entry.id, "dhakaflix");
    assert.strictEqual(entry.enabled, true);
    assert.deepStrictEqual(entry.supportedTypes, ["movie", "tv"]);
    assert.deepStrictEqual(entry.formats, ["mkv", "mp4"]);
    assert.strictEqual(entry.filename, "providers/dhakaflix.js");
    assert.ok(fs.existsSync(path.join(__dirname, entry.filename)));
  });

  testSync("providers/dhakaflix.js contains no async/await syntax (Hermes & QuickJS safe)", () => {
    const code = fs.readFileSync(path.join(__dirname, "providers/dhakaflix.js"), "utf8");
    assert.ok(!/\basync\s+function\b/.test(code), "Found async function");
    assert.ok(!/\bawait\s+/.test(code), "Found await keyword");
    assert.strictEqual(typeof provider.getStreams, "function");
  });

  testSync("Timing config uses 2500ms timeout, 250ms grace, 2800ms deadline, 24h TMDB cache", () => {
    assert.strictEqual(TIMING_CONFIG.perRequestTimeoutMs, 2500);
    assert.strictEqual(TIMING_CONFIG.earlyFinishGraceMs, 250);
    assert.strictEqual(TIMING_CONFIG.overallDeadlineMs, 2800);
    assert.strictEqual(TIMING_CONFIG.tmdbCacheTtlMs, 24 * 60 * 60 * 1000);
  });

  testSync("Narrowed movie & TV search paths include year, year-1, year+1 and skip unverified 404 path", () => {
    const m14 = getNarrowedSearchHrefs(SERVERS.df14, "movie", "Inception", "2010");
    assert.ok(m14.includes("/DHAKA-FLIX-14/English Movies (1080p)/(2010) 1080p/"));
    assert.ok(m14.includes("/DHAKA-FLIX-14/English Movies (1080p)/(2009) 1080p/"));
    assert.ok(m14.includes("/DHAKA-FLIX-14/English Movies (1080p)/(2011) 1080p/"));
    assert.ok(m14.includes("/DHAKA-FLIX-14/IMDb Top-250 Movies/"));
    assert.ok(m14.includes("/DHAKA-FLIX-14/Animation Movies (1080p)/"));

    const m7 = getNarrowedSearchHrefs(SERVERS.df7, "movie", "Inception", "2010");
    assert.ok(m7.includes("/DHAKA-FLIX-7/English Movies/(2010)/"));
    assert.ok(m7.includes("/DHAKA-FLIX-7/English Movies/(2009)/"));
    assert.ok(m7.includes("/DHAKA-FLIX-7/English Movies/(2011)/"));
    assert.ok(!m7.some((p) => p.includes("English Movies (1080p)")));

    const tv14 = getNarrowedSearchHrefs(SERVERS.df14, "tv", "Squid Game", "2021");
    assert.deepStrictEqual(tv14, ["/DHAKA-FLIX-14/KOREAN TV & WEB Series/"]);
  });

  testSync("URL normalizer, title matcher, and episode matcher work on edge cases", () => {
    const url = normalizeStreamUrl(
      "http://172.16.50.9",
      "/DHAKA-FLIX-9/Awards & TV Shows/# TV SHOWS/Show [1080p].mp4"
    );
    assert.ok(!url.includes(" ") && !url.includes("#") && url.includes("%23"));

    assert.ok(isTitleMatch("Inception.2010.1080p.BluRay.10bit.HEVC.6CH.MkvCage.ws.mkv", "Inception", "2010", "movie"));
    assert.ok(isTitleMatch("014. Inception (2010) 1080p [Dual Audio]", "Inception", "2010", "movie"));
    assert.ok(!isTitleMatch("The Dark Knight 2008 1080p", "Dark", "2017", "tv"));
    assert.ok(matchesSeasonFolder("Season 1", 1));
    assert.ok(matchesEpisodeFile("Breaking Bad S01E02 1080p.mkv", 1, 2, false));
    assert.ok(matchesEpisodeFile("1x02.mkv", 1, 2, false));
    assert.strictEqual(sanitizePrimaryQuery("Dune: Part Two"), "Dune Part Two");
    assert.ok(getServerSearchHref(SERVERS.df12, "The Boys").includes("S  —  Z"));
  });

  testSync("HTML directory parser extracts folders and video files with sizes", () => {
    const parsed = parseDirectoryHtml(RECORDED_INCEPTION_HTML, "/DHAKA-FLIX-14/Inception/");
    assert.strictEqual(parsed.files.length, 1);
    assert.ok(parsed.files[0].href.endsWith("2160p.UHD.BluRay.x265.mkv"));
    assert.strictEqual(parsed.files[0].size, "12400000 KB");
  });

  console.log("\n=== Mocked Integration & Optimization Tests ===");
  const originalFetch = global.fetch;

  try {
    // 1. Movie test + concurrent probes
    await testAsync("Mocked Movie: starts probes concurrently with TMDB, queries 14/7/9, skips 12, sorts", async () => {
      provider._resetState();
      const hitUrls = [];
      let headBeforeTmdb = 0;
      let tmdbDone = false;

      global.fetch = (url, opts = {}) => {
        const u = String(url);
        hitUrls.push(u);
        if (opts.method === "HEAD") {
          if (!tmdbDone) headBeforeTmdb++;
          return makeHeadResponse(200, 15);
        }
        if (u.includes("api.themoviedb.org")) {
          return makeJsonResponse({ title: "Inception", original_title: "Inception", release_date: "2010-07-16" }, 40)
            .then((r) => { tmdbDone = true; return r; });
        }
        if (u.includes("172.16.50.14")) return makeJsonResponse(RECORDED_INCEPTION_14, 50);
        if (u.includes("172.16.50.7")) return makeJsonResponse(RECORDED_INCEPTION_7, 60);
        if (u.includes("172.16.50.9")) return makeJsonResponse({ search: [] }, 45);
        return makeJsonResponse({ search: [] }, 10);
      };

      const streams = await provider.getStreams("27205", "movie");
      formatTimings("Movie (Inception)", provider.getLastTimings());

      assert.ok(headBeforeTmdb >= 3, "HEAD probes should start concurrently with TMDB");
      assert.ok(!hitUrls.some((u) => u.includes("172.16.50.12")), "Movie should skip TV-only server 12");
      assert.strictEqual(streams.length, 3);
      assert.strictEqual(streams[0].quality, "1080p");
      assert.ok(streams[0].behaviorHints.videoSize > streams[1].behaviorHints.videoSize);
      assert.strictEqual(streams[2].quality, "720p");
    });

    // 2. Early finish test
    await testAsync("Early Finish: returns ~250ms after first valid server instead of waiting for slow servers", async () => {
      provider._resetState();
      global.fetch = (url, opts = {}) => {
        const u = String(url);
        if (opts.method === "HEAD") return makeHeadResponse(200, 10);
        if (u.includes("api.themoviedb.org")) {
          return makeJsonResponse({ title: "Inception", release_date: "2010-07-16" }, 30);
        }
        if (u.includes("172.16.50.14")) return makeJsonResponse(RECORDED_INCEPTION_14, 60);
        // .7 and .9 are slow (1800ms) -> early finish should cut off at ~30 + 60 + 250 = ~340ms
        return new Promise((resolve, reject) => {
          const id = setTimeout(() => resolve({ ok: true, status: 200, json: async () => RECORDED_INCEPTION_7 }), 1800);
          if (opts.signal) {
            opts.signal.addEventListener("abort", () => {
              clearTimeout(id);
              reject(new Error("Aborted"));
            });
          }
        });
      };

      const t0 = Date.now();
      const streams = await provider.getStreams("27205", "movie");
      const elapsed = Date.now() - t0;
      const timings = provider.getLastTimings();
      formatTimings("Early Finish", timings);

      assert.strictEqual(streams.length, 2);
      assert.strictEqual(timings.earlyFinish, true);
      assert.ok(elapsed < 600, `Expected early finish < 600ms, got ${elapsed}ms`);
    });

    // 3. Narrowed miss -> Root fallback
    await testAsync("Root Fallback: falls back to server root when narrowed year folders miss", async () => {
      provider._resetState();
      const searchedHrefs = [];
      global.fetch = (url, opts = {}) => {
        const u = String(url);
        if (opts.method === "HEAD") return makeHeadResponse(200, 10);
        if (u.includes("api.themoviedb.org")) {
          return makeJsonResponse({ title: "Inception", release_date: "2010-07-16" }, 20);
        }
        if (u.includes("172.16.50.14") && opts.body) {
          const href = JSON.parse(opts.body).search.href;
          searchedHrefs.push(href);
          if (href === "/DHAKA-FLIX-14/") {
            return makeJsonResponse(RECORDED_INCEPTION_14, 40);
          }
          return makeJsonResponse({ search: [] }, 25);
        }
        return makeJsonResponse({ search: [] }, 25);
      };

      const streams = await provider.getStreams("27205", "movie");
      formatTimings("Root Fallback", provider.getLastTimings());

      assert.strictEqual(streams.length, 2);
      assert.ok(searchedHrefs.includes("/DHAKA-FLIX-14/"), "Should fall back to root search");
    });

    // 4. Series episode test
    await testAsync("Mocked Series Episode: skips 7, returns only S01E02, caches TMDB", async () => {
      provider._resetState();
      let tmdbHits = 0;
      const hitUrls = [];
      global.fetch = (url, opts = {}) => {
        const u = String(url);
        hitUrls.push(u);
        if (opts.method === "HEAD") return makeHeadResponse(200, 10);
        if (u.includes("api.themoviedb.org")) {
          tmdbHits++;
          return makeJsonResponse({ name: "Breaking Bad", original_name: "Breaking Bad", first_air_date: "2008-01-20" }, 30);
        }
        if (u.includes("172.16.50.12")) return makeJsonResponse(RECORDED_BREAKING_BAD_12, 60);
        return makeJsonResponse({ search: [] }, 35);
      };

      const ep2 = await provider.getStreams("1396", "tv", 1, 2);
      formatTimings("TV S01E02 (Cold)", provider.getLastTimings());
      assert.ok(!hitUrls.some((u) => u.includes("172.16.50.7")));
      assert.strictEqual(ep2.length, 1);
      assert.ok(ep2[0].title.includes("S01E02"));

      const ep3 = await provider.getStreams("1396", "tv", 1, 3);
      formatTimings("TV S01E03 (Cached)", provider.getLastTimings());
      assert.strictEqual(ep3.length, 1);
      assert.ok(ep3[0].title.includes("S01E03"));
      assert.strictEqual(tmdbHits, 1);
    });

    // 5. Dead-host logic: slow search timeout does NOT mark host dead; failed probe or ECONNREFUSED DOES
    await testAsync("Dead-Host Logic: slow search timeout keeps host alive; failed probe marks dead", async () => {
      provider._resetState();
      global.fetch = (url, opts = {}) => {
        const u = String(url);
        if (opts.method === "HEAD") {
          // .9 probe hangs/fails; .14 and .7 probes succeed
          if (u.includes("172.16.50.9")) {
            return new Promise((_, reject) => {
              if (opts.signal) opts.signal.addEventListener("abort", () => reject(new Error("Aborted")));
            });
          }
          return makeHeadResponse(200, 10);
        }
        if (u.includes("api.themoviedb.org")) {
          return makeJsonResponse({ title: "NonExistentTitle", release_date: "2020-01-01" }, 20);
        }
        if (u.includes("172.16.50.7")) {
          // Slow search timeout (>2500ms) while HEAD succeeded
          return new Promise((_, reject) => {
            if (opts.signal) opts.signal.addEventListener("abort", () => reject(new Error("Aborted")));
          });
        }
        if (u.includes("172.16.50.14")) {
          return Promise.reject(new Error("ECONNREFUSED"));
        }
        return makeJsonResponse({ search: [] }, 20);
      };

      await provider.getStreams("999998", "movie");
      formatTimings("Dead-Host Test", provider.getLastTimings());

      assert.strictEqual(isHostDead("http://172.16.50.7"), false, "Slow search timeout must NOT mark host dead");
      assert.strictEqual(isHostDead("http://172.16.50.14"), true, "ECONNREFUSED must mark host dead");
      assert.strictEqual(isHostDead("http://172.16.50.9"), true, "Failed reachability probe must mark host dead");
    });

    // 6. No-result test
    await testAsync("Mocked No-Result: runs one fallback query and returns [] cleanly", async () => {
      provider._resetState();
      const patterns = [];
      global.fetch = (url, opts = {}) => {
        const u = String(url);
        if (opts.method === "HEAD") return makeHeadResponse(200, 10);
        if (u.includes("api.themoviedb.org")) {
          return makeJsonResponse({ title: "NonExistent: Movie!", release_date: "2024-01-01" }, 20);
        }
        if (opts.body) patterns.push(JSON.parse(opts.body).search.pattern);
        return makeJsonResponse({ search: [] }, 15);
      };

      const res = await provider.getStreams("999999", "movie");
      formatTimings("No Result", provider.getLastTimings());
      assert.strictEqual(res.length, 0);
      assert.strictEqual(new Set(patterns).size, 2);
    });

    // 7. One-server-timeout + One-server-error
    await testAsync("Mocked One-Server-Timeout & Error: returns healthy servers rapidly", async () => {
      provider._resetState();
      global.fetch = (url, opts = {}) => {
        const u = String(url);
        if (opts.method === "HEAD") {
          if (u.includes("172.16.50.9")) return Promise.reject(new Error("ECONNREFUSED"));
          return makeHeadResponse(200, 10);
        }
        if (u.includes("api.themoviedb.org")) {
          return makeJsonResponse({ title: "Inception", release_date: "2010-07-16" }, 30);
        }
        if (u.includes("172.16.50.14")) return makeJsonResponse(RECORDED_INCEPTION_14, 50);
        if (u.includes("172.16.50.7")) return Promise.resolve({ ok: false, status: 500 });
        return makeJsonResponse({ search: [] }, 10);
      };

      const t0 = Date.now();
      const res = await provider.getStreams("27205", "movie");
      const elapsed = Date.now() - t0;
      formatTimings("Timeout & Error", provider.getLastTimings());

      assert.strictEqual(res.length, 2);
      assert.ok(elapsed <= 2850);
    });

    // 8. Overall 2800ms deadline fallback test
    await testAsync("Overall Deadline Fallback: caps execution at ~2800ms when all servers stall", async () => {
      provider._resetState();
      global.fetch = (url, opts = {}) => {
        const u = String(url);
        if (opts.method === "HEAD") return makeHeadResponse(200, 10);
        if (u.includes("api.themoviedb.org")) {
          return makeJsonResponse({ title: "Inception", release_date: "2010-07-16" }, 1400);
        }
        if (u.includes("172.16.50.14")) {
          return new Promise((resolve, reject) => {
            const id = setTimeout(() => resolve({ ok: true, status: 200, json: async () => RECORDED_INCEPTION_14 }), 2500);
            if (opts.signal) opts.signal.addEventListener("abort", () => { clearTimeout(id); reject(new Error("Aborted")); });
          });
        }
        return new Promise((resolve, reject) => {
          const id = setTimeout(() => resolve({ ok: true, status: 200, json: async () => ({ search: [] }) }), 2500);
          if (opts.signal) opts.signal.addEventListener("abort", () => { clearTimeout(id); reject(new Error("Aborted")); });
        });
      };

      const t0 = Date.now();
      const res = await provider.getStreams("27205", "movie");
      const elapsed = Date.now() - t0;
      const timings = provider.getLastTimings();
      formatTimings("Overall Deadline Cap", timings);

      assert.strictEqual(res.length, 0);
      assert.ok(timings.deadlineHit || elapsed >= 2780, `Expected deadline cap ~2800ms, got ${elapsed}ms`);
      assert.ok(elapsed <= 2900, `Expected <= 2900ms, got ${elapsed}ms`);
    });
  } finally {
    global.fetch = originalFetch;
  }

  // Optional live tests against real TMDB + 172.16.50.x
  if (process.argv.includes("--live")) {
    console.log("\n=== Live Network Tests (TMDB + 172.16.50.x) ===");
    provider._resetState();

    await testAsync("Live Movie Cold: Inception (TMDB 27205)", async () => {
      const streams = await provider.getStreams("27205", "movie");
      formatTimings("Live Movie Cold", provider.getLastTimings());
      console.log(`    Streams returned: ${streams.length}`);
      streams.slice(0, 4).forEach((s) => console.log(`      - ${s.name} | ${s.size || "?"} | ${s.url}`));
      assert.ok(streams.length > 0, "Expected >=1 live movie stream");
    });

    await testAsync("Live Movie Warm: Inception (TMDB 27205)", async () => {
      const streams = await provider.getStreams("27205", "movie");
      formatTimings("Live Movie Warm", provider.getLastTimings());
      assert.ok(streams.length > 0);
    });

    await testAsync("Live Series Cold: Breaking Bad S01E01 (TMDB 1396)", async () => {
      const streams = await provider.getStreams("1396", "tv", 1, 1);
      formatTimings("Live TV S01E01 Cold", provider.getLastTimings());
      console.log(`    Streams returned: ${streams.length}`);
      streams.slice(0, 3).forEach((s) => console.log(`      - ${s.name} | ${s.size || "?"} | ${s.url}`));
      assert.ok(streams.length > 0, "Expected >=1 live TV episode stream");
    });

    await testAsync("Live Series Warm Ep2: Breaking Bad S01E02 (TMDB 1396)", async () => {
      const streams = await provider.getStreams("1396", "tv", 1, 2);
      formatTimings("Live TV S01E02 Warm", provider.getLastTimings());
      console.log(`    Streams returned: ${streams.length}`);
      streams.slice(0, 2).forEach((s) => console.log(`      - ${s.name} | ${s.size || "?"} | ${s.url}`));
      assert.ok(streams.length > 0);
    });
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error("Fatal test error:", err);
  process.exit(1);
});
