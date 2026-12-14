import { useEffect, useRef, useState, useCallback } from 'react';
import { useTheme } from '@astryxdesign/core/theme';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Card } from '@astryxdesign/core/Card';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Maximize2, ZoomIn, ZoomOut, Focus } from 'lucide-react';
import {
  MODULE_LENGTH,
  MODULE_WIDTH,
  computeEffectiveCoord,
  type ModuleItem,
} from '../types';

export interface ModuleOffsetCanvasProps {
  modules: ModuleItem[];
  selectedModuleId: string | null;
  draftOffsetX: number;
  draftOffsetY: number;
  viewMode: 'overview' | 'zoomed';
  onViewModeChange: (mode: 'overview' | 'zoomed') => void;
  onSelectModule: (moduleId: string) => void;
}

interface CameraRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Unified Interactive Coordinate Canvas for Step 2:
 * - Overview mode: Displays all 50 modules at exact bottom-left (x, y) in Cartesian space (+X right, +Y up),
 *   2000x54 (angle 0°) and 54x2000 (angle 270°).
 * - Zoomed mode: Smoothly zooms right into the selected module on the SAME coordinate canvas,
 *   revealing the detailed long rectangle + 4 square pads (P1~P4) moving live with Offset X/Y.
 */
export function ModuleOffsetCanvas({
  modules,
  selectedModuleId,
  draftOffsetX,
  draftOffsetY,
  viewMode,
  onViewModeChange,
  onSelectModule,
}: ModuleOffsetCanvasProps) {
  const { token, mode } = useTheme();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [zoomFactor, setZoomFactor] = useState<number>(1);

  const canvasW = 520;
  const canvasH = 310;

  const selectedModule = selectedModuleId
    ? modules.find((m) => m.id === selectedModuleId) ?? null
    : null;

  // Compute bounding box for all 50 modules (overview camera)
  const getOverviewCamera = useCallback((): CameraRect => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const m of modules) {
      const w = m.angle === 270 ? MODULE_WIDTH : MODULE_LENGTH;
      const h = m.angle === 270 ? MODULE_LENGTH : MODULE_WIDTH;
      minX = Math.min(minX, m.x);
      maxX = Math.max(maxX, m.x + w);
      minY = Math.min(minY, m.y);
      maxY = Math.max(maxY, m.y + h);
    }
    const padX = 700;
    const padY = 700;
    return {
      minX: minX - padX,
      maxX: maxX + padX,
      minY: minY - padY,
      maxY: maxY + padY,
    };
  }, [modules]);

  // Compute zoomed camera tightly framing the selected module so its 4 pads & offsets are clearly visible
  const getZoomedCamera = useCallback(
    (mod: ModuleItem, zFactor: number): CameraRect => {
      const isVert = mod.angle === 270;
      const w = isVert ? MODULE_WIDTH : MODULE_LENGTH;
      const h = isVert ? MODULE_LENGTH : MODULE_WIDTH;
      const cx = mod.x + w / 2;
      const cy = mod.y + h / 2;

      // Span around the module center (adjusted by user zoomFactor)
      const baseHalfW = (isVert ? 900 : 1350) / zFactor;
      const baseHalfH = (isVert ? 1350 : 650) / zFactor;

      return {
        minX: cx - baseHalfW,
        maxX: cx + baseHalfW,
        minY: cy - baseHalfH,
        maxY: cy + baseHalfH,
      };
    },
    []
  );

  // Smooth animated camera state stored in ref
  const currentCamRef = useRef<CameraRect | null>(null);
  const targetCamRef = useRef<CameraRect>(getOverviewCamera());
  const rafRef = useRef<number | null>(null);

  // Helper to map world <-> canvas using a given camera
  const buildTransform = useCallback((cam: CameraRect) => {
    const marginLeft = 44;
    const marginRight = 18;
    const marginTop = 20;
    const marginBottom = 28;
    const plotW = canvasW - marginLeft - marginRight;
    const plotH = canvasH - marginTop - marginBottom;

    const spanX = Math.max(1, cam.maxX - cam.minX);
    const spanY = Math.max(1, cam.maxY - cam.minY);
    const scale = Math.min(plotW / spanX, plotH / spanY);

    const contentW = spanX * scale;
    const contentH = spanY * scale;
    const originLeft = marginLeft + (plotW - contentW) / 2;
    const originBottom = canvasH - marginBottom - (plotH - contentH) / 2;

    const toCanvasX = (wx: number) => originLeft + (wx - cam.minX) * scale;
    // Cartesian Y: upward is +
    const toCanvasY = (wy: number) => originBottom - (wy - cam.minY) * scale;

    return {
      toCanvasX,
      toCanvasY,
      scale,
      marginLeft,
      marginBottom,
      marginTop,
      marginRight,
    };
  }, []);

  // Draw frame for any interpolated camera
  const drawFrame = useCallback(
    (cam: CameraRect, zoomProgress: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      canvas.width = canvasW * dpr;
      canvas.height = canvasH * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const bgSurface = token('--color-background-surface');
      const bgBody = token('--color-background-body');
      const borderCol = token('--color-border');
      const textPrimary = token('--color-text-primary');
      const textSecondary = token('--color-text-secondary');
      const blueCol = token('--color-data-categorical-blue');
      const orangeCol = token('--color-data-categorical-orange');
      const tealCol = token('--color-data-categorical-teal');
      const redCol = token('--color-data-categorical-red');

      ctx.fillStyle = bgBody;
      ctx.fillRect(0, 0, canvasW, canvasH);

      const { toCanvasX, toCanvasY, scale, marginLeft, marginBottom } =
        buildTransform(cam);

      // Clip plotting area
      ctx.save();
      ctx.beginPath();
      ctx.rect(marginLeft, 12, canvasW - marginLeft - 12, canvasH - marginBottom - 12);
      ctx.clip();

      // Dynamic background coordinate grid lines
      const span = Math.max(cam.maxX - cam.minX, cam.maxY - cam.minY);
      const gridStep = span > 8000 ? 2000 : span > 3000 ? 1000 : 250;

      ctx.strokeStyle = borderCol;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 1;
      const startGX = Math.floor(cam.minX / gridStep) * gridStep;
      for (let gx = startGX; gx <= cam.maxX; gx += gridStep) {
        const px = toCanvasX(gx);
        ctx.beginPath();
        ctx.moveTo(px, 12);
        ctx.lineTo(px, canvasH - marginBottom);
        ctx.stroke();
      }
      const startGY = Math.floor(cam.minY / gridStep) * gridStep;
      for (let gy = startGY; gy <= cam.maxY; gy += gridStep) {
        const py = toCanvasY(gy);
        ctx.beginPath();
        ctx.moveTo(marginLeft, py);
        ctx.lineTo(canvasW - 12, py);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // Draw all 50 modules in the coordinate space
      for (const m of modules) {
        const isSelected = m.id === selectedModuleId;
        const isVert = m.angle === 270;
        const wWorld = isVert ? MODULE_WIDTH : MODULE_LENGTH;
        const hWorld = isVert ? MODULE_LENGTH : MODULE_WIDTH;

        const ox = isSelected ? draftOffsetX : m.offsetX;
        const oy = isSelected ? draftOffsetY : m.offsetY;
        const { effX, effY } = computeEffectiveCoord({
          x: m.x,
          y: m.y,
          angle: m.angle,
          offsetX: ox,
          offsetY: oy,
        });

        // When zoomed into the selected module, give its thin 54µm edge a readable thickness so 4 square pads fit clearly
        const rawW = wWorld * scale;
        const rawH = hWorld * scale;
        const isDetailMode = isSelected && zoomProgress > 0.35;

        const rectW = isDetailMode
          ? isVert
            ? Math.max(36, rawW)
            : Math.max(220, rawW)
          : Math.max(isVert ? 5 : 15, rawW);
        const rectH = isDetailMode
          ? isVert
            ? Math.max(165, rawH)
            : Math.max(36, rawH)
          : Math.max(isVert ? 15 : 5, rawH);

        // Anchor at bottom-left (m.x, m.y) for the module frame
        const baseX = toCanvasX(m.x);
        const baseBottomY = toCanvasY(m.y);
        const baseTopY = baseBottomY - rectH;

        if (isDetailMode) {
          // 1) Detailed long rectangle body (original module frame)
          ctx.fillStyle = bgSurface;
          ctx.fillRect(baseX, baseTopY, rectW, rectH);
          ctx.lineWidth = 2;
          ctx.strokeStyle = orangeCol;
          ctx.strokeRect(baseX, baseTopY, rectW, rectH);

          // Bottom-left anchor dot + coordinate label
          ctx.beginPath();
          ctx.arc(baseX, baseBottomY, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = redCol;
          ctx.fill();
          ctx.fillStyle = textPrimary;
          ctx.font = '700 10px system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(`좌하단 (${m.x}, ${m.y})`, baseX + 6, baseBottomY + 5);

          // 2) Draw 4 square pads inside the long rectangle
          // Offset displacement in pixels:
          // - 0°:   +offsetX => RIGHT (+px), +offsetY => UP (-py)
          // - 270°: +offsetX => RIGHT (+px), +offsetY => DOWN (+py, Y sign flipped!)
          const padScale = Math.max(scale * 1.4, 0.45);
          const shiftPxX = Math.max(-110, Math.min(110, ox * padScale));
          const shiftPxY = isVert
            ? Math.max(-90, Math.min(90, oy * padScale))
            : Math.max(-90, Math.min(90, -oy * padScale));

          const padCount = 4;
          const padSize = Math.min(22, Math.max(14, (isVert ? rectW : rectH) - 10));

          for (let i = 0; i < padCount; i++) {
            const frac = (i + 0.5) / padCount;
            const padCenterX = isVert
              ? baseX + rectW / 2
              : baseX + frac * rectW;
            const padCenterY = isVert
              ? baseBottomY - frac * rectH
              : baseTopY + rectH / 2;

            const origPx = padCenterX - padSize / 2;
            const origPy = padCenterY - padSize / 2;

            // Ghost original pad
            ctx.save();
            ctx.setLineDash([3, 2]);
            ctx.strokeStyle = textSecondary;
            ctx.lineWidth = 1.1;
            ctx.strokeRect(origPx, origPy, padSize, padSize);
            ctx.restore();

            // Live shifted square pad (all 4 move together!)
            const movedPx = origPx + shiftPxX;
            const movedPy = origPy + shiftPxY;

            ctx.fillStyle = blueCol;
            ctx.globalAlpha = 0.88;
            ctx.fillRect(movedPx, movedPy, padSize, padSize);
            ctx.globalAlpha = 1;
            ctx.strokeStyle = textPrimary;
            ctx.lineWidth = 1.3;
            ctx.strokeRect(movedPx, movedPy, padSize, padSize);

            ctx.fillStyle = bgSurface;
            ctx.font = '700 8.5px system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(`P${i + 1}`, movedPx + padSize / 2, movedPy + padSize / 2);

            // Displacement arrow on P1
            if (i === 0 && (Math.abs(shiftPxX) > 1.5 || Math.abs(shiftPxY) > 1.5)) {
              ctx.save();
              ctx.strokeStyle = redCol;
              ctx.lineWidth = 1.8;
              ctx.beginPath();
              ctx.moveTo(padCenterX, padCenterY);
              ctx.lineTo(padCenterX + shiftPxX, padCenterY + shiftPxY);
              ctx.stroke();
              ctx.restore();
            }
          }

          // Module name tag above rectangle
          ctx.fillStyle = textPrimary;
          ctx.font = '700 11px system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(
            `${m.name}  →  적용 좌표 (${effX}, ${effY})`,
            baseX,
            baseTopY - 6
          );
        } else {
          // Overview rectangle representation
          const cx = toCanvasX(effX);
          const cy = toCanvasY(effY) - rectH;
          const hasSavedOffset = m.offsetX !== 0 || m.offsetY !== 0;

          if (isSelected) {
            ctx.fillStyle = redCol;
          } else if (m.isRef) {
            ctx.fillStyle = orangeCol;
          } else if (hasSavedOffset) {
            ctx.fillStyle = tealCol;
          } else if (m.isUsed) {
            ctx.fillStyle = blueCol;
          } else {
            ctx.fillStyle = borderCol;
          }

          ctx.globalAlpha = m.isUsed || isSelected ? 0.9 : 0.4;
          ctx.fillRect(cx, cy, rectW, rectH);
          ctx.globalAlpha = 1;

          if (isSelected || m.isRef) {
            ctx.lineWidth = isSelected ? 2 : 1.3;
            ctx.strokeStyle = isSelected ? textPrimary : orangeCol;
            ctx.strokeRect(cx - 1.5, cy - 1.5, rectW + 3, rectH + 3);
          }
        }
      }

      ctx.restore();

      // Outer Cartesian Axes (+X right, +Y up)
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(marginLeft, 12);
      ctx.lineTo(marginLeft, canvasH - marginBottom);
      ctx.lineTo(canvasW - 12, canvasH - marginBottom);
      ctx.stroke();

      ctx.fillStyle = textSecondary;
      ctx.font = '600 9.5px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('Y (+↑)', 6, 12);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText('X (+→)', canvasW - 12, canvasH - 8);

      // Axis compass overlay when zoomed in (highlights 270° Y-axis inversion!)
      if (selectedModule && zoomProgress > 0.35) {
        const isVert = selectedModule.angle === 270;
        const compX = canvasW - 68;
        const compY = 44;
        const arm = 18;

        ctx.fillStyle = bgSurface;
        ctx.globalAlpha = 0.9;
        ctx.beginPath();
        ctx.roundRect(compX - 24, compY - 28, 82, 60, 6);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = borderCol;
        ctx.lineWidth = 1;
        ctx.stroke();

        // +X arrow
        ctx.strokeStyle = textPrimary;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(compX, compY);
        ctx.lineTo(compX + arm, compY);
        ctx.stroke();
        ctx.fillStyle = textPrimary;
        ctx.font = '700 9.5px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('+X', compX + arm + 3, compY);

        // +Y arrow (UP for 0°, DOWN for 270°)
        const yDir = isVert ? 1 : -1;
        ctx.strokeStyle = isVert ? redCol : blueCol;
        ctx.beginPath();
        ctx.moveTo(compX, compY);
        ctx.lineTo(compX, compY + yDir * arm);
        ctx.stroke();
        ctx.fillStyle = isVert ? redCol : blueCol;
        ctx.textAlign = 'center';
        ctx.fillText(
          isVert ? '+Y (270°↓)' : '+Y (0°↑)',
          compX + 10,
          compY + yDir * (arm + 9)
        );
      }

      // Bottom coordinate status bar
      ctx.fillStyle = textSecondary;
      ctx.font = '500 9.5px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(
        zoomProgress > 0.35 && selectedModule
          ? `확대 보기 · ${selectedModule.name} (${
              selectedModule.angle === 270 ? '54×2000' : '2000×54'
            } µm) · 점선: 원본 / 파랑: P1~P4 Offset 이동`
          : `전체 ${modules.length}개 모듈 배치도 (좌측 리스트 또는 도형 클릭 시 확대)`,
        marginLeft + 4,
        canvasH - 8
      );
    },
    [
      modules,
      selectedModule,
      selectedModuleId,
      draftOffsetX,
      draftOffsetY,
      buildTransform,
      token,
      mode,
    ]
  );

  // Animate camera smoothly whenever viewMode, selectedModule, or zoomFactor changes
  useEffect(() => {
    const overviewCam = getOverviewCamera();
    const nextTarget =
      viewMode === 'zoomed' && selectedModule
        ? getZoomedCamera(selectedModule, zoomFactor)
        : overviewCam;

    targetCamRef.current = nextTarget;

    if (!currentCamRef.current) {
      currentCamRef.current = { ...nextTarget };
      drawFrame(currentCamRef.current, viewMode === 'zoomed' ? 1 : 0);
      return;
    }

    const startCam = { ...currentCamRef.current };
    const startTime = performance.now();
    const duration = 260;

    if (rafRef.current) cancelAnimationFrame(rafRef.current);

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      // Ease-out cubic
      const e = 1 - Math.pow(1 - t, 3);
      const interp: CameraRect = {
        minX: startCam.minX + (nextTarget.minX - startCam.minX) * e,
        maxX: startCam.maxX + (nextTarget.maxX - startCam.maxX) * e,
        minY: startCam.minY + (nextTarget.minY - startCam.minY) * e,
        maxY: startCam.maxY + (nextTarget.maxY - startCam.maxY) * e,
      };
      currentCamRef.current = interp;
      const progress = viewMode === 'zoomed' ? e : 1 - e;
      drawFrame(interp, progress);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(step);

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [
    viewMode,
    selectedModule,
    zoomFactor,
    getOverviewCamera,
    getZoomedCamera,
    drawFrame,
  ]);

  // Immediate redraw when draftOffsetX / draftOffsetY / theme changes (no camera lag)
  useEffect(() => {
    if (!currentCamRef.current) return;
    drawFrame(currentCamRef.current, viewMode === 'zoomed' ? 1 : 0);
  }, [draftOffsetX, draftOffsetY, mode, drawFrame, viewMode]);

  // Click on canvas to pick a module & zoom into it
  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const cam = currentCamRef.current;
    if (!canvas || !cam) return;

    const rect = canvas.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * canvasW;
    const my = ((e.clientY - rect.top) / rect.height) * canvasH;
    const { toCanvasX, toCanvasY, scale } = buildTransform(cam);

    let bestId: string | null = null;
    let bestDist = Infinity;

    for (const m of modules) {
      const isVert = m.angle === 270;
      const wWorld = isVert ? MODULE_WIDTH : MODULE_LENGTH;
      const hWorld = isVert ? MODULE_LENGTH : MODULE_WIDTH;
      const { effX, effY } = computeEffectiveCoord(m);
      const rw = Math.max(isVert ? 8 : 18, wWorld * scale);
      const rh = Math.max(isVert ? 18 : 8, hWorld * scale);
      const cx = toCanvasX(effX);
      const cy = toCanvasY(effY) - rh;

      if (mx >= cx - 6 && mx <= cx + rw + 6 && my >= cy - 6 && my <= cy + rh + 6) {
        const d = Math.hypot(mx - (cx + rw / 2), my - (cy + rh / 2));
        if (d < bestDist) {
          bestDist = d;
          bestId = m.id;
        }
      }
    }

    if (bestId) {
      onSelectModule(bestId);
      onViewModeChange('zoomed');
    }
  };

  return (
    <Card padding={2} variant="default">
      <VStack gap={1.5}>
        <HStack hAlign="between" vAlign="center" gap={1.5} wrap="wrap">
          <HStack gap={1.5} vAlign="center" wrap="wrap">
            <Text type="supporting" weight="semibold">
              {viewMode === 'zoomed' && selectedModule
                ? `모듈 확대 뷰 · ${selectedModule.name}`
                : '전체 50개 모듈 좌표 맵'}
            </Text>
            {selectedModule && (
              <Badge
                variant={selectedModule.angle === 270 ? 'orange' : 'teal'}
                label={
                  selectedModule.angle === 270
                    ? '270° (54×2000 · Y↓+)'
                    : '0° (2000×54 · Y↑+)'
                }
              />
            )}
          </HStack>

          <HStack gap={1} vAlign="center">
            {viewMode === 'zoomed' ? (
              <>
                <IconButton
                  size="sm"
                  variant="secondary"
                  label="축소"
                  icon={<ZoomOut size={13} />}
                  onClick={() => setZoomFactor((z) => Math.max(0.6, +(z - 0.2).toFixed(1)))}
                />
                <IconButton
                  size="sm"
                  variant="secondary"
                  label="확대"
                  icon={<ZoomIn size={13} />}
                  onClick={() => setZoomFactor((z) => Math.min(2.2, +(z + 0.2).toFixed(1)))}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Maximize2 size={13} />}
                  label="전체 50개 보기"
                  onClick={() => {
                    setZoomFactor(1);
                    onViewModeChange('overview');
                  }}
                />
              </>
            ) : (
              selectedModule && (
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Focus size={13} />}
                  label="선택 모듈 확대"
                  onClick={() => onViewModeChange('zoomed')}
                />
              )
            )}
          </HStack>
        </HStack>

        {/* @astryx-allow: module-unified-zoom-canvas */}
        <canvas
          ref={canvasRef}
          width={canvasW}
          height={canvasH}
          onClick={handleCanvasClick}
          aria-label="모듈 좌표 및 확대 패드 시뮬레이션 캔버스"
          role="img"
        />

        <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
          <HStack gap={2} vAlign="center">
            <HStack gap={1} vAlign="center">
              <StatusDot variant="warning" label="Ref" />
              <Text type="supporting" color="secondary">
                Ref
              </Text>
            </HStack>
            <HStack gap={1} vAlign="center">
              <StatusDot variant="accent" label="사용/패드" />
              <Text type="supporting" color="secondary">
                사용/패드
              </Text>
            </HStack>
            <HStack gap={1} vAlign="center">
              <StatusDot variant="error" label="편집 중" />
              <Text type="supporting" color="secondary">
                편집 중
              </Text>
            </HStack>
          </HStack>
          <Text type="supporting" color="secondary">
            좌측 리스트 선택 시 좌표 그림이 해당 모듈로 확대됩니다
          </Text>
        </HStack>
      </VStack>
    </Card>
  );
}
