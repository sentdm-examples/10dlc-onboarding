'use client';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="band pad stack">
      <h1>Something went wrong</h1>
      <p>The page could not be shown. The details are in the server log.</p>
      <div className="actions">
        <button type="button" className="btn" onClick={reset}>
          Try again
        </button>
      </div>
    </div>
  );
}
