/**
 * Minimal BLE transport the FS client needs.
 * Implement with noble, Web Bluetooth, Bleak (via FFI), etc.
 *
 * Prerequisites (see docs/PROTOCOL.md):
 * - Device must be bonded / link encrypted
 * - FS char 87b6d702*: write without response + notifications
 * - Session chars 165e3f08* / 165e3f09*: write with response
 */

export interface RoxTransport {
  /** Write to FS duplex (87b6d702) — MUST be write-without-response. */
  writeFs(data: Uint8Array): Promise<void>

  /** Write to session arm char (165e3f09), with response. */
  writeSessionArm(data: Uint8Array): Promise<void>

  /** Write to session char (165e3f08), with response. 0x01 open, 0x02 commit. */
  writeSession(data: Uint8Array): Promise<void>

  /**
   * Optional control poke (165e3f02 = 0x02) seen in Ride before session arm.
   * No-op if unimplemented.
   */
  pokeControl?(data: Uint8Array): Promise<void>

  /**
   * Subscribe to FS notifies. Callback receives raw ATT values from 87b6d702
   * (and any other char that happens to carry FS framing).
   * Returns an unsubscribe function.
   */
  onFsNotify(handler: (data: Uint8Array) => void): () => void

  /** Optional: negotiated ATT MTU (default client assumes ~100). */
  attMtu?: number
}

export const UUID = {
  /** FS duplex */
  FS_CMD: '87b6d702',
  CTRL: '165e3f02',
  SESSION: '165e3f08',
  SESSION_ARM: '165e3f09',
} as const

export const SESSION_OPEN = Uint8Array.of(0x01)
export const SESSION_COMMIT = Uint8Array.of(0x02)
export const SESSION_ARM = Uint8Array.of(0x02)
export const CTRL_POKE = Uint8Array.of(0x02)
