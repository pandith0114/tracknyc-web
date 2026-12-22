import { useMemo } from 'react';
import type { FeatureCollection } from 'geojson';
import { Panel } from '../shared/Panel';
import { delayClass, minutesUntil } from '../shared/format';
import type { RouteView, TrainState } from '../shared/types';
import type { TrackIndex } from './cars';
import { buildLineMap, trainsByStop } from './lineMap';
import { routeKey } from './layers';

interface Props {
  route: RouteView;
  routes: Map<string, RouteView>;
  stations: FeatureCollection;
  tracks: TrackIndex;
  trains: Map<string, TrainState>;
  nowMs: number;
  onSelectTrain: (id: string) => void;
  onSelectStation: (id: string) => void;
  onClose: () => void;
}

const ARROW = { up: '▲', down: '▼' } as const;

/** Map of one line: its stops in order, with every running train at the stop it is due at. */
export function LinePanel({ route, routes, stations, tracks, trains, nowMs, onSelectTrain, onSelectStation, onClose }: Props) {
  const key = routeKey(route.system, route.id);
  const sections = useMemo(
    () => buildLineMap(tracks.byRoute.get(key) ?? [], stations, route.system, route.id),
    [tracks, stations, key, route.system, route.id],
  );
  const running = [...trains.values()].filter((t) => routeKey(t.system, t.routeId) === key);
  const byStop = trainsByStop(sections, running);
  const late = running.filter((t) => ['late', 'very-late'].includes(delayClass(t.delaySec))).length;
  const main = sections[0]?.stops ?? [];

  return (
    <Panel
      className="line-panel"
      testId="line-panel"
      style={{ '--line': route.color } as React.CSSProperties}
      onClose={onClose}
    >
      <h2>
        <span className="bullet" style={{ background: route.color, color: route.textColor }}>
          {route.shortName}
        </span>
        {main.length > 1 && `${main[0].name} – ${main[main.length - 1].name}`}
      </h2>
      <p className="muted small">
        {running.length} {running.length === 1 ? 'train' : 'trains'} running{late > 0 && ` · ${late} late`}
      </p>
      {sections.map((section, i) => (
        <section key={section.stops[0].id}>
          {i > 0 && <h3>{section.from ? `Branch from ${section.from}` : 'Also stops at'}</h3>}
          <ol className="line-map">
            {section.stops.map((s) => (
              <li key={s.id}>
                <button className="line-stop" onClick={() => onSelectStation(s.id)} title="Show departures">
                  {s.name}
                </button>
                <span className="transfers">
                  {s.transfers.map((r) => {
                    const other = routes.get(routeKey(route.system, r));
                    return other && <i key={r} style={{ background: other.color }} title={other.shortName} />;
                  })}
                </span>
                <span className="line-trains">
                  {byStop.get(s.id)?.map(({ train, heading }) => (
                    <button
                      key={train.id}
                      style={{ background: route.color, color: route.textColor }}
                      onClick={() => onSelectTrain(train.id)}
                      title={`To ${train.headsign ?? '—'}: follow this train`}
                    >
                      {heading ? `${ARROW[heading]} ` : ''}
                      {train.status === 'IN_TRANSIT' ? minutesUntil(train.nextArrival, nowMs) : 'here'}
                    </button>
                  ))}
                </span>
              </li>
            ))}
          </ol>
        </section>
      ))}
      <p className="muted small">
        Trains are shown at their next stop; arrows show which way they are heading in this list. Some stops are only
        served at certain times.
      </p>
    </Panel>
  );
}
