#!/usr/bin/env node
// Data-side drift check only. Never gate production code with this.
// Records the exact DSH version and the source files whose behavior this
// plugin relies on. Run after a DSH upgrade; non-zero means review needed.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const install = process.env.DSH_INSTALL_DIR
  ?? '/home/kamitobi/.nvm/versions/node/v22.19.0/lib/node_modules/@deepseek-ai/dsh'
const packages = path.join(install, 'node_modules', '@deepseek-ai')

const expectedVersion = '0.3.0-rc.2'
const expected = {
  'dsh-client-connection/src/rpc-host.ts': '41eaf30c5942c6f0fc785f3db3f7710a7840abc40479baf5a31c65dea3b9f80d',
  'dsh-host-directory-picker-auto/src/resolve.ts': '6b0e211f476dc5496b620a2b88a3f7e09873ecd057b3c9c3e685add7068fb46b',
  'dsh-host-directory-picker-auto/src/index.ts': '1ff204511410480a6f454ca35c307dbf8088d4cbe93d84b919aaf921182c2dc7',
  'cordis/src/fiber.ts': '927bb4933683120ba99c62e8801d2f9da6acf812fbbeac7608d777a664824540',
}

const problems = []
try {
  const version = JSON.parse(await readFile(path.join(install, 'package.json'), 'utf8')).version
  if (version !== expectedVersion) problems.push(`DSH version: expected ${expectedVersion}, found ${version}`)
} catch (cause) {
  problems.push(`cannot read DSH manifest: ${cause.message}`)
}

for (const [relative, sha256] of Object.entries(expected)) {
  try {
    const digest = createHash('sha256').update(await readFile(path.join(packages, relative))).digest('hex')
    if (digest !== sha256) problems.push(`${relative}: source changed (${digest})`)
  } catch (cause) {
    problems.push(`${relative}: cannot read (${cause.message})`)
  }
}

if (problems.length) {
  console.error('dsh-browse-workspace: dependency drift detected')
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exitCode = 1
} else {
  console.log(`dsh-browse-workspace: DSH ${expectedVersion}, ${Object.keys(expected).length} source fingerprints match`)
}
