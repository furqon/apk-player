# 05 — What you will actually pay for

Short answer: **there is no licence fee, no per-user fee, and no proprietary SDK to buy.** Everything in the recommended stack is open source. What costs money is (a) one Linux host to run Android, (b) bandwidth/relay at scale, and (c) optional managed shortcuts. You can build and demo the whole thing for **$0** on your own machine; a public beta starts at roughly **$66/month**.

Prices below were checked from vendor pages at the time of writing — treat them as anchors, not quotes.

## 1. Free by default

| Piece | Licence / free tier |
| --- | --- |
| Android Emulator, AVD system images, `adb`, `aapt2`, `apksigner`, `bundletool` | Free (Android SDK) |
| [redroid](https://github.com/remote-android/redroid-doc) images | Free (open source; Android images are AOSP-derived) |
| [scrcpy](https://github.com/Genymobile/scrcpy) / [ws-scrcpy](https://github.com/NetrisTV/ws-scrcpy) | Free (Apache-2.0) |
| [android-emulator-webrtc](https://github.com/google/android-emulator-webrtc) + gateway | Free (Apache-2.0) |
| Next.js, React, Postgres, Redis, Prisma, Tailwind | Free |
| `coturn` (self-hosted TURN) | Free; you only pay for the host's traffic |
| ClamAV, YARA, `androguard` | Free |
| TLS certificates | Free (Let's Encrypt / Cloudflare) |

Free tiers that cover an early product:

| Service | Free tier | Notes |
| --- | --- | --- |
| Cloudflare R2 | 10 GB-month storage, 1M Class A + 10M Class B ops, **zero egress fees** | $0.015/GB-month after that |
| Cloudflare TURN | **1,000 GB/month free**, then $0.05/GB | Cloudflare STUN is free and unlimited |
| Cloudflare Tunnel | Free | Expose a dev gateway without a public IP |
| Vercel / Netlify | Hobby tier | Fine for the web app until you need long-running workers |
| Neon / Supabase | Free Postgres tier | Good through beta |
| Upstash / Redis Cloud | Free tier | Enough for queues early on |
| Resend / Postmark | ~100–3,000 emails/month free | Magic-link auth |
| Sentry / Grafana Cloud | Free tier | Error tracking and dashboards |
| VirusTotal API | Free public API (≈4 requests/min, non-commercial) | Enough for beta hash lookups |

## 2. What you will pay for, and when

### 2.1 One Linux host (the only unavoidable cost)

The emulator path needs `/dev/kvm`; redroid needs the `binder_linux` module. Neither runs on macOS or Windows, so at some point you need a Linux machine.

| Option | Spec | Price | Good for |
| --- | --- | --- | --- |
| Your own PC / old laptop with Ubuntu | depends | $0 | Phase 1–2 |
| Hetzner AX52 (dedicated) | Ryzen 7 7700, 8C/16T, 64 GB, 2 TB NVMe, 1 Gbit unmetered | **$66/mo** | Cheapest serious beta host; ~25–40 redroid sessions |
| Hetzner AX42 / AX102 | 32–128 GB variants | ~$45–110/mo | Scale up when density is measured |
| Hetzner Cloud CCX / AWS EC2 with nested virt | 8–16 vCPU | ~$120–400/mo | Short load tests, managed networking |
| GPU host (only for 3D games) | NVIDIA T4/A10 class | ~$300–900/mo | Do **not** buy before spike S3 proves you need it |

Overbuying the host is the most common mistake. A single 64 GB dedicated box handles a surprising number of UI-only sessions.

### 2.2 Bandwidth and TURN relay

Media flows browser ⇄ worker directly, so normal sessions cost nothing beyond the host's included traffic (Hetzner AX line is unmetered at 1 Gbit/s). But on restrictive networks the stream must be relayed through TURN:

```
720p30 ≈ 2 Mbps ≈ 0.9 GB per session-hour
Cloudflare TURN: $0.05/GB → $0.045 per relayed session-hour
1 TB free tier ≈ 1,100 relayed session-hours/month
```

Example: 1,000 sessions/day × 5 min = ~83 session-hours/day. Even if 30% are relayed, that is ~25 h/day ≈ 22 GB/day ≈ 675 GB/month — inside the free tier. Relay cost only becomes visible in the tens of thousands of sessions per day.

Self-hosted `coturn` is free but then the bytes hit your 1 Gbit port and your provider's fair-use policy; for a small product, use Cloudflare TURN and keep the host for Android.

### 2.3 Storage

| What | Cost |
| --- | --- |
| APKs in R2 | 10 GB free, then $0.015/GB-month. 1,000 × 40 MB APKs ≈ 40 GB ≈ $0.45/month |
| Icons/thumbnails | Negligible |
| Session recordings (optional) | 5–10× APK volume; add lifecycle deletion or skip recordings until needed |

### 2.4 Scanning and abuse tooling

ClamAV + YARA + static permission checks are free and run on the worker. VirusTotal's free API is adequate for beta; its premium tiers are enterprise-priced and unnecessary until you have real abuse volume. Budget **$0** here initially.

### 2.5 Product SaaS (all optional)

| Need | Free option | Paid option |
| --- | --- | --- |
| Auth | Auth.js (self-hosted) | Clerk ~$25/mo, Auth0 |
| Email | Resend free tier | Postmark ~$15/mo |
| Error tracking | Sentry free tier | ~$26/mo |
| Metrics/logs | Grafana Cloud free | ~$29/mo |
| Payments | — | Stripe 2.9% + $0.30 per charge, only when you charge users |

### 2.6 Domain and legal

| Item | Cost |
| --- | --- |
| Domain | $10–15/year |
| TLS | $0 |
| US DMCA designated agent registration | $6 per 3-year term ([Copyright Office fee schedule](https://copyright.gov/about/fees.html)) |
| Terms of Service / privacy policy | $0 with a generator; $500–2,000 for a lawyer review |
| Company entity (optional, depends on jurisdiction) | $50–500 one-time |

Legal review is the one place where paying early is genuinely cheaper than not: a public APK host with no takedown process is a liability, not a business.

## 3. Three realistic budgets

| Line item | A. Local dev | B. Cheapest public beta | C. Serious beta |
| --- | --- | --- | --- |
| Linux host | $0 (your hardware) or emulator on macOS | $66 | $132–200 (2–3 hosts) |
| Domain | $0 | ~$1 | ~$1 |
| Object storage (R2) | $0 | $0 (free tier) | $0–5 |
| TURN | $0 | $0 (free tier) | $0–20 |
| Monitoring/email/DB | $0 | $0 (free tiers) | $0–50 |
| Legal | $0 | $6 (DMCA) | $6–2,000 (review) |
| **Monthly total** | **$0** | **≈ $67** | **≈ $140–280** |
| Capacity | 1 emulator | ~25–40 concurrent redroid sessions | 2–3× that + failover |

Profile A is not a toy: on macOS you can run the Android Emulator with HVF, run Google's gateway locally, and build the entire browser experience — upload, parse, install, stream, input — without spending anything. What you cannot test locally on macOS is redroid and true Linux production behaviour.

## 4. Cash flow by phase

| Phase | Weeks | What you need | Spend |
| --- | --- | --- | --- |
| 0 — upload + inspector | 1 | Free tiers only | $0–15 (domain) |
| 1 — single-host stream | 2–4 | One Linux host (or your PC) + free TURN/storage | $0–66/mo |
| 2 — orchestration | 5–8 | Same host, brief second host for failover tests | $66–132/mo |
| 3 — hardening | 9–12 | 2–3 hosts, optional GPU only if games are in scope | $132–330/mo |
| Public beta | after | Scale with concurrency, not with time | see [04 §8](./04-security-and-operations.md#8-cost-model) |

Cumulative cash to a working public beta: roughly **$300–1,000** in hosting across three months, plus domain and legal. That is the entire unavoidable bill.

## 5. Build vs. buy, in cash

| Path | Monthly cash | What you trade |
| --- | --- | --- |
| Managed embed (Appetize Starter) | $59–89 | Your time (≈1 day), plus their device list, images, data residency and $0.06/min beyond 500 min |
| Self-hosted beta (profile B) | ~$67 | 3–5 weeks of your engineering time; full control |
| Self-hosted at 1,000 sessions/day | ~$67–150 | Same host; cost barely moves because sessions are short |

Interestingly, cash is nearly identical at the low end. The real difference is **engineering time**: managed costs you a day, self-hosted costs weeks. Pay for managed while validating demand; pay for the host once you know you need control.

## 6. What **not** to pay for

- **GPU hosts up front.** Software rendering is fine for UI apps; only 3D games need GPUs. Prove it with spike S3 first.
- **Enterprise APK scanning.** ClamAV + YARA + VirusTotal free covers beta.
- **Managed Postgres/Redis in week one.** Free tiers or a container on the same host.
- **A CDN for WebRTC.** Media should go direct/TURN; wrapping it in a CDN adds cost and latency.
- **Cloud VMs with expensive egress.** AWS/GCP egress is ~$0.05–0.12/GB; a dedicated box with unmetered traffic is usually cheaper for media-heavy workloads.
- **Paid emulator SaaS during development.** The Android Emulator is free.

## 7. Cost-control levers (worth building early)

1. **Hard session TTL** enforced server-side (e.g. 5 min free, 30 min paid) — the single biggest cost lever.
2. **Idle teardown** after 30–60 s; never leave warm instances running overnight in dev.
3. **Warm pool autoscaling from measured arrival rate**, not peak concurrency.
4. **Storage lifecycle**: delete unclaimed uploads after 7–30 days; delete recordings after 7 days.
5. **Egress allowlist** — also prevents an uploaded app from turning your host into a proxy and burning bandwidth.
6. **Per-user minute quotas**; refuse sessions rather than silently overspending.
7. **Kill switch** that drains all hosts when the bill or abuse rate spikes.

## 8. The cost that is not on any invoice

The dominant cost is engineering time. From [03](./03-implementation-plan.md#6-milestones-and-estimates): 8–12 weeks for one senior engineer to reach a hardened product. At a fully loaded rate of $8–15k/month, that is **$16k–45k of effort** — versus $300–1,000 of cash. If you are doing it yourself, the cash answer is genuinely "about $70/month"; the real answer is "70 dollars and three months".

## 9. Pre-spend checklist

- [ ] Spike S1 (compatibility) passed on 20 real APKs — otherwise you may not need infrastructure at all.
- [ ] One host is enough for the first 1,000 sessions/day; do not buy a fleet.
- [ ] TURN free tier covers beta; do not pre-pay a relay vendor.
- [ ] GPU decision deferred until S3 shows software rendering is the bottleneck.
- [ ] Domain + DMCA + basic ToS in place before the first public upload.
- [ ] Hard TTL and quotas implemented before inviting users.

