import { useState, type ReactNode } from 'react';
import { useSheet } from './useSheet';
import type { RouteView, SystemView } from './types';
import type { Focus } from './focus';
import type { ColorMode, ViewMode } from '../trains/layers';

export const DISCLAIMER =
  'Unofficial. Not affiliated with or endorsed by the MTA. Positions are estimates and may be wrong.';

interface Props {
  systems: SystemView[];
  /** Lines in focus; empty = all. */
  focus: Focus;
  colorMode: ColorMode;
  viewMode: ViewMode;
  onToggleSystem: (publicIds: string[]) => void;
  /** `add` (shift or cmd/ctrl held) adds or removes the line instead of showing it alone. */
  onPickRoute: (publicId: string, add: boolean) => void;
  onClearFocus: () => void;
  onColorMode: (m: ColorMode) => void;
  onViewMode: (m: ViewMode) => void;
  /** Resolves to a message when the location could not be used, else null. */
  onLocate?: () => Promise<string | null>;
  /** Extra content at the bottom of the panel. */
  children?: ReactNode;
}

/** Line focus (the rest of the map dims rather than disappearing), delay-colour toggle, and the "trains near me" button. */
export function Filters({
  systems, focus, colorMode, viewMode, onToggleSystem, onPickRoute, onClearFocus, onColorMode, onViewMode, onLocate, children,
}: Props) {
  const { open, setOpen, tall, sheetRef, sheetStyle, handlers, toggle, resize } = useSheet();
  const [locateError, setLocateError] = useState<string | null>(null);
  const locate = async () => {
    const problem = await onLocate?.();
    setLocateError(problem ?? null);
    if (!problem) setOpen(false);
  };
  return (
    <div
      ref={sheetRef}
      className={`filters ${open ? 'open' : ''} ${tall ? 'tall' : ''}`}
      style={sheetStyle}
      data-testid="filters"
    >
      <div className="filters-head" {...handlers}>
        <button className="filters-grab" onClick={resize} aria-label="Resize sheet" />
        <button className="filters-toggle" onClick={toggle} aria-expanded={open}>
          Filters
        </button>
      </div>
      <div className="filters-body">
        <fieldset className="choice">
          <legend>View</legend>
          <label>
            <input type="radio" name="view" checked={viewMode === '2d'} onChange={() => onViewMode('2d')} data-testid="view-2d" />
            2D
          </label>
          <label>
            <input type="radio" name="view" checked={viewMode === '3d'} onChange={() => onViewMode('3d')} data-testid="view-3d" />
            3D
          </label>
        </fieldset>
        <fieldset className="choice">
          <legend>Colour trains by</legend>
          <label>
            <input type="radio" name="colour" checked={colorMode === 'line'} onChange={() => onColorMode('line')} />
            line
          </label>
          <label>
            <input type="radio" name="colour" checked={colorMode === 'delay'} onChange={() => onColorMode('delay')} />
            delay
          </label>
        </fieldset>
        <div className="focus-bar">
          {focus.size === 0 ? (
            <span className="muted small">Pick a line to see its map</span>
          ) : (
            <button className="focus-clear" onClick={onClearFocus} data-testid="focus-clear">
              Show all lines
            </button>
          )}
        </div>
        {systems.map((s) => (
          <fieldset key={s.id} className={`system system-${s.id}`}>
            <legend>
              <button
                className="system-focus"
                onClick={() => onToggleSystem(s.routes.map((r) => r.publicId))}
                aria-pressed={focus.size > 0 && s.routes.every((r) => focus.has(r.publicId))}
                title={`Focus on every ${s.displayName} line`}
                data-testid={`filter-system-${s.id}`}
              >
                {s.displayName}
              </button>
            </legend>
            <div className="routes">
              {s.routes.map((r: RouteView) => {
                const on = focus.has(r.publicId);
                const dim = focus.size > 0 && !on;
                return (
                  <button
                    key={r.publicId}
                    className={`route-chip ${dim ? 'off' : ''} ${on ? 'on' : ''}`}
                    aria-pressed={on}
                    style={{ background: r.color, color: r.textColor, borderColor: on ? '#fff' : r.color }}
                    title={r.longName ?? r.shortName}
                    onClick={(e) => {
                      onPickRoute(r.publicId, e.shiftKey || e.metaKey || e.ctrlKey);
                      setOpen(false); // on phones the panel would cover the line
                    }}
                    data-testid={`filter-route-${r.publicId}`}
                  >
                    {r.shortName}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
        {onLocate && (
          <button className="locate" onClick={() => void locate()} data-testid="locate">
            Trains near me
          </button>
        )}
        {locateError && <p className="muted small" role="alert">{locateError}</p>}
        {children}
        <p className="filters-disclaimer muted small">{DISCLAIMER}</p>
      </div>
    </div>
  );
}
