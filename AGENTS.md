# AGENTS.md — working agreement for this repository

## What this project is

APK Player: a local-first web app that accepts an `.apk` upload, installs it into a real Android instance on this machine, and streams the interactive screen to Chrome/Brave. Design docs live in `docs/` (start with `docs/README.md`).

**This Mac is the target host.** It is Apple Silicon (`arm64`) running macOS. That constrains the runtime:

- The **Android Emulator** works here via Hypervisor.framework (HVF) and is the only supported runtime for now.
- **redroid cannot run on macOS** (needs the Linux `binder_linux` module). Do not add it to local scripts; keep the runtime interface swappable so it can be added for a Linux server later.
- Use **arm64-v8a** system images so ARM-only APKs run without a native bridge.

## Non-negotiable workflow

1. **Commit after every meaningful update.** One logical change per commit — do not batch unrelated work.
2. **Use Conventional Commits.** Subject in imperative mood, ≤ 72 characters, with a body when the *why* is not obvious.
   - `feat(web): add APK upload and metadata page`
   - `fix(parser): handle APKs without a launchable activity`
   - `chore(sdk): add local emulator bootstrap script`
   - `docs: record macOS runtime constraints`
3. **Push after every commit**: `git push origin main`. If push fails (auth, network, hooks), report it explicitly in the reply — never claim it was pushed, and never force-push.
4. **Never commit** `node_modules/`, `.next/`, `data/` (uploads and DB), `.android-sdk/`, `*.apk`/`*.aab` fixtures above ~1 MB, `.env*` secrets, or emulator images. Keep `.gitignore` current.
5. **Before committing code**, run `npm run lint` and `npm run build` (or explain why a check was skipped).
6. **Keep docs true.** If behaviour, setup or architecture changes, update `docs/` in the same commit or the next one.

## Local environment

| Thing | Value |
| --- | --- |
| OS / CPU | macOS, arm64 |
| Node | v23 (shell), npm 11 |
| Repo | `github.com:furqon/apk-player` (SSH), branch `main` |
| Android SDK | `./.android-sdk` (repo-local, gitignored), `ANDROID_HOME` exported in `scripts/env.sh` |
| AVD | `apkplayer_api34`, arm64-v8a, API 34 |
| Emulator gRPC | `8554` |
| adb | `5555` loopback only |
| Web app | `http://localhost:3000` |

Useful commands:

```bash
npm run dev            # web app (Turbopack)
npm run lint           # ESLint
npm run build          # production build check
npm run test:parse     # parse a sample APK (data/tmp/fdroid.apk)
npm run test:upload    # exercise the upload route in-process
./scripts/emulator-start.sh   # boot headless emulator + verify adb
adb devices
```

## Repository layout

```
app/                  Next.js App Router pages and API routes
lib/                  server-side helpers (db, apk parsing, storage)
prisma/               SQLite schema for local development
scripts/              emulator / SDK bootstrap and smoke tests
data/                 runtime uploads + SQLite DB (gitignored)
docs/                 design and feasibility docs
```

## Implementation order

Follow `docs/03-implementation-plan.md`, adapted to macOS:

1. **Phase 0** — upload, parse (package, version, ABIs, permissions, icon), APK detail page.
2. **Phase 1** — boot emulator headless, `adb install` + `am start` from the app, stream to the browser, forward touch/keyboard.
3. **Phase 2** — session lifecycle, idle teardown, error codes, quotas.
4. **Phase 3** — hardening for anything public.

Keep the streaming runtime behind a small interface (`install`, `launch`, `stop`, `status`) so the emulator can be swapped for redroid/Cuttlefish on Linux later.

## Code conventions

- TypeScript strict; prefer server components unless interactivity is needed.
- Validate every API input with `zod`; return typed error codes (e.g. `ABI_MISMATCH`, `MIN_SDK_TOO_HIGH`) rather than raw adb stderr.
- Keep Android-specific logic under `lib/apk/` and `lib/android/`; pages stay thin.
- No secrets in code. Local `.env.local` only, with a checked-in `.env.example` when variables are added.
- Small, readable modules; no dead code or speculative abstractions.

## Definition of done for an increment

- [ ] Feature works locally via `npm run dev`.
- [ ] `npm run lint` and `npm run build` pass (or the reply explains why not).
- [ ] Docs updated when setup or behaviour changed.
- [ ] Committed with a conventional message and pushed to `origin main`.

