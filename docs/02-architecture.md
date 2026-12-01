# 02 — Reference architecture

This document describes the self-hosted design. It assumes the verdict from [01-feasibility.md](./01-feasibility.md): Android runs on the server, the browser is a thin client.

## 1. Goals and non-goals

**Goals**

- Upload an APK and be streaming it within a few seconds for warm hosts, under ~90 s cold.
- One control plane that can drive both the Android Emulator and redroid containers.
- Per-session isolation and teardown; no cross-tenant data reuse.
- Horizontal scale by adding worker hosts; no per-host bespoke config.
- Instrumented: every session has metrics, logs and an error code.

**Non-goals (v1)**

- Running every APK (see compatibility caveats).
- Client-side execution.
- Multi-player shared sessions.
- iOS.

## 2. System context

```mermaid
flowchart LR
  U[User in Chrome/Brave] -->|HTTPS| WEB[Web app + API]
  WEB --> DB[(Postgres)]
  WEB --> Q[(Redis queue)]
  WEB --> OBJ[(Object storage S3/R2)]
  WEB -->|internal control API| ORCH[Orchestrator]
  ORCH --> Q
  ORCH -->|mTLS| WA[Worker agent]
  WA -->|docker / kvm| RT[Android runtime instance]
  U <-->|WebRTC media + data| GW[Media gateway]
  GW <-->|gRPC / WS| RT
  U -.->|STUN/TURN| TURN[coturn]
  WA --> ADB[adb] --> RT
```

Data plane and control plane are separate: uploads and session management are ordinary HTTPS JSON; media is WebRTC/UDP straight to the worker's gateway, never proxied through the web app.

## 3. Components

| Component | Responsibility | Suggested tech |
| --- | --- | --- |
| **Web app** | Auth, upload UI, APK detail page, player page, billing/quota UI | Next.js (App Router) + TypeScript + Tailwind |
| **API** | REST endpoints, signed upload/download URLs, session tickets | Next.js route handlers or a small Fastify service |
| **APK pipeline** | Verify, hash, parse manifest, extract icon, scan | Node worker with `aapt2`/`apksigner` + `yauzl`, or Python `androguard` |
| **Orchestrator** | Worker registry, warm pool, scheduling, session state machine, reconciliation | Node/Go service + Redis |
| **Worker agent** | Creates/starts/stops instances, runs `adb install`/`am start`, reports health | Small Go/Node binary, systemd unit, mTLS to orchestrator |
| **Runtime** | Android Emulator (KVM) or redroid container | `emulator` + AVD / `redroid/redroid:14.0.0_64only-latest` |
| **Media gateway** | SDP/ICE with browser, gRPC or scrcpy bridge, input injection | Google's `gateway` (emulator) or forked `ws-scrcpy` (redroid) |
| **TURN** | NAT traversal for restrictive networks | `coturn`, regional |
| **Object storage** | APKs, icons, optional recordings | S3/R2, lifecycle rules |
| **DB** | Users, APKs, sessions, workers, usage ledger | Postgres + Prisma |
| **Queue/cache** | Job queue, warm-pool counters, rate limits, session leases | Redis |

### 3.1 Runtime abstraction

Keep the two runtimes behind one interface so the control plane does not care which is used:

```ts
export type RuntimeKind = 'emulator' | 'redroid';

export interface RuntimeSpec {
  kind: RuntimeKind;
  androidApi: number;          // e.g. 34
  abi: 'x86_64' | 'arm64-v8a';
  width: number;               // 1080
  height: number;              // 1920
  dpi: number;                 // 420
  gpu: 'swiftshader' | 'host';
}

export interface InstanceHandle {
  id: string;                  // container id or avd pid
  adbTarget: string;           // '127.0.0.1:5555'
  gatewayUrl: string;          // https://worker-7:8443/s/<session>
  spec: RuntimeSpec;
}

export interface AndroidRuntime {
  create(spec: RuntimeSpec): Promise<InstanceHandle>;
  waitBooted(h: InstanceHandle, timeoutMs: number): Promise<void>;
  install(h: InstanceHandle, apkPaths: string[]): Promise<{ packageName: string }>;
  launch(h: InstanceHandle, pkg: string, activity?: string): Promise<void>;
  destroy(h: InstanceHandle): Promise<void>;
  health(h: InstanceHandle): Promise<{ booted: boolean; cpu: number; memMb: number }>;
}
```

`EmulatorRuntime` shells out to `emulator`/`adb`; `RedroidRuntime` shells out to `docker`/`adb`. Both expose the same gateway contract to the browser.

## 4. Session lifecycle

```mermaid
sequenceDiagram
  participant B as Browser
  participant API as API
  participant O as Orchestrator
  participant W as Worker agent
  participant A as Android instance
  participant G as Media gateway
  B->>API: POST /sessions {apkId}
  API->>API: auth, quota, APK ready?
  API->>O: reserve(apkId, profile)
  alt warm instance available
    O-->>API: handle (ready)
  else cold path
    O->>W: create(profile)
    W->>A: boot runtime
    W->>W: wait sys.boot_completed=1
    O-->>API: handle (cold)
  end
  W->>A: adb install -r -g app.apk
  W->>A: am start -n pkg/activity
  W->>G: open stream for instance
  API-->>B: {sessionId, gatewayUrl, ticket, expiresAt}
  B->>G: WS /ws-jsep (ticket)
  G-->>B: start {iceServers} + SDP offer
  B->>G: SDP answer + ICE
  G-->>B: WebRTC media (H.264) + input data channel
  B->>G: InputEvent protobuf (touch/key)
  G->>A: streamInputEvent / scrcpy control
  Note over B,A: idle timeout or tab closed
  API->>W: destroy(instance)
  W->>A: stop + wipe /data
```

**States:** `requested → provisioning → installing → launching → streaming → draining → destroyed`, with `failed(code)` terminal state. Persist every transition with timestamps — it is the only way to debug p95 regressions.

**Idle handling:** the player sends a heartbeat every 10 s. Three missed heartbeats (30 s) mark the session orphaned; the orchestrator moves it to `draining`, shows a 30 s countdown in the UI, then destroys the instance. Always kill on `beforeunload` via `navigator.sendBeacon`.

## 5. Media path in detail

### 5.1 Emulator path (recommended default)

```
Browser  ──HTTPS/WS(JSON JSEP)──►  Gateway  ──gRPC──►  emulator (Rtc service)
   ▲                                      │
   └──────── WebRTC (SRTP/UDP) ───────────┘
```

Run the emulator headless with a gRPC endpoint:

```bash
emulator -avd apkplayer_api34 \
  -no-window -no-audio -no-boot-anim -no-snapshot \
  -gpu swiftshader_indirect \
  -grpc 8554 \
  -read-only
```

Notes:

- `-read-only` lets several emulators share one AVD's system image; each gets a private writable data partition.
- The emulator exits if its gRPC client stays idle too long; check `emulator -help` for the idle timeout option in your emulator version and set it generously.
- On NVIDIA + `-gpu host`, some frames come out black on certain driver/emulator combinations; validate before buying GPUs (this is a known docker-android caveat).

The gateway implements the documented contract:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/emulator/status` | Hardware config (`hw.lcd.width/height` used for coordinate scaling), boot state, uptime |
| `POST /api/v1/emulator/gps` | Mock location |
| `WS /api/v1/emulator/ws-jsep` | `start` (ICE servers) → SDP offer → answer → trickle ICE → `bye` |
| Data channel `input` | Binary `emulator_controller.InputEvent` protobufs, forwarded to `streamInputEvent` |

Because the data-channel payload is byte-identical to the gRPC message, the gateway can forward raw bytes without decoding — do that, it saves a lot of CPU.

Frontend:

```tsx
import { Emulator } from 'android-emulator-webrtc';

export function Player({ gatewayUrl }: { gatewayUrl: string }) {
  return (
    <div style={{ width: '100%', aspectRatio: '9 / 19.5', background: '#000' }}>
      <Emulator uri={gatewayUrl} muted={false} onError={(e) => console.error(e)} />
    </div>
  );
}
```

### 5.2 redroid path (density path)

```bash
docker run -d --name s-1234 --privileged \
  -v /srv/sessions/s-1234:/data \
  -p 127.0.0.1:5555:5555 \
  redroid/redroid:14.0.0_64only-latest \
  androidboot.redroid_width=1080 \
  androidboot.redroid_height=1920 \
  androidboot.redroid_dpi=420 \
  androidboot.redroid_fps=30 \
  androidboot.redroid_gpu_mode=guest
```

Then `adb connect 127.0.0.1:5555`, install, and stream via a forked ws-scrcpy process bound to that device. The browser receives H.264 over WebSocket and decodes with WebCodecs (`VideoDecoder`) or MSE; control messages go back over the same socket.

**Known limitations to design around:** no audio track, weaker sensor/GPS support, and `--privileged` containers (mitigate with microVM isolation, see [04](./04-security-and-operations.md)).

### 5.3 Input model

Coordinate mapping (emulator status supplies the device size):

```ts
function toDevice(ev: PointerEvent, el: HTMLElement, dev: { w: number; h: number }) {
  const r = el.getBoundingClientRect();
  return {
    x: Math.round(((ev.clientX - r.left) / r.width) * dev.w),
    y: Math.round(((ev.clientY - r.top) / r.height) * dev.h),
  };
}
```

| Browser event | Android action |
| --- | --- |
| `pointerdown/move/up` | `ACTION_DOWN / MOVE / UP` with `pointerId` as the touch id |
| Two+ pointers | Multi-touch slots, stable ids for the gesture lifetime |
| `wheel` | Scroll / `ACTION_SCROLL` |
| `keydown/keyup` | Key events with Android keycodes; `Back`, `Home`, `AppSwitch` mapped to hardware keys |
| `input` (IME) | `sendText` for composed strings; do not fake per-char keycodes for CJK |
| Orientation change | Re-negotiate stream size or restart the activity with new dimensions |

Touch must be sent with pressure/size fields populated; Android ignores zero-pressure synthetic events in some apps.

### 5.4 Browser support (Chrome / Brave / others)

| Browser | WebRTC | WebCodecs (scrcpy path) | MSE fallback | Notes |
| --- | --- | --- | --- | --- |
| Chrome (desktop/Android) | Yes | Yes | Yes | Reference target; `android-emulator-webrtc` is tested here |
| Brave | Yes | Yes | Yes | Chromium underneath; Shields can restrict some WebRTC behaviour — offer a "compatibility mode" that forces TURN |
| Edge | Yes | Yes | Yes | Same engine as Chrome |
| Safari 17+ | Yes | Yes | Yes | H.264 works; test audio autoplay and `getUserMedia`-free data channels |
| Firefox | Yes | Partial | Yes | Works for WebRTC; verify the WebCodecs fallback before advertising support |

Detect capability at load time (`'VideoDecoder' in window`, `RTCPeerConnection`) and pick WebRTC → WebCodecs → MSE in that order instead of branching on user-agent strings.

## 6. Worker pool and scheduling

### 6.1 Host layout

```
worker host (Linux, bare metal or nested-virt VM)
├── worker-agent (systemd, mTLS to orchestrator, health every 5 s)
├── runtime instances (container or KVM VM), each with:
│   ├── private /data (tmpfs or ephemeral volume)
│   ├── private netns + egress proxy
│   └── gateway process bound to a loopback port, exposed via the host's TLS gateway
└── local metrics (node_exporter, cAdvisor)
```

### 6.2 Density planning

| Runtime | vCPU/instance | RAM/instance | Practical instances per 32c/128 GB |
| --- | --- | --- | --- |
| redroid, software GPU | 1–2 | 1–1.5 GB | 25–40 |
| redroid, GPU host | 2 | 1.5–2 GB | 15–25 (GPU-bound) |
| emulator, swiftshader | 2–4 | 2.5–4 GB | 8–12 |
| emulator, GPU | 4 | 4 GB | 6–8 |

These are starting estimates for capacity tests, not guarantees. Measure S3 (see feasibility doc).

### 6.3 Warm pool

Maintain `ready` instances per device profile using a small controller loop:

```
desired = ceil(arrival_rate_per_minute * target_wait_seconds / 60) + floor(min_idle)
if ready < desired: create (bounded by host capacity)
if ready > desired * 1.5: destroy oldest idle
```

Keep the pool per **(androidApi, abi, resolution)** tuple. Do not over-pool: an idle warm instance costs the same as an active one.

**Golden images:** pre-install the top N APKs into a base `/data` and use redroid `androidboot.use_redroid_overlayfs=1` (`/data-base` shared read-only, `/data-diff` per instance) so "install" becomes "copy-on-write + launch". Only do this for APKs you are licensed to preload; for user uploads, install on demand.

### 6.4 Scheduling

1. Filter workers by runtime kind, ABI, Android API, free capacity and region.
2. Prefer the worker with the most free capacity (avoids fragmentation) inside the user's region.
3. Reserve capacity in Redis with a TTL lease (prevents overcommit if the agent dies).
4. If none available, enqueue with a bounded wait (~30 s) and return a queue position to the UI.

## 7. Data model (Prisma sketch)

```prisma
model User {
  id        String    @id @default(cuid())
  email     String    @unique
  plan      String    @default("free")
  apks      Apk[]
  sessions  Session[]
  createdAt DateTime  @default(now())
}

model Apk {
  id             String    @id @default(cuid())
  ownerId        String
  sha256         String    @unique
  filename       String
  sizeBytes      Int
  storageKey     String
  packageName    String?
  label          String?
  versionName    String?
  versionCode    Int?
  minSdk         Int?
  targetSdk      Int?
  abis           String[]
  launchActivity String?
  iconKey        String?
  permissions    Json?
  scanStatus     String    @default("pending") // pending|clean|suspicious|blocked
  parseStatus    String    @default("pending") // pending|ok|failed
  parseError     String?
  createdAt      DateTime  @default(now())
  owner          User      @relation(fields: [ownerId], references: [id])
  sessions       Session[]
}

model Session {
  id           String    @id @default(cuid())
  apkId        String
  userId       String
  runtime      String    // emulator|redroid
  workerId     String?
  state        String
  errorCode    String?
  gatewayUrl   String?
  startedAt    DateTime?
  endedAt      DateTime?
  secondsUsed  Int       @default(0)
  createdAt    DateTime  @default(now())
  apk          Apk       @relation(fields: [apkId], references: [id])
  user         User      @relation(fields: [userId], references: [id])
}

model Worker {
  id           String   @id
  kind         String   // emulator|redroid
  region       String
  abi          String
  capacity     Int
  used         Int      @default(0)
  healthy      Boolean  @default(true)
  lastSeenAt   DateTime @default(now())
}
```

## 8. API surface

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/v1/apks/upload-url` | Returns a presigned PUT URL + `apkId` (client uploads directly to storage) |
| `POST` | `/api/v1/apks` | Finalize: verify size/hash, enqueue parse + scan, return `apkId` |
| `GET` | `/api/v1/apks/:id` | Metadata + status + icon URL |
| `GET` | `/api/v1/apks` | List the caller's APKs |
| `DELETE` | `/api/v1/apks/:id` | Delete object + row (block if active sessions) |
| `POST` | `/api/v1/sessions` | `{apkId, profile?}` → `202` with `sessionId` (async provisioning) |
| `GET` | `/api/v1/sessions/:id` | State, timings, error code; once `streaming`, includes `gatewayUrl`, `ticket`, `device` |
| `POST` | `/api/v1/sessions/:id/heartbeat` | Extend lease |
| `POST` | `/api/v1/sessions/:id/stop` | User-initiated teardown |
| `WS` | `/api/v1/sessions/:id/stream?ticket=...` | Proxied to the worker gateway (or the gateway is addressed directly) |
| `POST` | `/api/v1/webhooks/scan` | Internal: scanner result callback |

Create-session response:

```json
{
  "sessionId": "s_01HZX...",
  "gatewayUrl": "wss://gw-eu-1.apkplayer.dev/s/s_01HZX",
  "ticket": "eyJhbGciOi...",
  "expiresAt": "2026-01-01T12:05:00Z",
  "device": { "width": 1080, "height": 1920, "dpi": 420, "api": 34 }
}
```

Ticket rules: signed JWT, 5-minute TTL, bound to `sessionId` + `userId` + worker, single use for the WS upgrade. The gateway validates it before negotiating SDP.

## 9. Latency budget

| Stage | Target (p50) | Budget (p95) | Notes |
| --- | --- | --- | --- |
| Compose + capture | 8 ms | 20 ms | 60 fps compositor |
| Encode | 6 ms | 15 ms | Hardware encoder preferred |
| Network (same region) | 15 ms | 60 ms | Inter-region adds 40–120 ms |
| Jitter buffer | 20 ms | 60 ms | Congestion control trades here |
| Decode + present | 6 ms | 20 ms | WebCodecs/H.264 |
| **Glass-to-glass** | **~60 ms** | **< 200 ms** | Below ~200 ms feels local |
| Input uplink | 15 ms | 50 ms | Data channel / WS |

Target 720p30 at 1.5–3 Mbps, 1080p60 at 4–8 Mbps, with adaptive bitrate from WebRTC.

## 10. Scaling math

```
peak_concurrency   C = peak_sessions_per_hour * avg_session_minutes / 60
hosts_required     H = ceil(C * (1 + headroom) / sessions_per_host)
warm_pool_size     W = ceil(arrival_rate_per_minute * target_ready_seconds / 60)
cost_per_minute       = host_hourly_cost / (60 * sessions_per_host)
```

Example: 6,000 sessions/day, 4 min average, peak hour = 20% of daily volume.

```
C = 1200 * 4 / 60 = 80 concurrent
with redroid at 30/host and 20% headroom: H = ceil(80 * 1.2 / 30) = 4 hosts
cost/min at $120/host/month (~$0.165/h): 0.165 / (60 * 30) = $0.00009
```

That is ≈ $0.0054 per session-hour — roughly three orders of magnitude below managed pricing, *if* the density holds and utilisation is real. Idle warm capacity is what erodes this.

## 11. Failure modes

| Failure | Detection | Handling |
| --- | --- | --- |
| Emulator/container crash mid-session | gateway stream closes; agent health check | mark session failed, return `RUNTIME_CRASHED`, auto-retry once on another worker |
| `adb offline` | `adb get-state` timeout | destroy + recreate; never reuse a wedged instance |
| Install failure (`INSTALL_FAILED_*`) | adb stderr code | map to user message: ABI mismatch, minSdk too high, split required, corrupt |
| App crashes on launch | logcat `FATAL EXCEPTION` | surface "app crashed on start" with the exception line |
| ICE failure | `RTCPeerConnection.iceConnectionState=failed` | renegotiate; fall back to TURN over TCP 443 |
| WS drop | heartbeat gap | reconnect with backoff, resume same session within TTL |
| Host saturated | CPU > 90% sustained, fps < 15 | stop admitting new sessions, drain |
| Stuck instance | no boot within 90 s | kill, wipe `/data`, recreate |

## 12. Build vs. adopt

| Piece | Build | Adopt |
| --- | --- | --- |
| Upload/parse/scan pipeline | Build (small, product-specific) | `aapt2`, `apksigner`, ClamAV, YARA |
| Streaming protocol | Do **not** build | Emulator gateway + `android-emulator-webrtc`, or ws-scrcpy |
| Session orchestration | Build (thin) | Redis, Kubernetes Job/Pod primitives |
| TURN | Do not build | coturn / managed TURN |
| Android images | Adopt | AOSP system images, redroid images |

## 13. Next

Concrete phases, code and acceptance criteria: [03-implementation-plan.md](./03-implementation-plan.md). Isolation, abuse and cost detail: [04-security-and-operations.md](./04-security-and-operations.md).

