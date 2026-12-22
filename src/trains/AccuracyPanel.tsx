import { seconds, trustworthy } from '../shared/accuracy';
import { routeKey } from './layers';
import type { AccuracyResponse, RouteView } from '../shared/types';

/** Per-line table of how far arrival predictions were off, worst lines first. */
export function AccuracyPanel({ data, routes }: { data: AccuracyResponse | null; routes: Map<string, RouteView> }) {
  const rows = (data?.rows ?? [])
    .map((r) => ({ ...r, two: r.horizons.find((x) => x.minutes === 2 && trustworthy(x, data!.since, Date.now())) }))
    .filter((r) => r.two)
    .sort((a, b) => Number(!!a.routeId) - Number(!!b.routeId) || b.two!.medianAbsSec - a.two!.medianAbsSec);
  return (
    <details className="accuracy" data-testid="accuracy">
      <summary>Prediction accuracy</summary>
      {rows.length === 0 ? (
        <p className="muted small">Collecting data. First results appear a few minutes after the server starts.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Line</th>
              <th title="Half of predictions were closer than this">Typical</th>
              <th title="9 in 10 predictions were closer than this">9 in 10</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const route = !r.routeId ? undefined : routes.get(routeKey(r.system, r.routeId));
              return (
                <tr key={`${r.system}:${r.routeId ?? ''}`} title={`${r.two!.samples} predictions scored`}>
                  <td>
                    {!r.routeId ? `All ${r.system === 'lirr' ? 'LIRR' : 'subway'}` : route?.shortName ?? r.routeId}
                  </td>
                  <td>±{seconds(r.two!.medianAbsSec)}</td>
                  <td>±{seconds(r.two!.p90AbsSec)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="muted small">
        2 minutes ahead, compared with the feed's own last prediction as the train reached the stop. No independent
        measurement exists underground.
      </p>
    </details>
  );
}
