import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MlMap } from 'maplibre-gl';
import { MapShell, type MapHandles } from '../shared/MapShell';
import { focusBounds, isFocused, toggleRoute, toggleSystem, type Focus } from '../shared/focus';
import { setBasemap, setStaticLayers, setTrackLook, setView3D } from '../shared/staticLayers';
import type { FeatureCollection } from 'geojson';
import { FeedHealthBadge } from '../shared/FeedHealthBadge';
import { StaleBanner } from '../shared/StaleBanner';
import { DISCLAIMER, Filters } from '../shared/Filters';
import { isTouch, layoutFor, panelPadding, TOUCH_SLOP_PX, type Padding } from '../shared/phone';
import { api } from '../shared/api';
import { useNow, usePolling } from '../shared/usePolling';
import { useTrainStream } from '../shared/useTrainStream';
import type { FeedsHealthResponse, RouteView, SystemView, TrainState } from '../shared/types';
import { freshnessOpacity, routeKey, dimmedTrainsLayer, trainLayers, trainLayers3D, uncertaintyLayer, type ColorMode, type DrawnCar, type DrawnTrain, type ViewMode } from './layers';
import { reconcile, sample, type Animated } from './interpolate';
import { buildTrackIndex, carsAlong, placeCars, type TrackIndex } from './cars';
import { pose as drivenPose, step, stretch, update, type Driver, type StopIndex } from './drive';
import { chase, FOLLOW_ENTER_MS, FOLLOW_EXIT_MS, FOLLOW_PITCH, FOLLOW_SIDE_OFFSET_DEG, FOLLOW_ZOOM } from './follow';
import { TrainPanel } from './TrainPanel';
import { rideAlong, unlockSound } from './sound';
import { AccuracyPanel } from './AccuracyPanel';
import { horizonNear, horizonsFor } from '../shared/accuracy';
import { LinePanel } from './LinePanel';
import { StationPanel } from './StationPanel';

const HEALTH_POLL_MS = 20_000;
const ACCURACY_POLL_MS = 60_000;

function initialSound(): boolean {
  try {
    return localStorage.getItem('tracknyc:sound') !== 'off';
  } catch {
    return true;
  }
}

function initialView(): ViewMode {
  try {
    const q = new URLSearchParams(window.location.search).get('view');
    if (q === '2d' || q === '3d') return q;
    return localStorage.getItem('tracknyc:view') === '3d' ? '3d' : '2d';
  } catch {
    return '2d';
  }
}

const layoutOf = (map: MlMap) => {
  const { clientWidth, clientHeight } = map.getContainer();
  return layoutFor(clientWidth, clientHeight, isTouch());
};

/** Keeps the camera's subject clear of the open panel on phones; nothing on desktop. */
const clearOfPanel = (map: MlMap): Padding => panelPadding(layoutOf(map), map.getContainer().clientHeight);

type Selection = { kind: 'train'; id: string } | { kind: 'station'; id: string } | null;

/**
 * The live map. Positions arrive over SSE every ~5 s (snapshot then diffs) and are animated
 * client-side at 60fps, so trains glide instead of jumping (ADR 2).
 */
export function TrainsPage() {
  const accuracy = usePolling(api.accuracy, ACCURACY_POLL_MS).data;
  const accuracyRef = useRef(accuracy);
  accuracyRef.current = accuracy;
  const [soundOn, setSoundOn] = useState(initialSound);
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;
  const [handles, setHandles] = useState<MapHandles | null>(null);
  const [systems, setSystems] = useState<SystemView[]>([]);
  const [selection, setSelection] = useState<Selection>(null);
  const [colorMode, setColorMode] = useState<ColorMode>('line');
  const [viewMode, setViewMode] = useState<ViewMode>(initialView);
  const [modelFailed, setModelFailed] = useState(false);
  const [staticReady, setStaticReady] = useState(false);
  const [focus, setFocus] = useState<Focus>(new Set());
  const now = useNow(1000);

  const stream = useTrainStream();
  // Feed health also arrives on the stream; polling is the fallback while it is connecting.
  const polledHealth = usePolling(api.feedHealth, HEALTH_POLL_MS);
  const health: FeedsHealthResponse | null = useMemo(
    () => (stream.health ? { ...(polledHealth.data ?? { generatedAt: new Date().toISOString(), mode: 'replay', staleAfterSeconds: 60 }), feeds: stream.health } as FeedsHealthResponse : polledHealth.data),
    [stream.health, polledHealth.data],
  );

  const animations = useRef<Map<string, Animated>>(new Map());
  const trainsRef = useRef(stream.trains);
  trainsRef.current = stream.trains;
  const effective3D = viewMode === '3d';
  const stateRef = useRef({ colorMode, selection, focus, handles, effective3D });
  stateRef.current = { colorMode, selection, focus, handles, effective3D };
  const staticData = useRef<{ lines: FeatureCollection; stations: FeatureCollection } | null>(null);
  const trackIndex = useRef<TrackIndex | null>(null);
  const stopIndex = useRef<StopIndex>(new Map());
  const drivers = useRef<Map<string, Driver>>(new Map());
  const undriveable = useRef(new WeakSet<TrainState>());
  const lightBasemap = useRef(false);
  /** The ride-along: `riding` turns true once the fly-in is over and the camera trails the train. */
  const following = useRef<{ id: string; riding: boolean; center: [number, number]; lastTs: number } | null>(null);
  /** A finger or mouse button is down on the map. */
  const held = useRef(false);
  const [followId, setFollowId] = useState<string | null>(null);
  // Back to 2D, so that choosing 3D again retries the download.
  const onModelError = useCallback(() => {
    setModelFailed(true);
    setViewMode('2d');
  }, []);
  useEffect(() => {
    if (!modelFailed) return;
    const timer = setTimeout(() => setModelFailed(false), 10_000);
    return () => clearTimeout(timer);
  }, [modelFailed]);
  const chooseView = (mode: ViewMode) => {
    setModelFailed(false);
    setViewMode(mode);
    try {
      localStorage.setItem('tracknyc:view', mode);
    } catch {
      /* storage may be blocked */
    }
  };

  const onReady = useCallback((h: MapHandles) => setHandles(h), []);

  useEffect(() => {
    const ctrl = new AbortController();
    api.systems(ctrl.signal).then(setSystems).catch(() => undefined);
    return () => ctrl.abort();
  }, []);

  // Deep links and tests select a station without having to hit the right pixel on the canvas.
  useEffect(() => {
    const onSelect = (e: Event) => setSelection({ kind: 'station', id: (e as CustomEvent<string>).detail });
    const onSelectTrain = (e: Event) => setSelection({ kind: 'train', id: (e as CustomEvent<string>).detail });
    window.addEventListener('tracknyc:select-station', onSelect);
    window.addEventListener('tracknyc:select-train', onSelectTrain);
    return () => {
      window.removeEventListener('tracknyc:select-station', onSelect);
      window.removeEventListener('tracknyc:select-train', onSelectTrain);
    };
  }, []);

  /**
   * Brings the map in line with the view mode: basemap (dark 2D / light 3D), the line and station
   * layers (which a style swap wipes), their filters, track look and buildings. Idempotent.
   * Calls run one after another, so a slow style download cannot overwrite a later choice.
   */
  const lookQueue = useRef<Promise<void>>(Promise.resolve());
  const applyLookNow = useCallback(async () => {
    const h = stateRef.current.handles;
    const data = staticData.current;
    if (!h || !data) return;
    const want3D = stateRef.current.effective3D;
    if (lightBasemap.current !== want3D) {
      if (await setBasemap(h.map, want3D)) lightBasemap.current = want3D;
      // The mode changed during the download; the call queued for that change finishes the job.
      if (stateRef.current.effective3D !== want3D) return;
    }
    setStaticLayers(h.map, data.lines, data.stations);
    setTrackLook(h.map, want3D && lightBasemap.current, stateRef.current.focus);
    setView3D(h.map, want3D, false);
  }, []);
  const applyLook = useCallback(() => {
    lookQueue.current = lookQueue.current.then(applyLookNow, applyLookNow);
    return lookQueue.current;
  }, [applyLookNow]);

  // Static layers: lines and stations, plus click handling for the departure board.
  useEffect(() => {
    if (!handles) return;
    const ctrl = new AbortController();
    Promise.all([api.lines(ctrl.signal), api.stations(ctrl.signal)])
      .then(([lines, stations]) => {
        staticData.current = { lines, stations };
        trackIndex.current = buildTrackIndex(lines);
        stopIndex.current = new Map(
          stations.features.flatMap((f) =>
            f.geometry.type === 'Point' ? [[String(f.properties?.id), f.geometry.coordinates as [number, number]]] : []),
        );
        setStaticReady(true);
        void applyLook();
        handles.map.on('click', (e) => {
          if (!handles.map.getLayer('stations')) return;
          const { x, y } = e.point;
          const slop = isTouch() ? TOUCH_SLOP_PX : 0;
          // A fingertip covers trains and stations alike; trains are drawn on top, so they win.
          if (slop && handles.overlay.pickObject({ x, y, radius: slop })) return;
          const hits = handles.map.queryRenderedFeatures([[x - slop, y - slop], [x + slop, y + slop]], { layers: ['stations'] });
          const distance = (f: (typeof hits)[number]) => {
            if (f.geometry.type !== 'Point') return Infinity;
            const p = handles.map.project(f.geometry.coordinates as [number, number]);
            return Math.hypot(p.x - x, p.y - y);
          };
          const id = hits.sort((a, b) => distance(a) - distance(b))[0]?.properties?.id as string | undefined;
          if (id) setSelection({ kind: 'station', id });
        });
        handles.map.on('mouseenter', 'stations', () => {
          handles.map.getCanvas().style.cursor = 'pointer';
        });
        handles.map.on('mouseleave', 'stations', () => {
          handles.map.getCanvas().style.cursor = '';
        });
      })
      .catch(() => undefined);
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handles]);

  const routes = useMemo(() => {
    const m = new Map<string, RouteView>();
    systems.forEach((s) => s.routes.forEach((r) => m.set(routeKey(r.system, r.id), r)));
    return m;
  }, [systems]);
  const routesRef = useRef(routes);
  routesRef.current = routes;

  useEffect(() => {
    if (!handles) return;
    setTrackLook(handles.map, stateRef.current.effective3D && lightBasemap.current, focus);
    const bounds = staticData.current && focusBounds(staticData.current.lines, focus);
    if (!bounds) return;
    const layout = layoutOf(handles.map);
    // Padding left by a ride-along adds to the padding below, so clear it first.
    if (layout !== 'desktop') handles.map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    handles.map.fitBounds(bounds, {
      // Clear of the filters (left) and the line map (right), or the bottom sheet on phones.
      padding: layout === 'desktop'
        ? { left: 290, right: focus.size === 1 ? 380 : 60, top: 90, bottom: 60 }
        : layout === 'landscape'
          ? { left: 30, right: focus.size === 1 ? 360 : 60, top: 70, bottom: 60 }
          : { left: 40, right: 40, top: 100, bottom: focus.size === 1 ? clearOfPanel(handles.map).bottom + 20 : 80 },
      pitch: handles.map.getPitch() > 0 ? 45 : 0,
      bearing: handles.map.getBearing(),
      maxZoom: 14,
      duration: 1200,
    });
  }, [handles, focus]);

  // One animation loop for the whole map: reconcile against the newest server state, then
  // sample every train for this frame.
  useEffect(() => {
    if (!handles) return;
    let frame = 0;
    const draw = () => {
      // Wall-clock time, as arrivals are: performance.now() stands still while the device sleeps.
      const ts = Date.now();
      const { colorMode: mode, selection: sel, focus: focused, effective3D: is3D } = stateRef.current;
      reconcile(animations.current, trainsRef.current, ts);
      // Every visible train is driven, but only those in (or near) the viewport are built.
      const b = handles.map.getBounds();
      const pad = 0.006; // ~500 m: a whole train plus its lights
      const west = b.getWest() - pad, east = b.getEast() + pad, south = b.getSouth() - pad, north = b.getNorth() + pad;
      const keep = following.current?.id ?? (sel?.kind === 'train' ? sel.id : null);
      const drawn: DrawnTrain[] = [];
      const dimmed: DrawnTrain[] = [];
      for (const [id, t] of trainsRef.current) {
        const a = animations.current.get(id);
        if (!a) continue;
        let driver = drivers.current.get(id);
        if (trackIndex.current && driver?.state !== t && !undriveable.current.has(t)) {
          const next = update(driver, t, trackIndex.current, stopIndex.current, ts);
          if (next) drivers.current.set(id, next);
          else {
            drivers.current.delete(id);
            undriveable.current.add(t);
          }
          driver = next ?? undefined;
        }
        if (driver) step(driver, ts);
        // Trains without usable route geometry fall back to gliding between server positions.
        const { position, bearing } = driver ? drivenPose(driver) : sample(a, ts);
        const inView = position[0] >= west && position[0] <= east && position[1] >= south && position[1] <= north;
        if (!inView && id !== keep) continue;
        const target = id === keep || isFocused(focused, routeKey(t.system, t.routeId)) ? drawn : dimmed;
        target.push({ state: t, position, bearing, opacity: freshnessOpacity(t) });
      }
      for (const id of drivers.current.keys()) {
        if (!trainsRef.current.has(id)) drivers.current.delete(id);
      }
      const selId = sel?.kind === 'train' ? sel.id : null;
      const onPick = (t: TrainState | null) => {
        setSelection(t ? { kind: 'train', id: t.id } : null);
      };
      // Selected train: shade the track it could plausibly be on (typical error x speed).
      let band: [number, number][] | null = null;
      const chosen = selId ? trainsRef.current.get(selId) : undefined;
      const chosenDriver = selId ? drivers.current.get(selId) : undefined;
      // The selected train is heard at the speed it is drawn moving.
      rideAlong(soundRef.current && chosen && chosenDriver ? { id: chosen.id, v: chosenDriver.v } : null);
      if (chosen && chosenDriver) {
        const lead = chosen.nextArrival ? (Date.parse(chosen.nextArrival) - ts) / 1000 : 60;
        const h = horizonNear(horizonsFor(accuracyRef.current, chosen.system, chosen.routeId).horizons, lead);
        if (h) band = stretch(chosenDriver, Math.max(30, h.medianAbsSec * Math.max(5, chosen.speedMps)));
      }
      if (is3D) {
        const cars: DrawnCar[] = [];
        for (const train of drawn) {
          const key = routeKey(train.state.system, train.state.routeId);
          const driver = drivers.current.get(train.state.id);
          const poses = driver
            ? carsAlong(driver.line, driver.s, driver.dir, train.position)
            : placeCars(trackIndex.current, key, train.position, train.bearing);
          for (const pose of poses) cars.push({ train, pose });
        }
        handles.overlay.setProps({
          layers: [dimmedTrainsLayer(dimmed, routesRef.current), uncertaintyLayer(band), ...trainLayers3D(cars, routesRef.current, mode, selId, onPick, onModelError)],
        });
        const f = following.current;
        if (f?.riding) {
          const head = drawn.find((d) => d.state.id === f.id);
          const nowPerf = performance.now();
          // setCenter cancels gestures and camera animations, so let the user's own finish first.
          if (held.current || handles.map.isMoving()) {
            const c = handles.map.getCenter();
            f.center = [c.lng, c.lat];
          } else if (head) {
            f.center = chase(f.center, head.position, (nowPerf - f.lastTs) / 1000);
            handles.map.setCenter(f.center);
          }
          f.lastTs = nowPerf;
        }
      } else {
        handles.overlay.setProps({
          layers: [dimmedTrainsLayer(dimmed, routesRef.current), uncertaintyLayer(band), ...trainLayers(drawn, routesRef.current, mode, selId, onPick)],
        });
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      rideAlong(null);
    };
  }, [handles]);

  // View mode: swap the look, then tilt (or level) the camera. Leaving 3D also ends any follow.
  const firstView = useRef(true);
  useEffect(() => {
    if (!handles) return;
    const first = firstView.current;
    firstView.current = false;
    if (!effective3D) stopFollowing(false);
    void applyLook().then(() => {
      if (first && !effective3D) return;
      // Superseded by another switch, or a ride-along is already moving the camera.
      if (stateRef.current.effective3D !== effective3D || following.current) return;
      handles.map.easeTo({ pitch: effective3D ? 55 : 0, bearing: effective3D ? 29 : 0, duration: first ? 0 : 900 });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handles, effective3D, applyLook]);

  // Follow ("ride along"): selecting a train in 3D flies in and then trails it; any manual
  // pan, Esc, F or the Stop button ends it.
  const stopFollowing = useCallback((flyOut: boolean) => {
    setFollowId(null);
    if (!following.current) return;
    following.current = null;
    const h = stateRef.current.handles;
    if (flyOut && h) h.map.easeTo({ zoom: 15.5, pitch: 55, padding: clearOfPanel(h.map), duration: FOLLOW_EXIT_MS });
  }, []);

  useEffect(() => {
    const id = selection?.kind === 'train' ? selection.id : null;
    const h = handles;
    if (!id || !h || !effective3D) {
      stopFollowing(false);
      return;
    }
    const t = trainsRef.current.get(id);
    if (!t) {
      stopFollowing(false);
      return;
    }
    const a = animations.current.get(id);
    const driver = drivers.current.get(id);
    const center: [number, number] = driver
      ? drivenPose(driver).position
      : a ? sample(a, Date.now()).position : [t.lon, t.lat];
    // Hand control to the per-frame chase only once the fly-in has finished.
    const ride = { id, riding: false, center, lastTs: performance.now() };
    following.current = ride;
    setFollowId(id);
    h.map.flyTo({
      center, zoom: FOLLOW_ZOOM, pitch: FOLLOW_PITCH, bearing: t.bearing - FOLLOW_SIDE_OFFSET_DEG,
      padding: clearOfPanel(h.map), duration: FOLLOW_ENTER_MS, essential: true,
    });
    const begin = () => {
      if (following.current !== ride) return; // stopped during the fly-in
      const c = h.map.getCenter();
      ride.center = [c.lng, c.lat];
      ride.lastTs = performance.now();
      ride.riding = true;
    };
    h.map.once('moveend', begin);
    return () => {
      h.map.off('moveend', begin);
      if (following.current !== ride) return;
      following.current = null;
      if (!ride.riding) h.map.stop(); // deselected during the fly-in
    };
    // Only re-fly when the selected train (or 3D) changes, not on every position update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, effective3D, handles]);

  useEffect(() => {
    if (!handles) return;
    const release = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent && following.current) stopFollowing(false);
    };
    handles.map.on('dragstart', release);
    handles.map.on('wheel', release);
    handles.map.on('touchmove', release); // a drag or a pinch
    const canvas = handles.map.getCanvasContainer();
    const onTouch = (e: TouchEvent) => {
      held.current = e.touches.length > 0;
    };
    const onMouseDown = () => {
      held.current = true;
    };
    const onMouseUp = () => {
      held.current = false;
    };
    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('blur', onMouseUp);
    const touchEvents = ['touchstart', 'touchend', 'touchcancel'] as const;
    touchEvents.forEach((t) => canvas.addEventListener(t, onTouch, { passive: true }));
    // Turning the phone moves the panel, so the space it leaves changes too.
    const onResize = () => {
      if (Object.values(handles.map.getPadding()).some((p) => p > 0)) handles.map.setPadding(clearOfPanel(handles.map));
    };
    handles.map.on('resize', onResize);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelection(null);
      if ((e.key === 'f' || e.key === 'F') && stateRef.current.selection?.kind === 'train') stopFollowing(true);
    };
    window.addEventListener('keydown', key);
    return () => {
      handles.map.off('dragstart', release);
      handles.map.off('wheel', release);
      handles.map.off('touchmove', release);
      touchEvents.forEach((t) => canvas.removeEventListener(t, onTouch));
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onMouseUp);
      handles.map.off('resize', onResize);
      window.removeEventListener('keydown', key);
    };
  }, [handles, stopFollowing]);

  // iOS only allows sound to start inside a tap.
  useEffect(() => {
    const unlock = () => {
      if (soundRef.current) unlockSound();
    };
    document.addEventListener('click', unlock, true);
    document.addEventListener('touchend', unlock, true);
    return () => {
      document.removeEventListener('click', unlock, true);
      document.removeEventListener('touchend', unlock, true);
    };
  }, []);

  const locate = useCallback(async (): Promise<string | null> => {
    if (!handles) return 'The map is still loading.';
    if (!navigator.geolocation || !window.isSecureContext) return 'Your location is only available over HTTPS.';
    let pos: GeolocationPosition;
    try {
      pos = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: false, timeout: 10_000 }));
    } catch (e) {
      return (e as GeolocationPositionError).code === 1
        ? 'Location is blocked. Allow it for this site in your browser settings.'
        : 'Could not find your location. Try again.';
    }
    const { latitude, longitude } = pos.coords;
    stopFollowing(false); // or the ride-along would pull the camera straight back
    handles.map.flyTo({ center: [longitude, latitude], zoom: 14, padding: clearOfPanel(handles.map) });
    api.nearbyStations(latitude, longitude)
      .then((near) => {
        if (near.length > 0) setSelection({ kind: 'station', id: near[0].stationId });
      })
      .catch(() => undefined);
    return null;
  }, [handles, stopFollowing]);

  const focusedCount = useMemo(() => {
    let n = 0;
    for (const t of stream.trains.values()) {
      if (isFocused(focus, routeKey(t.system, t.routeId))) n++;
    }
    return n;
  }, [stream.trains, focus]);

  const focusedRoute = focus.size === 1 ? routes.get([...focus][0]) : undefined;
  // A finished trip leaves the feed: drop the selection, so the line map behind it comes back.
  useEffect(() => {
    if (stream.seq >= 0 && selection?.kind === 'train' && !stream.trains.has(selection.id)) setSelection(null);
  }, [selection, stream.seq, stream.trains]);
  const selectedTrain = selection?.kind === 'train' ? stream.trains.get(selection.id) ?? null : null;

  return (
    <div className="app">
      <header className="topbar">
        <h1>
          Track<span>NYC</span>
        </h1>
        <span className="count" data-testid="train-count">
          {focus.size ? `${focusedCount} of ${stream.trains.size}` : focusedCount} trains
        </span>
        <FeedHealthBadge health={health} nowMs={now} />
      </header>
      <div className="banners">
        <StaleBanner health={health} connectionLost={!stream.connected && stream.seq >= 0} />
        {modelFailed && (
          <div className="stale-banner" role="alert" data-testid="model-error">
            The 3D trains could not be loaded. Choose 3D again to retry.
          </div>
        )}
      </div>
      <Filters
        systems={systems}
        focus={focus}
        colorMode={colorMode}
        viewMode={viewMode}
        onViewMode={chooseView}
        onToggleSystem={(ids) => {
          setSelection(null);
          setFocus((f) => toggleSystem(f, ids));
        }}
        onPickRoute={(id, add) => {
          // Always a new set, so picking the same line again re-frames it.
          setSelection(null);
          setFocus((f) => (add ? toggleRoute(f, id) : new Set([id])));
        }}
        onClearFocus={() => setFocus(new Set())}
        onColorMode={setColorMode}
        onLocate={locate}
      >
        <label className="sound-toggle">
          <input
            type="checkbox"
            checked={soundOn}
            data-testid="sound-toggle"
            onChange={(e) => {
              setSoundOn(e.target.checked);
              try {
                localStorage.setItem('tracknyc:sound', e.target.checked ? 'on' : 'off');
              } catch {
                /* storage may be blocked */
              }
            }}
          />
          Train sounds
        </label>
        <AccuracyPanel data={accuracy} routes={routes} />
      </Filters>
      <MapShell onReady={onReady} />
      {!selection && focusedRoute && staticReady && staticData.current && trackIndex.current && (
        <LinePanel
          key={focusedRoute.publicId}
          route={focusedRoute}
          routes={routes}
          stations={staticData.current.stations}
          tracks={trackIndex.current}
          trains={stream.trains}
          nowMs={now}
          onSelectTrain={(id) => setSelection({ kind: 'train', id })}
          onSelectStation={(id) => setSelection({ kind: 'station', id })}
          onClose={() => setFocus(new Set())}
        />
      )}
      {selectedTrain && (
        <TrainPanel
          train={selectedTrain}
          accuracy={accuracy}
          nowMs={now}
          onClose={() => setSelection(null)}
          following={followId === selectedTrain.id}
          onToggleFollow={effective3D ? () => (followId ? stopFollowing(true) : setSelection({ kind: 'train', id: selectedTrain.id })) : undefined}
        />
      )}
      {selection?.kind === 'station' && (
        <StationPanel
          key={selection.id}
          stationId={selection.id}
          nowMs={now}
          onSelectTrain={(id) => {
            if (!stream.trains.has(id)) return false;
            setSelection({ kind: 'train', id });
            return true;
          }}
          onClose={() => setSelection(null)}
        />
      )}
      <footer className="disclaimer">
        {DISCLAIMER}
      </footer>
    </div>
  );
}
