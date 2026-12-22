import { useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';

/** Movement before a press counts as a drag rather than a tap. */
const DRAG_PX = 8;
/** A drag shorter than this springs back. */
const SWIPE_PX = 40;

/**
 * The pull-up sheet the filters become on portrait phones: closed (just its header), half height,
 * or tall. It follows the finger while dragged and settles on release. Elsewhere the grab handle
 * is hidden by CSS and dragging does nothing.
 */
export function useSheet() {
  const [open, setOpenState] = useState(false);
  const [tall, setTall] = useState(false);
  const [height, setHeight] = useState<number | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; height: number; moved: boolean } | null>(null);
  const dragged = useRef(false);

  const setOpen = (next: boolean) => {
    setOpenState(next);
    if (!next) setTall(false);
  };

  const end = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    dragged.current = true;
    setHeight(null);
    if (e.type === 'pointercancel') return;
    const up = d.y - e.clientY;
    if (up > SWIPE_PX) {
      if (open) setTall(true);
      else setOpenState(true);
    } else if (up < -SWIPE_PX) {
      // A short pull from tall stops at half; a long one, or any pull from half, closes.
      if (tall && d.height + up > (sheetRef.current?.parentElement?.clientHeight ?? 0) * 0.3) setTall(false);
      else setOpen(false);
    }
  };

  return {
    open,
    setOpen,
    tall,
    sheetRef,
    sheetStyle: (height === null ? undefined : { height, transition: 'none' }) as CSSProperties | undefined,
    /** For the sheet's header. */
    handlers: {
      onPointerDown: (e: PointerEvent) => {
        dragged.current = false;
        const sheet = sheetRef.current;
        const grab = sheet?.querySelector<HTMLElement>('.filters-grab');
        if (!sheet || !grab?.offsetParent) return;
        drag.current = { y: e.clientY, height: sheet.offsetHeight, moved: false };
      },
      onPointerMove: (e: PointerEvent) => {
        const d = drag.current;
        if (!d) return;
        if (!d.moved) {
          if (Math.abs(e.clientY - d.y) < DRAG_PX) return;
          d.moved = true;
          // Captured only now, so that a plain tap still reaches the buttons.
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        setHeight(Math.max(0, d.height + d.y - e.clientY));
      },
      onPointerUp: end,
      onPointerCancel: end,
      // A mouse drag also ends in a click; it has been handled already.
      onClickCapture: (e: MouseEvent) => {
        if (dragged.current) e.stopPropagation();
        dragged.current = false;
      },
    },
    toggle: () => setOpen(!open),
    resize: () => {
      if (!open) setOpenState(true);
      else setTall((t) => !t);
    },
  };
}
