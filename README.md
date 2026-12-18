# KNP-birds

An open reference to the birds of **Kruger National Park (KNP)**, South Africa, written for humans and AI agents alike.

Live site: <https://birds.truter.world>

## What's in scope

- Residents and summer migrants: 493 species in 86 families. Rare vagrants are left out. Page counts come from `data/index/species.json` and `data/index/families.json`.
- The same species list applies to Marloth Park, which borders KNP across the Crocodile River.

## What the site helps you tell apart

For each species, where it applies:

1. Chicks and juveniles vs adults
2. Winter (non-breeding) vs summer (breeding) plumage
3. Male vs female
4. In flight, seen from above vs from below
5. Perched or walking, seen from the front, back and side
6. Calls and songs made by males vs females

## House rules

### Server-side rendering, optional JavaScript

Every page is fully rendered on the server. Visitors can read, navigate, and sort with JavaScript off. A small same-origin script adds in-browser table sorting and photo zoom. Every photograph on the site zooms the same way: it is a `figure.plate` holding a `button.zoom`, and `src/client/app.js` binds them all with one listener, including those added after the page has loaded.

### One URL, three formats

The file extension on a URL picks the format. Page URLs are derived directly from the KV keys: the KV key `species/<latin-name>` serves `/species/<latin-name>`, `family/<latin-name>` serves `/family/<latin-name>`, and likewise for index keys.

| URL                          | Format   | For                             |
| ---------------------------- | -------- | ------------------------------- |
| `/species/<latin-name>`      | HTML     | People in a browser             |
| `/species/<latin-name>.md`   | Markdown | AI agents (fewer tokens)        |
| `/species/<latin-name>.json` | JSON     | Anyone using the data as an API |
| `/family/<latin-name>`       | HTML     | People in a browser             |
| `/family/<latin-name>.md`    | Markdown | AI agents (fewer tokens)        |
| `/family/<latin-name>.json`  | JSON     | Anyone using the data as an API |

The same rule applies to every page, including the indexes.

### Agent discovery

Machines can find the same documents without a custom integration. The manifest is [`/.well-known/ard.json`](https://github.com/ards-project/ard-spec/blob/main/spec/ard.md) (ARD v0.91). `/.well-known/ai-catalog.json` is the predecessor catalog and lists the same entries. HTML pages include `<link rel="ard" type="application/json" href="/.well-known/ard.json">`.

One of those entries is an MCP server card at `/mcp/server-card`. The card points at `POST /mcp`, which exposes a single public read-only tool, `search`, over the published bird records. There is no OAuth and no separate search service. [docs/ard.md](docs/ard.md) records the routes, the shared entry source, and the spec choices this Worker follows.

### Ask your own AI

[`/ask-ai`](https://birds.truter.world/ask-ai) gives visitors a prompt to paste into their own chat AI (Claude, ChatGPT, Grok, Gemini). The AI then reads the home page as Markdown, searches the guide with `/search.md?q=…`, and answers questions about Kruger birds. The prompt text lives in `src/prompt.js`. [docs/ard.md](docs/ard.md) explains why it works the way it does.

### Data model

All content lives in a Cloudflare Workers KV namespace as JSON values:

| Key                    | Value                                                                            |
| ---------------------- | -------------------------------------------------------------------------------- |
| `species/<latin-name>` | One JSON document per species                                                    |
| `family/<latin-name>`  | One JSON document per bird family, describing the family and listing its species |
| `index/species`        | The list of all species                                                          |
| `index/families`       | The list of all families and their species                                       |
| `index/credits`        | Sources, taxonomy, media credits, and site credits for `/credits`                |
| `index/identify-sound` | Which species the sound recogniser on `/identify/sound` can and cannot return    |
| `index/identify-photo` | Which species the photo recogniser on `/identify/photo` can return, and its test results |
| `index/offline`        | What a copy saved to a phone's home screen can keep: the pages, and one photograph and one clip for each species, with sizes |

Call recordings are chosen by `node scripts/process-recordings.mjs` and stored in `data/audio/recordings.json`. Pages merge that overlay onto the species document. See [docs/audio.md](docs/audio.md).

More index keys will be added as needed.

### Hosting

- A Cloudflare Worker reads from KV and renders HTML, Markdown or JSON.
- Cloudflare's CDN caches responses in front of the Worker, so most requests never reach it.
- Served from `birds.truter.world` for now; a dedicated domain may follow.

## Deploy

Workers Builds on `main` should use:

- Build command: none. Workers Builds sees `pnpm-lock.yaml` and runs `pnpm install --frozen-lockfile` itself, with pnpm 9. `pnpm-workspace.yaml` lists the root as its one package because pnpm 9 rejects a workspace file without a `packages` list.
- Deploy command: `npm run deploy`. This is the one place npm stays: the build image has it, and pnpm is used here only to make local installs and worktrees faster and smaller. Locally, run `pnpm run deploy`.

`pnpm run deploy` fails the build if any of these steps fails:

1. Applies D1 migrations for the sightings log (`migrations/`, database `knp-birds-sightings`). The database has to exist already. See below.
2. Regenerates derived fields from `data/` and uploads them to the `BIRDS_KV` namespace (`wrangler kv bulk put --remote --binding BIRDS_KV`). Re-running writes the same keys again. Keys removed from `data/` are deleted only when they start with `species/`, `family/`, `index/`, or `vocab/`. Any other key in the namespace is left alone.
3. Deploys the Worker with `DATA_VERSION` (a SHA-256 of that payload) and `DATA_PUBLISHED_AT` (the time the upload finished).

KV is written before the Worker so the new version renders the data it advertises.

After the Worker is deployed, the pages whose data changed are sent to [IndexNow](https://www.indexnow.org) (`scripts/indexnow.mjs`), which Bing, Yandex and the other member search engines read. Google does not take part: it reads `/sitemap.xml`. The key is public and the Worker serves it at `/<key>.txt` (`src/indexnow.js`). A manifest in KV, `meta/indexnow`, records what was last sent, so only changed, new and removed pages go out; with no manifest, every page does. A failed submission is logged and does not fail the build: the next deploy sends those pages again. A change to the templates alone sends nothing. `pnpm run indexnow:dry-run` lists what would be sent.

`/identify/sound` also needs its model and runtime in the `knp-birds-images` bucket. That is a separate, one-off step per model version, not part of the build: `pnpm run models:publish` (see `scripts/publish-models.mjs`; `pnpm run models:dry-run` lists the files without a token). It needs a token that can write to that bucket. Until it has run, the page loads but cannot download the recogniser.

Sightings from the two identify pages are a separate store. They live in a D1 database, not in KV: a sighting is one row, and the log is searched by species and by place. The recording and the photo are never uploaded. See [docs/sightings.md](docs/sightings.md). Deploy does not create that database. Before the first deploy that includes it:

```sh
pnpm exec wrangler d1 create knp-birds-sightings
```

Put the printed `database_id` on the `SIGHTINGS_DB` binding in `wrangler.toml`. Until that id replaces the placeholder, `pnpm run deploy` stops before it uploads. With the id set, deploy applies `migrations/` to the remote database and then deploys the Worker.

`/identify/photo` works the same way with its own model, which this project trains itself: see [training/identify-photo/README.md](training/identify-photo/README.md) and the model card, [docs/identify-photo-model.md](docs/identify-photo-model.md). `pnpm run models:publish -- --only photo` uploads just that model, and with it the small detector that finds the bird in the photo (`data/models/bird-detector.tflite`, made by `training/identify-photo/strip-detector.py` from Google's EfficientDet-Lite0). It reuses the sound page's runtime, so that must be in the bucket too. The same command then publishes the photo model on Hugging Face ([FTruter/knp-birds-photo](https://huggingface.co/FTruter/knp-birds-photo)) for people who want to build on it: weights, model card, training code and test photos, tagged with the model version. The site never downloads from Hugging Face. `--dry-run` shows both uploads and `--no-hf` skips Hugging Face.

The download panel of the installed web app (see `STATE.md`) offers photographs and clips only once copies of them are in the bucket. That is another separate step: `pnpm run media:publish` (see `scripts/publish-media.mjs`; `pnpm run media:dry-run` lists the files, and `node scripts/publish-media.mjs --measure` adds up their sizes, both without a token). It writes `data/media/mirror.json`, which must be committed. Until it has run, the four media options say "not available yet".

Check the upload locally, without a Cloudflare token:

```sh
pnpm run kv:dry-run
```

That prints the keys and byte sizes. It still refreshes derived files under `data/`. It does not list or change the remote namespace, so it cannot show deletions. `pnpm run kv:publish` uploads KV and stops; it does not deploy the Worker, so it does not bust the edge cache. Production deploys go through `pnpm run deploy`.

The build token, supplied as `CLOUDFLARE_API_TOKEN`, needs:

- Account → Workers Scripts → Edit, to deploy the Worker
- Account → Workers KV Storage → Edit, to list, write, and delete keys
- Zone → Workers Routes → Edit, because deploy reconciles the `birds.truter.world` custom domain

The default Workers Builds token already includes those. The account id is `account_id` in `wrangler.toml`; Workers Builds also sets `CLOUDFLARE_ACCOUNT_ID`.

### Cache after a data deploy

Workers Caching (`[cache] enabled` in `wrangler.toml`) sits in front of the Worker and includes the Worker version in its cache key, so a new deployment does not serve pages stored for the previous version. Changing KV alone does not create a version. `DATA_VERSION` is a Worker var, so a data-only deploy still produces a new version and that edge cache starts empty.

The Cache API (`caches.default`) is separate. It is not partitioned by Worker version, and it ignores `stale-while-revalidate`. It would keep the previous render for `s-maxage` (one hour on pages, one day on assets such as CSS). The first request after deploy misses Workers Caching, can hit that Cache API entry, and Workers Caching would then store the stale body for the new version: one hour of freshness plus 24 hours of `stale-while-revalidate` on pages. The Cache API key includes `DATA_VERSION` and the Worker version id, so a data or code deploy misses both layers.

KV reads can also keep a previous value for up to 60 seconds (the default `cacheTtl`). For 70 seconds after `DATA_PUBLISHED_AT`, responses are `no-store`, so a stale read is not frozen into the edge cache. Browsers still keep a normal response for `max-age` (five minutes on pages) once caching resumes.

## Site icon

The drawing is [`icons/icon.svg`](icons/icon.svg): a capital B drawn as a bird, perched on "KNP". After changing it, run:

```bash
pnpm icons
```

This needs `rsvg-convert` (librsvg) and rewrites `src/icons.generated.js`, which holds every size the Worker serves: `favicon.svg`, `favicon.ico`, `apple-touch-icon.png` and the 192 and 512 px PNGs. Browser tabs get the bird alone, because the lettering is unreadable at 16 px. The name under the icon on a phone's home screen is "Birds of KNP" (`SHORT_NAME` in `src/head.js`).

## Coding style

The Worker, seed script, and tests run on current stable V8. Write modern JavaScript.

1. No semicolons at the end of a line. Rely on automatic semicolon insertion. Add a leading semicolon only when ASI would otherwise join two statements.
2. Single-quoted strings by default. Use double quotes only when the string contains an apostrophe. Use a template literal only when interpolating or when the string is more than one line.

```js
const slug = (name) => name.trim().toLowerCase().replaceAll(' ', '-')
const title = "Kruger's birds"
```

3. A function whose body is only a `return` is an arrow function: `const name = (args) => value`, not `function name(args) { return value }`. Prefer `const` arrow functions in general.
4. Use a ternary instead of `if` / `else` that only returns. A guard such as `if (!x) return ''; return y` is `!x ? '' : y`. When a ternary breaks across lines, put `?` and `:` at the start of the line. Do not nest ternaries more than two deep; use a small helper instead.

```js
const iconicMarkdown = (plates) =>
  !plates?.length
    ? ''
    : `## First to look for
${plates.map(renderPlate).join('\n\n')}`
```

`pnpm run format` runs Prettier (`semi: false`, `singleQuote: true`). `pnpm run lint` runs ESLint with `arrow-body-style`, `prefer-arrow-callback`, `func-style` set to expression (arrow functions allowed), `no-else-return`, `prefer-const`, and `quotes` aligned with Prettier.

## AI Models

**Download it**

```bash
ppnpm run models:download
```

***Publish it***

```bash
ppnpm run models:publish
```

## Contributing

This is a public open source project. Pull requests are welcome, but only the project owner ([@ftruter](https://github.com/ftruter)) can approve and merge them.

## Listing

This model is listed on [Truter.World](https://truter.world).

## License

This project is licensed under the [Apache License 2.0](LICENSE).

Photographs and recordings keep their own licences. They are not covered by the Apache-2.0 licence of this code. The site is non-commercial: it has no ads, no subscriptions, and no paywall.
