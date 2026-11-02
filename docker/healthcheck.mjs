// Readiness is an application contract; Docker also bounds the whole probe.
try {
  const response = await fetch(`http://127.0.0.1:${process.env.PORT ?? 3000}/ready`, {
    signal: AbortSignal.timeout(4000),
  });
  process.exit(response.ok ? 0 : 1);
} catch {
  process.exit(1);
}
