/**
 * Example high-level helpers.
 *
 * These are recipes — not a full app. Plug in your own RoxTransport
 * (noble / Web Bluetooth / Bleak bridge) and FIT builder.
 *
 * ```ts
 * const transport = await connectRox('ROX4.0 …') // your BLE binding
 *
 * const sync = await syncActivities(transport, {
 *   knownNames: existingBasenames,
 *   onFile: async (f) => saveToDisk(f.name, f.data),
 * })
 *
 * const { remotePath, uuid, fileKey } = makeTracksFileName()
 * const fit = buildCourseFit({ name: 'Morning loop', uuid, fileKey, points })
 * await uploadCourse(transport, fit, { remotePath })
 * ```
 */

import { RoxFsClient, type DirEntry } from '../reference/client'
import type { RoxTransport } from '../reference/transport'

const FIT_EPOCH_MS = Date.UTC(1989, 11, 31) // 1989-12-31T00:00:00Z

export interface ActivityFile {
  /** Device-relative path, e.g. Activities/foo.fit or Activities/Activities_synced/bar.fit */
  path: string
  name: string
  size: number
  data: Uint8Array
}

export interface SyncActivitiesResult {
  listed: number
  downloaded: ActivityFile[]
  skipped: string[]
  errors: string[]
}

export interface UploadCourseResult {
  remotePath: string
  bytes: number
}

function isFitName(name: string): boolean {
  return name.toLowerCase().endsWith('.fit')
}

function pad2(n: number): string {
  return n.toString().padStart(2, '0')
}

/**
 * Ride-style Tracks/ filename. fileKey = ms since FIT epoch; must be fresh
 * per upload or the device may silently drop a duplicate import.
 *
 * UUID / fileKey / proprietary track id inside the FIT must match this name —
 * see docs/COURSE_FIT.md.
 */
export function makeTracksFileName(opts?: {
  uuid?: string
  fileKey?: number
  when?: Date
}): { deviceFileName: string; remotePath: string; uuid: string; fileKey: number } {
  const when = opts?.when ?? new Date()
  const trackKey = String(Math.floor(Math.random() * 1e10)).padStart(10, '0')
  const hex = (n: number) =>
    Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('')
  const uuid = (opts?.uuid ?? `${hex(4)}-${hex(2)}-${hex(2)}-${hex(2)}-AA${trackKey}`).toUpperCase()
  const fileKey = opts?.fileKey ?? (when.getTime() - FIT_EPOCH_MS)
  const stamp =
    `${when.getFullYear()}-${pad2(when.getMonth() + 1)}-${pad2(when.getDate())}`
    + `_${pad2(when.getHours())}-${pad2(when.getMinutes())}-${pad2(when.getSeconds())}`
  const deviceFileName = `${stamp}_${uuid}_${fileKey}_6.fit`
  return {
    deviceFileName,
    remotePath: `Tracks/${deviceFileName}`,
    uuid,
    fileKey,
  }
}

/**
 * List activity FIT files and download ones not already known.
 *
 * Typical layout on ROX 4.0:
 *   Activities/*.fit
 *   Activities/Activities_synced/*.fit   (USB-synced rides; recurse)
 *
 * @param knownNames — basenames you already have; those are skipped
 */
export async function syncActivities(
  transport: RoxTransport,
  opts?: {
    knownNames?: Iterable<string>
    /** Extra dirs to LIST (default: Activities + Activities/Activities_synced) */
    dirs?: string[]
    /** Called for each downloaded file (optional progress hook) */
    onFile?: (file: ActivityFile) => void | Promise<void>
  },
): Promise<SyncActivitiesResult> {
  const known = new Set(opts?.knownNames ?? [])
  const result: SyncActivitiesResult = {
    listed: 0,
    downloaded: [],
    skipped: [],
    errors: [],
  }

  const client = new RoxFsClient(transport)
  await client.init()

  try {
    const roots = opts?.dirs ?? ['Activities']
    const found: Array<{ dir: string; entry: DirEntry }> = []

    async function listDir(dir: string): Promise<void> {
      const entries = await client.list(dir)
      for (const entry of entries) {
        const lower = entry.name.toLowerCase()
        if (lower.includes('activities_synced') && !isFitName(entry.name)) {
          const child = entry.name.includes('/') ? entry.name : `${dir}/${entry.name}`
          await listDir(child)
          continue
        }
        if (isFitName(entry.name)) found.push({ dir, entry })
      }
    }

    for (const dir of roots) {
      try {
        await listDir(dir)
      } catch (err) {
        result.errors.push(`LIST ${dir}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    result.listed = found.length

    for (const { dir, entry } of found) {
      if (known.has(entry.name)) {
        result.skipped.push(entry.name)
        continue
      }
      const path = `${dir}/${entry.name}`
      try {
        const data = await client.getFile(path)
        if (!data || data.length === 0) {
          result.errors.push(`GET empty: ${path}`)
          continue
        }
        const file: ActivityFile = { path, name: entry.name, size: data.length, data }
        result.downloaded.push(file)
        known.add(entry.name)
        await opts?.onFile?.(file)
      } catch (err) {
        result.errors.push(`GET ${path}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  } finally {
    client.dispose()
  }

  return result
}

/**
 * Upload a course FIT to Tracks/, then commit and leave the session closed
 * (Ride-faithful — do not LIST/GET afterward on the same session).
 *
 * `fitBytes` must be a ROX-accepted course FIT with identities matching
 * `remotePath` (or pass omit remotePath to mint a fresh Tracks/ name —
 * then you must have already baked those ids into the FIT).
 */
export async function uploadCourse(
  transport: RoxTransport,
  fitBytes: Uint8Array,
  opts?: {
    /** Full remote path. Default: mint Tracks/{stamp}_{uuid}_{fileKey}_6.fit */
    remotePath?: string
    /**
     * If true (default), run commit/reopen before PUT (Ride browse→upload handoff).
     */
    beginUploadSession?: boolean
  },
): Promise<UploadCourseResult> {
  if (fitBytes.length < 14) throw new Error('FIT too short')

  const remotePath = opts?.remotePath ?? makeTracksFileName().remotePath
  const client = new RoxFsClient(transport)
  await client.init()

  try {
    if (opts?.beginUploadSession !== false) {
      await client.beginUploadSession()
    }
    await client.putFile(remotePath, fitBytes)
    // Give the device a moment to promote the file before the host drops the link.
    await new Promise((r) => setTimeout(r, 1_500))
    return { remotePath, bytes: fitBytes.length }
  } finally {
    client.dispose()
  }
}
