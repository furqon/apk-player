import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { ICONS_DIR } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const apk = await prisma.apk.findUnique({ where: { id } });
  if (!apk?.iconPath) {
    return new NextResponse("Not found", { status: 404 });
  }

  try {
    const data = await readFile(path.join(ICONS_DIR, apk.iconPath));
    return new NextResponse(new Uint8Array(data), {
      headers: {
        "content-type": "image/png",
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
}
