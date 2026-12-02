import { useMemo } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { HStack } from '@astryxdesign/core/HStack';
import { VStack } from '@astryxdesign/core/VStack';
import { Text } from '@astryxdesign/core/Text';
import type { ProbeCardSpec } from '../types';

export interface ProbeCardMiniPreviewProps {
  probeCard: ProbeCardSpec;
  minParaInWafer?: number;
  maxHeight?: number;
}

/**
 * 선택된 프로브카드의 2D 형상과 각 셀의 순차 DUT 번호(1, 2, ..., Para)를
 * 동그라미가 아닌 명확한 반도체 다이 블록 + 순서 숫자로 시각화합니다.
 */
export function ProbeCardMiniPreview({
  probeCard,
  minParaInWafer,
  maxHeight = 190,
}: ProbeCardMiniPreviewProps) {
  const cols = Math.max(1, probeCard.width);
  const rows = Math.max(1, probeCard.height);
  const para = probeCard.duts.length;

  const dutLookup = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of probeCard.duts) {
      map.set(`${d.dx},${d.dy}`, d.dutNumber);
    }
    return map;
  }, [probeCard.duts]);

  // Calculate crisp cell pixel size to fit nicely inside sidebar preview
  const cellPx = Math.max(20, Math.min(34, Math.floor(220 / Math.max(cols, rows))));
  const fontSize = cellPx >= 28 ? 12 : cellPx >= 23 ? 11 : 9.5;

  return (
    <VStack gap={2}>
      <HStack gap={1.5} vAlign="center" hAlign="between" style={{ flexWrap: 'wrap' }}>
        <HStack gap={1} vAlign="center">
          <Badge
            variant={probeCard.source === 'CUSTOM_USER' ? 'purple' : 'blue'}
            label={probeCard.source === 'CUSTOM_USER' ? '사용자 직접 제작' : '외부 DB 로드'}
          />
          <Badge variant="teal" label={`${para} Para (DUT 1~${para})`} />
        </HStack>
        <Text type="supporting" color="secondary">
          크기: {cols} × {rows} Pitch
        </Text>
      </HStack>

      <div
        className="ws-probecard-preview-box"
        style={{ maxHeight, overflow: 'auto' }}
      >
        <div
          className="ws-probecard-grid"
          style={{
            gridTemplateColumns: `repeat(${cols}, ${cellPx}px)`,
            gridAutoRows: `${cellPx}px`,
          }}
        >
          {Array.from({ length: rows }).map((_, ry) =>
            Array.from({ length: cols }).map((__, cx) => {
              const dutNo = dutLookup.get(`${cx},${ry}`);
              const isOrigin = cx === 0 && ry === 0;
              if (dutNo !== undefined) {
                return (
                  <div
                    key={`${cx}-${ry}`}
                    className={`ws-dut-cell is-active${isOrigin ? ' is-origin' : ''}`}
                    style={{ fontSize }}
                    title={`DUT #${dutNo} · 상대좌표 (dx=${cx}, dy=${ry})`}
                  >
                    <span className="ws-dut-num">{dutNo}</span>
                  </div>
                );
              }
              return (
                <div
                  key={`${cx}-${ry}`}
                  className="ws-dut-cell is-empty"
                  title={`비어 있음 (dx=${cx}, dy=${ry})`}
                />
              );
            })
          )}
        </div>
      </div>

      {minParaInWafer !== undefined && (
        <Text type="supporting" color="secondary">
          • 내부 안착 조건: 총 <strong>{para}개 DUT</strong> 중 최소{' '}
          <strong>{Math.min(para, minParaInWafer)}개 이상</strong> 웨이퍼 내부 진입 필수
          (최대 {Math.max(0, para - minParaInWafer)}개까지만 외곽 이탈 허용)
        </Text>
      )}
    </VStack>
  );
}
