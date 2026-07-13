# Course FIT notes (ROX / Ride)

Uploading arbitrary FIT “course” files often fails or reboots older ROX firmware. What works in practice:

1. Start from a **known-good course FIT produced by SIGMA RIDE** (or a clone of one).
2. Replace GPS records / name / metadata carefully; keep definition message sizes the device already accepts.
3. Embed identities that match the BLE filename.

## Filename (Ride style)

```text
Tracks/{YYYY-MM-DD_HH-MM-SS}_{UUID}_{fileKey}_6.fit
```

Constraints observed:

- `UUID` ≈ standard hex form; Ride often ends with `AA` + 10-digit track id.
- `fileKey` = **milliseconds since FIT epoch** (`1989-12-31T00:00:00Z`), not Unix ms.
- Inside FIT `file_id`:
  - field **200** (string) = same UUID as in the filename
  - field **201** (u32) = `floor(fileKey / 1000)`
- Proprietary message **global 65291**, field **4** = 10-digit track key matching the `AA……` tail.

Reusing a `fileKey` / UUID the device already imported can yield a successful BLE ACK with **no new track** (dedupe). Always mint fresh ids for new uploads.

## Course name

Message **global 31**, field **5**: fixed-width string (~22 bytes including NUL). Longer names are truncated in the FIT; that truncated string is what the ROX UI shows.

## Open questions

- Minimum set of messages required for navigation (course points types, etc.).
- Whether a from-scratch FIT (no Ride template) can be made reliable across firmware.
- Activity FIT download quirks vs course upload.

Share sample FITs (hex or links) that the device accepts or rejects.
