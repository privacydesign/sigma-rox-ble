# Sigma ROX BLE reverse engineering

Community notes and reference code for the **proprietary Bluetooth Low Energy filesystem** used by Sigma ROX bike computers (confirmed on **ROX 4.0**) and the official **SIGMA RIDE** app.

Goal: document enough of the protocol that open-source tools can list, download, and upload files (activities, courses/tracks) without relying on the closed Ride app.

## Status

| Area | Status |
|------|--------|
| GATT service map | Partial — key UUIDs known |
| Pairing / encryption | Required — FS is silent on unencrypted links |
| Session open/commit | Working |
| LIST / GET (download) | Working |
| PUT (upload courses to `Tracks/`) | Working |
| DELETE / mkdir | Unknown |
| Course FIT layout expected by device | Partial — clone of Ride sample works |
| Other models (ROX 11, etc.) | Untested — contributions welcome |

This is **unofficial**, reverse-engineered from BLE/HCI captures of Ride. Not affiliated with SIGMA‑ELEKTRO GmbH.

## Quick links

- [Protocol notes](docs/PROTOCOL.md) — framing, opcodes, session lifecycle, gotchas
- [GATT map](docs/GATT.md) — services / characteristics seen on ROX 4.0
- [Course FIT notes](docs/COURSE_FIT.md) — what the device expects for navigable tracks
- [Reference framing](reference/fsProtocol.ts) — encode/decode (no BLE stack)
- [FS client](reference/client.ts) — `list` / `getFile` / `putFile` over a small transport interface
- [Examples](examples/convenience.ts) — `syncActivities` and `uploadCourse` recipes

## Example API

Plug in any BLE stack by implementing [`RoxTransport`](reference/transport.ts), then:

```ts
import { syncActivities, uploadCourse, makeTracksFileName } from './examples/convenience'
import type { RoxTransport } from './reference/transport'

const transport: RoxTransport = /* noble / Web Bluetooth / … */

// Download new activity FITs
const sync = await syncActivities(transport, {
  knownNames: alreadyHave,
  onFile: async (f) => writeFile(f.name, f.data),
})

// Upload a course (FIT must embed matching uuid / fileKey — see COURSE_FIT.md)
const { remotePath, uuid, fileKey } = makeTracksFileName()
await uploadCourse(transport, fitBytes, { remotePath })
```

These helpers are **examples**, not a published package. Copy and adapt.

## How to help

1. **Captures** — HCI sniffs (Android `btsnoop_hci.log`, nRF Connect logs, Wireshark) of Ride doing LIST / GET / PUT / delete / firmware update.
2. **Other hardware** — confirm UUIDs and framing on ROX 11.x, Rox 2.0, iOS vs Android Ride.
3. **Gaps** — DELETE opcode, directory create, `System/tmp` semantics, larger MTU on macOS/Linux.
4. **Ports** — Python (Bleak), Rust, Kotlin implementations using the framing in `reference/`.

Open an issue with:

- Device model + firmware (if shown)
- Host OS + BLE stack
- What you tried (hex of request/response helps a lot)
- Whether the Mac/phone shows the device as **paired/bonded**

## Working upload sequence (summary)

Encrypted link → enable notifies → arm session (`165e3f09=0x02`, `165e3f08=0x01`) → optional LIST → PUT offer → `52 01` → CHUNK_START (size + **file checksum**) → CHUNK_DATA stream → `52 01` → **session commit** (`165e3f08=0x02`) → disconnect. **Do not reopen the session after commit** or the device may discard the file.

Details and pitfalls (checksum, pairing, identity reuse) are in [docs/PROTOCOL.md](docs/PROTOCOL.md).

## License

Documentation and reference code: [MIT](LICENSE).

Protocol knowledge is observational. Use at your own risk; don’t brick your computer.
