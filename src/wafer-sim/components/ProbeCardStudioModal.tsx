import { useState, useMemo } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { TextInput } from '@astryxdesign/core/TextInput';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { Button } from '@astryxdesign/core/Button';
import { Badge } from '@astryxdesign/core/Badge';
import { Card } from '@astryxdesign/core/Card';
import { HStack } from '@astryxdesign/core/HStack';
import { VStack } from '@astryxdesign/core/VStack';
import { Text } from '@astryxdesign/core/Text';
import { Grid3X3, RotateCcw, Sparkles, Check } from 'lucide-react';
import type { ProbeCardSpec } from '../types';
import {
  buildNormalizedProbeCard,
  type DutNumberingOrder,
} from '../data/sampleProbeCards';

export interface ProbeCardStudioModalProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  initialProbeCard?: ProbeCardSpec;
  onSaveCustomProbeCard: (newCard: ProbeCardSpec) => void;
}

export function ProbeCardStudioModal({
  isOpen,
  onOpenChange,
  initialProbeCard,
  onSaveCustomProbeCard,
}: ProbeCardStudioModalProps) {
  const [gridSize, setGridSize] = useState<'6' | '8' | '12'>('8');
  const [cardName, setCardName] = useState<string>(
    initialProbeCard?.source === 'CUSTOM_USER'
      ? initialProbeCard.name
      : 'PC-CUSTOM-USER (직접 설계 프로브카드)'
  );
  const [numberingOrder, setNumberingOrder] =
    useState<DutNumberingOrder>('click-order');

  const [placedCells, setPlacedCells] = useState<Array<{ dx: number; dy: number }>>(
    () =>
      initialProbeCard
        ? initialProbeCard.duts.map((d) => ({ dx: d.dx, dy: d.dy }))
        : [
            { dx: 0, dy: 0 },
            { dx: 1, dy: 0 },
            { dx: 2, dy: 0 },
            { dx: 3, dy: 0 },
            { dx: 0, dy: 1 },
            { dx: 1, dy: 1 },
            { dx: 2, dy: 1 },
            { dx: 3, dy: 1 },
          ]
  );

  const dim = Number(gridSize);

  const numberedMap = useMemo(() => {
    const tempSpec = buildNormalizedProbeCard({
      id: 'preview',
      name: cardName,
      description: '',
      source: 'CUSTOM_USER',
      rawCoords: placedCells,
      numberingOrder,
    });
    if (placedCells.length === 0) {
      return { rawLookup: new Map<string, number>(), spec: tempSpec };
    }

    let minDx = Infinity;
    let minDy = Infinity;
    for (const c of placedCells) {
      if (c.dx < minDx) minDx = c.dx;
      if (c.dy < minDy) minDy = c.dy;
    }

    const rawLookup = new Map<string, number>();
    for (const d of tempSpec.duts) {
      rawLookup.set(`${d.dx + minDx},${d.dy + minDy}`, d.dutNumber);
    }
    return { rawLookup, spec: tempSpec };
  }, [placedCells, numberingOrder, cardName]);

  const toggleCell = (x: number, y: number) => {
    setPlacedCells((prev) => {
      const idx = prev.findIndex((p) => p.dx === x && p.dy === y);
      if (idx >= 0) {
        const next = [...prev];
        next.splice(idx, 1);
        return next;
      }
      return [...prev, { dx: x, dy: y }];
    });
  };

  const applyQuickPattern = (
    kind: 'rect2x4' | 'rect4x4' | 'checker8' | 'diag8' | 'cross9' | 'clear'
  ) => {
    if (kind === 'clear') {
      setPlacedCells([]);
      return;
    }
    const pts: Array<{ dx: number; dy: number }> = [];
    if (kind === 'rect2x4') {
      for (let y = 1; y < 3; y++) for (let x = 1; x < 5; x++) pts.push({ dx: x, dy: y });
    } else if (kind === 'rect4x4') {
      for (let y = 1; y < 5; y++) for (let x = 1; x < 5; x++) pts.push({ dx: x, dy: y });
    } else if (kind === 'checker8') {
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          if ((x + y) % 2 === 0) pts.push({ dx: x + 1, dy: y + 1 });
        }
      }
    } else if (kind === 'diag8') {
      for (let i = 0; i < 4; i++) {
        pts.push({ dx: i, dy: i });
        pts.push({ dx: i + 1, dy: i });
      }
    } else if (kind === 'cross9') {
      pts.push({ dx: 2, dy: 0 }, { dx: 2, dy: 1 });
      for (let x = 0; x < 5; x++) pts.push({ dx: x, dy: 2 });
      pts.push({ dx: 2, dy: 3 }, { dx: 2, dy: 4 });
    }
    setPlacedCells(pts);
  };

  const handleSave = () => {
    if (placedCells.length === 0) return;
    const para = numberedMap.spec.duts.length;
    const finalCard = buildNormalizedProbeCard({
      id: `PC-CUSTOM-${Date.now()}`,
      name: cardName.trim() || `PC-CUSTOM-${para}P (${para} Para 직접 설계)`,
      description: `사용자 직접 설계 프로브카드 · ${para} Para (${numberedMap.spec.width}×${numberedMap.spec.height} Pitch, DUT 1~${para})`,
      source: 'CUSTOM_USER',
      rawCoords: placedCells,
      numberingOrder,
    });
    onSaveCustomProbeCard(finalCard);
    onOpenChange(false);
  };

  const cellPx = dim === 12 ? 34 : dim === 8 ? 44 : 52;

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      width="min(980px, 94vw)"
      maxHeight="94dvh"
      purpose="form"
    >
      <Layout
        defaultHasDividers
        header={
          <DialogHeader
            title="커스텀 프로브카드 스튜디오 (DUT 순차 배치 디자이너)"
            subtitle="좌측에서 규칙·프리셋을 설정하고 우측 격자 셀을 클릭해 프로브카드 형상을 자유롭게 설계하세요."
            onOpenChange={onOpenChange}
          />
        }
        content={
          <LayoutContent>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(320px, 380px) 1fr',
                gap: 16,
                alignItems: 'stretch',
              }}
            >
              {/* 좌측: 명칭 / 격자 크기 / 번호 규칙 / 빠른 형태 프리셋 */}
              <VStack gap={3}>
                <TextInput
                  label="프로브카드 명칭"
                  value={cardName}
                  onChange={setCardName}
                  placeholder="예: PC-CUSTOM-L-SHAPE-12P"
                  width="100%"
                />

                <VStack gap={1}>
                  <Text type="supporting" weight="semibold">
                    설계 캔버스 격자 크기
                  </Text>
                  <SegmentedControl
                    label="설계 격자 크기"
                    size="sm"
                    value={gridSize}
                    onChange={(v) => setGridSize(v as '6' | '8' | '12')}
                  >
                    <SegmentedControlItem value="6" label="6 × 6" />
                    <SegmentedControlItem value="8" label="8 × 8" />
                    <SegmentedControlItem value="12" label="12 × 12" />
                  </SegmentedControl>
                </VStack>

                <Card variant="muted" padding={3}>
                  <VStack gap={2}>
                    <HStack gap={1.5} vAlign="center">
                      <Grid3X3 size={15} />
                      <Text type="supporting" weight="semibold">
                        DUT 번호 부여 순서 규칙
                      </Text>
                    </HStack>
                    <SegmentedControl
                      label="DUT 번호 정렬 규칙"
                      size="sm"
                      value={numberingOrder}
                      onChange={(v) => setNumberingOrder(v as DutNumberingOrder)}
                    >
                      <SegmentedControlItem value="click-order" label="클릭순" />
                      <SegmentedControlItem value="row-major" label="행 우선" />
                      <SegmentedControlItem value="col-major" label="열 우선" />
                      <SegmentedControlItem value="snake" label="스네이크" />
                    </SegmentedControl>

                    <Text type="supporting" weight="semibold">
                      빠른 형태 프리셋
                    </Text>
                    <HStack gap={1} style={{ flexWrap: 'wrap' }}>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Sparkles size={13} />}
                        label="2×4 (8P)"
                        onClick={() => applyQuickPattern('rect2x4')}
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        label="4×4 (16P)"
                        onClick={() => applyQuickPattern('rect4x4')}
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        label="체스판 (8P)"
                        onClick={() => applyQuickPattern('checker8')}
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        label="계단 대각선"
                        onClick={() => applyQuickPattern('diag8')}
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        label="십자(+)형"
                        onClick={() => applyQuickPattern('cross9')}
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<RotateCcw size={13} />}
                        label="초기화"
                        onClick={() => applyQuickPattern('clear')}
                      />
                    </HStack>
                  </VStack>
                </Card>

                <VStack gap={1}>
                  <HStack gap={1} style={{ flexWrap: 'wrap' }}>
                    <Badge
                      variant={placedCells.length > 0 ? 'teal' : 'red'}
                      label={`총 ${placedCells.length} Para (DUT 1 ~ ${placedCells.length})`}
                    />
                    {placedCells.length > 0 && (
                      <Badge
                        variant="neutral"
                        label={`정규화 크기: ${numberedMap.spec.width} × ${numberedMap.spec.height} Pitch`}
                      />
                    )}
                  </HStack>
                  <Text type="supporting" color="secondary">
                    셀을 클릭하면 순서대로 DUT 번호가 찍히며, 다시 클릭하면 해제 후 자동 재정렬됩니다.
                  </Text>
                </VStack>
              </VStack>

              {/* 우측: 대화형 프로브카드 격자 캔버스 */}
              <div className="ws-studio-canvas-wrap">
                <div
                  className="ws-studio-grid"
                  style={{
                    gridTemplateColumns: `repeat(${dim}, ${cellPx}px)`,
                    gridAutoRows: `${cellPx}px`,
                  }}
                >
                  {Array.from({ length: dim }).map((_, y) =>
                    Array.from({ length: dim }).map((__, x) => {
                      if (x >= dim || y >= dim) return null;
                      const dutNo = numberedMap.rawLookup.get(`${x},${y}`);
                      const isActive = dutNo !== undefined;
                      return (
                        <button
                          key={`${x}-${y}`}
                          type="button"
                          onClick={() => toggleCell(x, y)}
                          className={`ws-studio-cell${isActive ? ' is-active' : ''}`}
                          title={
                            isActive
                              ? `DUT #${dutNo} (클릭하여 해제 · 격자 ${x}, ${y})`
                              : `클릭하여 DUT #${placedCells.length + 1} 배치 (격자 ${x}, ${y})`
                          }
                        >
                          {isActive ? (
                            <span className="ws-studio-dut-label">
                              <small>DUT</small>
                              <strong>{dutNo}</strong>
                            </span>
                          ) : (
                            <span className="ws-studio-coord">
                              {x},{y}
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button
                label="취소"
                variant="secondary"
                onClick={() => onOpenChange(false)}
              />
              <Button
                label="프로브카드 저장 및 시뮬레이터 반영"
                variant="primary"
                icon={<Check size={15} />}
                isDisabled={placedCells.length === 0}
                onClick={handleSave}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
