# Contributing

Thanks for helping map the ROX BLE stack.

## Captures

Preferred:

- Android bugreport / `btsnoop_hci.log` while Ride does one clear action (upload course, download activity, delete track).
- Wireshark export of ATT writes/notifications only (redact BD_ADDR if you want).

In the issue/PR, say:

- ROX model + any firmware string
- Phone OS + Ride version
- What succeeded or failed

## Docs / code

- Keep claims tied to evidence (“seen in HCI #928”, “reproduced on ROX 4.0 …”).
- Mark speculation as **hypothesis**.
- Prefer small PRs: one opcode, one service, or one capture analysis.

## Security / pairing

Do not publish long-term bonding keys. Device addresses are fine to redact.
