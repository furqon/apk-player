import { parseApkFile } from "../lib/apk/parse.ts";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const file = "data/tmp/fdroid.apk";
const bytes = await readFile(file);
const sha = createHash("sha256").update(bytes).digest("hex");
const parsed = await parseApkFile(file, sha);
console.log(JSON.stringify(parsed, null, 2));
