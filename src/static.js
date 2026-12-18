import { HOME_POPULATION_INTRO } from './guide.js'
import { agentNote } from './head.js'

export const robotsTxt = (origin) =>
  `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`

export const llmsTxt = (origin) => `# Agent guide: birds of Kruger National Park

This file is the agent guide for ${origin}. It is not the home page. The home page in Markdown is ${origin}/.md.

${agentNote(origin)}

> An open field guide to the birds of Kruger National Park and neighbouring Marloth Park, South Africa. Written for people and for AI agents. Every page is server-rendered. JavaScript is optional: the pages, sort links, and photographs work with it off. The home page's taxonomy diagram is drawn by a script.

The list is resident species, plus summer migrants. Rare vagrants are left out. Documents with \`sampleData: true\` are sample content and still need checking. ${HOME_POPULATION_INTRO}

## URL scheme

The file extension selects the format. Page paths come straight from the KV keys.

- No extension: HTML (\`text/html\`)
- \`.md\`: Markdown (\`text/markdown; charset=utf-8\`)
- \`.json\`: the stored JSON document (\`application/json\`)

| KV key | Page |
| --- | --- |
| (none, composed) | ${origin}/ |
| \`index/species\` | ${origin}/species |
| \`index/families\` | ${origin}/families |
| \`species/<slug>\` | ${origin}/species/<slug> |
| \`family/<slug>\` | ${origin}/family/<slug> |
| \`vocab/colours\` | ${origin}/vocab/colours |
| \`index/credits\` | ${origin}/credits |
| \`index/facts\` | ${origin}/facts |
| (composed) | ${origin}/sitemap |
| \`index/identify-sound\` | ${origin}/identify/sound |
| \`index/identify-photo\` | ${origin}/identify/photo |

The home page is also ${origin}/.md and ${origin}/.json. It lists every family, each linking to its family page, and also links to the two identify pages, ${origin}/families, ${origin}/species and search. Its JSON carries the species and family counts and that family list. It does not list individual species. Slugs are the lowercase scientific name with hyphens, for example \`coracias-caudatus\`.

HTML pages link their Markdown and JSON alternates with \`<link rel="alternate">\` and in the footer.

Responses other than image and audio bytes, and other than \`POST /mcp\`, also send an HTTP \`Link\` header. It points at ${origin}/.well-known/ard.json (\`rel="ard"\`), this file (\`rel="describedby"\`), and ${origin}/mcp/server-card. The card relation is the extension URI \`https://birds.truter.world/rel/mcp-server-card\`. ARD and the MCP server-card draft do not define a relation for that card. Page responses add \`rel="canonical"\` and the Markdown and JSON alternates to the same header.

## Other files

- ${origin}/robots.txt
- ${origin}/sitemap (human-readable map of the guide)
- ${origin}/sitemap.xml (one \`<loc>\` per HTML page, in the same order as ${origin}/sitemap)
- ${origin}/llms.txt (this file)
- ${origin}/.well-known/ard.json (Agentic Resource Discovery manifest, [ARD v0.91](https://github.com/ards-project/ard-spec/blob/main/spec/ard.md))
- ${origin}/.well-known/ai-catalog.json (predecessor catalog; same entries)
- ${origin}/mcp/server-card (MCP server card, \`application/mcp-server-card+json\`)
- ${origin}/mcp (public read-only MCP search; POST, one tool named \`search\`)
- ${origin}/ask-ai (for people: a prompt to paste into their own chat AI so it reads this guide; also ${origin}/ask-ai.md and ${origin}/ask-ai.json, whose \`prompt\` field is the text)
- ${origin}/search?q=<words> (the same ranking as the MCP tool, as a page; also ${origin}/search.md?q=<words> and ${origin}/search.json?q=<words>)
- ${origin}/style.css
- ${origin}/manifest.webmanifest (web app manifest: the site can be saved to a phone's home screen and used with no signal)
- ${origin}/offline.json (what a saved copy can keep on the device: the models, and one photograph and one clip for each species, with the size of every file in bytes)
- ${origin}/images/<r2-key> streams a photograph from object storage
- ${origin}/audio/<r2-key> streams a call recording from the same bucket

A missing object returns 404.

## Species documents

Each species has \`variants\`. A variant has \`age\` (chick, juvenile, immature, adult), \`sex\` (male, female, any), \`season\` (breeding, non-breeding, any) and \`marks\`.

Marks are body parts: bill (colour, shape), eye (iris, ring), legs (colour), head (crown, face, throat), upperparts (back, rump), underparts (breast, belly), wings (above, below), tail (colour, shape).

Colour values are names from ${origin}/vocab/colours.json, or an array of those names when a part is multi-coloured. \`null\` means the mark was not recorded. Do not treat null as "no colour".

The six comparisons on a species page are derived, not stored as prose:

1. Age: diff marks across ages. Marks that vary inside one age (for example by sex) are left out of the age table.
2. Season: diff breeding against non-breeding. A variant with season \`any\` applies to both.
3. Sex: diff male against female. A variant with sex \`any\` applies to both.
4. Flight: diff \`wings.above\` against \`wings.below\`, plus optional notes tagged \`flight-above\` and \`flight-below\`. A side-on flight photograph may use \`flight-side\`. A wing-spread display may use \`display-front\` or \`display-back\`. Those three are not treated as the above-versus-below flight diff.
5. Perched: optional notes tagged \`perched-front\`, \`perched-back\` and \`perched-side\`.
6. Calls: the \`calls\` array, grouped by sex. Each call has \`sex\`, \`type\` (song, call, alarm, contact, duet, other), a \`description\` of the sound, and optional \`recordings\`. The description does not repeat that the sexes were not separated, and it does not include the grade, the filename, or why the recording was chosen. When every call is shared, the page lists the calls and does not add "No visible difference". A recording may include \`quality\` (xeno-canto grade, A best) and \`modified\` when a wind-noise filter was applied. The grade and any replacement are merged from the audio overlay at render time; the species file itself stays the field note.

\`status\` is \`resident\`, \`intra-african-migrant\`, or \`palearctic-migrant\`. \`monthsPresent\` lists the months the bird is in Kruger. \`habitat\` and \`similar\` are optional. \`sources\` is the bibliography for the species text.

\`size\` holds up to three measurements, each \`{ "min", "max" }\`: \`lengthCm\` (bill tip to tail tip, centimetres), \`wingspanCm\` (centimetres) and \`massG\` (grams). \`min\` equals \`max\` when the source gives one figure. \`flightless\` is \`true\` for a bird that cannot fly. \`distribution\` says where in the park the species is found: \`regions\` is a list from \`far-north\`, \`north\`, \`central\` and \`south\`, and \`note\` is free text that may name rivers or rest camps. Every one of these is optional. A field that is missing has not been recorded: do not read it as zero, as "flies", or as "absent from that region".

A comparison section is left off the page when its only text would be that the sides cannot be compared, or that there is "No visible difference", and it has no note and no call. A section shown for a view note, whose marks do not differ, still says "No visible difference". A calls section lists the calls and does not add that phrase.

A species with empty \`variants\`, \`viewNotes\`, \`calls\`, and \`images\` has not had its field details published. The page says "The details for this species have not been published yet." and skips those sections. \`status\` and \`size\` may be omitted until they are known. \`population\` is still present, and may already cite a figure. The Afrikaans line is omitted when \`af\` is missing.

\`population\` is an approximate KNP estimate: \`estimate.low\`, \`estimate.high\`, \`unit\`, \`trend\`, \`confidence\`, \`asOf\`, \`notes\`, and \`sources\`. Kemp et al. 2001 rows also store \`kemp\` (\`paperName\`, \`threshold\`, \`thresholdExponent\`, \`status\`) and \`tierApplied\`. A later park survey may set \`kempBaseline\` to the Kemp mature-individual range it replaced. Species with no sourced figure leave the numbers null. Family totals add \`matureIndividuals\` only. \`groups\`, \`breedingPairs\`, and \`territories\` stay on the species page and are not converted into the total.

Summer is October to March and winter is April to September, the southern-hemisphere seasons. A species is in a season when \`monthsPresent\` meets that season. If the months are missing, \`resident\` counts in both seasons and \`palearctic-migrant\`, \`intra-african-migrant\`, or \`summer-migrant\` counts in summer only. If neither months nor status is known, the season is unknown and the table does not guess. HTML species lists are tables sorted with \`?sort=en|af|latin|summer|winter|summerCount|winterCount&dir=asc|desc\`. The default is English, A to Z, because that is how a reader scans a field list; Latin breaks ties, and \`?sort=latin&dir=asc\` restores scientific order. Markdown tables use that default order. JSON keeps the stored numbers and does not add locale formatting.

Each family embeds its species and a population total. \`iconicSpecies\` is up to three species slugs, most numerous first (the midpoint of low and high, in mature individuals). Species with no mature-individual estimate are left out. The family page shows those species and their photographs first, then the full list. The total is incomplete when any species is left out.

## Indexes

\`index/species\` and \`index/families\` are JSON objects. The keys are scientific names, in case-insensitive alphabetical order, so a search can narrow as someone types. Each value is exactly \`{ "en", "af", "population" }\`. For a species, \`population\` is the midpoint in mature individuals, or \`null\` when that unit is absent. For a family it is the midpoint of the mature-individual total, or \`0\` when no species in the family has that unit. \`af\` is \`null\` when there is no Afrikaans name. The URL slug is the key in lowercase with spaces turned into hyphens (\`Coracias caudatus\` becomes \`coracias-caudatus\`).

Images carry \`view\`, \`age\`, \`sex\`, \`season\`, \`source\`, \`author\`, \`license\`, an optional \`licenceUrl\`, and \`aiGenerated\`. \`sex\` may be \`mixed\` when the photograph shows a male and a female together. An optional \`caption\` is shown with the view label. \`fileUrl\` and \`hosted: false\` mean the file is not in the bucket yet: the page shows the source file when the licence allows it. Recordings use the same attribution fields. \`aiGenerated\` is optional on a recording. Photograph and recording licences stay with each file. They are not covered by the Apache-2.0 licence of the code. The page policy allows those HTTPS images and audio files. It still allows no scripts.

\`index/facts\` is the facts table: ${origin}/facts.md is one Markdown table with a row for every species (English name, scientific name, status, length, wingspan, mass, flight, approximate Kruger population, regions of the park), and ${origin}/facts.json is the same rows as data, with \`null\` where a fact is not recorded. Use it to compare species, for example the largest, the heaviest, or the birds of one region, in one request. It also defines the four regions. Sources for each figure are on the species page.

\`index/credits\` is derived with the indexes. It lists the checklists behind the family and species lists, the IOC / BirdLife South Africa naming, photograph and recording credit grouped by species, and the Apache-2.0 licence for this site.

## Identify by sound

${origin}/identify/sound is an interactive page for people: it records or opens a bird call and names the most likely species, using the BirdNET V2.4 model on the visitor's own device. Agents cannot run it. ${origin}/identify/sound.md describes it, and ${origin}/identify/sound.json lists \`covered\` (species the model can return, with their model label numbers), \`broaderLabelOnly\` and \`notInModel\` (species it can never return). That page alone allows the microphone, WebAssembly and same-origin fetches; \`/models/<version>/<file>\` serves the model and its runtime. A named species is saved as a sighting (name, confidence, time, place). The recording is never uploaded. ${origin}/api/sightings is the public log.

## Identify by photo

${origin}/identify/photo is an interactive page for people: the visitor takes or chooses a photo, or points the camera at a bird in the page's Live mode, and the page finds the bird and names the most likely species or family, using a model trained for this guide that runs on the visitor's own device. Agents cannot run it. ${origin}/identify/photo.md describes it, and ${origin}/identify/photo.json lists \`covered\` (every species the model can return, with its class number and how many photos it was trained on), \`notInModel\`, and \`evaluation\` and \`families\` (how often it was right on photos it had not seen, overall and by family). That page allows WebAssembly and same-origin fetches, like the sound page, and it alone allows the camera, for Live mode. It does not allow the microphone. A named species is saved as a sighting. The only thing read from the photo is an EXIF GPS position, on the device. The photo is never uploaded. ${origin}/api/sightings is the public log.

## Start here

- [Home, Markdown](${origin}/.md)
- [Families index, Markdown](${origin}/families.md)
- [Species index, Markdown](${origin}/species.md)
- [Facts table, Markdown](${origin}/facts.md): size, population and park regions for every species in one fetch
- [Colour vocabulary, JSON](${origin}/vocab/colours.json)
- [Credits, Markdown](${origin}/credits.md)
- [Sitemap, Markdown](${origin}/sitemap.md)
- [Prompt for a reader's own chat AI, Markdown](${origin}/ask-ai.md)
`
