/**
 * A small protobuf reader for the parts of GTFS-realtime used here, including the MTA's
 * extensions (field 1001 NYCT, 1005 railroad). Times are epoch milliseconds.
 */
export interface StopTimeUpdate {
  stopId: string;
  arrival?: number;
  departure?: number;
  arrivalDelaySec?: number;
  skipped: boolean;
  track?: string;
}
export interface TripUpdate {
  tripId: string;
  routeId?: string;
  startDate?: string;
  canceled: boolean;
  nyct?: { trainId?: string; assigned: boolean; direction?: string };
  timestamp?: number;
  stopTimeUpdates: StopTimeUpdate[];
}
export interface Vehicle {
  tripId: string;
  stopId?: string;
  stopped: boolean;
  position?: [number, number];
  bearing?: number;
}
export interface Feed { timestamp: number; tripUpdates: TripUpdate[]; vehicles: Vehicle[] }

type Value = number | Uint8Array;
type Message = Map<number, Value[]>;

function parse(buf: Uint8Array): Message {
  const out: Message = new Map();
  let pos = 0;
  const varint = (): number => {
    let value = 0n;
    let shift = 0n;
    for (;;) {
      if (pos >= buf.length) throw new Error('truncated varint');
      const byte = buf[pos++];
      value |= BigInt(byte & 0x7f) << shift;
      if (byte < 0x80) return Number(BigInt.asIntN(64, value));
      shift += 7n;
    }
  };
  const take = (n: number) => {
    if (n < 0 || pos + n > buf.length) throw new Error('truncated field');
    return buf.subarray(pos, (pos += n));
  };
  while (pos < buf.length) {
    const tag = varint();
    const wire = tag & 7;
    let value: Value;
    if (wire === 0) value = varint();
    else if (wire === 2) value = take(varint());
    else if (wire === 5) {
      const b = take(4);
      value = new DataView(b.buffer, b.byteOffset, 4).getFloat32(0, true);
    } else if (wire === 1) value = take(8);
    else throw new Error(`unsupported wire type ${wire}`);
    const field = Math.floor(tag / 8);
    const list = out.get(field);
    if (list) list.push(value);
    else out.set(field, [value]);
  }
  return out;
}

const last = (m: Message | undefined, f: number) => m?.get(f)?.at(-1);
const num = (m: Message | undefined, f: number) => last(m, f) as number | undefined;
const text = new TextDecoder();
const str = (m: Message | undefined, f: number) => {
  const v = last(m, f) as Uint8Array | undefined;
  return v === undefined ? undefined : text.decode(v);
};
const msg = (m: Message | undefined, f: number) => {
  const v = last(m, f) as Uint8Array | undefined;
  return v === undefined ? undefined : parse(v);
};
const many = (m: Message, f: number) => (m.get(f) ?? []) as Uint8Array[];
const millis = (seconds: number | undefined) => (seconds ? seconds * 1000 : undefined);
const DIRECTIONS = [undefined, 'N', 'E', 'S', 'W'];

function stopTimeUpdate(s: Message): StopTimeUpdate {
  const arrival = msg(s, 2);
  const departure = msg(s, 3);
  const nyct = msg(s, 1001);
  return {
    stopId: str(s, 4) ?? '',
    arrival: millis(num(arrival, 2)),
    departure: millis(num(departure, 2)),
    arrivalDelaySec: num(arrival, 1),
    skipped: num(s, 5) === 1,
    track: str(msg(s, 1005), 1) ?? str(nyct, 2) ?? str(nyct, 1),
  };
}

function tripUpdate(tu: Message): TripUpdate {
  const trip = msg(tu, 1);
  const nyct = msg(trip, 1001);
  return {
    tripId: str(trip, 1) ?? '',
    routeId: str(trip, 5),
    startDate: str(trip, 3) || undefined,
    canceled: num(trip, 4) === 3,
    nyct: nyct && { trainId: str(nyct, 1), assigned: num(nyct, 2) === 1, direction: DIRECTIONS[num(nyct, 3) ?? 0] },
    timestamp: millis(num(tu, 4)),
    stopTimeUpdates: many(tu, 2).map((b) => stopTimeUpdate(parse(b))),
  };
}

function vehicle(v: Message): Vehicle {
  const position = msg(v, 2);
  const lat = num(position, 1);
  const lon = num(position, 2);
  return {
    tripId: str(msg(v, 1), 1) ?? '',
    stopId: str(v, 7),
    stopped: num(v, 4) === 1,
    position: lat || lon ? [lat ?? 0, lon ?? 0] : undefined,
    bearing: num(position, 3),
  };
}

export function decodeFeed(payload: Uint8Array): Feed {
  const root = parse(payload);
  const header = msg(root, 1);
  if (!header) throw new Error('feed has no header');
  const feed: Feed = { timestamp: (num(header, 3) ?? 0) * 1000, tripUpdates: [], vehicles: [] };
  for (const bytes of many(root, 2)) {
    const entity = parse(bytes);
    if (num(entity, 2) === 1) continue; // deleted
    const tu = msg(entity, 3);
    if (tu) feed.tripUpdates.push(tripUpdate(tu));
    const v = msg(entity, 4);
    if (v) feed.vehicles.push(vehicle(v));
  }
  return feed;
}
