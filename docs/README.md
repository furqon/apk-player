# APK Player — feasibility and design docs

> Source requirement: [`requiements.md`](./requiements.md) — *"i want to create web app that host .apk (android package file). say i download .apk file and upload to app and can be shown in browser (chrome/brave)"*

## Verdict

**Yes, it can be built — but not the way the sentence literally reads.** An APK cannot be executed by Chrome or Brave. The browser has no Android runtime, no ART/JVM, no `PackageManager`, no Binder IPC and no way to load the APK's native `.so` libraries. What is buildable, and what every commercial service in this space does, is:

1. upload the APK to a server,
2. install and launch it inside a **real Android instance** (emulator VM or Android container) on Linux hardware,
3. **stream the screen** to the browser as low-latency video and send touch/keyboard events back.

From the user's point of view the app runs "in the browser". Underneath it is a remote Android device — the same model as cloud gaming.

| Question | Short answer |
| --- | --- |
| Is it possible? | Yes. Multiple proven stacks exist (Google's emulator WebRTC gateway, redroid + scrcpy, Cuttlefish, Anbox Cloud). |
| Can it be 100% client-side / static? | No, not for any modern app. WASM x86 VMs top out at Android 4.4-era images. |
| Can every APK run? | No. ARM-only apps, Play Integrity / banking apps, DRM-protected video and some games will fail or misbehave. |
| Fastest path to a working demo | Managed service (Appetize) embed: ~1 day. Self-hosted single-host MVP: ~3–5 weeks. |
| Realistic production build | 8–12 weeks for one strong full-stack + infra engineer, or 2–3 engineers in parallel. |
| Main risks | Infrastructure density, malware/abuse, copyright of hosted APKs, Android compatibility gaps. |
| Will it cost money? | No licences. One Linux host (~$66/mo) plus free tiers; see [05-costs.md](./05-costs.md). |

## Documents

| Doc | Question it answers |
| --- | --- |
| [01-feasibility.md](./01-feasibility.md) | Can this be built? Which architecture options exist, what works, what breaks, what is legal? |
| [02-architecture.md](./02-architecture.md) | How is the recommended system put together? Components, media path, session lifecycle, API, data model, scaling math. |
| [03-implementation-plan.md](./03-implementation-plan.md) | How do I actually build it, step by step, with code? Phases, snippets, milestones, acceptance criteria. |
| [04-security-and-operations.md](./04-security-and-operations.md) | How do I keep untrusted APKs from owning my infrastructure, and how do I operate it? |
| [05-costs.md](./05-costs.md) | What will I actually pay for during implementation and at each scale? |

## What "host an .apk" can mean

The requirement covers three very different products. Decide which one you are selling before writing code — the effort differs by ~100x.

| Level | Product | Effort | Notes |
| --- | --- | --- | --- |
| **L1** | Upload APK → get a download page / QR code / direct link | 1–3 days | Compile-free file hosting. Legal exposure is still real (you now distribute binaries). |
| **L2** | Upload APK → **inspect** it: icon, name, version, permissions, ABIs, signature, tracker SDKs, Play Store link | 1–2 weeks | Fully client-side-ish, no Android runtime needed. Genuinely useful and a good Phase 0 for L3. |
| **L3** | Upload APK → **run it interactively** in the browser | weeks to months | This document set focuses here. Requires Linux + KVM or binder-capable hosts and a media gateway. |

## The one-sentence architecture

> APK upload lands in object storage → a scanner/parser extracts metadata and ABI → an orchestrator allocates a pre-booted Android instance on a Linux worker host → `adb install` + `am start` → a WebRTC/scrcpy gateway streams the display and forwards touch/keyboard input → the session is destroyed on idle.

## Compatibility reality check (read before committing)

| App class | Runs in server-side Android? | Why |
| --- | --- | --- |
| Calculator, notes, simple CRUD, WebView apps | Yes | No special hardware or integrity checks. |
| Chat / social (offline mode) | Mostly | Push notifications (FCM) need GMS and a real device identity. |
| Camera / AR / NFC / Bluetooth apps | Degraded | Virtual sensors only; Bluetooth/NFC are not emulated. |
| Banking, government, ticketing with Play Integrity / SafetyNet | Usually no | Server-side integrity attestation fails on emulators and rooted/contained Android. |
| Streaming with Widevine L1 (Netflix, Disney+) | No | Emulators/containers provide Widevine L3 at best; HD playback refuses. |
| Unity / Unreal 3D games | Marginal | Need GPU passthrough or software rendering; playable at 720p30 on GPU hosts, poor on CPU. |
| Apps shipping **arm64-v8a only** on x86 hosts | Risky | Need a native bridge (`libndk_translation` / `libhoudini`); many crash on launch. |

## Recommendation

1. **If the goal is a demo of your own app:** embed a managed service (Appetize, Anbox Cloud) this week. Do not build infrastructure for a demo.
2. **If the goal is a product** (public APK playground, app previews for a store, QA streaming): build the self-hosted stack in [02-architecture.md](./02-architecture.md), but launch as **private workspaces / bring-your-own-APK** first. That keeps copyright and abuse risk small while you learn the density and cost curve.
3. **If the goal is only "let people download my APK":** build L1/L2 and skip streaming entirely.

## Decisions still needed before Phase 1

- Scope: public uploads vs. authenticated/private workspaces (big legal difference).
- Fidelity: is a 720p30 stream acceptable, or must games run at 60 fps with 1080p?
- Geography: single region first (media latency matters more than CPU cost).
- Budget ceiling per concurrent session — this picks emulator VM vs. Android container density.
- Whether audio is in scope (it adds a second media track and browser autoplay/gesture handling).

