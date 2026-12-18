import { identifySrc } from './client.js'
import { escapeHtml, inlineText } from './escape.js'
import { crumbs, layout } from './html.js'
import {
  IDENTIFY_SOUND_PATH,
  MODEL_ASSETS,
  DOWNLOAD_LEAD,
  MODEL_CREDIT,
  NO_JS_NOTE,
  PRIVACY_NOTE,
  coverageSentence,
  downloadBytes,
  downloadSummary,
  mebibytes,
  modelBase,
  modelChecks,
  sentence,
} from './identify.js'
import { pageMd } from './markdown.js'
import { sightingPlaceHtml } from './sightings.js'

const TITLE = 'Identify a bird by its call'
const INTRO =
  'Listen as birds call, record a few seconds, or choose a recording you made earlier, and this page lists the most likely Kruger species. Each result links to the species page and has a photograph and a reference call, so you can compare by ear.'
const DOWNLOAD_NOTE = `The recogniser runs on this device, so it is downloaded once: ${downloadSummary(MODEL_ASSETS.model.bytes, 'Identify by photo')}. It is then kept on this device. After that, recognition needs no signal for as long as this page stays open.`
const READING = [
  'Each result is marked likely, possible or unlikely. None is certain: check the photograph and play the reference call before you trust a name.',
  'A bird that is not usually in Kruger in the current month is ranked lower and marked “Not usually present this month”. It is still shown.',
  'When no single species stands out in a recording, the page names the most likely family instead. When nothing stands out, it says “No confident match”.',
  'While it listens, the page checks the last 3 seconds once a second and lists every species it has heard in the last 10 seconds. Birds that call together are all listed. A species leaves the list when it has not been heard for 10 seconds. Only likely and possible species are listed.',
  'In a test on one reference recording for each species, the first answer was right for 81% of them and the right bird was in the first three for 92%. Those recordings are clean and were probably used to train the model, so a phone recording in the field will do worse. Field recordings have not been measured yet.',
]
/** What a visitor needs before trusting a name. The rest opens under it. */
const READING_FIRST = READING.slice(0, 3)
const READING_MORE = READING.slice(3)
const TIPS =
  'Get as close as you safely can, point the microphone at the bird, and keep still. Wind, engines and talking make recognition worse. Recording stops by itself after 10 seconds.'
const LISTEN_NOTE =
  'Listening keeps the screen on and uses more battery than a recording. It stops when you leave this page, or after 3 minutes with nothing recognised. It pauses while you play a reference call or zoom a photograph. Nothing is analysed after it stops, and no sound is kept.'

const counts = (doc) =>
  doc?.counts ?? { species: 0, covered: 0, broaderLabelOnly: 0, notInModel: 0 }

const list = (value) => (Array.isArray(value) ? value : [])

const speciesLink = (item) =>
  `<a href="/species/${escapeHtml(item.slug)}">${escapeHtml(item.en)}</a> <span class="latin">${escapeHtml(item.scientificName)}</span>`

const group = (summary, items, row) =>
  items.length === 0
    ? ''
    : `<details class="identify-coverage">
<summary>${escapeHtml(summary)}</summary>
<ul>
${items.map((item) => `<li>${row(item)}</li>`).join('\n')}
</ul>
</details>`

export const renderIdentifySoundHtml = ({ origin, doc }) => {
  const total = counts(doc)
  const main = `
<h1>${TITLE}</h1>
<p>${escapeHtml(INTRO)}</p>
<p class="identify-privacy">${escapeHtml(PRIVACY_NOTE)}</p>
<p id="identify-nojs" class="identify-note"><span id="identify-nojs-reason">${escapeHtml(NO_JS_NOTE)}</span> You can still browse the <a href="/species">species list</a> or <a href="/search">search by name</a>, and every species page has its calls.</p>
<section id="identify" class="identify" hidden data-doc="${IDENTIFY_SOUND_PATH}.json" data-worker="${escapeHtml(identifySrc('/identify-worker.js'))}" data-capture="${escapeHtml(identifySrc('/identify-capture.js'))}" data-sightings="${escapeHtml(identifySrc('/sightings.js'))}" data-models="${escapeHtml(modelBase)}" data-model-file="${escapeHtml(MODEL_ASSETS.model.file)}" data-model-bytes="${MODEL_ASSETS.model.bytes}" data-download-bytes="${downloadBytes}" data-cache="identify-sound-${escapeHtml(MODEL_ASSETS.version)}" data-checks="${escapeHtml(JSON.stringify(modelChecks(modelBase + MODEL_ASSETS.model.file, MODEL_ASSETS.model.sha256)))}">
<p id="identify-status" class="identify-status" role="status" aria-live="polite"></p>
<div id="identify-consent" hidden>
<h2>Download the recogniser</h2>
<p>${escapeHtml(DOWNLOAD_LEAD)}</p>
<button type="button" id="identify-download" class="identify-button">Download the recogniser (about ${mebibytes(downloadBytes)} MiB)</button>
<details class="more"><summary>What is in the download</summary>
<p>${escapeHtml(sentence(downloadSummary(MODEL_ASSETS.model.bytes, 'Identify by photo')))}</p>
</details>
</div>
<progress id="identify-progress" class="identify-progress" max="1" value="0" aria-label="Progress" hidden></progress>
<div id="identify-capture" hidden>
<h2>Listen, record or choose a recording</h2>
<div class="identify-choices">
<div class="identify-actions">
<button type="button" id="identify-listen" class="identify-button">Listen</button>
<button type="button" id="identify-listen-stop" class="identify-button" hidden>Stop listening</button>
<button type="button" id="identify-record" class="identify-button">Record a clip</button>
<button type="button" id="identify-stop" class="identify-button" hidden>Stop and identify</button>
</div>
<label class="identify-file identify-second" for="identify-file">Choose a recording <input type="file" id="identify-file" accept="audio/*"></label>
<p id="identify-countdown" class="identify-countdown" hidden></p>
<p id="identify-meter" hidden><label for="identify-level">Sound level</label> <meter id="identify-level" min="0" max="1" value="0"></meter></p>
<p>${escapeHtml(TIPS)}</p>
<p>${escapeHtml(LISTEN_NOTE)}</p>
</div>
</div>
<section id="identify-results" aria-labelledby="identify-results-heading" hidden>
<h2 id="identify-results-heading" tabindex="-1">Results</h2>
<p id="identify-summary"></p>
<ol id="identify-list" class="identify-list"></ol>
<details class="more identify-technical"><summary>Technical details</summary>
<p id="identify-timing" class="identify-timing" hidden></p>
</details>
</section>
${sightingPlaceHtml()}
</section>
<h2 id="reading">How to read the results</h2>
<ul>
${READING_FIRST.map((line) => `<li>${escapeHtml(line)}</li>`).join('\n')}
</ul>
<details class="more identify-more"><summary>How it works and how accurate it is</summary>
<ul>
${READING_MORE.map((line) => `<li>${escapeHtml(line)}</li>`).join('\n')}
</ul>
<p>The model is ${escapeHtml(doc?.model?.name ?? MODEL_CREDIT.name)}, used under ${escapeHtml(MODEL_CREDIT.licence)}. See the <a href="/credits">credits</a>.</p>
</details>
<h2 id="coverage">What it can and cannot recognise</h2>
<p>${escapeHtml(coverageSentence(total))}</p>
${group(`${total.notInModel} species that are not in the model`, list(doc?.notInModel), speciesLink)}
${group(`${total.broaderLabelOnly} species with only a broader label`, list(doc?.broaderLabelOnly), (item) => `${speciesLink(item)}. ${escapeHtml(item.reason)}.`)}
${group(`${total.covered} species it can recognise`, list(doc?.covered), (item) => `${speciesLink(item)}${item.partial ? `. Partly covered: ${escapeHtml(item.partial)}.` : ''}`)}`
  return layout({
    title: 'Identify by sound · KNP Birds',
    description:
      'Listen for bird calls, or record or choose one, and see the most likely Kruger National Park species. Recognition runs on your device.',
    origin,
    path: IDENTIFY_SOUND_PATH,
    nav: 'identify',
    crumbs: crumbs([
      { href: IDENTIFY_SOUND_PATH, label: 'Identify by sound', current: true },
    ]),
    main,
    scripts: [identifySrc('/identify.js')],
  })
}

const mdSpecies = (item) =>
  `- [${inlineText(item.en)}](/species/${item.slug}.md) (*${inlineText(item.scientificName)}*)`

export const renderIdentifySoundMarkdown = ({ origin, doc }) => {
  const total = counts(doc)
  return pageMd({
    origin,
    path: IDENTIFY_SOUND_PATH,
    title: TITLE,
    sample: false,
    body: `${INTRO}

This is an interactive page for people. It needs a browser with JavaScript, WebAssembly and a microphone or an audio file. An agent cannot run it from this document. What follows describes the feature and lists its coverage.

## How it works

- ${PRIVACY_NOTE}
- A named species is one row in the public sightings log, \`GET /api/sightings\`. Search with \`?species=<slug>\`, or \`?south=&west=&north=&east=\` for a box, or \`?latitude=&longitude=&radiusKm=\` for a radius. A row saved with no place has \`locationSource\` of \`declined\` and null coordinates, and place searches leave it out.
- ${DOWNLOAD_NOTE} The visitor is asked before the download starts.
- The model is ${inlineText(doc?.model?.name ?? MODEL_CREDIT.name)} (${MODEL_CREDIT.licence}), run with ${MODEL_CREDIT.runtime.name} as WebAssembly in a Web Worker. Model and runtime are served from this site, under \`${modelBase}\`.
- The recording is resampled to 48 kHz mono and scored in 3-second windows that overlap by half. A species scores the mean of its three best windows.
- In Listen mode the newest 3-second window is scored once a second, or every 2 seconds on a slow device. The list holds every species that reached “possible” in a window in the last 10 seconds, with its best score in that time. ${LISTEN_NOTE}
- Only species in this guide can be returned.

## How to read the results

${READING.map((line) => `- ${line}`).join('\n')}

## Coverage

${coverageSentence(total)}

### Not in the model (${total.notInModel})

${list(doc?.notInModel).map(mdSpecies).join('\n') || 'None.'}

### Only a broader label (${total.broaderLabelOnly})

${
  list(doc?.broaderLabelOnly)
    .map((item) => `${mdSpecies(item)}. ${inlineText(item.reason)}.`)
    .join('\n') || 'None.'
}

### Can be recognised (${total.covered})

${
  list(doc?.covered)
    .map(
      (item) =>
        `${mdSpecies(item)}${item.partial ? `. Partly covered: ${inlineText(item.partial)}.` : ''}`,
    )
    .join('\n') || 'None.'
}

The JSON form of this page has the model label numbers for each species.`,
  })
}

/** The stored coverage document, plus what the page says and loads. */
export const identifySoundJson = (doc) => ({
  ...doc,
  title: TITLE,
  summary: INTRO,
  privacy: PRIVACY_NOTE,
  reading: READING,
  credit: MODEL_CREDIT,
  assets: {
    base: modelBase,
    version: MODEL_ASSETS.version,
    model: MODEL_ASSETS.model.file,
    downloadBytes,
  },
})
