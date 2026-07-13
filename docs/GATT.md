# GATT map (ROX 4.0)

Observed advertising / discovered services (UUIDs shortened where standard).

## Standard

| UUID | Notes |
|------|--------|
| `fd4a` | Vendor / device info related (adv) |
| `180a` | Device Information |
| `180f` | Battery |

## Proprietary (FS-related)

| Service prefix | Characteristic | Role |
|----------------|----------------|------|
| `87b6d701…` | `87b6d702…` | **FS duplex** — write without response + notify. All LIST/GET/PUT/CHUNK/ACK. |
| `165e3f01…` | `165e3f02…` | Control; Ride writes `0x02` before session |
| | `165e3f03…` | Notify/indicate (enable CCCD like Ride) |
| | `165e3f07…` | Notify/indicate |
| | `165e3f08…` | **Session**: `0x01` open, `0x02` commit/close (write with response) |
| | `165e3f09…` | **Arm**: Ride writes `0x02` before open |
| `787bf201…` | `787bf202…`, `787bf203…` | Unknown; Ride enables CCCDs |
| `6acb7e01…` | `6acb7e02…` | Unknown; may notify early (`10 00 00 00 0a` seen) |
| `01ff0100…` | (one char) | Unknown |

## Notes

- Exact 128-bit forms vary by stack (`87b6d702-d4c6-4bc3-9e94-7d6caa80a8e0` style). Match on prefix.
- Ride enables CCCDs broadly on proprietary notify/indicate chars before FS ops.
- Session chars (`…08` / `…09`) are written with response; do not rely on indications for LIST/PUT.

Please add captures from other models with full UUID lists.
