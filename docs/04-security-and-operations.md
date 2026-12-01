# 04 — Security, abuse and operations

Running arbitrary APKs is equivalent to running arbitrary untrusted code on your infrastructure. This document covers isolation, abuse prevention, legal handling, observability and cost.

## 1. Threat model

| Asset | Why it matters |
| --- | --- |
| Worker host kernel | A `binder`/driver exploit from inside a `--privileged` container can own the host and every session on it |
| Other tenants' sessions | Cross-session access leaks apps, accounts, data |
| User accounts / APK library | Private builds and credentials |
| Network egress | Uploaded apps are ideal for DDoS, spam, proxy abuse and C2 |
| Brand and legal position | Hosting malware or pirated apps |

**Actors:** curious user, malware author, piracy uploader, competitor, botnet operator, accidental insider.

**Attack surfaces:**

1. The APK itself (native code, JNI, `binder` ioctls, kernel drivers, WebView exploits).
2. The Android container boundary (`--privileged`, host mounts, shared kernel).
3. The control plane (session tokens, gateway URL guessing, SSRF via internal URLs, adb exposure).
4. The network (egress abuse, scanning, C2).
5. Upload pipeline (zip bombs, path traversal in ZIP entry names, huge decompression, malformed DEX).

## 2. Isolation tiers

| Tier | Boundary | Use for | Cost |
| --- | --- | --- | --- |
| T0 | `--privileged` container on a shared host | Never in production | — |
| T1 | Unprivileged container (`binderfs` mount, no broad capabilities), seccomp, user namespaces, read-only rootfs; dedicated host per trust tier | Private workspaces (trusted uploads) | Low |
| T2 | Android container inside a microVM (Kata Containers / Cloud Hypervisor / Firecracker-style) with its own guest kernel, GPU passthrough or software rendering | Public uploads | Medium |
| T3 | One VM per session, no shared kernel, network-isolated | High-assurance / regulated | High |

**Recommendation:** T2 for anything public; T1 only for authenticated users uploading their own builds, and still on hosts that hold no other tenant data.

### 2.1 Host hardening checklist

- Dedicated hosts; no control-plane secrets, no shared volumes, no SSH keys for humans (use an audited bastion).
- Disk encryption; `/srv/sessions` on ephemeral or LUKS volumes; wipe on teardown.
- Automatic security updates; only the required kernel modules (`binder_linux`, `ashmem_linux`) and container runtime.
- eBPF/auditd rules for container escape signals (mount, ptrace, kernel module load).
- No outbound SSH/ADB from the worker; agents only talk to the orchestrator over mTLS.
- Per-host `node_exporter` + `cadvisor`; alert on unexplained CPU spikes.

### 2.2 Container hardening

redroid commonly requires `--privileged`. Reduce the blast radius as much as the runtime allows:

```bash
docker run -d --name s-1234 \
  --read-only \
  --tmpfs /data:rw,size=4g \
  --cap-drop ALL --cap-add SYS_ADMIN \
  --security-opt no-new-privileges \
  --security-opt seccomp=/etc/apkplayer/seccomp.json \
  --pids-limit 512 --memory 2g --cpus 2 \
  --network apkplayer-egress \
  redroid/redroid:14.0.0_64only-latest \
  androidboot.redroid_width=1080 androidboot.redroid_height=1920
```

Whether `--privileged` can be dropped depends on the kernel and image version; test `binderfs` mounts explicitly. Document the minimum capability set you actually need — this is one of the highest-value engineering tasks in the project.

### 2.3 Network policy

- Android instances on a dedicated bridge with **default-deny egress**.
- Allowlist by destination for legitimate traffic (the app's own domains, or a per-tenant list approved at upload).
- For domain-level control, force traffic through an SNI-aware proxy (Squid with `ssl_bump peek` + allowlist, or a cloud egress gateway) because Android apps open raw sockets.
- Block SMTP (25/465/587), block scanning ranges, rate-limit new connections per session.
- No inbound rules at all. `adb` listens only on loopback (redroid) or a private unix socket (emulator).
- TURN is the only public UDP service; it is stateless per session and rate-limited.

```bash
# sketch of a default-deny + allowlist policy (nftables)
nft add table inet egress
nft add chain inet egress out '{ type filter hook output priority 0; policy drop; }'
nft add rule inet egress out ct state established,related accept
nft add rule inet egress out ip daddr 10.0.0.53 udp dport 53 accept
nft add rule inet egress out ip daddr @allowlist4 accept
```

## 3. The uploaded APK is hostile until proven otherwise

Run every upload through a fixed pipeline before it can start a session:

| Stage | Check | Fail action |
| --- | --- | --- |
| 1. Transport | size limit, content-length, content-type, SHA-256 recomputed server-side | reject |
| 2. Container sanity | ZIP parses; entry count < 100k; total uncompressed < 8× file size; no absolute/`..` entry names | reject |
| 3. Structure | `AndroidManifest.xml` present; `classes*.dex` or native libs present; `minSdk` sane | reject with reason |
| 4. Signature | `apksigner verify`; record cert SHA-256; flag debug/self-signed certs; require v2+ scheme for API 30+ | warn or reject |
| 5. Static scan | ClamAV; YARA rules for known Android malware families; permission risk heuristics; tracker SDK detection | quarantine for review |
| 6. Reputation | SHA-256 lookup in VirusTotal / MalwareBazaar (only if the user consented to sharing the hash) | block on known-bad |
| 7. Dynamic (optional) | Launch in an isolated detonation worker for 60 s, capture logcat, DNS, connections, `su` calls | flag |
| 8. Publish | Mark `clean`, enable sessions | — |

Store the raw APK in a **private** bucket. If you must serve downloads, use short-lived signed URLs and honour the blocklist.

Also cap what the APK can do at runtime:

- Deny `REQUEST_INSTALL_PACKAGES` prompts / disable unknown-source installs in the image.
- Strip `adb root` (do not use `ro.secure=0` images in production).
- Block `su` binaries and Magisk; detect and terminate sessions that try to modify system partitions (unless the product intentionally supports it).

## 4. Abuse operations

| Abuse | Signal | Response |
| --- | --- | --- |
| Cryptomining | sustained 100% CPU, mining-pool DNS/ports, low app activity | kill session, flag APK, ban account |
| Botnet / C2 | repeated connections to unknown IPs, high connection churn | egress deny, quarantine |
| Spam / SMTP | port 25 blocked; connection attempts logged | block uploader |
| Proxy abuse | traffic to arbitrary hosts | per-session bandwidth cap, allowlist |
| Piracy uploads | copyright reports, matching hashes of known paid apps | takedown, strike system |
| Account farming | many accounts, same IP/device fingerprint, free-tier limits | device fingerprinting, phone verification, rate limits |

Operational requirements:

- Every session has an owner, APK hash, worker, start/end, and (optionally) a screen recording — needed for abuse reports.
- A user-facing "report this APK" button that lands in a queue.
- A takedown SLA (24–72 h) and an abuse contact in `/.well-known/security.txt`.
- Quotas enforced server-side: free tier 2–3 min sessions, N minutes/day, 1 concurrent.

## 5. Legal checklist

- [ ] Terms of Service: no malware, no infringement, no banking/credential phishing, no circumvention.
- [ ] Upload attestation checkbox: "I own this APK or have permission to run it."
- [ ] DMCA agent registered (US) and a published takedown address; process for counter-notice.
- [ ] Privacy policy: APKs and session data may contain user content; retention window; deletion request path.
- [ ] Data processing agreement if you serve EU users; data residency if required.
- [ ] GMS/GApps licensing review before shipping Play Store images commercially.
- [ ] Export-control/geo restrictions if applicable.
- [ ] Incident response plan with breach notification steps.

## 6. Observability

**Metrics (per host, per runtime, per session)**

| Metric | Why |
| --- | --- |
| `session_start_seconds{runtime,path=warm\|cold}` histogram | The user-facing number |
| `session_install_seconds` histogram by APK size bucket | Detects slow storage |
| `session_failures_total{code}` | Support load and compatibility signal |
| `stream_fps`, `stream_bitrate`, `stream_rtt_ms`, `frames_dropped` | Quality |
| `glass_to_glass_ms` (instrumented probe) | The only metric users feel |
| `host_cpu`, `host_mem`, `instances_used/capacity` | Scheduling and cost |
| `adb_errors_total`, `gateway_disconnects_total` | Reliability |
| `egress_denied_total` per session | Abuse detection |

**Logs:** structured JSON with `sessionId`, `apkSha`, `workerId`, `event`, `latencyMs`. Never log APK contents or user input beyond the event type.

**Traces:** API → orchestrator → worker agent → adb, one trace id per session start.

**SLOs (starting point)**

| SLO | Target |
| --- | --- |
| Session start success (warm) | ≥ 99% |
| Session start p95 latency (warm) | < 20 s |
| Stream availability during a session | ≥ 99.5% |
| Gateway reconnects without losing the session | ≥ 95% |
| API availability | 99.9% |

**Alerts:** host saturation > 85% for 5 min; failure rate > 5% over 10 min; gateway error ratio > 2%; queue wait p95 > 60 s; any container escape signal.

## 7. Runbooks

**Stuck session (state `streaming` with no frames)**

1. Check `adb -s <target> shell getprop sys.boot_completed`.
2. Check gateway logs for ICE/DTLS failures.
3. If the device is alive but the gateway is wedged, restart the gateway process; else destroy and recreate the instance.

**Host saturated**

1. Enable drain mode (`accepting_new_sessions=false`).
2. Let active sessions finish; fail fast on new ones with `NO_CAPACITY`.
3. Investigate top sessions for cryptomining; kill offenders.

**Suspected malware in an APK**

1. Revoke sessions for the APK; block further starts.
2. Quarantine the object, snapshot evidence (logcat, pcap, hash).
3. Notify the uploader, apply strikes, report if required.
4. Apply the hash to the global blocklist and YARA set.

**Kernel/driver CVE in `binder` or the container runtime**

1. Patch or disable `binder_linux` module; stop admitting sessions.
2. Rotate worker credentials and rebuild hosts from a clean image.
3. Wipe `/srv/sessions`; invalidate all sessions.

## 8. Cost model

### 8.1 Formula

```
cost_per_session_minute = host_cost_per_hour / (60 * sessions_per_host)
capacity_need           = peak_concurrent * (1 + headroom)
monthly_infra           = hosts * host_cost_per_month + storage + egress + TURN
```

### 8.2 Worked example

Assume 1,000 sessions/day, 5 min average, peak hour = 2× average hourly volume, 20% headroom, redroid at 30 sessions/host.

```
avg_hourly   = 1000 / 24 ≈ 42 sessions/h
peak_hourly  = 84 sessions/h
peak_conc    = 84 * (5/60) ≈ 7 concurrent
hosts        = ceil(7 * 1.2 / 30) = 1 host
```

One host is enough at that scale, which is why the fixed cost matters more than the per-minute cost early on: a dedicated 32c/128 GB host at €60–150/month plus TURN and storage is roughly **€150–300/month** for this workload.

### 8.3 At larger scale

| Daily sessions | Avg min | Peak concurrency | redroid hosts | Monthly infra (est.) |
| --- | --- | --- | --- | --- |
| 1,000 | 5 | ~7 | 1 | €150–300 |
| 10,000 | 5 | ~70 | 3 | €450–900 |
| 100,000 | 5 | ~700 | 28 | €4,200–8,400 |
| 100,000 | 3 | ~420 | 17 | €2,550–5,100 |

Emulator-based fleets roughly triple the host count for the same concurrency, and GPU hosts roughly quintuple cost. Always keep the warm pool sized to measured arrival rates; idle warm capacity is pure loss.

### 8.4 Unit economics

- Self-hosted marginal cost per session-minute: **$0.00004–$0.0002** (redroid), **$0.0003–$0.002** (emulator).
- Managed reference price: **$0.06/min**.
- Gross margin is excellent *after* utilisation passes ~30%; below that, fixed host cost dominates and managed wins.

### 8.5 Storage and bandwidth

- APK storage: assume 40 MB average, 150 GB per 4,000 APKs — cheap, but lifecycle-delete uploads older than N days.
- Media egress: 720p at 2 Mbps ≈ 15 MB/min → 100k session-minutes ≈ 1.5 TB/month. This is often the second-largest cost after hosts; terminate media close to users.
- Recordings (if enabled): 5–10× the APK storage footprint; use object-storage lifecycle rules aggressively.

Detailed line-item budgets, free tiers and phase-by-phase cash flow: [05-costs.md](./05-costs.md).

## 9. Launch checklist

- [ ] Isolation tier decided and tested with a deliberate escape attempt (in staging).
- [ ] Egress policy default-deny; allowlist verified with a real app.
- [ ] No public `adb`, container API, or gateway admin port.
- [ ] Ticket validation on WS upgrade; session URLs unguessable; TTL enforced.
- [ ] Scan pipeline blocks EICAR + a known Android malware hash.
- [ ] Quotas, rate limits and ban workflow exercised.
- [ ] Dashboards and alerts live; on-call runbooks written.
- [ ] Legal pages, DMCA agent, takedown queue live.
- [ ] Load test at 2× expected peak passes.
- [ ] Incident rollback: kill switch that stops all new sessions and drains hosts.

