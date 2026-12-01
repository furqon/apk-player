import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-xl px-6 py-24 text-center">
      <p className="font-mono text-xs uppercase tracking-widest text-muted">404</p>
      <h1 className="mt-3 text-2xl font-semibold">APK not found</h1>
      <Link href="/" className="mt-6 inline-block text-sm text-accent">
        Back to library
      </Link>
    </main>
  );
}
