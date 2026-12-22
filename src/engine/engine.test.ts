import { describe, expect, it } from 'vitest';
import { Network, type NetworkData } from './network';
import { computeTrains, matcherFor } from './position';
import { serviceTime } from './time';
import type { Feed } from './decode';

const data: NetworkData = {
  system: 'subway',
  zone: 'America/New_York',
  stops: [['A', 'First', 40.7, -74, 0, ''], ['B', 'Second', 40.71, -74, 0, '']],
  routes: [['1', '1', 'Line one', 'EE352E', 'FFFFFF']],
  shapes: {},
  calendar: [['wk', '1111111', '20260101', '20271231']],
  calendarDates: [],
  patterns: [[['A', 'B'], [0, 120], [0, 120]]],
  trips: [['X_000600_1..N03R', '1', 'wk', 'Second', 0, '', 0, 360]],
};

describe('engine', () => {
  const net = new Network(data);
  const now = Date.parse('2026-12-22T15:00:00Z');
  const feed: Feed = {
    timestamp: now,
    vehicles: [],
    tripUpdates: [{
      tripId: '000600_1..N', canceled: false,
      stopTimeUpdates: [
        { stopId: 'A', departure: now - 60_000, skipped: false },
        { stopId: 'B', arrival: now + 60_000, skipped: false },
      ],
    }],
  };

  it('places a train halfway between two stops', () => {
    const [train] = computeTrains(net, matcherFor(net, true), 'f', feed, now);
    expect(train.progress).toBe(0.5);
    expect(train.lat).toBeCloseTo(40.705, 4);
    expect(train.headsign).toBe('Second');
  });

  it('matches a realtime trip id to the timetable', () => {
    const match = matcherFor(net, true);
    expect(match(feed.tripUpdates[0], '20261222')?.id).toBe('X_000600_1..N03R');
  });

  it('counts GTFS times from noon minus 12 h across daylight saving', () => {
    expect(new Date(serviceTime('20261222', 'America/New_York', 0)).toISOString()).toBe('2026-12-22T05:00:00.000Z');
    expect(new Date(serviceTime('20261101', 'America/New_York', 12 * 3600)).toISOString()).toBe('2026-11-01T17:00:00.000Z');
  });
});
