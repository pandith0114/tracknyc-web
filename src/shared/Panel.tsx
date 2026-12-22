import { useRef, useState, type CSSProperties, type ReactNode } from 'react';

interface Props {
  className?: string;
  testId: string;
  style?: CSSProperties;
  onClose: () => void;
  children: ReactNode;
}

const SWIPE_PX = 24;

/**
 * Side panel on desktop, bottom sheet on phones. The sheet's grab handle (tap or swipe) shrinks it
 * to its title so the map is visible; the close button stays put while the content scrolls.
 */
export function Panel({ className = '', testId, style, onClose, children }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const startY = useRef<number | null>(null);
  const swiped = useRef(false);

  return (
    <aside className={`panel ${className} ${collapsed ? 'collapsed' : ''}`} data-testid={testId} style={style}>
      <button
        className="grab"
        aria-label={collapsed ? 'Expand panel' : 'Shrink panel'}
        aria-expanded={!collapsed}
        onPointerDown={(e) => {
          startY.current = e.clientY;
          swiped.current = false;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerUp={(e) => {
          const dy = startY.current === null ? 0 : e.clientY - startY.current;
          startY.current = null;
          if (Math.abs(dy) < SWIPE_PX) return;
          swiped.current = true;
          setCollapsed(dy > 0);
        }}
        onClick={() => {
          // A mouse drag also ends in a click; it has been handled already.
          if (!swiped.current) setCollapsed((c) => !c);
          swiped.current = false;
        }}
      />
      <button className="close" onClick={onClose} aria-label="Close">
        ×
      </button>
      <div className="panel-body">{children}</div>
    </aside>
  );
}
