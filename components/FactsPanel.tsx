import type { Fact, LiveFacts } from '@/src/facts';

// "What this costs and how long it takes". It shows only what the Sent docs say, each line with its page, and what the compliance catalog lists for the sender type.
export function FactsPanel({ time, cost, live, heading = 'What this costs and how long it takes' }: { time: readonly Fact[]; cost: readonly Fact[]; live?: LiveFacts; heading?: string }) {
  const liveLines = live ? [live.eta, ...live.fees, ...live.terms].filter((line): line is string => Boolean(line)) : [];
  return (
    <section className="card facts-panel" aria-labelledby="facts-heading" data-testid="facts-panel">
      <h2 id="facts-heading">{heading}</h2>
      <div className="two-up">
        <div>
          <h3>How long</h3>
          <ul className="plain">
            {time.map((fact) => (
              <li key={fact.text}>
                {fact.text} <a href={fact.url}>{fact.source}</a>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3>What it costs</h3>
          <ul className="plain">
            {cost.map((fact) => (
              <li key={fact.text}>
                {fact.text} <a href={fact.url}>{fact.source}</a>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <h3>What the compliance catalog lists</h3>
      {liveLines.length > 0 ? (
        <ul className="plain">
          {liveLines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        <p className="muted">The catalog lists no time to go live and no per number fee for this sender type, and registration fees are not in the catalog.</p>
      )}
    </section>
  );
}
