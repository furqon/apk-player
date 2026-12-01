"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

const MAX_MB = 300;

type Phase = "idle" | "uploading" | "analyzing" | "error";

export function Uploader() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  function upload(file: File) {
    setError(null);
    if (!file.name.toLowerCase().endsWith(".apk")) {
      setPhase("error");
      setError("Only .apk files are supported.");
      return;
    }
    if (file.size > MAX_MB * 1024 * 1024) {
      setPhase("error");
      setError(`This file is larger than ${MAX_MB} MB.`);
      return;
    }

    setPhase("uploading");
    setProgress(0);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/apks");
    xhr.setRequestHeader("content-type", "application/vnd.android.package-archive");
    xhr.setRequestHeader("x-filename", encodeURIComponent(file.name));

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        const percent = Math.round((event.loaded / event.total) * 100);
        setProgress(percent);
        if (percent >= 100) setPhase("analyzing");
      }
    };

    xhr.onload = () => {
      let message = "Upload failed.";
      try {
        const body = JSON.parse(xhr.responseText || "{}");
        if (body?.error?.message) message = body.error.message;
      } catch {
        // keep the generic message
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        setPhase("idle");
        setProgress(0);
        if (inputRef.current) inputRef.current.value = "";
        router.refresh();
      } else {
        setPhase("error");
        setError(message);
      }
    };

    xhr.onerror = () => {
      setPhase("error");
      setError("Network error while uploading.");
    };

    xhr.send(file);
  }

  const busy = phase === "uploading" || phase === "analyzing";

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files?.[0];
        if (file) upload(file);
      }}
      className={`rounded-2xl border border-dashed p-6 transition-colors ${
        dragging ? "border-accent bg-accent/5" : "border-border bg-surface"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium">Drop an APK here</p>
          <p className="mt-1 text-xs text-muted">
            Installed on this Mac&apos;s emulator. Up to {MAX_MB} MB.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-black transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busy ? "Working…" : "Choose APK"}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".apk,application/vnd.android.package-archive"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) upload(file);
            }}
          />
        </div>
      </div>

      {busy && (
        <div className="mt-5">
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-accent transition-[width]"
              style={{ width: phase === "analyzing" ? "100%" : `${progress}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-muted">
            {phase === "analyzing" ? "Reading manifest and resources…" : `Uploading ${progress}%`}
          </p>
        </div>
      )}

      {phase === "error" && error && (
        <p className="mt-4 text-sm text-danger">{error}</p>
      )}
    </div>
  );
}
