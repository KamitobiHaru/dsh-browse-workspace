/**
 * dsh-browse-workspace, Host half.
 *
 * The shipped adaptive directory picker samples its environment once when its
 * Loader fiber runs. A forwarded browser leaves no SSH environment and still
 * dials loopback, so on a Linux host with a display it samples `native` even
 * though the operator cannot see that display.
 *
 * This plugin does not change Connection configuration (a non-volatile config
 * edit there restarts the RPC transport and drops the browser). Instead it
 * temporarily shadows one read-only fact on the shared Connection instance and
 * asks the existing picker fiber to re-sample. Only the picker resolver reads
 * this fact; the Host/Origin trust fence still uses the real trustedHosts.
 *
 * Disabling the bundle runs the effect disposer: the original descriptor is
 * restored and the picker re-samples back to its own decision.
 */

/** Shipped row whose boot-time sample decides native vs browse. */
const AUTO_PICKER = '@deepseek-ai/dsh-host-directory-picker-auto'
/** Read-only Connection fact consulted only by that resolver. */
const FACT = 'allowsRemoteAuthorities'
/** Ownership marker on the Connection instance, so nested fibers stay consistent. */
const OWNER = Symbol.for('dsh-browse-workspace.shadow')

const RETRY_MS = 50
const RETRY_LIMIT = 100

/** Services this fiber needs: the fact owner and the entry tree holding the picker. */
export const inject = ['connection', 'loader']

/**
 * Warn through the Host logger when present, never throw from diagnostics.
 * @param ctx - plugin context.
 * @param message - plain-language diagnosis.
 */
function warn(ctx, message) {
  ctx.logger?.warn?.(`dsh-browse-workspace: ${message}`)
}

/**
 * Locate the shipped adaptive picker row by its package name, not by a fixed
 * id: presets may prefix ids.
 * @param loader - Host Loader service.
 * @returns the row, or undefined when it is not composed.
 */
function findAutoEntry(loader) {
  if (loader === undefined || typeof loader.entries !== 'function') return undefined
  for (const entry of loader.entries()) {
    if (entry?.options?.name === AUTO_PICKER) return entry
  }
  return undefined
}

/**
 * A fiber can be re-sampled only once it has finished its current apply.
 * The Loader mounts rows concurrently, so at our apply time the picker's
 * fiber may still be pending.
 * @param entry - picker row.
 * @param sleep - injected delay for tests.
 * @returns the settled, restartable fiber, or undefined.
 */
async function readyFiber(entry, sleep) {
  let fiber = entry?.fiber
  for (let attempt = 0; attempt < RETRY_LIMIT && fiber == null; attempt++) {
    await sleep(RETRY_MS)
    fiber = entry?.fiber
  }
  if (fiber == null || typeof fiber.await !== 'function' || typeof fiber.restart !== 'function') {
    return undefined
  }
  try {
    await fiber.await()
  } catch {
    return undefined
  }
  return fiber
}

/**
 * Install a getter that reports the browse-forcing fact, remembering whether
 * the instance had its own descriptor so restore is exact.
 * @param connection - shared Connection service instance.
 * @returns whether this call installed the shadow.
 */
function acquire(connection) {
  const existing = connection[OWNER]
  if (existing !== undefined) {
    existing.refs++
    return true
  }
  const descriptor = Object.getOwnPropertyDescriptor(connection, FACT)
  if (descriptor !== undefined && descriptor.configurable === false) return false
  const state = { refs: 1, hadOwn: descriptor !== undefined, descriptor }
  Object.defineProperty(connection, OWNER, { configurable: true, value: state })
  const shadow = {
    configurable: true,
    enumerable: descriptor?.enumerable ?? true,
    get: () => true,
  }
  Object.defineProperty(connection, FACT, shadow)
  return true
}

/**
 * Undo one acquisition. Only the last holder restores the original instance.
 * @param connection - shared Connection service instance.
 * @returns whether the fact was actually restored.
 */
function release(connection) {
  const state = connection[OWNER]
  if (state === undefined) return false
  if (--state.refs > 0) return false
  if (state.hadOwn) Object.defineProperty(connection, FACT, state.descriptor)
  else delete connection[FACT]
  delete connection[OWNER]
  return true
}

/**
 * Shadow the picker fact and re-sample the shipped picker. The effect disposer
 * restores the fact and re-samples again when this row is disabled.
 * @param ctx - Host context carrying Connection and Loader.
 * @param _config - row config (unused; no Config is declared).
 * @param internals - test hooks: a delayed promise factory.
 */
export async function apply(ctx, _config, internals = {}) {
  const connection = ctx.connection
  const loader = ctx.loader
  const sleep = internals.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
  if (connection === undefined || loader === undefined) {
    warn(ctx, 'Connection or Loader service is unavailable; left the picker untouched.')
    return
  }
  const entry = findAutoEntry(loader)
  if (entry === undefined) {
    warn(ctx, 'the shipped adaptive directory picker row is not composed; nothing to override.')
    return
  }
  const fiber = await readyFiber(entry, sleep)
  if (fiber === undefined) {
    warn(ctx, 'the adaptive picker fiber did not become restartable; left the picker untouched.')
    return
  }
  if (!acquire(connection)) {
    warn(ctx, 'allowsRemoteAuthorities is not configurable; cannot shadow the picker fact.')
    return
  }
  try {
    await fiber.restart()
  } catch (error) {
    release(connection)
    warn(ctx, `picker re-sample failed; original fact restored: ${error instanceof Error ? error.message : String(error)}`)
    return
  }
  ctx.effect(() => async () => {
    if (!release(connection)) return
    const restored = await readyFiber(entry, sleep)
    if (restored === undefined) {
      warn(ctx, 'picker fiber is gone while disabling; fact restored but no re-sample was possible.')
      return
    }
    try {
      await restored.restart()
    } catch (error) {
      warn(ctx, `picker re-sample on disable failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }, 'dsh-browse-workspace: restore picker fact')
}

/** Pure helpers for `node --test`; not part of the Host service surface. */
export const __testables = { findAutoEntry, readyFiber, acquire, release, AUTO_PICKER, FACT, OWNER }
