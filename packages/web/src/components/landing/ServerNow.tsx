import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useServerNow } from '../../hooks/useServerNow';
import { useHomeSummary } from '../../hooks/useHomeSummary';
import { useAchievementCounts } from '../../hooks/useAchievements';
import { achievementCounterValue } from '../../lib/achievements';
import { counterText, TBD } from '../../lib/homeSummary';
import { dayCaption, viewerTimeZone } from '../../lib/homeSummaryRpc';
import { chooseNameMode, loadNameMode, NAME_MODE_STORAGE_KEY, shownName, type NameMode } from '../../lib/nameMode';
import type { MapDot } from '../../lib/serverNowDots';
import {
  centerAt,
  fitScale,
  imageSize,
  overlayTiles,
  readOverlays,
  scrollAt,
  truncateName,
  worldToPixel,
  type MapOverlay,
  type MapScale,
  type WorldPoint,
} from '../../utils/mapView';
import '../../styles/components/server-now.css';
import { WhoIsOnNow } from './WhoIsOnNow';
import { CrackedLens } from './BooneDetails';
import { CockpitHud } from './HeroBoone';
import { VEHICLES_FEATURE_ENABLED } from '../../config/features';

// "The world right now": live counters from aurora.home_summary() (027), who is on,
// then the server map as a full-width banner with a dot and name for each player
// online, and a link to the live map centred on the same place. No zoom control,
// no Leaflet. Names follow the Survivor name / Username switch (T62), saved under the
// live map's own localStorage key, so one choice applies to both.
//
// The banner is as wide as the page and a fixed height (owner, 2026-10-02). On a
// wide screen the whole world's width is visible and it pans up and down; on a phone
// it shows zoom 11 and pans both ways (a finger pans sideways only: vertical swipes
// scroll the page, owner 2026-10-02). utils/mapView.ts fitScale picks the tile
// level (11 to 13 of map/tiles/base_top/layer0.dzi: 256 px tiles, no overlap,
// sparse) and the drawn size from the measured viewport width.
const TILE = 256;

// Arrow-key pan distance in px; Shift takes the larger step.
const PAN_STEP = 80;
const PAN_STEP_LARGE = 320;

// How long the found player's marker stays ringed after their name is clicked.
const FOUND_MS = 2000;

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// Rosewood (map/areas.json): the opening position, owner's decision. Main's world moved
// +19,200 squares on 2026-12-18 (OutcastKentucky); was 8350, 11750.
const ROSEWOOD: WorldPoint = { x: 27550, y: 30950 };

// Grid tracks sized in proportion to each tile's real width or height, so the
// partial edge tiles keep their shape at any drawn size.
function tracks(count: number, total: number): string {
  return Array.from({ length: count }, (_, i) => `minmax(0, ${Math.min(TILE, total - i * TILE)}fr)`).join(' ');
}

// A map tile that fails to load is asked for again this many times, after these waits.
const TILE_RETRIES = 2;
const TILE_RETRY_DELAYS_MS = [2000, 6000];

// The pyramid is sparse: tiles with no populated cells do not exist, and those are
// hidden. But a tile that does exist can fail once (a dropped request, a deploy in
// flight): hiding it at the first error left a tile-sized black hole beside Muldraugh on
// 2026-12-01 although every tile was served. So a tile is asked for twice more, 2 s and
// 6 s later, before it is hidden.
function retryTile(e: React.SyntheticEvent<HTMLImageElement>) {
  const img = e.currentTarget;
  const tries = Number(img.dataset.retries ?? '0');
  if (tries >= TILE_RETRIES) {
    img.style.visibility = 'hidden';
    return;
  }
  img.dataset.retries = String(tries + 1);
  const base = img.src.split('?')[0];
  window.setTimeout(() => {
    if (img.isConnected) img.src = `${base}?retry=${tries + 1}`;
  }, TILE_RETRY_DELAYS_MS[tries]);
}

// The mod maps on Main (West Point, Raccoon City, the island, the coast water and woods...)
// are separate pyramids over the base (map/tiles.json overlays, the live map draws the same
// ones). Before 2026-12-19 this banner drew only the base, OutcastKentucky.
const TILES_JSON_URL = '/map/tiles.json';

function tilesFor(zoom: number) {
  const { width, height } = imageSize(zoom);
  const cols = Math.ceil(width / TILE);
  const rows = Math.ceil(height / TILE);
  return {
    width,
    height,
    cols,
    rows,
    tiles: Array.from({ length: rows * cols }, (_, i) => ({ x: i % cols, y: Math.floor(i / cols) })),
  };
}

function describe(count: number): string {
  if (count === 0) return 'Server map of the whole Build 42 world';
  if (count === 1) return 'Server map of the whole Build 42 world, with 1 player shown';
  return `Server map of the whole Build 42 world, with ${count} players shown`;
}

/** One counter; TBD when the server has not reported it. */
function Counter({ value, label }: { value: number | null | undefined; label: string }) {
  const text = counterText(value);
  return (
    <li className={text !== TBD ? 'home-counter' : 'home-counter home-counter--tbd'}>
      <span className="home-counter__value">{text}</span>
      <span className="home-counter__label">{label}</span>
    </li>
  );
}

export function ServerNow() {
  const { dots, online } = useServerNow();
  const { summary } = useHomeSummary();
  const { counts: achievementCounts } = useAchievementCounts();
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const centerRef = useRef<WorldPoint>(ROSEWOOD);
  const foundTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const announceFrame = useRef<number | null>(null);
  const [foundId, setFoundId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [center, setCenter] = useState<WorldPoint>(ROSEWOOD);
  const [scale, setScale] = useState<MapScale>(() => fitScale(1100));
  const [nameMode, setNameMode] = useState<NameMode>(() => loadNameMode());
  const changeNameMode = useCallback((mode: NameMode) => chooseNameMode(mode, setNameMode), []);
  const [overlays, setOverlays] = useState<MapOverlay[]>([]);

  // The mod-map overlays, read once from the live map's own tiles.json. If it cannot be
  // read the banner still shows the base map.
  useEffect(() => {
    let alive = true;
    fetch(TILES_JSON_URL)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`tiles.json HTTP ${r.status}`))))
      .then((json: unknown) => {
        if (alive) setOverlays(readOverlays(json));
      })
      .catch((err: unknown) => {
        console.warn('[ServerNow] mod-map overlays not shown:', err);
      });
    return () => {
      alive = false;
    };
  }, []);

  // The live map in another tab changed the choice: follow it here too.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === NAME_MODE_STORAGE_KEY) setNameMode(loadNameMode());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Measure the banner and size the picture to it, before paint, and again whenever
  // the window is resized; the view stays centred on the same place.
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    let last = -1;
    const apply = () => {
      const width = el.clientWidth;
      if (width === last || width === 0) return;
      last = width;
      const next = fitScale(width);
      setScale(next);
      const scroll = scrollAt(centerRef.current, { width, height: el.clientHeight }, next);
      // After React has applied the new picture size.
      requestAnimationFrame(() => {
        el.scrollLeft = scroll.x;
        el.scrollTop = scroll.y;
      });
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const updateCenterFromScroll = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const c = centerAt({ x: el.scrollLeft, y: el.scrollTop }, { width: el.clientWidth, height: el.clientHeight }, scale);
    centerRef.current = c;
    setCenter(c);
  }, [scale]);

  const handleScroll = useCallback(() => {
    if (scrollTimer.current) clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(updateCenterFromScroll, 150);
  }, [updateCenterFromScroll]);

  // The viewport is overflow: hidden, so the wheel and trackpad never move the map
  // (the page keeps scrolling past it) and only these handlers do: dragging, and the
  // arrow keys as the non-drag alternative (WCAG 2.5.7). Programmatic scrollLeft and
  // scrollTop still work, and still fire the scroll event that tracks the centre.
  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const el = viewportRef.current;
    if (!el) return;
    const step = e.shiftKey ? PAN_STEP_LARGE : PAN_STEP;
    switch (e.key) {
      case 'ArrowLeft':
        el.scrollLeft -= step;
        break;
      case 'ArrowRight':
        el.scrollLeft += step;
        break;
      case 'ArrowUp':
        el.scrollTop -= step;
        break;
      case 'ArrowDown':
        el.scrollTop += step;
        break;
      case 'Home':
        el.scrollLeft = 0;
        break;
      case 'End':
        el.scrollLeft = el.scrollWidth;
        break;
      default:
        return;
    }
    e.preventDefault();
  }, []);

  // Dragging with a mouse or pen moves both axes. A finger moves the map sideways
  // only: touch-action: pan-y leaves vertical swipes to the page, and the browser
  // cancels the pointer when it takes one over.
  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = viewportRef.current;
    if (!el) return;
    const touch = e.pointerType === 'touch';
    // The map is made of <img> tiles. Without this the browser starts dragging the
    // image itself (its native drag-and-drop), which cancels this pointer drag, so
    // the map never moved. Not for touch, where it would only fight the page scroll.
    // Focus still lands on the region.
    if (!touch) e.preventDefault();
    el.focus({ preventScroll: true });
    dragRef.current = { x: e.clientX, y: e.clientY, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop };
    el.classList.add('server-now__viewport--grabbing');

    const onMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      const target = viewportRef.current;
      if (!drag || !target) return;
      target.scrollLeft = drag.scrollLeft - (ev.clientX - drag.x);
      if (!touch) target.scrollTop = drag.scrollTop - (ev.clientY - drag.y);
    };
    const endDrag = () => {
      dragRef.current = null;
      viewportRef.current?.classList.remove('server-now__viewport--grabbing');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
      document.removeEventListener('pointerleave', endDrag);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    document.addEventListener('pointerleave', endDrag);
  }, []);

  // A name under "Who is on now": centre the map on that player, bring the map into view
  // if it is off screen, ring their marker for a moment, and say so politely. Focus stays
  // on the button. Only a player with a dot gets a button (T77); a dot with no usable
  // position (buildDots drops those, so this should not happen) does nothing.
  const showOnMap = useCallback(
    (dot: MapDot) => {
      const el = viewportRef.current;
      if (!el || !Number.isFinite(dot.x) || !Number.isFinite(dot.y)) return;
      const behavior: ScrollBehavior = reducedMotion() ? 'auto' : 'smooth';
      const size = { width: el.clientWidth, height: el.clientHeight };
      const scroll = scrollAt(dot, size, scale);
      el.scrollTo({ left: scroll.x, top: scroll.y, behavior });
      // Set now, so "Open the live map" is right at once; the scroll events agree with it at the end.
      const c = centerAt(scroll, size, scale);
      centerRef.current = c;
      setCenter(c);
      el.scrollIntoView({ block: 'nearest', behavior });
      setFoundId(dot.id);
      if (foundTimer.current) clearTimeout(foundTimer.current);
      foundTimer.current = setTimeout(() => setFoundId(null), FOUND_MS);
      // Cleared first so a repeat click is announced again.
      setAnnouncement('');
      if (announceFrame.current !== null) cancelAnimationFrame(announceFrame.current);
      announceFrame.current = requestAnimationFrame(() => setAnnouncement(`Map centred on ${shownName(dot, nameMode)}`));
    },
    [scale, nameMode],
  );

  // Nothing may fire after the page is left.
  useEffect(
    () => () => {
      if (foundTimer.current) clearTimeout(foundTimer.current);
      if (announceFrame.current !== null) cancelAnimationFrame(announceFrame.current);
    },
    [],
  );

  const liveMapHref = `/map/?x=${Math.round(center.x)}&y=${Math.round(center.y)}&zoom=15`;
  const grid = tilesFor(scale.tileZoom);

  return (
    <section className="server-now" aria-labelledby="server-now-title">
      <div className="server-now__content">
        <h2 className="server-now__title" id="server-now-title">
          The world right now
        </h2>

        <ul className="home-counters" aria-label="Server right now">
          <Counter value={summary?.onlineNow} label="survivors online" />
          <Counter value={summary?.safehouses} label="safehouses claimed" />
          {/* Vehicle stats are behind VEHICLES_FEATURE_ENABLED (config/features.ts), off since 2026-12-19. */}
          {VEHICLES_FEATURE_ENABLED ? <Counter value={summary?.vehicles} label="vehicles on the map" /> : null}
          <Counter value={summary?.zombiesKilledToday} label="zombies killed today" />
          <Counter value={summary?.playersKilledToday} label="survivors lost today" />
          {/* Migration 056. "Today" is counted in the same time zone as the counters above. */}
          <Counter value={achievementCounterValue(achievementCounts, 'today')} label="achievements today" />
          <Counter value={achievementCounterValue(achievementCounts, 'season')} label="achievements this season" />
        </ul>
        <p className="home-counters__note">{dayCaption(summary?.dayTz, viewerTimeZone())}</p>

        <div className="home-onnow">
          <WhoIsOnNow
            players={online}
            mode={nameMode}
            onModeChange={changeNameMode}
            onShow={showOnMap}
            emptyText={
              summary && summary.onlineNow > 0
                ? `${summary.onlineNow} on now, positions hidden.`
                : 'Nobody is on right now. Be the first.'
            }
          />
          <p className="sr-only" role="status" aria-live="polite">
            {announcement}
          </p>
        </div>
      </div>

      {/* Full width of the page: a banner, outside the centred content column. The frame holds the
          cracked lens still while the viewport scrolls under it. */}
      <div className="server-now__frame">
        <div
          ref={viewportRef}
          className="server-now__viewport"
          tabIndex={0}
          role="region"
          aria-label="Server map, centred on Rosewood. Drag, or use the arrow keys, to move."
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
          onPointerDown={handlePointerDown}
        >
          <div className="server-now__inner" style={{ width: scale.width, height: scale.height }}>
            <div
              className="server-now__map"
              role="img"
              aria-label={describe(dots.length)}
              style={{
                gridTemplateColumns: tracks(grid.cols, grid.width),
                gridTemplateRows: tracks(grid.rows, grid.height),
              }}
            >
              {grid.tiles.map((tile) => (
                <img
                  key={`${scale.tileZoom}_${tile.x}_${tile.y}`}
                  className="server-now__map-tile"
                  src={`/map/tiles/base_top/layer0_files/${scale.tileZoom}/${tile.x}_${tile.y}.webp`}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  onError={retryTile}
                />
              ))}
            </div>

            {/* Mod maps over the base, in Map= order with the first entry on top (drawn last). */}
            {[...overlays].reverse().map((overlay) => (
              <div
                key={overlay.id}
                className="server-now__map server-now__map--overlay"
                aria-hidden="true"
                style={{
                  gridTemplateColumns: tracks(grid.cols, grid.width),
                  gridTemplateRows: tracks(grid.rows, grid.height),
                }}
              >
                {overlayTiles(overlay.cellRects, scale.tileZoom).map((tile) => (
                  <img
                    key={`${scale.tileZoom}_${tile.x}_${tile.y}`}
                    className="server-now__map-tile"
                    src={`/map/tiles/mod_maps/${overlay.id}/base_top/layer0_files/${scale.tileZoom}/${tile.x}_${tile.y}.webp`}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    style={{ gridColumn: tile.x + 1, gridRow: tile.y + 1 }}
                    onError={retryTile}
                  />
                ))}
              </div>
            ))}

            {/* Last child, above the tile grid: players are always the top layer. */}
            <ul className="server-now__players" aria-label="Players online">
              {dots.map((dot) => (
                <li
                  key={dot.id}
                  className={dot.id === foundId ? 'server-now__player server-now__player--found' : 'server-now__player'}
                  style={{ left: worldToPixel(dot, scale).x, top: worldToPixel(dot, scale).y }}
                >
                  <span className="server-now__dot" />
                  <span className="server-now__name">{truncateName(shownName(dot, nameMode))}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <CockpitHud />
        <CrackedLens />
      </div>

      <div className="server-now__content">
        <p className="server-now__help">Drag to look around, or focus the map and use the arrow keys.</p>
        <p className="server-now__link-row">
          <a className="server-now__link" href={liveMapHref}>
            Open the live map
          </a>
        </p>
      </div>
    </section>
  );
}
