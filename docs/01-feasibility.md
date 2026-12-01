# 01 — Feasibility analysis

**Status:** feasible with caveats. **Confidence:** high on the architecture options, medium on per-app compatibility (must be measured empirically — see §8).

## 1. Decomposing the requirement

The requirement contains four implied capabilities:

| # | Capability | Difficulty |
| --- | --- | --- |
| 1 | Accept an `.apk` upload and store it safely | Easy |
| 2 | Show something meaningful about it (icon, name, permissions, "launch" button) | Easy–medium |
| 3 | **Execute** the app so it is interactive | Hard (needs a Linux Android host) |
| 4 | Show that execution inside Chrome/Brave | Medium (video streaming, not emulation-in-JS) |

Capability 3 is the only genuinely hard part, and it cannot be solved in the browser process. Everything else is ordinary web engineering.

## 2. Why an APK cannot run *inside* the browser

An APK is a ZIP containing `classes.dex` (Dalvik bytecode), compiled native libraries (`.so` for specific CPU ABIs), resources, and a manifest. To execute it you need the Android platform. A browser tab provides none of the following:

| Missing piece | What the APK expects | What the browser has |
| --- | --- | --- |
| **Runtime** | ART/Dalvik VM executing DEX bytecode | JavaScript/WASM only. There is no production ART-to-WASM toolchain. |
| **Native ABI** | ELF `.so` for `arm64-v8a` / `armeabi-v7a` / `x86_64` | WASM sandbox; you cannot `dlopen` arbitrary ARM/ELF code. |
| **System services** | `PackageManager`, `ActivityManager`, `SurfaceFlinger`, Binder IPC, HALs | No Android system image, no Binder, no hardware abstraction layer. |
| **Input/display model** | Activities, window surfaces, IME, sensors | DOM/canvas, pointer events, no Android window manager. |
| **Install path** | `PackageInstaller` with a signature check | Chrome has no "install APK" API, and deliberately so. |

Things the browser *does* give you that are often confused with a solution:

- **`WebUSB`/WebADB** can talk to a real phone over USB, but only from a desktop Chromium browser with a cable, requires the device owner to enable debugging, and is not a hosting product.
- **`intent://` / Play Store deep links** can *ask the phone* to install the app; nothing runs inside the page.
- **WASM x86 VMs (v86, CheerpX, JSLinux-style)** can technically boot an Android-x86 ISO — v86 even ships Android-x86 1.6 and 4.4 demos — but they emulate a Pentium-4-class CPU without GPU, no 64-bit guest on v86, and no modern ART. They cannot run a 2026 APK. Treat this as a research toy, not a product.

**Conclusion:** the only production-viable execution model is *remote* execution with *local* presentation. Design the product that way from day one.

## 3. Architecture options

### Option A — Managed streaming service (Appetize.io, Anbox Cloud, Genymotion SaaS, AWS Device Farm)

Upload via API, receive a public key, embed an iframe or use their JS SDK. They run the emulators and the WebRTC gateway.

- **Feasibility:** very high. Proven by many public app-preview pages.
- **Effort:** ~1 day to embed; ~1 week to build upload → scan → embed → revoke flow.
- **Cost:** metered. Appetize lists free 30 min/month, then e.g. $59/mo for 3 concurrent devices / 500 min, and **$0.06 per additional minute** — i.e. ≈ **$3.60 per concurrent session-hour**.
- **Trade-offs:** no control over Android image, device list, density or data residency; per-minute cost dominates at scale; you inherit their uptime.
- **Verdict:** correct choice for an MVP, a demo portal, or validating demand. Not the long-term answer if you expect heavy usage.

### Option B — Self-hosted Android Emulator + WebRTC gateway (Google-supported path)

Run the real AVD emulator headless on a Linux host with KVM, expose its gRPC `Rtc` service, and put a gateway in front that speaks REST + WebSocket to the browser and gRPC to the emulator.

- **Components:** `emulator -avd ... -grpc 8554`, the `android-emulator-container-scripts` gateway, the `android-emulator-webrtc` React component.
- **Feasibility:** high. Google publishes container images and an end-to-end WebRTC demo; the gateway protocol is documented.
- **Effort:** 3–5 weeks for a working single-host MVP; 8–12 weeks to a hardened product.
- **Pros:** highest fidelity (real AVD, Play Store images, audio, GPS, camera injection), documented protocol, React player exists, `adb` tooling identical to a phone.
- **Cons:** needs `/dev/kvm` (bare metal or nested virtualization), heaviest per-session footprint, boot 30–90 s unless you keep a warm pool.
- **Verdict:** best default for fidelity-first products.

### Option C — redroid (Android-in-Docker) + scrcpy WebSocket bridge

[redroid](https://github.com/remote-android/redroid-doc) boots Android 8.1–16 containers on a Linux host with `binder_linux` (no KVM), exposing `adb` on 5555. Stream with [scrcpy](https://github.com/Genymobile/scrcpy) driven by [ws-scrcpy](https://github.com/NetrisTV/ws-scrcpy) (H.264 over WebSocket, decoded by MSE/WebCodecs/tinyh264 in the browser).

- **Feasibility:** high for video+control; the ecosystem is mature and widely used for cloud-phone farms.
- **Effort:** 2–4 weeks for a multi-session demo; less if you fork ws-scrcpy.
- **Pros:** much higher density than emulators (~1–2 GB RAM per instance, no KVM), fast boot, `overlayfs` lets many instances share one pre-loaded `/data`, arm64 images available for ARM hosts, Android 8–16 images.
- **Cons:** only video is streamed — **no audio** in the ws-scrcpy path (open request for years), no GPS/camera without custom HALs, `--privileged` containers increase blast radius, deep `binder` attack surface (see the security doc).
- **Verdict:** best density-per-dollar; ideal when audio and sensors do not matter (previews, demos, automation).

### Option D — Cuttlefish (AOSP virtual device) with built-in WebRTC

Google's own virtual Android device for CI. Runs on `crosvm`, supports multi-tenancy and ships a WebRTC streaming UI (`cvd` can start a stream and serve a control panel).

- **Feasibility:** medium. It is designed for CI on bare metal; GPU and streaming quality vary by release.
- **Effort:** 4–8 weeks including image builds and operations.
- **Pros:** genuinely scalable multi-device hosts, AOSP-native, best long-term if you must run many Android versions.
- **Cons:** steepest learning curve; docs assume AOSP familiarity; images are large; less forgiving than the AVD emulator for "install this random APK" workloads.
- **Verdict:** the end-state for a serious cloud-Android business; overkill for an MVP.

### Option E — Client-side WASM x86 VM (v86 / CheerpX)

- **Feasibility:** low. v86 emulates 32-bit x86 (no 64-bit, no multi-core, no GPU) and its Android demos are Android-x86 1.6/4.4 — no modern ART, no 64-bit apps, no Play services.
- **Verdict:** not viable for the stated requirement. Do not spend time here.

### Option F — No execution: APK inspector + install instructions

Parse the APK server-side or in a worker (`aapt2 dump badging`, `apksigner`), render icon/name/version/permissions/ABI/signature/trackers, and offer download + QR + Play Store link.

- **Feasibility:** trivial. **Effort:** 3–10 days. **Verdict:** ship this first regardless; it is Phase 0 of every other option and is useful on its own.

### Comparison

| Option | Effort | Per-session cost | Fidelity | Audio | Density | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| A. Managed (Appetize/Anbox) | 1 day–1 week | ~$3.60/hour | High | Yes | Vendor-driven | Start here to validate |
| B. Emulator + WebRTC | 3–5 weeks | Low | Highest | Yes | Low | Best default self-hosted |
| C. redroid + ws-scrcpy | 2–4 weeks | Lowest | Medium | No | High | Best cost efficiency |
| D. Cuttlefish + WebRTC | 4–8 weeks | Low | High | Partial | High | Scale end-state |
| E. WASM in browser | — | ~0 | None (modern apps) | — | — | Not viable |
| F. Inspector only | 3–10 days | ~0 | n/a | n/a | — | Do this first |

## 4. Media path: what "shown in the browser" really means

Independently of the runtime, you need a pixel pipeline. Three practical designs:

| Design | How it works | Latency | Browser requirement | Effort |
| --- | --- | --- | --- | --- |
| **WebRTC** (emulator gRPC → gateway → `RTCPeerConnection`) | Gateway negotiates SDP over WebSocket, forwards encoded H.264/VP8 as RTP, input returns over an `input` data channel as protobuf | 60–200 ms | Any Chromium (Brave OK) | Medium |
| **H.264 over WebSocket + WebCodecs/MSE** (scrcpy style) | Device encodes H.264, server relays NAL units over WS, browser decodes with `VideoDecoder` (WebCodecs) or MSE | 100–400 ms (MSE can be ~1 s) | WebCodecs or MSE | Low–medium |
| **Screenshot loop (JPEG/PNG over WS)** | `screencap` per frame and push images | 500 ms+, high bandwidth, CPU heavy | Any browser | Lowest (debug only) |

For a product, use WebRTC. It handles jitter, congestion control, adaptive bitrate, packet loss and NAT traversal — all of which you would otherwise reimplement badly. Keep the WebSocket/WebCodecs path as a fallback and for debugging.

Input always travels the low-latency path (data channel or the same WS) and is injected with `adb shell input`, scrcpy control messages, or the emulator's `streamInputEvent` gRPC.

## 5. Compatibility analysis (the part that surprises people)

### 5.1 CPU ABI

Most APKs on the internet ship `arm64-v8a` native libraries only. On an x86_64 host they either fail to load or rely on a **native bridge** (`libndk_translation`, `libhoudini`, QEMU translation). The bridge is partial: it is known to crash on some apps, and there is an open upstream complaint that `arm64-v8a` is advertised without a working translator ([redroid-doc#933](https://github.com/remote-android/redroid-doc/issues/933)).

Mitigations, in order of preference:

1. **Run on ARM64 hosts** (AWS Graviton, Ampere, Hetzner ARM) with arm64 Android images — no translation layer. This is the clean fix for ARM-only APKs.
2. Run x86_64 images with a native bridge and detect the ABI up front, warning the user that ARM-only apps may fail.
3. Keep both fleets and route by parsed `native-code` ABI.

Detect this at upload time with `aapt2 dump badging app.apk | grep native-code`. It is cheap and prevents most "it doesn't work" support tickets.

### 5.2 Integrity attestation and anti-emulator checks

Apps using Play Integrity / SafetyNet, root detection, emulator detection, or device fingerprinting will refuse to run or will degrade. This is by design and cannot be reliably defeated; workarounds (Magisk/Zygisk hiding, spoofed props) are a cat-and-mouse game and may violate the app's terms.

Product response: detect and message it ("this app requires a physical device"), and do not promise universal compatibility.

### 5.3 Google services

Images with `google_apis_playstore` include GMS and the Play Store; `google_apis` does not. Sign-in with a Google account may work on Play Store images, but **FCM push** requires a registered device identity and **Play Integrity** still fails. redroid needs GApps installed manually (Open GApps / MindTheGapps) and is a licensing grey area.

### 5.4 DRM

Widevine on emulators/containers is L3 (software) at best. Netflix/Disney+/Spotify-grade playback will refuse or cap quality. Do not build a "watch Netflix in the browser" product on this stack.

### 5.5 Packaging variants

| File | Handling |
| --- | --- |
| `.apk` (single, universal) | `adb install -r -g` |
| `.apk` (split set: base + config splits) | `adb install-multiple` all parts together |
| `.apks` / `.xapk` / `.apkm` | Unzip, then `install-multiple`; validate the bundle's `toc.pb`/manifest |
| `.aab` | Not directly installable; needs `bundletool build-apks --mode=universal` plus a signing key. Without the original key, signature-dependent behaviour (updates, some SDKs) breaks — out of scope for public uploads |

### 5.6 Other gaps

| Feature | Emulator | redroid |
| --- | --- | --- |
| Audio | Yes (gRPC/WebRTC track) | No in the ws-scrcpy path |
| GPS mock | Yes (`setGPS`) | Only via `adb emu`/props, weak |
| Camera | Virtual scene/webcam injection | Not without custom HAL |
| Bluetooth/NFC/USB host | No | No |
| Sensors | Virtual (accelerometer, gyro) | Minimal |
| Multi-touch | Yes | Yes (scrcpy control) |
| Keyboard/IME | Yes | Yes |
| Clipboard share | Via gRPC | Via scrcpy |
| Screen recording of session | Gateway-side mirror | Gateway-side mirror |

### 5.7 Performance expectations

- 720×1280 @ 30 fps at 1.5–3 Mbps is the safe baseline; 1080p60 needs GPU acceleration and 4–8 Mbps.
- Software rendering (`swiftshader`) is fine for UI apps and bad for games.
- Cold boot of an emulator: 30–90 s. Warm pool required for acceptable UX. redroid cold boot: 5–20 s.

## 6. Legal, platform and abuse constraints

These are not optional footnotes; they shape the product.

| Area | Risk | Mitigation |
| --- | --- | --- |
| Copyright | Uploading and streaming third-party APKs makes you a distributor | Require rights attestation at upload; private-by-default workspaces; DMCA agent + takedown flow; per-APK audit trail |
| Malware | Public APK upload is an attractive malware host | AV/YARA scanning, signature checks, blocklist, no direct public download by default, per-upload rate limits |
| Cryptojacking / botnet | The uploaded app runs *your* CPU and network | CPU/RAM/network quotas per session, egress allowlist, short session TTL, anomaly detection |
| Store policy | Chrome Web Store does not host APKs; Play Store has its own rules | You are a website, not an extension |
| Privacy | Session data may contain user content from the app | Ephemeral `/data`, wipe on teardown, no cross-tenant reuse, disclose retention |
| App ToS | Streaming some apps violates their terms (banks, streaming services) | Acceptable-use policy, detection, ban repeat offenders |
| Licensing | GApps/Play Store redistribution in your images is restricted | Ship AOSP/`google_apis` images where possible; legal review before adding GMS |

## 7. Build vs. buy: the economics

Managed pricing gives a useful anchor: **$0.06/min ≈ $3.60 per concurrent session-hour**.

Self-hosted cost is essentially host cost divided by density:

```
cost_per_session_minute = host_cost_per_hour / (60 × sessions_per_host)
```

| Host class | Example monthly cost | Sessions/host | Cost per session-hour |
| --- | --- | --- | --- |
| Dedicated Ryzen/EPYC, 64–128 GB, no GPU (redroid) | ~$60–150 | 15–40 | ~$0.002–$0.014 (~$0.00004–$0.0002/min) |
| Dedicated host with KVM (emulator) | ~$150–400 | 6–12 | ~$0.02–$0.09 (~$0.0003–$0.0016/min) |
| GPU host (games) | ~$300–900 | 4–8 | ~$0.05–$0.31 (~$0.0009–$0.005/min) |

Managed streaming costs ~$3.60 per session-hour, so self-hosting is 20–100× cheaper per streamed hour at steady state. The catch is fixed engineering cost: at ~$10k/month of infrastructure effort you need roughly **2,500–3,000 session-hours per month** (≈1,000 sessions/day at 5 minutes) before self-hosting wins on total cost. Below that, managed is cheaper once engineering time is counted — even though the raw hardware is nearly free by comparison.

Idle capacity is the real cost driver: a warm pool that is never used still bills. Size the pool from measured arrival rates, not from peak concurrency.

## 8. Go/no-go spikes (run these before committing to a build)

Each spike is ≤ 2 days and has a measurable pass condition.

| Spike | Procedure | Pass condition |
| --- | --- | --- |
| S1. Compatibility | Take the 20 most relevant APKs. Parse ABIs and minSdk, install on one emulator and one redroid instance, launch, capture logcat crashes. | ≥ 80% launch to a usable first screen. |
| S2. Latency | Stream over WebRTC from a host in the target region; measure touch-to-photon with a 240 fps camera or `performance.now()` instrumentation at both ends. | p95 glass-to-glass < 200 ms, p95 input echo < 100 ms. |
| S3. Density | Boot N instances per host class, run a UI-heavy app, measure CPU/RAM/fps. | Cost per session-hour within the budget from §7. |
| S4. Cold start | Measure boot + install + launch for a 60 MB APK. | ≤ 8 s with a warm pool; ≤ 90 s cold. |
| S5. Abuse | Upload an APK that tries to phone home aggressively; confirm egress policy and quotas hold. | No unrestricted egress, session killed on quota. |

If S1 fails, the product is not viable for public uploads of arbitrary APKs — pivot to "your own app" previews only.

## 9. Verdict

- **Technically possible:** yes, via server-side Android + WebRTC streaming.
- **Possible in the browser alone:** no.
- **Possible for *every* APK:** no; compatibility must be measured and communicated.
- **Cheapest way to prove demand:** managed embed (Option A) + inspector (Option F).
- **Best self-hosted first build:** Option C (redroid) for cost, Option B (emulator) for fidelity — both reuse the same control plane, so pick one runtime interface and keep the other swappable.

Proceed to [02-architecture.md](./02-architecture.md) for the concrete design.

