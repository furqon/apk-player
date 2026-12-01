import { mkdir } from "node:fs/promises";
import path from "node:path";

export const DATA_DIR = path.join(process.cwd(), "data");
export const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
export const ICONS_DIR = path.join(DATA_DIR, "icons");

export async function ensureStorage() {
  await Promise.all([
    mkdir(UPLOADS_DIR, { recursive: true }),
    mkdir(ICONS_DIR, { recursive: true }),
  ]);
}

export function apkPath(sha256: string) {
  return path.join(UPLOADS_DIR, `${sha256}.apk`);
}

export function iconPath(sha256: string) {
  return path.join(ICONS_DIR, `${sha256}.png`);
}
