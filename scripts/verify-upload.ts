import { readFile } from "node:fs/promises";
import { POST } from "../app/api/apks/route";
import { prisma } from "../lib/db";

async function main() {
  const filePath = process.argv[2] ?? "data/tmp/fdroid.apk";
  const bytes = await readFile(filePath);

  const response = await POST(
    new Request("http://localhost/api/apks", {
      method: "POST",
      headers: {
        "content-type": "application/vnd.android.package-archive",
        "x-filename": encodeURIComponent(filePath.split("/").pop() ?? "test.apk"),
        "content-length": String(bytes.length),
      },
      body: new Uint8Array(bytes),
    }),
  );

  const payload = (await response.json()) as {
    duplicate?: boolean;
    apk?: {
      id: string;
      label: string;
      packageName: string;
      abis: string;
      permissions: string;
      launchableActivity: string | null;
      iconPath: string | null;
    };
    error?: unknown;
  };

  console.log("status", response.status);
  if (payload.apk) {
    console.log({
      duplicate: payload.duplicate ?? false,
      label: payload.apk.label,
      packageName: payload.apk.packageName,
      abis: JSON.parse(payload.apk.abis),
      permissions: JSON.parse(payload.apk.permissions).length,
      launchableActivity: payload.apk.launchableActivity,
      hasIcon: Boolean(payload.apk.iconPath),
    });
  } else {
    console.log(payload);
  }

  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
