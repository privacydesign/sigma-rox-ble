# Protocol notes (ROX 4.0 FS over BLE)

Source: Android HCI snoop of SIGMA RIDE uploading a course, plus an independent TypeScript client that successfully LIST / GET / PUT against a ROX 4.0.

Endianness: **little-endian** unless noted.

Checksum used in several places:

```text
fsChecksum(bytes) = (sum(bytes) + 1) & 0xFF
```

Same function for path bytes and for the **entire file body** on CHUNK_START.

---

## 1. Link prerequisites

1. **Bonded / encrypted link.** Without pairing, GATT connects and CCCDs can be written, but the FS command characteristic stays silent (no notifies). On macOS, the ROX must appear under System Settings → Bluetooth → My Devices.
2. **ATT Write Command** (write without response) for all FS frames on `87b6d702`. Write Request is ignored for the FS duplex.
3. Session characteristics `165e3f08` / `165e3f09` use **write with response** in Ride’s capture.

---

## 2. Opcodes (FS duplex `87b6d702`)

| Op   | Name        | Direction (typical) | Layout |
|------|-------------|---------------------|--------|
| `0x11` | FILE_OFFER / PUT | Phone→dev (PUT) or Dev→phone (after GET) | `11 \| size:u32 \| pathLen:u16 \| csum:u8 \| path` |
| `0x12` | LIST        | Phone→dev           | `12 \| pathLen:u16 \| csum:u8 \| path` |
| `0x13` | GET         | Phone→dev           | `13 \| pathLen:u16 \| csum:u8 \| path` |
| `0x33` | CHUNK_START | Both                | `33 \| size:u32 \| flag_or_csum:u8` |
| `0x34` | CHUNK_DATA  | Both                | `34 \| payload…` |
| `0x41` | STATUS      | Dev→phone           | `41 …` (seen before directory entries) |
| `0x42` | ENTRY       | Dev→phone           | see below |
| `0x52` | ACK         | Both                | `52 \| status:u8` — **`01` = OK, `00` = NAK** |
| `0x53` | ERROR       | Dev→phone           | `53 \| code…` (e.g. missing path → `53 01 00`) |

### ENTRY (`0x42`)

Observed layout:

```text
42 | size:u32 | pad?:u8 | nameLen:u16 | csum:u8 | name
```

Name starts at **offset 9** (byte 8 is checksum — do not include it in the name).

Phone ACKs each entry with `52 01` during LIST.

### CHUNK_START on upload

Ride (and working clients) send:

```text
33 | fileSize:u32 | fsChecksum(fileBytes)
```

A wrong trailing byte still lets the device accept the PUT offer and often all chunks, then reply **`52 00` (NAK)** and keep a **0-byte** stub under `Tracks/`.

Treat `0x39` in captures as a **computed checksum**, not a magic constant (it happened to be `(sum+1)&0xFF` of that sample file).

---

## 3. Session lifecycle (`165e3f08` / `165e3f09`)

Ride-ish arming before FS work:

1. Optional soft poke: write `0x02` to `165e3f02`
2. Write `0x02` to `165e3f09` (with response)
3. Write `0x01` to `165e3f08` → **session open**

Before PUT, Ride often **commits then reopens** (browse → upload handoff):

- `165e3f08 = 0x02` (commit/close)
- `165e3f08 = 0x01` (open again)

After a successful PUT ACK:

- Write `165e3f08 = 0x02` (**commit**)
- **Disconnect** (or at least do not reopen immediately)

**Critical:** reopening `165e3f08=0x01` right after commit (e.g. to LIST/verify) can abort promotion of the new file into `Tracks/`. Ride commits and leaves.

---

## 4. Upload (PUT) sequence

```text
session open (01)
optional: commit(02) + open(01)
PUT 0x11  →  ACK 52 01
CHUNK_START 0x33 (size + file checksum)
CHUNK_DATA 0x34 × N   (write without response; pace ~20ms/chunk on macOS)
          →  ACK 52 01
session commit (02)
wait ~1s, disconnect
```

Target path for courses: `Tracks/{stamp}_{uuid}_{fileKey}_6.fit`

Chunk payload size: Ride used ~243 bytes with MTU 247. On stacks with unknown/small MTU, ~96-byte payloads work if paced.

---

## 5. Download (GET) sequence

```text
GET 0x13 path
→ FILE_OFFER 0x11 (size + path)
← ACK 52 01
→ CHUNK_START / CHUNK_DATA groups from device
← ACK 52 01 per group (as needed)
```

---

## 6. Known directories (device-side)

Observed with LIST:

| Path | Role |
|------|------|
| `Tracks` | Courses / routes |
| `Activities` | Activity FIT (and related) |
| `Sports` | ? |
| `Totals` | ? |
| `Settings` | ? |
| `System/tmp`, `System/tmp/Tracks` | Temp; Ride LISTs these around upload |
| `System/GNSS` | ? |

Exact promotion rules from tmp → Tracks are unclear; direct PUT to `Tracks/…` works when session/checksum/identity are correct.

---

## 7. Gotchas that burned time

1. **Unpaired link** → FS silent; looks like a notify/CCCD bug.
2. **Hardcoded CHUNK_START “flag”** → NAK `52 00`, 0-byte track.
3. **Reopen session after commit** → transfer ACKed, file missing.
4. **Reused `fileKey` / UUID** from a previous upload → transfer ACKed, import dropped as duplicate.
5. **macOS write-without-response** resolves when queued, not on air — flood too fast and chunks drop; go too slow and the device may NAK.
6. **`52 00` is failure**, not success. Only `52 01` completes a transfer.

---

## 8. Open questions

- DELETE / RENAME opcodes?
- Meaning of STATUS `41` payload bytes?
- Full role of services `787bf2…`, `6acb7e…`, `01ff01…`?
- Does the ROX ever act as GATT client toward the phone (CTS/ANCS) as a hard requirement, or only in Ride’s Android path?
- Firmware update channel?
- ROX 11 / other regions’ UUID differences?

PRs and capture dumps welcome.
