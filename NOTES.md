# Step 0 Verification Notes (Confirmed vs Assumed)

Verified on 2026-12-03 from:
1. Reference CloudStream Kotlin source: `https://github.com/redowan99/Redowan-CloudStream` (branch `master`, directory `BdixDhakaFlix/`)
2. Open-source Nuvio provider repositories: `tapframe/nuvio-providers`, `yoruix/nuvio-providers`, `SA7ANI/cb-providers`
3. User's earlier working repository: `sujon28113/nuvio-bdix-plugin`
4. Live network probes against `172.16.50.14`, `172.16.50.12`, `172.16.50.7`, and `172.16.50.9`

---

## 1. DhakaFlix Servers, IPs, Base Paths, and Media Types (Confirmed from Kotlin)

| Server | `mainUrl` (confirmed) | `serverName` (confirmed) | `supportedTypes` (confirmed) | `tvSeriesKeyword` (confirmed) | Live reachability (2026-12-03) |
|---|---|---|---|---|---|
| `BdixDhakaFlix14Provider.kt` | `http://172.16.50.14` | `DHAKA-FLIX-14` | `Movie`, `AnimeMovie`, `TvSeries` | `["KOREAN%20TV%20%26%20WEB%20Series", "TV-WEB-Series"]` | HTTP 200 (reachable) |
| `BdixDhakaFlix7Provider.kt` | `http://172.16.50.7` | `DHAKA-FLIX-7` | `Movie` (movies only) | `[]` | HTTP 200 (reachable) |
| `BdixDhakaFlix9Provider.kt` | `http://172.16.50.9` | `DHAKA-FLIX-9` | `Movie`, `AnimeMovie`, `TvSeries` | `["Awards", "WWE", "KOREAN", "Documentary", "Anime"]` | Timed out (unreachable at test time) |
| `BdixDhakaFlix12Provider.kt` | `http://172.16.50.12` | `DHAKA-FLIX-12` | `TvSeries` (TV series only) | `["TV-WEB-Series"]` | HTTP 200 (reachable) |

Confirmed base paths from Kotlin `mainPage`:
- **Server 14 (`DHAKA-FLIX-14`)**: `Animation Movies (1080p)/`, `English Movies (1080p)/($year) 1080p/`, `Hindi Movies/($year)/`, `IMDb Top-250 Movies/`, `SOUTH INDIAN MOVIES/Hindi Dubbed/($year)/`, `SOUTH INDIAN MOVIES/South Movies/$year/`, `/KOREAN TV %26 WEB Series/`
- **Server 7 (`DHAKA-FLIX-7`)**: `English Movies/($year)/`, `English Movies (1080p)/($year) 1080p/`, `3D Movies/`, `Foreign Language Movies/Japanese Language/`, `Foreign Language Movies/Korean Language/`, `Foreign Language Movies/Bangla Dubbing Movies/`, `Foreign Language Movies/Pakistani Movie/`, `Kolkata Bangla Movies/(2022)/`, `Foreign Language Movies/Chinese Language/`
- **Server 9 (`DHAKA-FLIX-9`)**: `Anime %26 Cartoon TV Series/Anime-TV Series ♥%20 A%20 —%20 F/`, `KOREAN TV %26 WEB Series/`, `Documentary/`, `Awards %26 TV Shows/%23 TV SPECIAL %26 SHOWS/`, `Awards %26 TV Shows/%23 AWARDS/`, `WWE %26 AEW Wrestling/WWE Wrestling/`, `WWE %26 AEW Wrestling/AEW Wrestling/`
- **Server 12 (`DHAKA-FLIX-12`)**:
  - `TV-WEB-Series/TV Series ★%20 0%20 —%20 9/`
  - `TV-WEB-Series/TV Series ♥%20 A%20 —%20 L/`
  - `TV-WEB-Series/TV Series ♦%20 M%20 —%20 R/`
  - `TV-WEB-Series/TV Series ♦%20 S%20 —%20 Z/`

---

## 2. Search Request, Response JSON, and HTML Listing Structure (Confirmed)

### Search Endpoint (Confirmed from `BdixDhakaFlix14Provider.kt` lines 169-175 & live probes)
- **Method**: `POST`
- **URL**: `${mainUrl}/${serverName}/` (e.g., `http://172.16.50.14/DHAKA-FLIX-14/`)
- **Headers**: `Content-Type: application/json` (plus standard `User-Agent` / `Referer`)
- **Body JSON**:
  ```json
  {
    "action": "get",
    "search": {
      "href": "/DHAKA-FLIX-14/",
      "pattern": "<query>",
      "ignorecase": true
    }
  }
  ```
- **Response JSON** (confirmed from Kotlin `SearchResult` / `Search` data classes and live responses):
  ```json
  {
    "search": [
      {
        "href": "/DHAKA-FLIX-14/English%20Movies%20%281080p%29/%282010%29%201080p/Inception%20%282010%29%201080p/",
        "time": 1745673158000,
        "size": null,
        "managed": true,
        "fetched": false
      },
      {
        "href": "/DHAKA-FLIX-14/English%20Movies%20%281080p%29/%282010%29%201080p/Inception%20%282010%29%201080p/Inception.2010.1080p.BluRay.10bit.HEVC.6CH.MkvCage.ws.mkv",
        "time": 1745673251000,
        "size": 3760093288
      }
    ]
  }
  ```
  - `size === null`: folder entry.
  - `typeof size === "number"`: file entry (exact byte count).
  - Live probe confirmed h5ai search returns **direct video file entries** in the same search response (both for movies on `.14`/`.7` and individual TV episodes on `.12`/`.14`), avoiding folder-walking on hits.
  - Live probe also confirmed partitioning Server 12 `search.href` by initial letter (`/DHAKA-FLIX-12/TV-WEB-Series/TV Series ♥  A  —  L/`) reduced search latency from `2977 ms` to `1915 ms`.

### Directory Listing HTML (`h5ai v0.29.0`) (Confirmed from Kotlin lines 235-315 & live `GET`)
- Server header/footer: `powered by h5ai v0.29.0`
- Rows inside `<table>`:
  - `<tr><td class="fb-i"><img src="/_h5ai/public/images/fallback/folder.png" alt="folder"/></td><td class="fb-n"><a href="...">Name</a></td><td class="fb-d">...</td><td class="fb-s">...</td></tr>`
  - File rows: `<td class="fb-n"><a href="/DHAKA-FLIX-14/.../file.mkv">file.mkv</a></td><td class="fb-d">2025-04-26 13:14</td><td class="fb-s">3760093 KB</td>`
- Accepted video extensions in Kotlin: `(?i)\.(mkv|mp4)` (lines 250, 302). Note: `manifest.json` `formats` is `["mkv", "mp4"]`. (We also match `.m4v`, `.avi`, `.webm` as low-cost safe fallbacks if present, while prioritizing `.mkv`/`.mp4`).

### TMDB Usage (Confirmed)
- CloudStream Kotlin uses `https://api.themoviedb.org/3/search/$type` with `api_key` `e6333b32409e02a4a6eba6fb7ff866bb` to fetch UI metadata.
- Nuvio passes numeric `tmdbId` to `getStreams`, so the scraper resolves `tmdbId` via ONE call to `https://api.themoviedb.org/3/{movie|tv}/{tmdbId}?api_key=...`.
- Previous user repo `sujon28113/nuvio-bdix-plugin` already contained the user's TMDB key `e80ea2a38c45dc7aaccf08b1babcd3a7`.

---

## 3. Nuvio Local Scraper Format & Runtime Constraints (Confirmed vs Assumed)

### Confirmed from `tapframe/nuvio-providers`, `yoruix/nuvio-providers`, `SA7ANI/cb-providers`, and `sujon28113/nuvio-bdix-plugin`:
- **`manifest.json`**: Root JSON object with `name`, `version`, `scrapers` array (and `providers` array for compatibility with both Nuvio schema variants). Each entry has: `id`, `name`, `description`, `version`, `author`, `supportedTypes` (`["movie", "tv"]`), `filename` (`"providers/dhakaflix.js"`), `enabled` (`true`), `formats` (`["mkv", "mp4"]`).
- **Provider module contract**: CommonJS `module.exports = { getStreams }`, where `getStreams(tmdbId, mediaType, season, episode)` returns a `Promise<Array<StreamObject>>`.
- **Stream object fields**: `name`, `title`, `url`, `quality`, `size`, `headers`, `provider`.
- **Runtime compatibility (`DOCUMENTATION.md`)**:
  - No Node built-in modules (`fs`, `path`, `http`, `crypto`, `url`) exist in the mobile sandbox.
  - `tapframe/nuvio-providers/DOCUMENTATION.md` states Hermes throws `SyntaxError: async functions are unsupported` if `async function` / `await` appears directly in dynamically loaded plugin code.
  - Solution adopted here: write `providers/dhakaflix.js` in **pure Promise-based ES2016/ES2020 JavaScript with NO `async/await` syntax**, no external npm runtime dependencies, and pure regex/string parsing. This runs natively without a build step in QuickJS, Hermes, and Node.js.

### Assumed / Unverified on This Machine
- **QuickJS exact global inventory on user's Android Nuvio build**: `fetch`, `setTimeout`, `clearTimeout`, `Promise`, `JSON`, `RegExp` are confirmed standard / required by all inspected Nuvio providers; `AbortController` is guarded with `typeof AbortController !== "undefined"` plus a `Promise.race` timeout fallback in case a specific device build omits it.
- **Nuvio source-selection / autoplay ranking**: Confirmed `name` and `provider` contain `"DhakaFlix"` (e.g. `"DhakaFlix 1080p"`, `"DhakaFlix 4K"`), and results are sorted quality-desc then size-desc, but exact ranking in Nuvio's autoplay on Android cannot be tested from desktop and must be verified on the user's phone.
- **Why the earlier plugin (`sujon28113/nuvio-bdix-plugin`) took 7-8+ seconds**:
  1. It sequentially queried GitHub raw + jsDelivr static JSON shards (`3500ms + 3500ms` timeouts) BEFORE starting TMDB.
  2. It ran primary servers (`3000ms` timeout) sequentially before fallback servers (`3000ms` timeout).
  3. It generated multiple search query variants per title and fired them all simultaneously per server.
  4. It had no overall deadline cap.

---

## 4. Live Folder Path Verification for Narrowed Searches (v1.1.0, 2026-12-03)

### Confirmed Live (HTTP 200, h5ai directory)
- **Server 14 (`172.16.50.14`)**:
  - `/DHAKA-FLIX-14/English Movies (1080p)/(2010) 1080p/` and `/(2024) 1080p/`..`/(2026) 1080p/`
  - `/DHAKA-FLIX-14/Hindi Movies/(2024)/`..`/(2026)/`
  - `/DHAKA-FLIX-14/SOUTH INDIAN MOVIES/Hindi Dubbed/(2024)/`..`/(2026)/`
  - `/DHAKA-FLIX-14/SOUTH INDIAN MOVIES/South Movies/2024/`..`2026/`
  - `/DHAKA-FLIX-14/Animation Movies (1080p)/` and `/DHAKA-FLIX-14/Animation Movies/`
  - `/DHAKA-FLIX-14/IMDb Top-250 Movies/`
  - `/DHAKA-FLIX-14/KOREAN TV & WEB Series/`
- **Server 7 (`172.16.50.7`)**:
  - `/DHAKA-FLIX-7/English Movies/(2010)/` and `/(1960-1994)/`..`/(2026)/`
  - `/DHAKA-FLIX-7/Kolkata Bangla Movies/(2022)/` and `/(1999) & Before/`..`/(2024)/`
  - `/DHAKA-FLIX-7/3D Movies/`
  - `/DHAKA-FLIX-7/Foreign Language Movies/Japanese Language/`
  - `/DHAKA-FLIX-7/Foreign Language Movies/Korean Language/`
  - `/DHAKA-FLIX-7/Foreign Language Movies/Bangla Dubbing Movies/`
  - `/DHAKA-FLIX-7/Foreign Language Movies/Pakistani Movie/`
  - `/DHAKA-FLIX-7/Foreign Language Movies/Chinese Language/`
- **Server 12 (`172.16.50.12`)**:
  - `/DHAKA-FLIX-12/TV-WEB-Series/TV Series ★  0  —  9/`
  - `/DHAKA-FLIX-12/TV-WEB-Series/TV Series ♥  A  —  L/`
  - `/DHAKA-FLIX-12/TV-WEB-Series/TV Series ♦  M  —  R/`
  - `/DHAKA-FLIX-12/TV-WEB-Series/TV Series ♦  S  —  Z/`

### Confirmed NOT Present on Live Server (Removed from Narrowed List)
- `/DHAKA-FLIX-7/English Movies (1080p)/(2024) 1080p/` returned **HTTP 404** (Server 7 root only contains `3D Movies`, `English Movies`, `Foreign Language Movies`, `Kolkata Bangla Movies`).

### Could Not Verify Live
- **Server 9 (`172.16.50.9`)**: Timed out on `HEAD` and `GET` probes during testing (`unreachable` from test network), so `/DHAKA-FLIX-9/Documentary/`, `/DHAKA-FLIX-9/Anime & Cartoon TV Series/`, and `/DHAKA-FLIX-9/KOREAN TV & WEB Series/` remain unverified live and rely on `BdixDhakaFlix9Provider.kt`.
