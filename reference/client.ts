/**
 * Mid-level ROX filesystem client (stack-agnostic).
 *
 * Wire a RoxTransport, then call list / getFile / putFile.
 * High-level recipes live in examples/.
 */

import {
  ACK_OK,
  encodeChunkData,
  encodeChunkStart,
  encodeGet,
  encodeList,
  encodePut,
  fsChecksum,
  parseFsNotify,
  type FsMessage,
} from './fsProtocol'
import {
  CTRL_POKE,
  SESSION_ARM,
  SESSION_COMMIT,
  SESSION_OPEN,
  type RoxTransport,
} from './transport'

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

export interface DirEntry {
  name: string
  size: number
}

export class RoxFsClient {
  private queue: Uint8Array[] = []
  private waiters: Array<{
    pred: (m: FsMessage) => boolean
    resolve: (m: FsMessage) => void
    reject: (e: Error) => void
    timer: ReturnType<typeof setTimeout>
  }> = []
  private unsub: (() => void) | null = null
  private readonly chunkPayloadMax: number
  private readonly chunkGapMs: number

  constructor(
    private readonly transport: RoxTransport,
    opts?: { chunkPayloadMax?: number; chunkGapMs?: number },
  ) {
    const mtu = transport.attMtu && transport.attMtu >= 23 ? transport.attMtu : 100
    this.chunkPayloadMax = opts?.chunkPayloadMax ?? Math.max(20, Math.min(243, mtu - 4))
    this.chunkGapMs = opts?.chunkGapMs ?? 20
  }

  /** Enable notify listener + Ride-style session arm/open. */
  async init(): Promise<void> {
    this.unsub = this.transport.onFsNotify((data: Uint8Array) => this.handleNotify(data))

    if (this.transport.pokeControl) {
      try {
        await this.transport.pokeControl(CTRL_POKE)
        await delay(150)
      } catch {
        /* optional */
      }
    }

    await this.transport.writeSessionArm(SESSION_ARM)
    await delay(150)
    await this.sessionOpen()
    await delay(300)
  }

  async sessionOpen(): Promise<void> {
    await this.transport.writeSession(SESSION_OPEN)
  }

  async sessionCommit(): Promise<void> {
    await this.transport.writeSession(SESSION_COMMIT)
  }

  /** Ride browse→upload handoff: commit then reopen. */
  async beginUploadSession(): Promise<void> {
    await this.sessionCommit()
    await delay(50)
    await this.sessionOpen()
    await delay(100)
  }

  dispose(): void {
    for (const w of this.waiters) {
      clearTimeout(w.timer)
      w.reject(new Error('disposed'))
    }
    this.waiters = []
    this.unsub?.()
    this.unsub = null
  }

  async list(dirPath: string): Promise<DirEntry[]> {
    this.queue = []
    await this.writeFs(encodeList(dirPath))

    const entries: DirEntry[] = []
    const seen = new Set<string>()
    const deadline = Date.now() + 8_000
    let idleMisses = 0

    while (Date.now() < deadline && idleMisses < 2) {
      try {
        const msg = await this.waitFor(
          (m) => m.kind === 'status' || m.kind === 'entry' || m.kind === 'ack' || m.kind === 'error',
          entries.length === 0 ? Math.max(500, deadline - Date.now()) : 600,
        )
        if (msg.kind === 'status') {
          idleMisses = 0
          continue
        }
        if (msg.kind === 'error') break
        if (msg.kind === 'ack') {
          idleMisses++
          continue
        }
        if (msg.kind === 'entry') {
          idleMisses = 0
          if (!seen.has(msg.name)) {
            seen.add(msg.name)
            entries.push({ name: msg.name, size: msg.size })
          }
          await this.writeFs(ACK_OK)
        }
      } catch {
        idleMisses++
      }
    }
    return entries
  }

  async getFile(filePath: string): Promise<Uint8Array | null> {
    await this.drainIdle(300)
    await this.writeFs(encodeGet(filePath))

    let offerSize = 0
    try {
      const first = await this.waitFor(
        (m) => m.kind === 'fileOffer' || m.kind === 'error',
        5_000,
      )
      if (first.kind === 'error' || first.kind !== 'fileOffer') return null
      offerSize = first.size
      this.queue = []
      await this.writeFs(ACK_OK)
    } catch {
      return null
    }

    try {
      const start = await this.waitFor(
        (m) => m.kind === 'chunkStart' || m.kind === 'chunkData' || m.kind === 'error',
        8_000,
      )
      if (start.kind === 'error') return null
      return await this.collectChunks(start, offerSize)
    } catch {
      return null
    }
  }

  /**
   * Upload then commit session. Caller must not reopen the session afterward —
   * that can abort promotion into Tracks/.
   */
  async putFile(remotePath: string, data: Uint8Array): Promise<void> {
    await this.drainIdle(150)
    this.queue = []
    await this.writeFs(encodePut(remotePath, data.length))

    const ack = await this.waitFor((m) => m.kind === 'ack' || m.kind === 'error', 8_000)
    if (ack.kind === 'error') throw new Error(`PUT rejected code=${ack.code}`)
    if (ack.kind === 'ack' && !ack.ok) throw new Error('PUT offer NAKed (52 00)')

    this.queue = []
    await this.writeFs(encodeChunkStart(data.length, fsChecksum(data)))

    let offset = 0
    while (offset < data.length) {
      const early = this.queue.find((b) => {
        const m = parseFsNotify(b)
        return (m.kind === 'ack' && !m.ok) || m.kind === 'error'
      })
      if (early) {
        throw new Error(`Device aborted after ${offset}/${data.length}b`)
      }
      const slice = data.subarray(offset, offset + this.chunkPayloadMax)
      await this.writeFs(encodeChunkData(slice), this.chunkGapMs)
      offset += slice.length
    }

    const done = await this.waitFor((m) => m.kind === 'ack' || m.kind === 'error', 30_000)
    if (done.kind === 'error') throw new Error(`PUT transfer failed code=${done.code}`)
    if (done.kind === 'ack' && !done.ok) throw new Error('PUT transfer NAKed (52 00)')

    await delay(400)
    await this.sessionCommit()
  }

  // ── internals ────────────────────────────────────────────────────────────

  private async writeFs(data: Uint8Array, paceMs?: number): Promise<void> {
    await this.transport.writeFs(data)
    // Control frames: size-based pace; chunk data: flat gap (macOS WWR).
    await delay(paceMs ?? Math.max(50, Math.ceil(data.length * 0.9)))
  }

  private handleNotify(data: Uint8Array): void {
    const msg = parseFsNotify(data)
    const idx = this.waiters.findIndex((w) => w.pred(msg))
    if (idx >= 0) {
      const [w] = this.waiters.splice(idx, 1)
      clearTimeout(w.timer)
      w.resolve(msg)
      return
    }
    this.queue.push(data)
  }

  private waitFor(pred: (m: FsMessage) => boolean, ms: number): Promise<FsMessage> {
    for (let i = 0; i < this.queue.length; i++) {
      const msg = parseFsNotify(this.queue[i]!)
      if (pred(msg)) {
        this.queue.splice(i, 1)
        return Promise.resolve(msg)
      }
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = this.waiters.findIndex((w) => w.timer === timer)
        if (i >= 0) this.waiters.splice(i, 1)
        reject(new Error(`wait timed out after ${ms}ms`))
      }, ms)
      this.waiters.push({ pred, resolve, reject, timer })
    })
  }

  private async drainIdle(ms: number): Promise<void> {
    const end = Date.now() + ms
    while (Date.now() < end) {
      try {
        await this.waitFor(() => true, Math.max(50, end - Date.now()))
      } catch {
        break
      }
    }
    this.queue = []
  }

  private async collectChunks(first: FsMessage, targetSize: number): Promise<Uint8Array | null> {
    const parts: Uint8Array[] = []
    let target = targetSize
    let groupLeft = -1
    let pendingAck = false

    const take = (msg: FsMessage) => {
      if (msg.kind === 'chunkStart') {
        groupLeft = msg.size
        if (!target) target = msg.size
      } else if (msg.kind === 'chunkData') {
        parts.push(msg.data)
        if (groupLeft > 0) {
          groupLeft = Math.max(0, groupLeft - msg.data.length)
          if (groupLeft === 0) pendingAck = true
        }
      }
    }

    take(first)
    if (groupLeft === 0) pendingAck = true

    const deadline = Date.now() + Math.max(180_000, (targetSize || 50_000) / 3)
    let idle = 0
    const have = () => parts.reduce((n, p) => n + p.length, 0)

    while (Date.now() < deadline) {
      if (target > 0 && have() >= target && groupLeft <= 0) break
      if (pendingAck && (target === 0 || have() < target)) {
        pendingAck = false
        groupLeft = -1
        await this.writeFs(ACK_OK).catch(() => {})
      }
      try {
        const msg = await this.waitFor(
          (m) => m.kind === 'chunkData' || m.kind === 'chunkStart' || m.kind === 'ack' || m.kind === 'error',
          10_000,
        )
        idle = 0
        if (msg.kind === 'error') break
        if (msg.kind === 'ack') continue
        take(msg)
      } catch {
        if (++idle >= 3) break
      }
    }

    if (parts.length === 0) return null
    const total = have()
    const out = new Uint8Array(total)
    let o = 0
    for (const p of parts) {
      out.set(p, o)
      o += p.length
    }
    return target > 0 && out.length > target ? out.subarray(0, target) : out
  }
}
