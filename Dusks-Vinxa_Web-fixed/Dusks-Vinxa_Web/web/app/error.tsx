'use client';

export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <main>
      <h1>Something went wrong</h1>
      <p className="muted">The page failed to render.</p>
      <button onClick={reset}>Try again</button>
    </main>
  );
}
