# 03 — Implementation plan

This is the build order that gets you from an empty repo to a working, multi-session APK player with the smallest number of irreversible decisions.

**Recommended first target:** emulator + WebRTC gateway (fidelity, official support), with redroid added later behind the same runtime interface. If cost is the dominant constraint, swap the order — redroid first, emulator later.

## 0. Repository layout

```
apk-player/
├── apps/
│   ├── web/                  # Next.js app: upload, APK pages, player
│   └── worker-agent/         # per-host daemon: runtime + adb + gateway lifecycle
├── packages/
│   ├── db/                   # Prisma schema + client
│   ├── apk/                  # aapt2 parsing, ABI logic, icon extraction
│   └── shared/               # types, error codes, zod schemas
├── runtime/
│   ├── emulator/             # Dockerfile + entrypoint for AVD container
│   ├── redroid/              # redroid launch scripts + gateway config
│   └── gateway/              # config for Google gateway or ws-scrcpy fork
├── infra/
│   ├── docker-compose.dev.yml
│   ├── k8s/                  # worker DaemonSet/StatefulSet, gateway Service
│   └── terraform/            # bare-metal/VM + TURN + S3
└── docs/
```

Keep `packages/apk` runtime-free and pure so it can run in a serverless function during Phase 0 and inside the worker later.

## Phase 0 — Upload and inspect (days 1–5)

Goal: a real, useful product even if streaming never ships, and the foundation of every later phase.

**Scope**

- Auth (email magic link is enough) and a personal workspace.
- Presigned upload to S3/R2, SHA-256 computed in the browser before upload.
- `aapt2 dump badging` parse: package, version, label, minSdk, targetSdk, ABIs, launch activity, icon.
- `apksigner verify --print-certs` for signature/fingerprint.
- APK detail page: icon, metadata, permissions, ABI warnings, Play Store link, download link, QR code.

**Upload flow**

```ts
// apps/web/app/api/v1/apks/upload-url/route.ts
import { NextResponse } from 'next/server';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { s3, BUCKET } from '@/lib/s3';
import { auth } from '@/lib/auth';
import { randomUUID } from 'crypto';

export async function POST(req: Request) {
  const user = await auth();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const { filename, sizeBytes } = await req.json();
  if (!filename.toLowerCase().endsWith('.apk')) {
    return NextResponse.json({ error: 'only .apk is accepted' }, { status: 400 });
  }
  if (sizeBytes > 300 * 1024 * 1024) {
    return NextResponse.json({ error: 'max 300 MB' }, { status: 413 });
  }

  const apkId = randomUUID();
  const key = `apks/${apkId}/original.apk`;
  const url = await getSignedUrl(s3, new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    ContentType: 'application/vnd.android.package-archive',
    ContentLength: sizeBytes,
  }), { expiresIn: 600 });

  return NextResponse.json({ apkId, key, uploadUrl: url });
}
```

Browser side: compute the hash, upload with `PUT`, then call `/api/v1/apks` to finalize. Reject if the stored object's real size/hash differs from what the client claimed — never trust the client's metadata.

**Parsing**

```ts
// packages/apk/src/parse.ts
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);

export interface ApkInfo {
  packageName: string; versionCode: number; versionName: string;
  label?: string; minSdk: number; targetSdk: number;
  abis: string[]; launchActivity?: string; iconPath?: string;
}

export async function parseApk(file: string): Promise<ApkInfo> {
  const { stdout } = await run('aapt2', ['dump', 'badging', file], { maxBuffer: 8 << 20 });
  const grab = (re: RegExp) => stdout.match(re)?.[1];

  const abis = [...stdout.matchAll(/native-code: (.+)/g)]
    .flatMap((m) => m[1].split(/\s+/))
    .map((s) => s.replace(/'/g, ''))
    .filter(Boolean);

  return {
    packageName: grab(/package: name='([^']+)'/) ?? '',
    versionCode: Number(grab(/versionCode='(\d+)'/) ?? 0),
    versionName: grab(/versionName='([^']*)'/) ?? '0',
    label: grab(/application-label:'([^']*)'/),
    minSdk: Number(grab(/sdkVersion:'(\d+)'/) ?? 0),
    targetSdk: Number(grab(/targetSdkVersion:'(\d+)'/) ?? 0),
    abis,
    launchActivity: grab(/launchable-activity: name='([^']+)'/),
    iconPath: grab(/application-icon-640:'([^']+)'/),
  };
}

export function abiVerdict(abis: string[], hostAbi: 'x86_64' | 'arm64-v8a') {
  if (abis.length === 0) return { ok: true, note: 'pure Java/Kotlin' };
  if (abis.includes(hostAbi)) return { ok: true, note: 'native ABI match' };
  if (hostAbi === 'x86_64' && abis.every((a) => a.startsWith('arm'))) {
    return { ok: false, note: 'arm-only: needs native bridge, may crash (libndk_translation)' };
  }
  return { ok: false, note: 'no matching ABI for this runtime' };
}
```

Also verify the signature (`apksigner verify --print-certs --verbose`), reject unsigned/invalid and v1-only APKs on Android 11+ images, and compute `sha256` server-side.

**Done when:** a stranger can upload an APK and see a correct icon/metadata page with an ABI warning in under 10 seconds.

## Phase 1 — One host, one stream (weeks 2–4)

Goal: prove the pixel pipeline end to end on a single Linux host, without orchestration.

### 1.1 Host prerequisites

```bash
# Ubuntu 22.04/24.04, bare metal or nested-virt VM
sudo apt install -y cpu-checker docker.io android-tools-adb
kvm-ok                          # must report KVM acceleration available
sudo usermod -aG kvm,docker "$USER"
```

redroid additionally needs:

```bash
sudo apt install -y linux-modules-extra-$(uname -r)
sudo modprobe binder_linux devices="binder,hwbinder,vndbinder"
sudo modprobe ashmem_linux        # not needed on 5.x+ with memfd
```

macOS/Windows cannot run either runtime (no KVM / no binder). Development against a remote Linux host is the practical workflow — see §4.

### 1.2 The 30-minute smoke test (do this before writing app code)

```bash
# terminal 1: a local emulator with gRPC enabled (needs /dev/kvm on Linux, HVF on macOS)
emulator -avd apkplayer_api34 -no-window -no-audio -no-snapshot \
  -gpu swiftshader_indirect -grpc 8554 &

# terminal 2: install and launch an APK
adb wait-for-device
until [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = "1" ]; do sleep 1; done
adb install -r -g /path/to/app.apk
adb shell monkey -p com.example.app -c android.intent.category.LAUNCHER 1

# terminal 3: Google's gateway + React demo
cd android-emulator-container-scripts/gateway
./launch_video_demo.sh --discovery_file ~/.android/avd/running/pid_*.ini
# then run js/example (Vite) and open http://localhost:5173
```

The gateway reads the running emulator's discovery file (`grpc.port`, `grpc.token`, under `~/.android/avd/running/` on Linux, `~/Library/Android/avd/running/` on macOS). If you prefer Google's prebuilt emulator container (`us-docker.pkg.dev/android-emulator-268719/images/...`) for the adb/install side, the gRPC endpoint is published on 8554; create an `.ini` with `grpc.port=8554` and the console auth token and point `--discovery_file` at it.

If that renders an interactive phone screen in Chrome, the hard part is proven. Everything after this is engineering.

### 1.3 Worker agent

One HTTP service per host, exposing intent-level operations. Keep it dumb: the orchestrator decides, the agent executes. Treat every endpoint as privileged — mTLS (or signed requests) plus a worker identity check, never an open port on a public interface.

```ts
// apps/worker-agent/src/server.ts (Fastify)
import Fastify from 'fastify';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);

const app = Fastify({ logger: true });

async function adb(...args: string[]) {
  const { stdout } = await run('adb', args, { timeout: 60_000, maxBuffer: 4 << 20 });
  return stdout;
}

app.post('/instances', async (req) => {
  const { id, width, height, dpi, androidVersion } = req.body as any;
  await run('docker', ['run', '-d', '--name', id, '--privileged',
    '-v', `/srv/sessions/${id}:/data`, '-p', '127.0.0.1::5555',
    `redroid/redroid:${androidVersion}.0.0_64only-latest`,
    `androidboot.redroid_width=${width}`, `androidboot.redroid_height=${height}`,
    `androidboot.redroid_dpi=${dpi}`]);
  const port = (await run('docker', ['port', id, '5555/tcp'])).stdout.trim().split(':').pop();
  await adb('connect', `127.0.0.1:${port}`);
  return { id, adbTarget: `127.0.0.1:${port}` };
});

app.post('/instances/:id/install', async (req) => {
  const { adbTarget, apkPaths } = req.body as any;
  const args = apkPaths.length > 1 ? ['install-multiple', '-r', '-g'] : ['install', '-r', '-g'];
  try {
    const out = await adb('-s', adbTarget, ...args, ...apkPaths);
    return { ok: true, out };
  } catch (e: any) {
    return { ok: false, code: classifyAdbError(e.stderr ?? '') };
  }
});

app.post('/instances/:id/launch', async ({ params, body }: any) => {
  const { adbTarget, pkg, activity } = body;
  if (activity) await adb('-s', adbTarget, 'shell', 'am', 'start', '-n', `${pkg}/${activity}`);
  else await adb('-s', adbTarget, 'shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1');
  return { ok: true };
});

app.delete('/instances/:id', async ({ params }: any) => {
  await run('docker', ['rm', '-f', params.id]);
  await run('rm', ['-rf', `/srv/sessions/${params.id}`]);
  return { ok: true };
});

app.listen({ port: 7000, host: '0.0.0.0' });
```

Error mapping matters more than it looks — it is most of the support burden:

```ts
function classifyAdbError(stderr: string): string {
  if (/INSTALL_FAILED_NO_MATCHING_ABIS/.test(stderr)) return 'ABI_MISMATCH';
  if (/INSTALL_FAILED_OLDER_SDK/.test(stderr)) return 'MIN_SDK_TOO_HIGH';
  if (/INSTALL_FAILED_UPDATE_INCOMPATIBLE/.test(stderr)) return 'CONFLICTING_SIGNATURE';
  if (/INSTALL_PARSE_FAILED/.test(stderr)) return 'MALFORMED_APK';
  if (/INSTALL_FAILED_INSUFFICIENT_STORAGE/.test(stderr)) return 'NO_SPACE';
  return 'INSTALL_FAILED';
}
```

### 1.4 Session API and player

```ts
// apps/web/app/api/v1/sessions/route.ts (Phase 1: single worker, no queue)
export async function POST(req: Request) {
  const user = await auth();
  const { apkId } = await req.json();
  const apk = await db.apk.findFirstOrThrow({ where: { id: apkId, ownerId: user.id } });
  if (apk.parseStatus !== 'ok' || apk.scanStatus === 'blocked') {
    return NextResponse.json({ error: 'apk_not_ready' }, { status: 409 });
  }

  const session = await db.session.create({
    data: { apkId, userId: user.id, runtime: 'redroid', state: 'provisioning' },
  });
  await queue.add('session.start', { sessionId: session.id });
  return NextResponse.json({ sessionId: session.id, state: session.state }, { status: 202 });
}
```

The client polls `GET /sessions/:id` (or subscribes over SSE) until `state === 'streaming'`, then mounts the player with the returned `gatewayUrl`. Keep polling-based state so the UI works even if the realtime channel is flaky.

```tsx
// apps/web/components/player.tsx
'use client';
import { Emulator } from 'android-emulator-webrtc';
import { useEffect, useState } from 'react';

export function Player({ sessionId }: { sessionId: string }) {
  const [s, setS] = useState<any>(null);

  useEffect(() => {
    const t = setInterval(async () => {
      const r = await fetch(`/api/v1/sessions/${sessionId}`);
      const d = await r.json();
      setS(d);
      if (d.state === 'streaming' || d.state === 'failed') clearInterval(t);
    }, 1000);
    return () => clearInterval(t);
  }, [sessionId]);

  if (!s) return <div className="aspect-[9/19.5] animate-pulse bg-neutral-900" />;
  if (s.state === 'failed') return <p>Could not start: {s.errorCode}</p>;
  if (s.state !== 'streaming') return <p>Starting Android…</p>;
  return (
    <div className="w-full aspect-[9/19.5] bg-black">
      <Emulator uri={s.gatewayUrl} />
    </div>
  );
}
```

### 1.5 Gateway wiring

Per instance, start one gateway process bound to a loopback port and register it with the reverse proxy under a session-scoped path:

```
gw.sessions.internal/  ->  worker:8443  ->  /s/<sessionId>  ->  gateway:<20000+slot>
```

Terminate TLS at the edge with `wss://`. Validate the session ticket at the WS upgrade (before SDP), and reject any request whose JWT does not match the session and worker.

**Done when:** an APK uploaded through the web UI streams, responds to touch, and stops cleanly with `/data` wiped.

## Phase 2 — Orchestration (weeks 5–8)

**Deliverables**

1. **Worker registry**: agents register with `{id, kind, abi, api, capacity, region}`, heartbeat every 5 s; missed 3 heartbeats ⇒ `unhealthy`, sessions drained.
2. **Queue + leases**: Redis (BullMQ or plain `BRPOP`). A lease key `lease:session:<id>` with TTL prevents double-allocation if the agent dies.
3. **Warm pool controller**: one loop per (runtime, profile) with the sizing formula from [02](./02-architecture.md#63-warm-pool).
4. **Reconciler**: every 30 s, compare DB state against worker state; destroy orphans, fail stuck sessions, free leaked capacity.
5. **Quotas and billing ledger**: minutes per plan, per-day session cap, concurrent-session cap; write an append-only usage row per session.
6. **Session TTL**: hard cap (e.g. 15 min free, 60 min paid) enforced by the orchestrator, not the client.

**Warm pool loop**

```ts
async function reconcilePool(profile: Profile) {
  const ready = await countReady(profile);
  const arrival = await arrivalRatePerMinute(profile, 15); // sessions/min over 15 min
  const target = Math.ceil((arrival * TARGET_READY_SECONDS) / 60) + MIN_IDLE;
  if (ready < target) await spawn(profile, Math.min(target - ready, MAX_SPAWN_PER_TICK));
  else if (ready > target * 1.5) await destroyOldestIdle(profile, Math.floor(ready - target));
}
```

**Capacity guard**: never let `used + reserved > capacity * 0.9`; keep 10% for boot spikes and adb retries.

**Done when:** 20 concurrent sessions run on 2 hosts with no manual intervention, and killing a worker mid-session fails over gracefully with a clear error.

## Phase 3 — Hardening (weeks 9–12)

| Workstream | Work |
| --- | --- |
| Isolation | Move instances into microVMs (Kata + Cloud Hypervisor) or dedicate hosts per trust tier; drop `--privileged` where possible; seccomp profiles |
| Abuse | AV + YARA + VirusTotal, egress allowlist, CPU/network quotas, cryptomining heuristics, session recording for reports |
| Compatibility | ARM64 fleet for arm-only APKs; per-API images; device profiles (Pixel 7/8, low-end); ABI-aware routing |
| Quality | Hardware encoding, adaptive bitrate tuning, 1080p60 tiers, audio track |
| Ops | Terraform, autoscaling workers, multi-region gateways + TURN, dashboards, SLOs, on-call runbooks |
| Product | Shareable session links, screenshots/clips, embeds, API keys, team workspaces |

## 4. Local development

| Environment | Can run emulator? | Can run redroid? | Recommended workflow |
| --- | --- | --- | --- |
| macOS (Intel/Apple Silicon) | Emulator runs (HVF), arm64 images on Apple Silicon | No (no binder module) | Develop UI against a remote Linux box; AVD locally for debugging |
| Windows + WSL2 | Only with nested virtualization enabled | No | Remote Linux worker |
| Linux bare metal | Yes (KVM) | Yes (binder) | Full stack locally |
| Cloud VM with nested virt | Yes | Yes | Staging |

```bash
# infra/docker-compose.dev.yml (single-host demo)
services:
  emulator:
    image: us-docker.pkg.dev/android-emulator-268719/images/30-google-x64:30.1.2
    devices: ["/dev/kvm"]
    ports: ["8554:8554", "5555:5555"]
    environment:
      ADBKEY: ${ADBKEY}
  web:
    build: ../apps/web
    ports: ["3000:3000"]
    env_file: .env
  worker-agent:
    build: ../apps/worker-agent
    network_mode: host
    volumes: ["/srv/sessions:/srv/sessions", "/var/run/docker.sock:/var/run/docker.sock"]
```

Mounting `docker.sock` is for development only; production agents use a narrow, audited interface.

## 5. Test plan

| Layer | Test | Tool |
| --- | --- | --- |
| APK parser | Fixture APKs: universal, split, arm-only, malformed, unsigned | Vitest with a checked-in fixture set |
| Worker agent | Install/launch/destroy against a real container | Integration test in CI on a KVM runner |
| API | Contract tests for every endpoint, quota edge cases | Vitest + zod |
| UI | Upload → detail → start session → player mounts | Playwright (mock gateway) |
| Latency | Instrumented touch→frame probe, p50/p95 over 100 interactions | Custom harness, nightly |
| Load | 200 session creates/minute, queue behaviour | k6 |
| Soak | 8-hour run with churn; look for leaked instances/ports/volumes | Nightly job |

Assertions *inside* the Android screen should use `uiautomator dump` + XML matching rather than pixel diffing; it is far more stable.

## 6. Milestones and estimates

| Milestone | Scope | Estimate (1 senior engineer) |
| --- | --- | --- |
| M0 | Upload + inspector + APK page | 3–5 days |
| M1 | Single-host streaming prototype | 5–8 days |
| M2 | Worker agent + session API + player | 5–7 days |
| M3 | Orchestrator, warm pool, quotas | 8–12 days |
| M4 | Security hardening + abuse pipeline | 8–12 days |
| M5 | Beta launch (single region, invite-only) | 3–5 days |
| **Total** | | **~8–12 weeks** |

Two engineers (one infra, one product) compress this to ~6 weeks because M3 and M4 run in parallel.

## 7. Definition of done (MVP)

- [ ] Upload a 100 MB APK; parse completes < 10 s and shows ABI/permission warnings.
- [ ] Cold session: streaming starts < 90 s; warm session: < 8 s.
- [ ] 720p30 stream, p95 glass-to-glass < 200 ms in the same region.
- [ ] Touch, scroll, keyboard, and Back/Home work; orientation switch works.
- [ ] Session ends on tab close/idle; instance and `/data` are gone within 60 s.
- [ ] No `adb` port, gateway port or container API reachable from the public internet.
- [ ] Install failures produce a specific, human-readable error code.
- [ ] Usage ledger records every session's seconds; quota enforced server-side.

## 8. Risks and de-risking order

| Risk | De-risk by | Before |
| --- | --- | --- |
| APK compatibility too low to be useful | Spike S1 on 20 real target APKs | Writing orchestration |
| Latency unacceptable in target region | Spike S2 with a host in that region | Buying infra |
| Density/cost worse than modeled | Spike S3, measure 10 instances | Committing to pricing |
| GPU path produces black frames | Test `-gpu host` + `screencap` on the chosen driver | Buying GPUs |
| Abuse/malware incident | Ship scanning + egress policy before opening public uploads | Public launch |
| Legal takedown | Rights attestation + DMCA flow + private default | Public launch |

Next: [04-security-and-operations.md](./04-security-and-operations.md).

