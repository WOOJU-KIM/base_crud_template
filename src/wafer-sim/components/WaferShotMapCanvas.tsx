import { useEffect, useMemo, useRef, useState, useCallback, memo } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Badge } from '@astryxdesign/core/Badge';
import { HStack } from '@astryxdesign/core/HStack';
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ChevronLeft,
  ChevronRight,
  Repeat,
} from 'lucide-react';
import type {
  PlacedShot,
  ProbeCardSpec,
  SolverResult,
  WaferDie,
  WaferSpec,
} from '../types';

export interface WaferShotMapCanvasProps {
  wafer: WaferSpec;
  probeCard: ProbeCardSpec;
  result: SolverResult | null;
  /** Compact mode for 5x5 L2/L3 multi-wafer grid cards (disables playback dock; enabled in Full Map & L2 Expand Modal) */
  compact?: boolean;
  /** Optional click callback when clicking expand button on compact card */
  onExpandClick?: () => void;
}

interface HoveredInfo {
  clientX: number;
  clientY: number;
  mode: 'shot-seq' | 'die-coord';
  shot?: PlacedShot;
  die?: {
    x: number;
    y: number;
    isGood: boolean;
    contactCount: number;
    touchingShots: Array<{ sequence: number; dutNumber: number }>;
  };
}

const SPEED_OPTIONS = [0.5, 1, 2, 5, 15] as const;

export const WaferShotMapCanvas = memo(function WaferShotMapCanvas({
  wafer,
  probeCard,
  result,
  compact = false,
  onExpandClick,
}: WaferShotMapCanvasProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({
    w: compact ? 220 : 680,
    h: compact ? 205 : 540,
  });

  // Zoom & Pan state
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const isDraggingRef = useRef(false);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number }>({
    x: 0,
    y: 0,
    panX: 0,
    panY: 0,
  });

  // Layer visibility toggles
  const [showSeqNumbers, setShowSeqNumbers] = useState(true);
  const [showTspPath, setShowTspPath] = useState(true);
  const [showShotBoxes, setShowShotBoxes] = useState(true);

  // Playback Animation State (Full Mode & L2 Expand Modal only)
  const totalShots = result?.shots.length ?? 0;
  const [playbackState, setPlaybackState] = useState<{
    forResult: SolverResult | null;
    pos: number;
    isPlaying: boolean;
  }>({
    forResult: result,
    pos: totalShots,
    isPlaying: false,
  });
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [isLooping, setIsLooping] = useState<boolean>(false);

  // Synchronously derive playbackPos & isPlaying for the current `result` (eliminates any 1-frame stale pos=0 mismatch when a new optimization finishes!)
  const isSameResult = playbackState.forResult === result;
  const playbackPos = isSameResult ? playbackState.pos : totalShots;
  const isPlaying = isSameResult ? playbackState.isPlaying : false;

  const setPlaybackPos = useCallback(
    (updater: number | ((prev: number) => number)) => {
      setPlaybackState((prev) => {
        const basePos = prev.forResult === result ? prev.pos : totalShots;
        const nextPos = typeof updater === 'function' ? updater(basePos) : updater;
        return {
          forResult: result,
          pos: nextPos,
          isPlaying: prev.forResult === result ? prev.isPlaying : false,
        };
      });
    },
    [result, totalShots]
  );

  const setIsPlaying = useCallback(
    (nextPlaying: boolean) => {
      setPlaybackState((prev) => ({
        forResult: result,
        pos: prev.forResult === result ? prev.pos : totalShots,
        isPlaying: nextPlaying,
      }));
    },
    [result, totalShots]
  );

  const [hovered, setHovered] = useState<HoveredInfo | null>(null);

  // Reset zoom/pan when wafer changes
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setHovered(null);
  }, [wafer.id]);

  // Sync state object when result changes
  useEffect(() => {
    setPlaybackState({
      forResult: result,
      pos: result?.shots.length ?? 0,
      isPlaying: false,
    });
    setHovered(null);
  }, [result]);

  // Smooth 60 FPS requestAnimationFrame loop for Prober Shot Animation
  useEffect(() => {
    if (compact || !isPlaying || totalShots === 0) return;

    let rafId = 0;
    let lastTs = performance.now();

    // Base speed scales sensibly with shot count: ~4.5 shots/sec for ~100 shots, up to ~28 shots/sec for 2,600 shots at 1x
    const baseShotsPerSec = Math.max(4.5, Math.min(28, totalShots * 0.045));

    const tick = (now: number) => {
      const dtSec = Math.min(0.08, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      setPlaybackPos((prev) => {
        const next = prev + dtSec * baseShotsPerSec * playbackSpeed;
        if (next >= totalShots) {
          if (isLooping) {
            return 0;
          }
          setIsPlaying(false);
          return totalShots;
        }
        return next;
      });

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [compact, isPlaying, totalShots, playbackSpeed, isLooping, setPlaybackPos, setIsPlaying]);

  // Observe inner stage resize
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const cr = entry.contentRect;
        if (cr.width > 10 && cr.height > 10) {
          setCanvasSize({
            w: Math.floor(cr.width),
            h: Math.floor(cr.height),
          });
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Precompute wafer coordinate bounds & fast die index lookup
  const waferGeom = useMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const dieLookup = new Map<string, WaferDie>();
    const dieIndexLookup = new Map<string, number>();

    for (let i = 0; i < wafer.dies.length; i++) {
      const d = wafer.dies[i];
      if (d.x < minX) minX = d.x;
      if (d.x > maxX) maxX = d.x;
      if (d.y < minY) minY = d.y;
      if (d.y > maxY) maxY = d.y;
      const key = `${d.x},${d.y}`;
      dieLookup.set(key, d);
      dieIndexLookup.set(key, i);
    }

    if (!Number.isFinite(minX)) {
      minX = -10;
      maxX = 10;
      minY = -10;
      maxY = 10;
    }

    const gridW = Math.max(1, maxX - minX + 1);
    const gridH = Math.max(1, maxY - minY + 1);
    const cx = (minX + maxX + 1) / 2;
    const cy = (minY + maxY + 1) / 2;
    const radiusPitch = Math.max(gridW, gridH) / 2 + 0.65;

    return {
      minX,
      maxX,
      minY,
      maxY,
      gridW,
      gridH,
      cx,
      cy,
      radiusPitch,
      dieLookup,
      dieIndexLookup,
    };
  }, [wafer.dies]);

  // Precompute per-shot touched wafer die indices for O(stamped * P) ultra-fast animation updates
  const shotTouchedDieIndices = useMemo(() => {
    const shots = result?.shots ?? [];
    return shots.map((s) => {
      const arr: number[] = [];
      for (const dc of s.dutContacts) {
        if (!dc.insideWafer) continue;
        const dIdx = waferGeom.dieIndexLookup.get(`${dc.x},${dc.y}`);
        if (dIdx !== undefined) arr.push(dIdx);
      }
      return arr;
    });
  }, [result, waferGeom.dieIndexLookup]);

  // Precompute reverse index: `${x},${y}` -> Array<{ sequence, dutNumber }>
  const dieToShotsMap = useMemo(() => {
    const map = new Map<string, Array<{ sequence: number; dutNumber: number }>>();
    if (!result || result.shots.length === 0) return map;
    for (const shot of result.shots) {
      for (const dc of shot.dutContacts) {
        if (!dc.insideWafer) continue;
        const key = `${dc.x},${dc.y}`;
        let list = map.get(key);
        if (!list) {
          list = [];
          map.set(key, list);
        }
        list.push({ sequence: shot.sequence, dutNumber: dc.dutNumber });
      }
    }
    return map;
  }, [result]);

  // Coordinate transform helper (grid coord -> canvas CSS px)
  const transform = useMemo(() => {
    const pad = compact ? 12 : 32;
    const availW = Math.max(20, canvasSize.w - pad * 2);
    const availH = Math.max(20, canvasSize.h - pad * 2);
    const spanPitch = Math.max(
      waferGeom.gridW + probeCard.width,
      waferGeom.gridH + probeCard.height,
      4
    );
    const baseScale = Math.min(availW, availH) / spanPitch;
    const scale = baseScale * zoom;

    const originX = canvasSize.w / 2 - waferGeom.cx * scale + pan.x;
    const originY = canvasSize.h / 2 - waferGeom.cy * scale + pan.y;

    return {
      scale,
      originX,
      originY,
      toScreenX: (gx: number) => originX + gx * scale,
      toScreenY: (gy: number) => originY + gy * scale,
      toGridX: (sx: number) => Math.floor((sx - originX) / scale),
      toGridY: (sy: number) => Math.floor((sy - originY) / scale),
    };
  }, [canvasSize, waferGeom, probeCard.width, probeCard.height, zoom, pan, compact]);

  // Stamped shot count in current playback state
  const stampedCount = compact
    ? totalShots
    : Math.min(totalShots, Math.max(0, Math.floor(playbackPos)));
  const isAnimatingPartial = !compact && totalShots > 0 && playbackPos < totalShots;

  // Precompute screen positions of all shot sequence badges
  const shotScreenCenters = useMemo(() => {
    if (!result || result.shots.length === 0) return [];
    return result.shots.map((s) => ({
      shot: s,
      px: transform.toScreenX(s.centerX + 0.5),
      py: transform.toScreenY(s.centerY + 0.5),
    }));
  }, [result, transform]);

  // Draw Canvas!
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.max(1, Math.floor(canvasSize.w * dpr));
    const targetH = Math.max(1, Math.floor(canvasSize.h * dpr));
    // Only resize backing store when dimensions actually change (prevents 60fps GPU texture thrashing / context loss!)
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    try {

    const isDarkTheme =
      document.documentElement.getAttribute('data-theme') === 'dark' ||
      document.body.getAttribute('data-theme') === 'dark';

    ctx.fillStyle = isDarkTheme ? '#12151c' : '#f8fafc';
    ctx.fillRect(0, 0, canvasSize.w, canvasSize.h);

    const { scale, toScreenX, toScreenY } = transform;

    // 1. Silicon wafer circular silhouette + 6 o'clock notch
    const wCenterX = toScreenX(waferGeom.cx);
    const wCenterY = toScreenY(waferGeom.cy);
    const wRadiusPx = Math.max(2, waferGeom.radiusPitch * scale);

    ctx.save();
    ctx.beginPath();
    ctx.arc(wCenterX, wCenterY, wRadiusPx, 0, Math.PI * 2);
    ctx.fillStyle = isDarkTheme ? '#1a202c' : '#eef2f7';
    ctx.fill();
    ctx.lineWidth = compact ? 1.2 : 2;
    ctx.strokeStyle = isDarkTheme ? 'rgba(148, 163, 184, 0.35)' : 'rgba(71, 85, 105, 0.32)';
    ctx.stroke();

    const notchSize = Math.max(4, Math.min(10, wRadiusPx * 0.045));
    ctx.beginPath();
    ctx.moveTo(wCenterX - notchSize, wCenterY + wRadiusPx);
    ctx.lineTo(wCenterX, wCenterY + wRadiusPx - notchSize * 1.25);
    ctx.lineTo(wCenterX + notchSize, wCenterY + wRadiusPx);
    ctx.closePath();
    ctx.fillStyle = isDarkTheme ? '#60a5fa' : '#2563eb';
    ctx.fill();
    ctx.restore();

    // 2. Compute live per-die contact counts up to `stampedCount`
    const shots = result?.shots ?? [];
    let liveDieContacts: Int16Array | null = null;
    if (result && shots.length > 0) {
      liveDieContacts = new Int16Array(wafer.dies.length);
      for (let s = 0; s < stampedCount; s++) {
        const touched = shotTouchedDieIndices[s];
        if (!touched) continue;
        for (let k = 0; k < touched.length; k++) {
          liveDieContacts[touched[k]]++;
        }
      }
    }

    // 3. Draw Wafer Dies
    const gap = scale >= 6 ? Math.min(1.2, scale * 0.08) : scale >= 3 ? 0.4 : 0;
    const cellDrawSize = Math.max(0.85, scale - gap);

    for (let i = 0; i < wafer.dies.length; i++) {
      const d = wafer.dies[i];
      const sx = toScreenX(d.x) + gap * 0.5;
      const sy = toScreenY(d.y) + gap * 0.5;

      if (
        sx + cellDrawSize < 0 ||
        sy + cellDrawSize < 0 ||
        sx > canvasSize.w ||
        sy > canvasSize.h
      ) {
        continue;
      }

      if (!d.isGood) {
        const touchedFail = liveDieContacts ? liveDieContacts[i] > 0 : false;
        ctx.fillStyle = touchedFail
          ? isDarkTheme
            ? '#334155'
            : '#cbd5e1'
          : isDarkTheme
            ? '#242b38'
            : '#dde3ec';
      } else if (!liveDieContacts) {
        ctx.fillStyle = isDarkTheme ? 'rgba(16, 185, 129, 0.52)' : '#6ee7b7';
      } else {
        const cnt = liveDieContacts[i];
        if (cnt === 0) {
          // During playback: unprobed Good die waiting to be stamped!
          // When playback is finished (stampedCount === totalShots) & still 0: red error
          ctx.fillStyle =
            stampedCount < totalShots
              ? isDarkTheme
                ? 'rgba(148, 163, 184, 0.28)'
                : '#d1fae5'
              : isDarkTheme
                ? '#ef4444'
                : '#fca5a5';
        } else if (cnt === 1) {
          ctx.fillStyle = isDarkTheme ? '#10b981' : '#34d399';
        } else if (cnt === 2) {
          ctx.fillStyle = isDarkTheme ? '#f59e0b' : '#fbbf24';
        } else {
          ctx.fillStyle = '#f97316';
        }
      }

      ctx.fillRect(sx, sy, cellDrawSize, cellDrawSize);
    }

    // 4. Draw Stamped Shot Footprints (0 .. stampedCount - 1)
    if (stampedCount > 0 && showShotBoxes) {
      const isRectProbeCard =
        probeCard.duts.length === probeCard.width * probeCard.height;

      ctx.save();
      for (let i = 0; i < stampedCount; i++) {
        const s = shots[i];
        const hasOut = s.outWaferCount > 0;
        const bx = toScreenX(s.sx);
        const by = toScreenY(s.sy);
        const bw = probeCard.width * scale;
        const bh = probeCard.height * scale;

        if (bx + bw >= 0 && by + bh >= 0 && bx <= canvasSize.w && by <= canvasSize.h) {
          ctx.strokeStyle = hasOut
            ? isDarkTheme
              ? 'rgba(251, 113, 133, 0.85)'
              : 'rgba(225, 29, 72, 0.78)'
            : isRectProbeCard
              ? isDarkTheme
                ? 'rgba(96, 165, 250, 0.62)'
                : 'rgba(30, 64, 175, 0.52)'
              : isDarkTheme
                ? 'rgba(96, 165, 250, 0.45)'
                : 'rgba(37, 99, 235, 0.42)';
          ctx.lineWidth = compact ? 0.9 : scale >= 5 ? 1.35 : 0.85;
          ctx.strokeRect(bx, by, bw, bh);
        }

        if (hasOut && scale >= 2.2) {
          ctx.fillStyle = 'rgba(244, 63, 94, 0.24)';
          for (const dc of s.dutContacts) {
            if (!dc.insideWafer) {
              ctx.fillRect(toScreenX(dc.x), toScreenY(dc.y), scale, scale);
            }
          }
        }

        if (!compact && scale >= 18) {
          ctx.fillStyle = isDarkTheme ? 'rgba(255,255,255,0.82)' : 'rgba(15,23,42,0.78)';
          ctx.font = `600 ${Math.min(11, Math.floor(scale * 0.36))}px ui-sans-serif, system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          for (const dc of s.dutContacts) {
            ctx.fillText(
              `D${dc.dutNumber}`,
              toScreenX(dc.x + 0.5),
              toScreenY(dc.y + 0.5)
            );
          }
        }
      }
      ctx.restore();
    }

    // 5. Draw Trajectory Line up to `stampedCount`
    if (stampedCount > 1 && showTspPath) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(shotScreenCenters[0].px, shotScreenCenters[0].py);
      for (let i = 1; i < stampedCount; i++) {
        ctx.lineTo(shotScreenCenters[i].px, shotScreenCenters[i].py);
      }
      ctx.strokeStyle = isDarkTheme
        ? 'rgba(56, 189, 248, 0.62)'
        : 'rgba(37, 99, 235, 0.55)';
      ctx.lineWidth = compact ? 1.0 : shots.length > 800 && zoom < 1.8 ? 0.9 : 1.5;
      ctx.stroke();
      ctx.restore();
    }

    // 6. Draw Stamped Shot Sequence Numbers (1 .. stampedCount)
    if (stampedCount > 0 && showSeqNumbers) {
      const shotSpanPx = Math.max(probeCard.width, probeCard.height) * scale;
      const stepStride =
        shotSpanPx >= 13
          ? 1
          : shotSpanPx >= 8
            ? 2
            : shotSpanPx >= 5
              ? 5
              : 10;

      const fontSize = compact
        ? Math.max(7.5, Math.min(10, shotSpanPx * 0.44))
        : Math.max(8.5, Math.min(12, shotSpanPx * 0.42));

      ctx.save();
      ctx.font = `700 ${fontSize}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (let i = 0; i < stampedCount; i++) {
        const { shot, px, py } = shotScreenCenters[i];
        const isEdgeSeq = i === 0 || i === stampedCount - 1;
        if (!isEdgeSeq && i % stepStride !== 0) continue;
        if (px < -20 || py < -20 || px > canvasSize.w + 20 || py > canvasSize.h + 20) {
          continue;
        }

        const label = String(shot.sequence);
        const pillW = Math.max(fontSize + 5, label.length * (fontSize * 0.62) + 6);
        const pillH = fontSize + 4;

        ctx.fillStyle =
          i === 0
            ? '#1d4ed8'
            : i === stampedCount - 1 && isAnimatingPartial
              ? '#059669'
              : shot.outWaferCount > 0
                ? '#be123c'
                : isDarkTheme
                  ? 'rgba(15, 23, 42, 0.88)'
                  : 'rgba(15, 23, 42, 0.82)';

        ctx.beginPath();
        ctx.roundRect(px - pillW / 2, py - pillH / 2, pillW, pillH, 4);
        ctx.fill();

        ctx.strokeStyle =
          i === 0
            ? '#93c5fd'
            : shot.outWaferCount > 0
              ? '#fda4af'
              : 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = 0.8;
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.fillText(label, px, py + 0.5);
      }
      ctx.restore();
    }

    // 7. Draw Live Moving Probe Card Head during Animation (`isAnimatingPartial`)!
    if (isAnimatingPartial && shots[stampedCount]) {
      const nextShot = shots[stampedCount];
      const prevShot = stampedCount > 0 ? shots[stampedCount - 1] : null;
      const frac = playbackPos - stampedCount; // [0, 1)

      // Smooth travel during [0, 0.72], Touchdown Flash during [0.72, 1.0)
      const moveRatio = prevShot ? Math.min(1, frac / 0.72) : 1;
      const ease =
        moveRatio < 0.5
          ? 2 * moveRatio * moveRatio
          : 1 - Math.pow(-2 * moveRatio + 2, 2) / 2;

      const curSx = prevShot
        ? prevShot.sx + (nextShot.sx - prevShot.sx) * ease
        : nextShot.sx;
      const curSy = prevShot
        ? prevShot.sy + (nextShot.sy - prevShot.sy) * ease
        : nextShot.sy;

      const curCenterX = prevShot
        ? prevShot.centerX + (nextShot.centerX - prevShot.centerX) * ease
        : nextShot.centerX;
      const curCenterY = prevShot
        ? prevShot.centerY + (nextShot.centerY - prevShot.centerY) * ease
        : nextShot.centerY;

      const isTouchingDown = !prevShot || frac >= 0.72;
      const headScreenX = toScreenX(curCenterX + 0.5);
      const headScreenY = toScreenY(curCenterY + 0.5);

      ctx.save();

      // Active travel segment from prevShot -> moving Probe Head
      if (prevShot && showTspPath) {
        const prevPx = toScreenX(prevShot.centerX + 0.5);
        const prevPy = toScreenY(prevShot.centerY + 0.5);
        ctx.beginPath();
        ctx.moveTo(prevPx, prevPy);
        ctx.lineTo(headScreenX, headScreenY);
        ctx.strokeStyle = '#06b6d4';
        ctx.lineWidth = 2.4;
        ctx.setLineDash([5, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Draw each DUT cell of the moving Probe Card Head
      for (const dut of probeCard.duts) {
        const cellX = toScreenX(curSx + dut.dx);
        const cellY = toScreenY(curSy + dut.dy);

        ctx.fillStyle = isTouchingDown
          ? 'rgba(16, 185, 129, 0.52)'
          : 'rgba(6, 182, 212, 0.34)';
        ctx.fillRect(cellX, cellY, scale, scale);

        ctx.strokeStyle = isTouchingDown ? '#10b981' : '#0284c7';
        ctx.lineWidth = isTouchingDown ? 2.2 : 1.6;
        ctx.strokeRect(cellX, cellY, scale, scale);

        if (scale >= 8.5) {
          ctx.fillStyle = '#ffffff';
          ctx.font = `700 ${Math.max(8, Math.min(11, scale * 0.42))}px ui-sans-serif, system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            String(dut.dutNumber),
            cellX + scale / 2,
            cellY + scale / 2
          );
        }
      }

      // Outer Probe Card Head Frame + Touchdown Pulse Ring
      const frameX = toScreenX(curSx);
      const frameY = toScreenY(curSy);
      const frameW = probeCard.width * scale;
      const frameH = probeCard.height * scale;
      ctx.strokeStyle = isTouchingDown ? '#34d399' : '#38bdf8';
      ctx.lineWidth = 2.2;
      ctx.strokeRect(frameX - 1.5, frameY - 1.5, frameW + 3, frameH + 3);

      if (isTouchingDown) {
        const rawPulseT = prevShot ? (frac - 0.72) / 0.28 : frac;
        const pulseT = Math.max(0, Math.min(1, rawPulseT));
        const pulseR = Math.max(
          2,
          Math.max(frameW, frameH) * (0.55 + pulseT * 0.45) + 6
        );
        ctx.beginPath();
        ctx.arc(headScreenX, headScreenY, pulseR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(16, 185, 129, ${Math.max(0, 0.85 - pulseT * 0.85)})`;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }

      // Floating `#nextSequence` Probe Head Tag
      const headLabel = isTouchingDown
        ? `착지 #${nextShot.sequence}`
        : `이동 → #${nextShot.sequence}`;
      ctx.font = '700 11px ui-sans-serif, system-ui, sans-serif';
      const tagW = headLabel.length * 7.2 + 12;
      const tagH = 19;
      const tagY = Math.max(14, frameY - 14);
      ctx.fillStyle = isTouchingDown ? '#059669' : '#0284c7';
      ctx.beginPath();
      ctx.roundRect(headScreenX - tagW / 2, tagY - tagH / 2, tagW, tagH, 5);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(headLabel, headScreenX, tagY + 0.5);

      ctx.restore();
    }

    // 8. Highlight Hovered Shot or Hovered Die
    if (hovered?.mode === 'shot-seq' && hovered.shot) {
      const hs = hovered.shot;
      ctx.save();
      for (const dc of hs.dutContacts) {
        const cx = toScreenX(dc.x);
        const cy = toScreenY(dc.y);
        ctx.fillStyle = dc.insideWafer
          ? 'rgba(59, 130, 246, 0.36)'
          : 'rgba(244, 63, 94, 0.38)';
        ctx.fillRect(cx, cy, scale, scale);
        ctx.strokeStyle = dc.insideWafer ? '#2563eb' : '#e11d48';
        ctx.lineWidth = 1.8;
        ctx.strokeRect(cx, cy, scale, scale);

        if (scale >= 9) {
          ctx.fillStyle = '#ffffff';
          ctx.font = `700 ${Math.max(8, Math.min(12, scale * 0.44))}px ui-sans-serif, system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`${dc.dutNumber}`, cx + scale / 2, cy + scale / 2);
        }
      }

      const hpx = toScreenX(hs.centerX + 0.5);
      const hpy = toScreenY(hs.centerY + 0.5);
      const lbl = `#${hs.sequence}`;
      ctx.font = '700 11.5px ui-sans-serif, system-ui, sans-serif';
      const pw = lbl.length * 7.2 + 10;
      const ph = 18;
      ctx.fillStyle = '#2563eb';
      ctx.beginPath();
      ctx.roundRect(hpx - pw / 2, hpy - ph / 2, pw, ph, 5);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(lbl, hpx, hpy + 0.5);
      ctx.restore();
    } else if (hovered?.mode === 'die-coord' && hovered.die) {
      const hd = hovered.die;
      ctx.save();
      const cx = toScreenX(hd.x);
      const cy = toScreenY(hd.y);
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 2;
      ctx.strokeRect(cx - 0.5, cy - 0.5, scale + 1, scale + 1);
      ctx.restore();
    }
    } catch (drawErr) {
      console.error('Canvas draw error:', drawErr);
    }
  }, [
    canvasSize,
    wafer.dies,
    waferGeom,
    probeCard,
    result,
    shotTouchedDieIndices,
    transform,
    shotScreenCenters,
    stampedCount,
    playbackPos,
    isAnimatingPartial,
    showSeqNumbers,
    showTspPath,
    showShotBoxes,
    hovered,
    compact,
    zoom,
    totalShots,
  ]);

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLCanvasElement>) => {
      if (compact) return;
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      const factor = e.deltaY < 0 ? 1.22 : 1 / 1.22;
      setZoom((prevZoom) => {
        const nextZoom = Math.max(0.85, Math.min(22, prevZoom * factor));
        const ratio = nextZoom / prevZoom;
        setPan((prevPan) => ({
          x: mx - canvasSize.w / 2 - (mx - canvasSize.w / 2 - prevPan.x) * ratio,
          y: my - canvasSize.h / 2 - (my - canvasSize.h / 2 - prevPan.y) * ratio,
        }));
        return nextZoom;
      });
    },
    [compact, canvasSize]
  );

  const handleMouseDown = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (compact) return;
      isDraggingRef.current = true;
      dragStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        panX: pan.x,
        panY: pan.y,
      };
    },
    [compact, pan]
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      if (!compact && isDraggingRef.current) {
        const dx = e.clientX - dragStartRef.current.x;
        const dy = e.clientY - dragStartRef.current.y;
        setPan({
          x: dragStartRef.current.panX + dx,
          y: dragStartRef.current.panY + dy,
        });
        setHovered(null);
        return;
      }

      // 1st Priority: Hit-test currently visible Shot Sequence Numbers (1 .. stampedCount)
      if (stampedCount > 0) {
        const hitRadius = compact ? 11 : Math.max(12, Math.min(18, transform.scale * 0.8));
        const hitR2 = hitRadius * hitRadius;
        let nearestShot: PlacedShot | null = null;
        let bestD2 = hitR2;

        for (let i = 0; i < stampedCount; i++) {
          const sc = shotScreenCenters[i];
          if (!sc) continue;
          const dx = mx - sc.px;
          const dy = my - sc.py;
          const d2 = dx * dx + dy * dy;
          if (d2 <= bestD2) {
            bestD2 = d2;
            nearestShot = sc.shot;
          }
        }

        if (nearestShot) {
          setHovered({
            clientX: e.clientX,
            clientY: e.clientY,
            mode: 'shot-seq',
            shot: nearestShot,
          });
          return;
        }
      }

      // 2nd Priority: Hit-test individual Wafer Die coordinate (x, y)
      const gx = transform.toGridX(mx);
      const gy = transform.toGridY(my);
      const die = waferGeom.dieLookup.get(`${gx},${gy}`);
      if (die) {
        const key = `${gx},${gy}`;
        const allTouching = dieToShotsMap.get(key) ?? [];
        const visibleTouching =
          stampedCount < totalShots
            ? allTouching.filter((t) => t.sequence <= stampedCount)
            : allTouching;
        setHovered({
          clientX: e.clientX,
          clientY: e.clientY,
          mode: 'die-coord',
          die: {
            x: gx,
            y: gy,
            isGood: die.isGood,
            contactCount: visibleTouching.length,
            touchingShots: visibleTouching,
          },
        });
        return;
      }

      setHovered(null);
    },
    [compact, stampedCount, totalShots, shotScreenCenters, transform, waferGeom, dieToShotsMap]
  );

  const handleMouseUpOrLeave = useCallback((clearHover: boolean) => {
    isDraggingRef.current = false;
    if (clearHover) setHovered(null);
  }, []);

  // Playback Controls Handlers
  const handleTogglePlay = () => {
    if (totalShots === 0) return;
    if (isPlaying) {
      setIsPlaying(false);
    } else {
      if (playbackPos >= totalShots) {
        setPlaybackPos(0);
      }
      setIsPlaying(true);
    }
  };

  const handleResetStart = () => {
    setIsPlaying(false);
    setPlaybackPos(0);
  };

  const handleStepPrev = () => {
    setIsPlaying(false);
    setPlaybackPos((prev) => Math.max(0, Math.floor(prev) - 1));
  };

  const handleStepNext = () => {
    setIsPlaying(false);
    setPlaybackPos((prev) => Math.min(totalShots, Math.floor(prev) + 1));
  };

  const handleJumpEnd = () => {
    setIsPlaying(false);
    setPlaybackPos(totalShots);
  };

  const activeShotInfo =
    totalShots > 0 && stampedCount > 0
      ? result?.shots[Math.min(totalShots - 1, stampedCount - 1)]
      : null;

  const tooltipStyle = useMemo(() => {
    if (!hovered) return undefined;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const estW = hovered.mode === 'shot-seq' ? 320 : 250;
    const estH = hovered.mode === 'shot-seq' ? 255 : 135;

    let left = hovered.clientX + 16;
    let top = hovered.clientY + 14;
    if (left + estW > vw - 12) left = Math.max(12, hovered.clientX - estW - 14);
    if (top + estH > vh - 12) top = Math.max(12, vh - estH - 12);

    return { left, top };
  }, [hovered]);

  return (
    <div className={`ws-map-container${compact ? ' is-compact' : ''}`}>
      {/* Canvas Stage */}
      <div ref={stageRef} className="ws-map-stage">
        {!compact ? (
          <div className="ws-map-toolbar">
            <HStack gap={1} vAlign="center" style={{ flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`ws-layer-pill${showSeqNumbers ? ' is-on' : ''}`}
                onClick={() => setShowSeqNumbers((v) => !v)}
              >
                순서 숫자
              </button>
              <button
                type="button"
                className={`ws-layer-pill${showTspPath ? ' is-on' : ''}`}
                onClick={() => setShowTspPath((v) => !v)}
              >
                이동 경로
              </button>
              <button
                type="button"
                className={`ws-layer-pill${showShotBoxes ? ' is-on' : ''}`}
                onClick={() => setShowShotBoxes((v) => !v)}
              >
                Shot 영역
              </button>
              <span className="ws-toolbar-sep" />
              <Button
                size="sm"
                variant="secondary"
                icon={<ZoomIn size={13} />}
                label="확대"
                onClick={() => setZoom((z) => Math.min(22, z * 1.35))}
              />
              <Button
                size="sm"
                variant="secondary"
                icon={<ZoomOut size={13} />}
                label="축소"
                onClick={() => setZoom((z) => Math.max(0.85, z / 1.35))}
              />
              <Button
                size="sm"
                variant="secondary"
                icon={<Maximize2 size={13} />}
                label={`${Math.round(zoom * 100)}% 초기화`}
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
              />
            </HStack>
          </div>
        ) : (
          onExpandClick && (
            <button
              type="button"
              className="ws-compact-expand-btn"
              onClick={onExpandClick}
              title="크게보기 모달을 열어 Shot 이동 애니메이션 재생 및 상세 확인"
            >
              <Maximize2 size={11} />
              <span>크게보기</span>
            </button>
          )
        )}

        {!compact && (
          <div className="ws-map-legend">
            <span className="ws-legend-item">
              <i className="ws-dot is-good1" /> 1회 콘택
            </span>
            <span className="ws-legend-item">
              <i className="ws-dot is-dup2" /> 중복(2회)
            </span>
            <span className="ws-legend-item">
              <i className="ws-dot is-dup3" /> 중복(3회+)
            </span>
            <span className="ws-legend-item">
              <i className="ws-dot is-fail" /> L1 불량
            </span>
            <span className="ws-legend-item">
              <i className="ws-dot is-out" /> 외부 이탈
            </span>
            <span className="ws-legend-hint">
              휠: 줌 · 드래그: 이동 · <strong>순서 숫자 호버: 좌표 상세</strong>
            </span>
          </div>
        )}

        <canvas
          ref={canvasRef}
          className="ws-map-canvas"
          onWheel={handleWheel}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={() => handleMouseUpOrLeave(false)}
          onMouseLeave={() => handleMouseUpOrLeave(true)}
        />
      </div>

      {/* Bottom Prober Shot Animation Transport Dock (Full Map & L2 Expand Modal only) */}
      {!compact && totalShots > 0 && (
        <div className="ws-playback-dock">
          {/* Transport Button Set */}
          <HStack gap={1} vAlign="center">
            <IconButton
              size="sm"
              variant="secondary"
              icon={<SkipBack size={14} />}
              label="처음으로 (0 Shot)"
              tooltip="처음으로 초기화 (0 Shot)"
              onClick={handleResetStart}
            />
            <IconButton
              size="sm"
              variant="secondary"
              icon={<ChevronLeft size={15} />}
              label="이전 Shot"
              tooltip="이전 Shot (-1)"
              isDisabled={stampedCount <= 0}
              onClick={handleStepPrev}
            />
            <Button
              size="sm"
              variant="primary"
              icon={isPlaying ? <Pause size={14} /> : <Play size={14} />}
              label={
                isPlaying
                  ? '일시정지'
                  : playbackPos >= totalShots
                    ? '처음부터 재생'
                    : '계속 재생'
              }
              onClick={handleTogglePlay}
            />
            <IconButton
              size="sm"
              variant="secondary"
              icon={<ChevronRight size={15} />}
              label="다음 Shot"
              tooltip="다음 Shot (+1)"
              isDisabled={stampedCount >= totalShots}
              onClick={handleStepNext}
            />
            <IconButton
              size="sm"
              variant="secondary"
              icon={<SkipForward size={14} />}
              label="끝으로 (전체 보기)"
              tooltip="끝으로 이동 (전체 완료 맵 보기)"
              onClick={handleJumpEnd}
            />
            <button
              type="button"
              className={`ws-layer-pill${isLooping ? ' is-on' : ''}`}
              onClick={() => setIsLooping((v) => !v)}
              title="끝까지 재생 후 자동으로 다시 처음부터 반복 재생"
            >
              <Repeat size={12} style={{ verticalAlign: '-2px', marginRight: 3 }} />
              반복
            </button>
          </HStack>

          {/* Timeline Scrubber & Live Shot Status */}
          <div className="ws-playback-scrubber">
            <input
              type="range"
              className="ws-playback-range"
              min={0}
              max={totalShots}
              step={1}
              value={stampedCount}
              aria-label="Shot 애니메이션 진행 슬라이더"
              onChange={(e) => {
                setIsPlaying(false);
                setPlaybackPos(Number(e.target.value));
              }}
            />
            <div className="ws-playback-readout">
              <strong>
                Shot {stampedCount.toLocaleString()} / {totalShots.toLocaleString()}
              </strong>
              {activeShotInfo ? (
                <span>
                  (X: {activeShotInfo.sx}, Y: {activeShotInfo.sy})
                </span>
              ) : (
                <span>대기 상태</span>
              )}
            </div>
          </div>

          {/* Playback Speed Selector */}
          <HStack gap={0.5} vAlign="center">
            <span className="ws-speed-label">배속</span>
            {SPEED_OPTIONS.map((spd) => (
              <button
                key={spd}
                type="button"
                className={`ws-speed-pill${playbackSpeed === spd ? ' is-active' : ''}`}
                onClick={() => setPlaybackSpeed(spd)}
              >
                {spd}×
              </button>
            ))}
          </HStack>
        </div>
      )}

      {/* Portal Hover HUD Tooltip */}
      {hovered &&
        tooltipStyle &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="ws-hover-hud"
            style={{ left: tooltipStyle.left, top: tooltipStyle.top }}
          >
            {hovered.mode === 'shot-seq' && hovered.shot ? (
              <div className="ws-hud-inner">
                <div className="ws-hud-header">
                  <HStack gap={1.5} vAlign="center" hAlign="between">
                    <Badge
                      variant="blue"
                      label={`Shot #${hovered.shot.sequence} / ${result?.totalShots ?? 0}`}
                    />
                    <span className="ws-hud-sub">{wafer.name}</span>
                  </HStack>
                </div>

                <div className="ws-hud-kv-grid">
                  <div>
                    <span>기준(Anchor) 좌표</span>
                    <strong>
                      (X: {hovered.shot.sx}, Y: {hovered.shot.sy})
                    </strong>
                  </div>
                  <div>
                    <span>내부 진입 / 외부 이탈</span>
                    <strong>
                      내부 {hovered.shot.inWaferCount}P ·{' '}
                      <em
                        className={
                          hovered.shot.outWaferCount > 0 ? 'is-warn' : 'is-ok'
                        }
                      >
                        이탈 {hovered.shot.outWaferCount}P
                      </em>
                    </strong>
                  </div>
                </div>

                <div className="ws-hud-dut-title">
                  DUT별 콘택 좌표 상세 (총 {hovered.shot.dutContacts.length} Para)
                </div>
                <div className="ws-hud-dut-grid">
                  {hovered.shot.dutContacts.slice(0, 16).map((dc) => (
                    <div
                      key={dc.dutNumber}
                      className={`ws-hud-dut-chip${
                        !dc.insideWafer
                          ? ' is-out'
                          : !dc.isTargetGood
                            ? ' is-fail'
                            : dc.totalDieContacts > 1
                              ? ' is-dup'
                              : ' is-ok'
                      }`}
                    >
                      <span className="d-no">DUT {dc.dutNumber}</span>
                      <span className="d-xy">
                        ({dc.x},{dc.y})
                      </span>
                      <span className="d-st">
                        {!dc.insideWafer
                          ? '외부이탈'
                          : !dc.isTargetGood
                            ? 'L1불량'
                            : dc.totalDieContacts > 1
                              ? `중복(${dc.totalDieContacts}회)`
                              : '1회'}
                      </span>
                    </div>
                  ))}
                </div>
                {hovered.shot.dutContacts.length > 16 && (
                  <div className="ws-hud-more">
                    외 {hovered.shot.dutContacts.length - 16}개 추가 DUT 포함 (확대 시 맵에 번호 표시)
                  </div>
                )}
              </div>
            ) : hovered.mode === 'die-coord' && hovered.die ? (
              <div className="ws-hud-inner">
                <div className="ws-hud-header">
                  <HStack gap={1.5} vAlign="center" hAlign="between">
                    <Badge
                      variant={hovered.die.isGood ? 'teal' : 'neutral'}
                      label={`칩 좌표 (X: ${hovered.die.x}, Y: ${hovered.die.y})`}
                    />
                    <span className="ws-hud-sub">
                      {hovered.die.isGood ? '양품(Good)' : 'L1 불량(제외)'}
                    </span>
                  </HStack>
                </div>
                <div className="ws-hud-kv-single">
                  <div>
                    누적 콘택 횟수:{' '}
                    <strong>
                      {hovered.die.contactCount}회{' '}
                      {hovered.die.contactCount > 1
                        ? `(중복 +${hovered.die.contactCount - 1}회)`
                        : ''}
                    </strong>
                  </div>
                  {hovered.die.touchingShots.length > 0 && (
                    <div className="ws-hud-shot-refs">
                      방문 Shot:{' '}
                      {hovered.die.touchingShots
                        .map((t) => `Shot #${t.sequence} (DUT ${t.dutNumber})`)
                        .join(', ')}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>,
          document.body
        )}
    </div>
  );
});
