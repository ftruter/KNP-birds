/**
 * Apply the sightings D1 migrations, seed remote KV, then deploy the Worker
 * with the payload hash. KV is written before the Worker so the new version
 * renders the data it advertises. The build fails if a step before IndexNow
 * fails.
 *
 * Changed pages are then sent to IndexNow. A failure there is logged and
 * does not fail the build: the pages are sent again by the next deploy.
 *
 *   pnpm run deploy
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { announceIndexNow } from './indexnow.mjs'
import { publishKv, runWrangler } from './publish-kv.mjs'

export const SIGHTINGS_DATABASE = 'knp-birds-sightings'
export const SIGHTINGS_DATABASE_PLACEHOLDER =
  '00000000-0000-0000-0000-000000000000'

export const databaseIdFromToml = (toml) => {
  const blocks = String(toml).split('[[d1_databases]]').slice(1)
  const block = blocks.find((part) => part.includes('SIGHTINGS_DB'))
  return block?.match(/database_id\s*=\s*"([^"]*)"/)?.[1] ?? ''
}

export const d1MigrationArgs = () => [
  'd1',
  'migrations',
  'apply',
  SIGHTINGS_DATABASE,
  '--remote',
]

export const assertSightingsDatabase = (id) => {
  const placeholder = id?.toLowerCase() === SIGHTINGS_DATABASE_PLACEHOLDER
  if (
    placeholder ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      id ?? '',
    )
  )
    throw new Error(
      `D1 database ${SIGHTINGS_DATABASE} has no id in wrangler.toml. Create it with \`pnpm exec wrangler d1 create ${SIGHTINGS_DATABASE}\`, put the printed database_id on the SIGHTINGS_DB binding, then deploy again.`,
    )
}

export const deployWorkerArgs = (version, publishedAt) => {
  if (!/^[a-f0-9]{64}$/.test(version))
    throw new Error(`refusing to deploy with data version ${version}`)
  if (!Number.isInteger(publishedAt) || publishedAt < 0)
    throw new Error(`refusing to deploy with published time ${publishedAt}`)
  return [
    'deploy',
    '--var',
    `DATA_VERSION:${version}`,
    '--var',
    `DATA_PUBLISHED_AT:${publishedAt}`,
    '--message',
    `data ${version.slice(0, 12)}`,
  ]
}

const wranglerToml = new URL('../wrangler.toml', import.meta.url)

export const deploy = async ({
  publish = () => publishKv(),
  run = (args) => runWrangler(args, args[0] === 'd1' ? { CI: 'true' } : {}),
  announce = () => announceIndexNow({ run }),
  readToml = () => readFile(wranglerToml, 'utf8'),
  databaseId,
} = {}) => {
  const id = databaseId ?? databaseIdFromToml(await readToml())
  assertSightingsDatabase(id)
  await run(d1MigrationArgs())
  const { version, publishedAt } = await publish()
  await run(deployWorkerArgs(version, publishedAt))
  try {
    await announce()
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    console.error(`indexnow: not submitted (${reason})`)
  }
  return { version, publishedAt }
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectRun) {
  deploy().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
