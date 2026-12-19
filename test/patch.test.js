import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { apply, __testables } from '../index.js'

const { AUTO_PICKER, FACT, OWNER } = __testables
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const patch = await readFile(path.join(root, 'cordis.patch.yml'), 'utf8')
const implementation = await readFile(path.join(root, 'index.js'), 'utf8')

/** Connection instance with the same shape as HostConnectionService's field. */
function makeConnection(value = false) {
  const connection = { trustedHosts: ['real.example'] }
  Object.defineProperty(connection, FACT, {
    configurable: true, enumerable: true, writable: true, value,
  })
  return connection
}

/** Fake adaptive-picker fiber that records restart requests. */
function makeFiber() {
  let restarts = 0
  return {
    get restarts() { return restarts },
    await: async () => {},
    restart: async () => { restarts++ },
  }
}

/** Minimal Cordis context: one Loader row, effect disposers collected for the test. */
function makeContext({ autoName = AUTO_PICKER, fiber = makeFiber(), connection = makeConnection() } = {}) {
  const effects = []
  const warns = []
  const ctx = {
    connection,
    loader: {
      *entries() {
        yield { options: { name: autoName }, fiber }
      },
    },
    logger: { warn: message => warns.push(message) },
    effect: (factory, label) => effects.push({ label, dispose: factory() }),
  }
  return { ctx, effects, warns, fiber, connection }
}

const noDelay = async () => {}

test('the patch only inserts this bundle row and leaves Connection alone', () => {
  assert.match(patch, /- insert:/)
  assert.match(patch, /name: dsh-browse-workspace/)
  assert.doesNotMatch(patch, /id: connection\b/)
  assert.doesNotMatch(patch, /trustedHosts/)
  assert.doesNotMatch(patch, /picker\.invalid/)
})

test('enabling shadows the picker fact and re-samples the shipped picker once', async () => {
  const { ctx, effects, fiber, connection } = makeContext()
  await apply(ctx, undefined, { sleep: noDelay })
  assert.equal(connection[FACT], true)
  assert.equal(fiber.restarts, 1)
  assert.deepEqual(connection.trustedHosts, ['real.example'])
  assert.equal(effects.length, 1)
  assert.equal(connection[OWNER].refs, 1)
})

test('disabling restores the original descriptor and re-samples once more', async () => {
  const { ctx, effects, fiber, connection } = makeContext()
  const original = Object.getOwnPropertyDescriptor(connection, FACT)
  await apply(ctx, undefined, { sleep: noDelay })
  await effects[0].dispose()
  assert.equal(connection[FACT], false)
  assert.equal(fiber.restarts, 2)
  assert.deepEqual(Object.getOwnPropertyDescriptor(connection, FACT), original)
  assert.equal(connection[OWNER], undefined)
})

test('a missing or disabled adaptive picker row is a safe no-op', async () => {
  const { ctx, effects, fiber, connection, warns } = makeContext({ autoName: 'something-else' })
  await apply(ctx, undefined, { sleep: noDelay })
  assert.equal(connection[FACT], false)
  assert.equal(fiber.restarts, 0)
  assert.equal(effects.length, 0)
  assert.equal(warns.length, 1)
})

test('a picker fiber that never becomes restartable is a safe no-op', async () => {
  const { ctx, effects, connection, warns } = makeContext({ fiber: null })
  await apply(ctx, undefined, { sleep: noDelay })
  assert.equal(connection[FACT], false)
  assert.equal(effects.length, 0)
  assert.equal(warns.length, 1)
})

test('nested activations keep the fact until the last one is disabled', async () => {
  const { ctx, effects, fiber, connection } = makeContext()
  await apply(ctx, undefined, { sleep: noDelay })
  await apply(ctx, undefined, { sleep: noDelay })
  assert.equal(connection[OWNER].refs, 2)
  await effects[0].dispose()
  assert.equal(connection[FACT], true)
  assert.equal(fiber.restarts, 2)
  await effects[1].dispose()
  assert.equal(connection[FACT], false)
  assert.equal(fiber.restarts, 3)
})

test('the implementation never edits environment or Connection configuration', () => {
  const codeOnly = implementation
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
  assert.doesNotMatch(codeOnly, /process\.env/)
  assert.doesNotMatch(codeOnly, /trustedHosts/)
  assert.doesNotMatch(codeOnly, /writeFile/)
})
