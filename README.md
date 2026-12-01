# APK Player

Upload an Android `.apk` and inspect it locally. The streaming runtime (Android Emulator +
browser player) is the next milestone; this repository currently implements the library and
inspector.

## Status

- ✅ Upload APKs with SHA-256 deduplication
- ✅ Parse package name, version, SDK range, ABIs, permissions, launcher activity and icon
- ✅ Library and per-APK detail pages
- ⬜ Boot the emulator, install/launch the APK, stream it to Chrome/Brave

Design docs live in [`docs/`](./docs/README.md). Working rules for agents live in
[`AGENTS.md`](./AGENTS.md).

## Requirements

- macOS on Apple Silicon
- Node.js 20+ (tested on 23)
- ~100 MB free for uploads plus the Android SDK once the runtime lands

## Run it

```bash
npm_config_cache=./.npm-cache npm install   # local cache; see AGENTS.md
npm run db:push                              # creates data/app.db
npm run dev                 # http://localhost:3000
```

Then drop an APK on the home page. Metadata and the icon appear after parsing.

### Checks

```bash
npm run lint
npm run build
npm run test:parse          # parses data/tmp/fdroid.apk if present
npm run test:upload         # exercises the upload route in-process
```

`test:parse` and `test:upload` expect a sample APK at `data/tmp/fdroid.apk`; any APK works:

```bash
mkdir -p data/tmp
curl -L -o data/tmp/fdroid.apk https://f-droid.org/F-Droid.apk
```

## Android runtime (next milestone)

The upload/inspector path works without Android tooling. To prepare the emulator that the player
will drive:

```bash
./scripts/sdk-setup.sh      # repo-local SDK, API 34 arm64 image, AVD (~2 GB download)
./scripts/emulator-start.sh # headless emulator, gRPC on 8554, adb on 5555
./scripts/emulator-stop.sh
```

Everything is installed under `.android-sdk/` and `.android/` (both gitignored); nothing is
written to `~/Library/Android`. The player/gateway is not wired up yet.

## Storage

- Uploaded APKs: `data/uploads/<sha256>.apk`
- Icons: `data/icons/<sha256>.png`
- SQLite database: `data/app.db`

`data/` is gitignored. Delete it to reset the library.
