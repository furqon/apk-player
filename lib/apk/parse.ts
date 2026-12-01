import AdmZip from "adm-zip";
import ApkParser, { type ApkManifest } from "app-info-parser";
import { mkdir, writeFile } from "node:fs/promises";
import { ICONS_DIR, iconPath } from "../storage";

export class InvalidApkError extends Error {}

export interface ParsedApk {
  packageName: string;
  versionName: string | null;
  versionCode: number | null;
  label: string;
  minSdk: number | null;
  targetSdk: number | null;
  abis: string[];
  permissions: string[];
  launchableActivity: string | null;
  hasIcon: boolean;
}

function firstNonEmpty(values: string[] | undefined): string | null {
  for (const value of values ?? []) {
    const trimmed = value.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return null;
}

function findLaunchableActivity(
  activities: NonNullable<NonNullable<ApkManifest["application"]>["activities"]>,
): string | null {
  const main = activities.filter((activity) =>
    (activity.intentFilters ?? []).some((filter) =>
      (filter.actions ?? []).some((action) => action.name === "android.intent.action.MAIN"),
    ),
  );
  const launcher = main.find((activity) =>
    (activity.intentFilters ?? []).some((filter) =>
      (filter.categories ?? []).some(
        (category) => category.name === "android.intent.category.LAUNCHER",
      ),
    ),
  );
  const leanback = main.find((activity) =>
    (activity.intentFilters ?? []).some((filter) =>
      (filter.categories ?? []).some(
        (category) => category.name === "android.intent.category.LEANBACK_LAUNCHER",
      ),
    ),
  );
  return launcher?.name ?? leanback?.name ?? null;
}

export async function parseApkFile(
  filePath: string,
  sha256: string,
): Promise<ParsedApk> {
  let zip: AdmZip;
  try {
    zip = new AdmZip(filePath);
    zip.getEntries();
  } catch {
    throw new InvalidApkError("The file is not a readable ZIP/APK archive.");
  }

  const manifest = await new ApkParser(filePath).parse().catch(() => {
    throw new InvalidApkError("Could not parse AndroidManifest.xml.");
  });

  const packageName = manifest.package?.trim() ?? "";
  if (packageName.length === 0) {
    throw new InvalidApkError("The APK does not declare a package name.");
  }

  const entries = zip.getEntries();
  const abis = new Set<string>();
  for (const entry of entries) {
    const match = /^lib\/([^/]+)\//.exec(entry.entryName);
    if (match) abis.add(match[1]);
  }

  let bestIcon: { name: string; size: number } | null = null;
  const iconCandidates = new Set(
    (manifest.application?.icon ?? []).filter((name) => name.toLowerCase().endsWith(".png")),
  );
  if (iconCandidates.size === 0) {
    for (const entry of entries) {
      if (/^res\/mipmap[^/]*\/.*\.png$/i.test(entry.entryName)) iconCandidates.add(entry.entryName);
    }
  }
  for (const name of iconCandidates) {
    const entry = zip.getEntry(name);
    if (!entry) continue;
    if (!bestIcon || entry.header.size > bestIcon.size) {
      bestIcon = { name, size: entry.header.size };
    }
  }

  let hasIcon = false;
  if (bestIcon) {
    const data = zip.readFile(bestIcon.name);
    if (data && data.length > 0) {
      await mkdir(ICONS_DIR, { recursive: true });
      await writeFile(iconPath(sha256), data);
      hasIcon = true;
    }
  }

  const permissions = Array.from(
    new Set((manifest.usesPermissions ?? []).map((p) => p.name?.trim()).filter(Boolean)),
  ).sort() as string[];

  return {
    packageName,
    versionName: manifest.versionName?.trim() || null,
    versionCode: typeof manifest.versionCode === "number" ? manifest.versionCode : null,
    label: firstNonEmpty(manifest.application?.label) ?? packageName,
    minSdk: manifest.usesSdk?.minSdkVersion ?? null,
    targetSdk: manifest.usesSdk?.targetSdkVersion ?? null,
    abis: Array.from(abis).sort(),
    permissions,
    launchableActivity: findLaunchableActivity(manifest.application?.activities ?? []),
    hasIcon,
  };
}
