import { useEffect, useRef, useState, useCallback } from 'react';
import { useTheme } from '@astryxdesign/core/theme';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import type { SiteEntry, WaferCoord } from '../types';

export interface WaferCoordMapCanvasProps {
  coords: WaferCoord[];
  selectedCoordIds: Set<string>;
  focusedCoordId: string;
  sites: SiteEntry[];
  configuredCoordIds: Set<string>;
  onToggleCoord: (coordId: string) => void;
  onFocusCoord: (coordId: string) => void;
}

const SITE_COLOR_TOKENS = [
  '--color-data-categorical-teal',
  '--color-data-categorical-purple',
  '--color-data-categorical-orange',
  '--color-data-categorical-pink',
  '--color-data-categorical-green',
] as const;

export function WaferCoordMapCanvas({
  coords,
  selectedCoordIds,
  focusedCoordId,
  sites,
  configuredCoordIds,
  onToggleCoord,
  onFocusCoord,
}: WaferCoordMapCanvasProps) {
  const { token, mode } = useTheme();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoveredCoord, setHoveredCoord] = useState<WaferCoord | null>(null);

  const canvasSize = 276;

  // Map coordId -> site index for color indicator
  const coordSiteIndex = useCallback(
    (coordId: string): number => {
      return sites.findIndex((s) => s.coordIds.includes(coordId));
    },
    [sites]
  );

  const getDieRect = useCallback((coord: WaferCoord) => {
    const center = canvasSize / 2;
    const cellSize = 31;
    const gap = 3;
    const drawSize = cellSize - gap;
    const px = center + coord.x * cellSize - drawSize / 2;
    // Y increases upward -> subtract y
    const py = center - coord.y * cellSize - drawSize / 2;
    return { x: px, y: py, w: drawSize, h: drawSize };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = canvasSize * dpr;
    canvas.height = canvasSize * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bgSurface = token('--color-background-surface');
    const bgBody = token('--color-background-body');
    const borderCol = token('--color-border');
    const textPrimary = token('--color-text-primary');
    const textSecondary = token('--color-text-secondary');
    const blueCol = token('--color-data-categorical-blue');
    const orangeCol = token('--color-data-categorical-orange');
    const greenCol = token('--color-data-categorical-green');

    ctx.clearRect(0, 0, canvasSize, canvasSize);
    ctx.fillStyle = bgSurface;
    ctx.fillRect(0, 0, canvasSize, canvasSize);

    const cx = canvasSize / 2;
    const cy = canvasSize / 2;
    const waferRadius = 126;

    // Wafer circle body
    ctx.beginPath();
    ctx.arc(cx, cy, waferRadius, 0, Math.PI * 2);
    ctx.fillStyle = bgBody;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = borderCol;
    ctx.stroke();

    // Bottom wafer notch
    ctx.beginPath();
    ctx.arc(cx, cy + waferRadius, 5, Math.PI, 0, false);
    ctx.fillStyle = bgSurface;
    ctx.fill();
    ctx.strokeStyle = borderCol;
    ctx.stroke();

    // Subtle crosshair axes
    ctx.save();
    ctx.strokeStyle = borderCol;
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - waferRadius + 8, cy);
    ctx.lineTo(cx + waferRadius - 8, cy);
    ctx.moveTo(cx, cy - waferRadius + 8);
    ctx.lineTo(cx, cy + waferRadius - 8);
    ctx.stroke();
    ctx.restore();

    // Axis labels
    ctx.fillStyle = textSecondary;
    ctx.font = '600 9px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('+Y', cx, 10);
    ctx.fillText('+X', canvasSize - 10, cy);

    // Draw dies
    for (const coord of coords) {
      const { x, y, w, h } = getDieRect(coord);
      const isSelected = selectedCoordIds.has(coord.id);
      const isFocused = focusedCoordId === coord.id;
      const isHovered = hoveredCoord?.id === coord.id;
      const siteIdx = coordSiteIndex(coord.id);
      const isConfigured = configuredCoordIds.has(coord.id);

      // Base die fill
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 4);

      if (isSelected) {
        ctx.fillStyle = blueCol;
        ctx.globalAlpha = isFocused ? 0.92 : 0.78;
        ctx.fill();
        ctx.globalAlpha = 1;
      } else if (siteIdx >= 0) {
        const siteToken = SITE_COLOR_TOKENS[siteIdx % SITE_COLOR_TOKENS.length];
        ctx.fillStyle = token(siteToken);
        ctx.globalAlpha = 0.22;
        ctx.fill();
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = bgSurface;
        ctx.fill();
      }

      // Die border
      if (isFocused) {
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = orangeCol;
      } else if (isHovered) {
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = blueCol;
      } else if (siteIdx >= 0) {
        const siteToken = SITE_COLOR_TOKENS[siteIdx % SITE_COLOR_TOKENS.length];
        ctx.lineWidth = 1.3;
        ctx.strokeStyle = token(siteToken);
      } else {
        ctx.lineWidth = 1;
        ctx.strokeStyle = borderCol;
      }
      ctx.stroke();

      // Coord text
      ctx.fillStyle = isSelected ? bgSurface : textPrimary;
      ctx.font = isFocused ? '700 9px system-ui, sans-serif' : '500 8.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${coord.x},${coord.y}`, x + w / 2, y + h / 2);

      // Configured offset indicator dot (top-right corner)
      if (isConfigured) {
        ctx.beginPath();
        ctx.arc(x + w - 3.5, y + 3.5, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = greenCol;
        ctx.fill();
      }
    }
  }, [
    coords,
    selectedCoordIds,
    focusedCoordId,
    hoveredCoord,
    configuredCoordIds,
    coordSiteIndex,
    getDieRect,
    token,
    mode,
  ]);

  const hitTest = useCallback(
    (clientX: number, clientY: number): WaferCoord | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const mx = ((clientX - rect.left) / rect.width) * canvasSize;
      const my = ((clientY - rect.top) / rect.height) * canvasSize;
      for (const coord of coords) {
        const box = getDieRect(coord);
        if (mx >= box.x && mx <= box.x + box.w && my >= box.y && my <= box.y + box.h) {
          return coord;
        }
      }
      return null;
    },
    [coords, getDieRect]
  );

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const hit = hitTest(e.clientX, e.clientY);
    if (!hit) return;
    onToggleCoord(hit.id);
    onFocusCoord(hit.id);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    setHoveredCoord(hitTest(e.clientX, e.clientY));
  };

  return (
    <VStack gap={2} hAlign="center" width="100%">
      <HStack gap={2} hAlign="between" vAlign="center" width="100%">
        <HStack gap={1.5} vAlign="center">
          <Text type="supporting" weight="semibold">
            Wafer Map (200mm)
          </Text>
          <Badge variant="blue" label={`선택 ${selectedCoordIds.size}개`} />
        </HStack>
        <Badge
          variant="neutral"
          label={
            hoveredCoord
              ? `Hover (${hoveredCoord.x}, ${hoveredCoord.y})`
              : `기준 (${focusedCoordId})`
          }
        />
      </HStack>

      {/* @astryx-allow: wafer-map-canvas */}
      <canvas
        ref={canvasRef}
        width={canvasSize}
        height={canvasSize}
        onClick={handleClick}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoveredCoord(null)}
        aria-label="Wafer 좌표 선택 맵"
        role="img"
      />

      <HStack gap={3} vAlign="center" hAlign="center">
        <HStack gap={1} vAlign="center">
          <StatusDot variant="accent" label="선택 좌표" />
          <Text type="supporting" color="secondary">
            선택 좌표
          </Text>
        </HStack>
        <HStack gap={1} vAlign="center">
          <StatusDot variant="warning" label="현재 편집 좌표" />
          <Text type="supporting" color="secondary">
            편집 중
          </Text>
        </HStack>
        <HStack gap={1} vAlign="center">
          <StatusDot variant="success" label="Offset 저장됨" />
          <Text type="supporting" color="secondary">
            Offset 반영
          </Text>
        </HStack>
      </HStack>
    </VStack>
  );
}
