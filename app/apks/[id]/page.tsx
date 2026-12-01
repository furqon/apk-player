/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { notFound } from "next/navigation";
import { isDangerousPermission } from "@/lib/apk/permissions";
import { prisma } from "@/lib/db";
import { formatBytes, formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

function parseStringList(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="border-t border-border px-4 py-3 first:border-t-0">
      <dt className="text-xs uppercase tracking-wider text-muted">{label}</dt>
      <dd className="mt-1 text-sm">{value}</dd>
    </div>
  );
}

export default async function ApkPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const apk = await prisma.apk.findUnique({ where: { id } });
  if (!apk) notFound();

  const abis = parseStringList(apk.abis);
  const permissions = parseStringList(apk.permissions);
  const dangerous = permissions.filter(isDangerousPermission);
  const label = apk.label ?? apk.packageName;

  return (
    <main className="mx-auto max-w-4xl px-6 py-12">
      <Link
        href="/"
        className="font-mono text-xs text-muted transition-colors hover:text-foreground"
      >
        ← Library
      </Link>

      <header className="mt-6 flex flex-wrap items-start gap-5">
        {apk.iconPath ? (
          <img
            src={`/api/apks/${apk.id}/icon`}
            alt=""
            width={72}
            height={72}
            className="h-18 w-18 rounded-2xl border border-border bg-surface-2 object-cover"
          />
        ) : (
          <div className="flex h-18 w-18 items-center justify-center rounded-2xl border border-border bg-surface-2 text-2xl font-semibold text-muted">
            {label.slice(0, 1).toUpperCase()}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl font-semibold tracking-tight">{label}</h1>
          <p className="mt-1 font-mono text-sm text-muted">{apk.packageName}</p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            <span className="rounded-full border border-border px-2.5 py-1 text-muted">
              APK
            </span>
            <span className="rounded-full border border-border px-2.5 py-1 text-muted">
              {formatBytes(apk.sizeBytes)}
            </span>
            <span className="rounded-full border border-border px-2.5 py-1 text-muted">
              {formatDate(apk.createdAt)}
            </span>
          </div>
        </div>
      </header>

      <div className="mt-8 grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <section className="overflow-hidden rounded-2xl border border-border bg-surface">
          <h2 className="px-4 py-3 text-xs uppercase tracking-wider text-muted">Metadata</h2>
          <dl>
            <Row
              label="Version"
              value={
                apk.versionName
                  ? `${apk.versionName} (${apk.versionCode ?? "code unknown"})`
                  : (apk.versionCode ?? "unknown")
              }
            />
            <Row label="SDK range" value={`min ${apk.minSdk ?? "?"} → target ${apk.targetSdk ?? "?"}`} />
            <Row
              label="Launchable activity"
              value={
                apk.launchableActivity ? (
                  <span className="font-mono text-xs">{apk.launchableActivity}</span>
                ) : (
                  <span className="text-danger">No launcher activity found</span>
                )
              }
            />
            <Row
              label="Native ABIs"
              value={
                abis.length > 0 ? (
                  <span className="flex flex-wrap gap-1.5">
                    {abis.map((abi) => (
                      <span
                        key={abi}
                        className="rounded-md bg-surface-2 px-2 py-0.5 font-mono text-xs text-muted"
                      >
                        {abi}
                      </span>
                    ))}
                  </span>
                ) : (
                  <span className="text-muted">No native libraries</span>
                )
              }
            />
            <Row
              label="SHA-256"
              value={<span className="break-all font-mono text-xs text-muted">{apk.sha256}</span>}
            />
          </dl>
        </section>

        <section className="rounded-2xl border border-border bg-surface p-5">
          <h2 className="text-xs uppercase tracking-wider text-muted">Runtime</h2>
          <p className="mt-3 text-sm text-muted">
            The emulator adapter is the next milestone. This page will hand off to the
            streamed player once it lands.
          </p>
          <button
            type="button"
            disabled
            className="mt-4 w-full cursor-not-allowed rounded-lg border border-border bg-surface-2 px-4 py-2 text-sm text-muted"
          >
            Run in emulator
          </button>
          <p className="mt-2 text-center font-mono text-[11px] text-muted">
            runtime not connected
          </p>
        </section>
      </div>

      <section className="mt-4 rounded-2xl border border-border bg-surface">
        <div className="flex items-center justify-between px-4 py-3">
          <h2 className="text-xs uppercase tracking-wider text-muted">Permissions</h2>
          <span className="text-xs text-muted">
            {permissions.length} declared
            {dangerous.length > 0 ? ` · ${dangerous.length} dangerous` : ""}
          </span>
        </div>
        {permissions.length === 0 ? (
          <p className="border-t border-border px-4 py-4 text-sm text-muted">
            No permissions declared.
          </p>
        ) : (
          <ul className="grid gap-1 border-t border-border p-4 sm:grid-cols-2">
            {permissions.map((permission) => (
              <li
                key={permission}
                className={`flex items-center gap-2 rounded-md px-2 py-1 font-mono text-[11px] ${
                  isDangerousPermission(permission) ? "text-danger" : "text-muted"
                }`}
              >
                <span className="h-1 w-1 shrink-0 rounded-full bg-current" />
                {permission.replace("android.permission.", "")}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
