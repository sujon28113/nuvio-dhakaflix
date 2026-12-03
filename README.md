# DhakaFlix BDIX Local Scraper for Nuvio

A fast, zero-dependency Nuvio local scraper for private BDIX DhakaFlix servers (`172.16.50.14`, `172.16.50.7`, `172.16.50.9`, `172.16.50.12`), running directly on your device inside Nuvio's QuickJS / Hermes sandbox.

## Install in Nuvio

1. Open **Nuvio** on your phone.
2. Go to **Settings → Local Scrapers / Providers → Add Repository URL**.
3. Paste the manifest URL:
   ```text
   https://raw.githubusercontent.com/sujon28113/nuvio-dhakaflix/main/manifest.json
   ```
4. Save/refresh and enable **DhakaFlix**.

## Why It's Fast

- **Zero static GitHub round-trips**: Queries your local BDIX servers directly as soon as the title is known.
- **Media-type routing**: Movies query `.14`, `.7`, `.9` (skipping `.12`); TV series query `.12`, `.14`, `.9` (skipping `.7`).
- **All relevant servers in parallel**: No sequential primary-then-fallback server rounds.
- **Direct search extraction**: Uses h5ai's `POST` search endpoint (returning direct `.mkv`/`.mp4` URLs + byte sizes in one request) and avoids walking directory trees whenever search already returns video files.
- **Partitioned Server 12 search**: Routes TV queries straight into the matching alphabetical partition (`0-9`, `A-L`, `M-R`, `S-Z`).
- **Strict time caps**: `2000 ms` per-request timeout + `2800 ms` overall deadline (returns whatever streams finished by the deadline).
- **In-memory caching + dead-host cooldown**: Caches TMDB metadata and search results in memory, and temporarily skips unreachable hosts (such as an offline server) for 60 seconds.
- **Zero build step**: Plain ES2016/ES2020 Promise-based JS (`providers/dhakaflix.js`, no `async/await` syntax) for direct compatibility with both QuickJS and Hermes.

## Configuration

Open [providers/dhakaflix.js](providers/dhakaflix.js) and review the top configuration block:
- `TMDB_API_KEY`: Publicly visible in this repository — replace with your own free TMDB v3 API key if you fork/customize.
- `SERVERS` and `TIMING_CONFIG`: All server IPs, paths, and timeouts live in one config block at the top of the file.

## Local Testing

```bash
# Mocked tests (manifest, QuickJS/Hermes safety, timeouts, deadline, sorting)
node test.js

# Live tests (only works on a BDIX network that can reach 172.16.50.x)
node test.js --live
```

## Updating

1. Edit `providers/dhakaflix.js`.
2. Run `node test.js` (and `node test.js --live` if on BDIX).
3. Bump `"version"` in `manifest.json` (both root and scraper entry).
4. Commit and push to `main`, then tap **Refresh** on the repository in Nuvio.
