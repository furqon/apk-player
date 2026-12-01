import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rename, rm } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import { NextResponse } from "next/server";
import { InvalidApkError, parseApkFile } from "@/lib/apk/parse";
import { prisma } from "@/lib/db";
import { apkPath, ensureStorage, UPLOADS_DIR } from "@/lib/storage";

export const runtime = "nodejs";

const MAX_APK_BYTES = Number(process.env.MAX_APK_MB ?? 300) * 1024 * 1024;

class SizeLimitError extends Error {}

function fail(code: string, message: string, status: number) {
  return NextResponse.json({ error: { code, message } }, { status });
}

export async function GET() {
  const apks = await prisma.apk.findMany({ orderBy: { createdAt: "desc" } });
  return NextResponse.json({ apks });
}

export async function POST(request: Request) {
  await ensureStorage();

  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_APK_BYTES) {
    return fail(
      "TOO_LARGE",
      `APKs are limited to ${Math.round(MAX_APK_BYTES / 1024 / 1024)} MB.`,
      413,
    );
  }

  const rawName = request.headers.get("x-filename") ?? "";
  let filename = "upload.apk";
  try {
    filename = decodeURIComponent(rawName);
  } catch {
    filename = rawName;
  }
  if (!filename.toLowerCase().endsWith(".apk")) {
    return fail("NOT_APK", "Choose a file with the .apk extension.", 400);
  }
  if (!request.body) {
    return fail("NO_FILE", "The request did not include an APK body.", 400);
  }

  // app-info-parser picks its parser by extension, so keep .apk on the temp file.
  const tempPath = path.join(UPLOADS_DIR, `.upload-${randomUUID()}.apk`);
  const hash = createHash("sha256");
  let bytes = 0;

  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > MAX_APK_BYTES) {
        callback(new SizeLimitError());
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });

  try {
    const source = Readable.fromWeb(
      request.body as unknown as WebReadableStream<Uint8Array>,
    );
    await pipeline(source, meter, createWriteStream(tempPath));
  } catch (error) {
    await rm(tempPath, { force: true });
    if (error instanceof SizeLimitError) {
      return fail(
        "TOO_LARGE",
        `APKs are limited to ${Math.round(MAX_APK_BYTES / 1024 / 1024)} MB.`,
        413,
      );
    }
    return fail("UPLOAD_FAILED", "Could not store the uploaded file.", 500);
  }

  const sha256 = hash.digest("hex");
  const existing = await prisma.apk.findUnique({ where: { sha256 } });
  if (existing) {
    await rm(tempPath, { force: true });
    return NextResponse.json({ apk: existing, duplicate: true });
  }

  let parsed;
  try {
    parsed = await parseApkFile(tempPath, sha256);
  } catch (error) {
    await rm(tempPath, { force: true });
    if (error instanceof InvalidApkError) {
      return fail("INVALID_APK", error.message, 422);
    }
    return fail("PARSE_FAILED", "Could not read this APK.", 422);
  }

  await rename(tempPath, apkPath(sha256));

  const apk = await prisma.apk.create({
    data: {
      sha256,
      packageName: parsed.packageName,
      versionName: parsed.versionName,
      versionCode: parsed.versionCode,
      label: parsed.label,
      minSdk: parsed.minSdk,
      targetSdk: parsed.targetSdk,
      abis: JSON.stringify(parsed.abis),
      permissions: JSON.stringify(parsed.permissions),
      launchableActivity: parsed.launchableActivity,
      iconPath: parsed.hasIcon ? `${sha256}.png` : null,
      sizeBytes: bytes,
    },
  });

  return NextResponse.json({ apk }, { status: 201 });
}
