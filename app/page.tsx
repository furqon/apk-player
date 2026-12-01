export default function Home() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <p className="font-mono text-xs uppercase tracking-widest text-muted">Local Android runtime</p>
      <h1 className="mt-3 text-4xl font-semibold tracking-tight">APK Player</h1>
      <p className="mt-3 max-w-xl text-muted">
        Upload an Android package and run it in a real emulator streamed to this browser.
      </p>
    </main>
  );
}
