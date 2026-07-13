/**
 * Sigma ROX BLE filesystem framing
 * Reverse-engineered from SIGMA RIDE HCI captures (ROX 4.0).
 *
 * No BLE stack dependency — encode/decode only.
 * License: MIT
 */

export const OP = {
  FILE_OFFER: 0x11,
  LIST: 0x12,
  GET: 0x13,
  CHUNK_START: 0x33,
  CHUNK_DATA: 0x34,
  STATUS: 0x41,
  ENTRY: 0x42,
  ACK: 0x52,
  ERROR: 0x53,
} as const

/** (sum(bytes) + 1) & 0xff — used for paths and whole-file CHUNK_START checksum. */
export function fsChecksum(bytes: Uint8Array): number {
  let sum = 0
  for (const b of bytes) sum = (sum + b) & 0xff
  return (sum + 1) & 0xff
}

function concat(parts: Uint8Array[]): Uint8Array {
  const len = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(len)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

function u16le(n: number): Uint8Array {
  const b = new Uint8Array(2)
  new DataView(b.buffer).setUint16(0, n, true)
  return b
}

function u32le(n: number): Uint8Array {
  const b = new Uint8Array(4)
  new DataView(b.buffer).setUint32(0, n >>> 0, true)
  return b
}

function encodePathFrame(op: number, path: string): Uint8Array {
  const pathBytes = new TextEncoder().encode(path)
  return concat([
    Uint8Array.of(op),
    u16le(pathBytes.length),
    Uint8Array.of(fsChecksum(pathBytes)),
    pathBytes,
  ])
}

export function encodeList(dirPath: string): Uint8Array {
  return encodePathFrame(OP.LIST, dirPath)
}

export function encodeGet(filePath: string): Uint8Array {
  return encodePathFrame(OP.GET, filePath)
}

/** PUT / FILE_OFFER: 11 | size:u32 | pathLen:u16 | csum | path */
export function encodePut(filePath: string, size: number): Uint8Array {
  const pathBytes = new TextEncoder().encode(filePath)
  return concat([
    Uint8Array.of(OP.FILE_OFFER),
    u32le(size),
    u16le(pathBytes.length),
    Uint8Array.of(fsChecksum(pathBytes)),
    pathBytes,
  ])
}

/** CHUNK_START: 33 | size:u32 | fsChecksum(file) */
export function encodeChunkStart(size: number, fileChecksum: number): Uint8Array {
  return concat([Uint8Array.of(OP.CHUNK_START), u32le(size), Uint8Array.of(fileChecksum & 0xff)])
}

export function encodeChunkData(payload: Uint8Array): Uint8Array {
  return concat([Uint8Array.of(OP.CHUNK_DATA), payload])
}

export const ACK_OK = Uint8Array.of(OP.ACK, 0x01)

export type FsMessage =
  | { kind: 'ack'; ok: boolean }
  | { kind: 'error'; code: number }
  | { kind: 'status' }
  | { kind: 'entry'; name: string; size: number }
  | { kind: 'fileOffer'; path: string; size: number }
  | { kind: 'chunkStart'; size: number; trail: number }
  | { kind: 'chunkData'; data: Uint8Array }
  | { kind: 'unknown'; raw: Uint8Array }

export function parseFsNotify(buf: Uint8Array): FsMessage {
  if (buf.length === 0) return { kind: 'unknown', raw: buf }
  const op = buf[0]!
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)

  if (op === OP.ACK) return { kind: 'ack', ok: buf.length < 2 || buf[1] === 0x01 }
  if (op === OP.ERROR) return { kind: 'error', code: buf.length > 1 ? buf[1]! : 0 }
  if (op === OP.STATUS) return { kind: 'status' }

  if (op === OP.FILE_OFFER && buf.length >= 8) {
    const size = view.getUint32(1, true)
    const pathLen = view.getUint16(5, true)
    if (buf.length >= 8 + pathLen) {
      const path = new TextDecoder().decode(buf.subarray(8, 8 + pathLen))
      return { kind: 'fileOffer', path, size }
    }
  }

  if (op === OP.ENTRY && buf.length >= 9) {
    const size = view.getUint16(2, true) || view.getUint32(1, true)
    const nameLen = view.getUint16(6, true)
    const name = new TextDecoder().decode(buf.subarray(9, 9 + nameLen))
    return { kind: 'entry', name, size }
  }

  if (op === OP.CHUNK_START && buf.length >= 5) {
    return {
      kind: 'chunkStart',
      size: view.getUint32(1, true),
      trail: buf.length >= 6 ? buf[5]! : 0,
    }
  }

  if (op === OP.CHUNK_DATA) return { kind: 'chunkData', data: buf.subarray(1) }

  return { kind: 'unknown', raw: buf }
}
