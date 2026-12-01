/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { prisma } from "@/lib/db";
import { formatBytes, formatDate } from "@/lib/format";
import { Uploader } from "./uploader";

export const dynamic = "force-dynamic";

export default async function Home() {
  const apks = await prisma.apk.findMany({
    orderBy: { createdAt: "desc" },
  });

  return (
    <main className="mx-auto max-w-5xl px-6 py-14">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-widest text-muted">
            Local Android runtime
          </p>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight">APK Player</h1>
          <p className="mt-2 max-w-xl text-sm text-muted">
            Upload an Android package and inspect it here. Playback runs on the emulator on this
            Mac — the player is the next milestone.
          </p>
        </div>
        <span className="rounded-full border border-border px-3 py-1 font-mono text-xs text-muted">
          localhost only
        </span>
      </header>

      <section className="mt-10">
        <Uploader />
      </section>

      <section className="mt-12">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium uppercase tracking-wider text-muted">
            Library
          </h2>
          <span className="text-xs text-muted">
            {apks.length} {apks.length === 1 ? "package" : "packages"}
          </span>
        </div>

        {apks.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-border bg-surface p-10 text-center">
            <p className="text-sm text-muted">No APKs yet. Drop one above to get started.</p>
          </div>
        ) : (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {apks.map((apk) => {
              const label = apk.label ?? apk.packageName;
              return (
                <li key={apk.id}>
                  <Link
                    href={`/apks/${apk.id}`}
                    className="flex items-center gap-4 rounded-2xl border border-border bg-surface p-4 transition-colors hover:border-accent/60"
                  >
                    {apk.iconPath ? (
                      <img
                        src={`/api/apks/${apk.id}/icon`}
                        alt=""
                        width={48}
                        height={48}
                        className="h-12 w-12 rounded-xl border border-border bg-surface-2 object-cover"
                      />
                    ) : (
                      <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-surface-2 text-lg font-semibold text-muted">
                        {label.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{label}</p>
                      <p className="truncate font-mono text-xs text-muted">{apk.packageName}</p>
                      <p className="mt-1 text-xs text-muted">
                        {apk.versionName ? `v${apk.versionName}` : "version unknown"} · {" "}
                        {formatBytes(apk.sizeBytes)} · {formatDate(apk.createdAt)}
                      </p>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}
