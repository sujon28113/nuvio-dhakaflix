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
  SERVERS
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
  const srvParts = Object.keys(timings.servers || {}).map((id) => {
    const s = timings.servers[id];
    if (s.cached) return `srv${id}=0ms(cached)`;
    if (s.status === "error") return `srv${id}=${s.ms}ms(err:${s.error})`;
    if (s.skipped) return `srv${id}=skipped(${s.skipped})`;
    return `srv${id}=${s.ms}ms(${s.items || 0} items)`;
  });
  console.log(
    `    [Timings: ${label}] tmdb=${timings.tmdbMs}ms${timings.tmdbCached ? "(cached)" : ""} | ` +
      `${srvParts.join(", ") || "no-servers"} | parse=${timings.parseMs}ms | total=${timings.totalMs}ms` +
      (timings.deadlineHit ? " [DEADLINE HIT]" : "")
  );
}

// Recorded real-world DhakaFlix responses (captured from 172.16.50.14 / .7 / .12)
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

async function runTests() {
  console.log("=== Manifest, Syntax & Unit Checks ===");

  testSync("manifest.json is valid JSON and filename points to existing file", () => {
    const manifestPath = path.join(__dirname, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    assert.strictEqual(manifest.version, "1.0.0");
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

  console.log("\n=== Mocked Integration & Speed Tests ===");
  const originalFetch = global.fetch;

  try {
    // 1. Movie test (parallel 14, 7, 9; skips 12; sorted quality -> size)
    await testAsync("Mocked Movie: queries 14/7/9 in parallel, skips 12, sorts quality then size", async () => {
      provider._resetState();
      const hitUrls = [];
      global.fetch = (url) => {
        const u = String(url);
        hitUrls.push(u);
        if (u.includes("api.themoviedb.org")) {
          return makeJsonResponse({ title: "Inception", original_title: "Inception", release_date: "2010-07-16" }, 40);
        }
        if (u.includes("172.16.50.14")) return makeJsonResponse(RECORDED_INCEPTION_14, 80);
        if (u.includes("172.16.50.7")) return makeJsonResponse(RECORDED_INCEPTION_7, 90);
        if (u.includes("172.16.50.9")) return makeJsonResponse({ search: [] }, 60);
        return makeJsonResponse({ search: [] }, 10);
      };

      const streams = await provider.getStreams("27205", "movie");
      formatTimings("Movie (Inception)", provider.getLastTimings());

      assert.ok(!hitUrls.some((u) => u.includes("172.16.50.12")), "Movie should skip TV-only server 12");
      assert.strictEqual(streams.length, 3);
      assert.ok(/DhakaFlix/.test(streams[0].name));
      assert.ok(/DhakaFlix/.test(streams[0].provider));
      assert.strictEqual(streams[0].quality, "1080p");
      assert.ok(streams[0].title.includes("1080p") && streams[0].title.includes("3.5 GB"));
      // Larger 1080p file (3.76GB) should rank before smaller 1080p (2.91GB) and 720p (1.65GB)
      assert.ok(streams[0].behaviorHints.videoSize > streams[1].behaviorHints.videoSize);
      assert.strictEqual(streams[2].quality, "720p");
    });

    // 2. Series episode test (skips 7, hits 12 partitioned + 14 + 9; caches TMDB)
    await testAsync("Mocked Series Episode: skips 7, returns only S01E02, caches TMDB", async () => {
      provider._resetState();
      let tmdbHits = 0;
      const hitUrls = [];
      global.fetch = (url) => {
        const u = String(url);
        hitUrls.push(u);
        if (u.includes("api.themoviedb.org")) {
          tmdbHits++;
          return makeJsonResponse({ name: "Breaking Bad", original_name: "Breaking Bad", first_air_date: "2008-01-20" }, 35);
        }
        if (u.includes("172.16.50.12")) return makeJsonResponse(RECORDED_BREAKING_BAD_12, 70);
        return makeJsonResponse({ search: [] }, 50);
      };

      const ep2 = await provider.getStreams("1396", "tv", 1, 2);
      formatTimings("TV S01E02 (Cold)", provider.getLastTimings());
      assert.ok(!hitUrls.some((u) => u.includes("172.16.50.7")), "TV should skip movie-only server 7");
      assert.strictEqual(ep2.length, 1);
      assert.ok(ep2[0].title.includes("S01E02"));

      const ep3 = await provider.getStreams("1396", "tv", 1, 3);
      formatTimings("TV S01E03 (Cached)", provider.getLastTimings());
      assert.strictEqual(ep3.length, 1);
      assert.ok(ep3[0].title.includes("S01E03"));
      assert.strictEqual(tmdbHits, 1, "TMDB should be cached");
    });

    // 3. No-result test (runs fallback query once)
    await testAsync("Mocked No-Result: runs one fallback query and returns [] cleanly", async () => {
      provider._resetState();
      const patterns = [];
      global.fetch = (url, opts) => {
        const u = String(url);
        if (u.includes("api.themoviedb.org")) {
          return makeJsonResponse({ title: "NonExistent: Movie!", release_date: "2024-01-01" }, 20);
        }
        if (opts && opts.body) {
          patterns.push(JSON.parse(opts.body).search.pattern);
        }
        return makeJsonResponse({ search: [] }, 25);
      };

      const res = await provider.getStreams("999999", "movie");
      formatTimings("No Result", provider.getLastTimings());
      assert.strictEqual(res.length, 0);
      const uniquePatterns = Array.from(new Set(patterns));
      assert.strictEqual(uniquePatterns.length, 2, "Expected primary + 1 fallback query");
    });

    // 4. One-server-timeout test (Server 9 hangs, healthy 14 & 7 still return within 2800ms)
    await testAsync("Mocked One-Server-Timeout: returns healthy servers and respects 2800ms deadline", async () => {
      provider._resetState();
      global.fetch = (url, opts) => {
        const u = String(url);
        if (u.includes("api.themoviedb.org")) {
          return makeJsonResponse({ title: "Inception", release_date: "2010-07-16" }, 40);
        }
        if (u.includes("172.16.50.14")) return makeJsonResponse(RECORDED_INCEPTION_14, 120);
        if (u.includes("172.16.50.7")) return makeJsonResponse(RECORDED_INCEPTION_7, 150);
        if (u.includes("172.16.50.9")) {
          // Hang until aborted (simulates offline Server 9)
          return new Promise((resolve, reject) => {
            if (opts && opts.signal) {
              opts.signal.addEventListener("abort", () => reject(new Error("Aborted")));
            }
          });
        }
        return makeJsonResponse({ search: [] }, 10);
      };

      const t0 = Date.now();
      const res = await provider.getStreams("27205", "movie");
      const elapsed = Date.now() - t0;
      formatTimings("One Server Timeout", provider.getLastTimings());

      assert.strictEqual(res.length, 3);
      assert.ok(elapsed <= 2850, `Expected <= 2850ms, got ${elapsed}ms`);
    });

    // 5. One-server-error test (Server 7 errors with 500, Server 14 still returns)
    await testAsync("Mocked One-Server-Error: degrades gracefully when a server throws/errors", async () => {
      provider._resetState();
      global.fetch = (url) => {
        const u = String(url);
        if (u.includes("api.themoviedb.org")) {
          return makeJsonResponse({ title: "Inception", release_date: "2010-07-16" }, 30);
        }
        if (u.includes("172.16.50.14")) return makeJsonResponse(RECORDED_INCEPTION_14, 60);
        if (u.includes("172.16.50.7")) return Promise.reject(new Error("ECONNREFUSED"));
        if (u.includes("172.16.50.9")) return Promise.resolve({ ok: false, status: 500 });
        return makeJsonResponse({ search: [] }, 10);
      };

      const res = await provider.getStreams("27205", "movie");
      formatTimings("One Server Error", provider.getLastTimings());
      assert.strictEqual(res.length, 2);
      assert.ok(res.every((s) => s.provider === "DhakaFlix 14"));
    });

    // 6. Overall 2800ms deadline test (slow TMDB + slow server hits 2800ms hard cap)
    await testAsync("Overall Deadline: caps execution at ~2800ms and returns partial results", async () => {
      provider._resetState();
      global.fetch = (url, opts) => {
        const u = String(url);
        if (u.includes("api.themoviedb.org")) {
          return makeJsonResponse({ title: "Inception", release_date: "2010-07-16" }, 1400);
        }
        if (u.includes("172.16.50.14")) return makeJsonResponse(RECORDED_INCEPTION_14, 400);
        // .7 and .9 take 2500ms (past 2800ms overall deadline)
        return new Promise((resolve, reject) => {
          const id = setTimeout(() => resolve({ ok: true, status: 200, json: async () => RECORDED_INCEPTION_7 }), 2500);
          if (opts && opts.signal) {
            opts.signal.addEventListener("abort", () => {
              clearTimeout(id);
              reject(new Error("Aborted"));
            });
          }
        });
      };

      const t0 = Date.now();
      const res = await provider.getStreams("27205", "movie");
      const elapsed = Date.now() - t0;
      formatTimings("Overall Deadline Cap", provider.getLastTimings());

      assert.strictEqual(res.length, 2, "Should return Server 14 results collected before deadline");
      assert.ok(elapsed <= 2900, `Expected <= 2900ms, got ${elapsed}ms`);
    });
  } finally {
    global.fetch = originalFetch;
  }

  // Optional live tests against real TMDB + 172.16.50.x
  if (process.argv.includes("--live")) {
    console.log("\n=== Live Network Tests (TMDB + 172.16.50.x) ===");
    provider._resetState();

    await testAsync("Live Movie: Inception (TMDB 27205)", async () => {
      const streams = await provider.getStreams("27205", "movie");
      formatTimings("Live Movie Cold", provider.getLastTimings());
      console.log(`    Streams returned: ${streams.length}`);
      streams.slice(0, 3).forEach((s) => console.log(`      - ${s.name} | ${s.size || "?"} | ${s.url}`));
      assert.ok(streams.length > 0, "Expected >=1 live movie stream");
    });

    await testAsync("Live Movie Warm (cached TMDB + dead-host skip): Inception", async () => {
      // Clear search cache only by re-testing with another movie or same movie
      const streams = await provider.getStreams("27205", "movie");
      formatTimings("Live Movie Warm", provider.getLastTimings());
      assert.ok(streams.length > 0);
    });

    await testAsync("Live Series: Breaking Bad S01E01 (TMDB 1396)", async () => {
      const streams = await provider.getStreams("1396", "tv", 1, 1);
      formatTimings("Live TV S01E01", provider.getLastTimings());
      console.log(`    Streams returned: ${streams.length}`);
      streams.slice(0, 3).forEach((s) => console.log(`      - ${s.name} | ${s.size || "?"} | ${s.url}`));
      assert.ok(streams.length > 0, "Expected >=1 live TV episode stream");
    });

    await testAsync("Live Series Warm Episode 2: Breaking Bad S01E02", async () => {
      const streams = await provider.getStreams("1396", "tv", 1, 2);
      formatTimings("Live TV S01E02", provider.getLastTimings());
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
