// Drag & drop for study blocks with pointer events: mouse drags at once, touch after a long press
// (HTML5 drag & drop does not exist on phones). Drop targets are marked in the DOM:
//   data-grid-from="<ts of the top edge>" data-grid-px="<pixels per minute>"   timetable column
//   data-slot-from="<ts>" data-slot-to="<ts>"                                 free gap
//   data-drag-tab                                                            day tab (opens while hovering)
import { useSyncExternalStore, type CSSProperties, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from "react";
import type { TimeBlock } from "../core/timeBlocks";
import type { OpenSession } from "./studyBlocks";

export interface DragSource extends Omit<OpenSession, "planId"> {
  planId: string | null;
  /** Set when an existing block is moved. */
  block?: TimeBlock;
}
export interface DropTarget {
  ts: number;
  /** End of the gap for gap targets. */
  until: number | null;
}
interface DragState {
  source: DragSource;
  target: DropTarget | null;
}

let state: DragState | null = null;
const listeners = new Set<() => void>();
const set = (s: DragState | null) => {
  state = s;
  listeners.forEach((l) => l());
};
export const useBlockDrag = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );

const LONG_PRESS = 350;
let suppressClick = false;

function targetAt(x: number, y: number, grabY: number): { target: DropTarget | null; tab: HTMLElement | null } {
  const el = document.elementFromPoint(x, y);
  const slot = el?.closest<HTMLElement>("[data-slot-from]");
  if (slot) return { target: { ts: Number(slot.dataset.slotFrom), until: Number(slot.dataset.slotTo) }, tab: null };
  const col = el?.closest<HTMLElement>("[data-grid-from]");
  if (col) return { target: { ts: Number(col.dataset.gridFrom) + ((y - grabY - col.getBoundingClientRect().top) / Number(col.dataset.gridPx)) * 60, until: null }, tab: null };
  return { target: null, tab: el?.closest<HTMLElement>("[data-drag-tab]") ?? null };
}

function begin(e: RPointerEvent<HTMLElement>, source: DragSource, onDrop: (s: DragSource, t: DropTarget) => void) {
  if (e.button !== 0) return;
  // The swipe pager behind a block must not follow the same finger.
  e.stopPropagation();
  suppressClick = false;
  const mouse = e.pointerType === "mouse";
  const { clientX: x0, clientY: y0, pointerId } = e;
  const grabY = source.block ? y0 - e.currentTarget.getBoundingClientRect().top : 0;
  let [x, y] = [x0, y0];
  let ghost: HTMLDivElement | null = null;
  let frame = 0;
  let tab: HTMLElement | null = null;
  let tabTimer = 0;

  const place = () => {
    if (!ghost) return;
    ghost.style.transform = `translate3d(${Math.min(x + 12, window.innerWidth - 190)}px, ${y - (mouse ? 10 : 56)}px, 0)`;
    const hit = targetAt(x, y, grabY);
    if (hit.tab !== tab) {
      tab = hit.tab;
      window.clearTimeout(tabTimer);
      if (tab) tabTimer = window.setTimeout(() => tab?.click(), 450);
    }
    if (hit.target?.ts !== state?.target?.ts || hit.target?.until !== state?.target?.until) set({ source, target: hit.target });
  };
  const autoScroll = () => {
    const main = document.querySelector("main");
    const edge = 90;
    if (main && y < edge + 20) main.scrollTop -= 9;
    else if (main && y > window.innerHeight - edge) main.scrollTop += 9;
    place();
    frame = requestAnimationFrame(autoScroll);
  };
  const activate = () => {
    ghost = document.createElement("div");
    ghost.textContent = source.title;
    ghost.className = "pointer-events-none fixed left-0 top-0 z-[70] max-w-[180px] truncate rounded-lg bg-emerald-700 px-2.5 py-1.5 text-xs font-semibold text-white shadow-lg";
    document.body.append(ghost);
    navigator.vibrate?.(15);
    set({ source, target: null });
    frame = requestAnimationFrame(autoScroll);
  };
  const timer = mouse ? 0 : window.setTimeout(activate, LONG_PRESS);
  const end = () => {
    window.clearTimeout(timer);
    window.clearTimeout(tabTimer);
    cancelAnimationFrame(frame);
    ghost?.remove();
    if (ghost) {
      // Swallows only the click that belongs to this drop.
      suppressClick = true;
      window.setTimeout(() => (suppressClick = false), 80);
    }
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", end);
    window.removeEventListener("keydown", key, true);
    ghost = null;
    if (state) set(null);
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    [x, y] = [ev.clientX, ev.clientY];
    if (ghost) return;
    const far = Math.hypot(x - x0, y - y0);
    if (mouse && far > 5) activate();
    else if (!mouse && far > 8) end(); // scrolling, not dragging
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const target = ghost ? targetAt(ev.clientX, ev.clientY, grabY).target : null;
    end();
    if (target) onDrop(source, target);
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape" || !ghost) return;
    ev.stopPropagation();
    end();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", end);
  window.addEventListener("keydown", key, true);
}

const holdScroll = (e: TouchEvent) => state && e.cancelable && e.preventDefault();

/** Props that make an element draggable; a plain tap or click still reaches `onClick`. */
export function dragProps(source: DragSource, onDrop: (s: DragSource, t: DropTarget) => void) {
  return {
    // Must be a non-passive listener that exists before the touch starts, else the page scrolls instead.
    ref: (el: HTMLElement | null) => {
      el?.addEventListener("touchmove", holdScroll, { passive: false });
      return () => el?.removeEventListener("touchmove", holdScroll);
    },
    onPointerDown: (e: RPointerEvent<HTMLElement>) => begin(e, source, onDrop),
    onContextMenu: (e: RMouseEvent) => state && e.preventDefault(),
    onClickCapture: (e: RMouseEvent) => {
      if (!suppressClick) return;
      suppressClick = false;
      e.preventDefault();
      e.stopPropagation();
    },
    style: { WebkitTouchCallout: "none", cursor: "grab" } as CSSProperties,
  };
}
