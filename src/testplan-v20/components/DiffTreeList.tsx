import { useEffect, useMemo, useState } from 'react';
import { Collapsible, CollapsibleGroup } from '@astryxdesign/core/Collapsible';
import { Card } from '@astryxdesign/core/Card';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Divider } from '@astryxdesign/core/Divider';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import {
  ArrowRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FileDiff,
} from 'lucide-react';
import type { DiffEntry } from '../types';

export interface DiffTreeListProps {
  entries: DiffEntry[];
  maxHeight?: number | string;
}

interface EntityDiffGroup {
  id: string;
  section: string;
  sectionLabel: string;
  key: string;
  action: 'add' | 'modify' | 'delete';
  entries: DiffEntry[];
}

const SECTION_LABEL: Record<string, string> = {
  type: 'Type',
  category: 'Category',
  algorithm: 'Algorithm',
  spec: '스펙',
  dut: 'DUT',
};

function splitDisplayLines(raw: string): string[] {
  const s = (raw ?? '').trim();
  if (!s || s === '-') return [];
  if (s.includes('\n')) {
    return s
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  }
  if (s.includes(',')) {
    return s
      .split(',')
      .map((l) => l.trim())
      .filter(Boolean);
  }
  return [s];
}

export function DiffTreeList({
  entries,
  maxHeight = '100%',
}: DiffTreeListProps) {
  const groups: EntityDiffGroup[] = useMemo(() => {
    const map = new Map<string, EntityDiffGroup>();
    entries.forEach((e) => {
      const gid = `${e.section}::${e.key}`;
      let g = map.get(gid);
      if (!g) {
        g = {
          id: gid,
          section: e.section,
          sectionLabel: SECTION_LABEL[e.section] ?? e.section,
          key: e.key,
          action: e.action,
          entries: [],
        };
        map.set(gid, g);
      }
      g.entries.push(e);
    });
    return Array.from(map.values());
  }, [entries]);

  const allIds = useMemo(() => groups.map((g) => g.id), [groups]);
  // 기본 상태: 모두 접힘
  const [openIds, setOpenIds] = useState<string[]>([]);

  useEffect(() => {
    setOpenIds([]);
  }, [allIds]);

  const allExpanded = openIds.length === allIds.length && allIds.length > 0;

  if (groups.length === 0) {
    return <EmptyState icon={<FileDiff size={22} />} title="변경 내역 없음" />;
  }

  return (
    <VStack gap={2} height="100%" minHeight={0}>
      <HStack hAlign="end" vAlign="center">
        <Button
          size="sm"
          variant="ghost"
          icon={
            allExpanded ? (
              <ChevronsDownUp size={13} />
            ) : (
              <ChevronsUpDown size={13} />
            )
          }
          label={allExpanded ? '모두 접기' : '모두 펼치기'}
          onClick={() => setOpenIds(allExpanded ? [] : allIds)}
        />
      </HStack>

      <ScrollableArea
        label="변경 내역 트리"
        axis="block"
        height={typeof maxHeight === 'string' ? maxHeight : undefined}
        maxHeight={typeof maxHeight === 'number' ? maxHeight : undefined}
      >
        <CollapsibleGroup
          type="multiple"
          chevronPosition="start"
          density="compact"
          value={openIds}
          onChange={(val) => setOpenIds(Array.isArray(val) ? val : [val])}
        >
          <VStack gap={2}>
            {groups.map((g) => (
              <Card key={g.id} variant="default" padding={2}>
                <Collapsible
                  value={g.id}
                  trigger={
                    <HStack gap={1.5} vAlign="center" wrap="wrap">
                      <Badge
                        variant={
                          g.action === 'add'
                            ? 'green'
                            : g.action === 'delete'
                            ? 'red'
                            : 'blue'
                        }
                        label={
                          g.action === 'add'
                            ? '추가'
                            : g.action === 'delete'
                            ? '삭제'
                            : '수정'
                        }
                      />
                      <Badge variant="neutral" label={g.sectionLabel} />
                      <Text type="code" weight="semibold">
                        {g.key}
                      </Text>
                      <Text type="supporting" color="secondary">
                        ({g.entries.length})
                      </Text>
                    </HStack>
                  }
                >
                  <VStack gap={2} paddingBlockStart={2} paddingInline={2}>
                    {g.entries.map((entry, idx) => {
                      const beforeLines = splitDisplayLines(entry.beforeVal);
                      const afterLines = splitDisplayLines(entry.afterVal);
                      const beforeSet = new Set(beforeLines);
                      const afterSet = new Set(afterLines);

                      return (
                        <VStack key={`${g.id}-${idx}`} gap={1.5}>
                          {idx > 0 && <Divider />}
                          <Text
                            type="supporting"
                            weight="semibold"
                            color="secondary"
                          >
                            {entry.field}
                          </Text>

                          {/* 가로 2열 50:50 고정 Grid: 변경 전 | → 변경 후 */}
                          <Grid columns={2} gap={4} width="100%">
                            {/* 좌측: 변경 전 */}
                            <VStack gap={1} minWidth={0}>
                              <Text
                                type="supporting"
                                weight="semibold"
                                color="secondary"
                              >
                                변경 전
                              </Text>
                              {beforeLines.length === 0 ? (
                                <Text type="code" color="secondary">
                                  (없음)
                                </Text>
                              ) : (
                                <VStack gap={0.5}>
                                  {beforeLines.map((line, i) => {
                                    const removed = !afterSet.has(line);
                                    return (
                                      <HStack
                                        key={`b-${i}`}
                                        gap={1}
                                        vAlign="center"
                                        wrap="wrap"
                                      >
                                        <Text
                                          type="code"
                                          color={
                                            removed ? 'primary' : 'secondary'
                                          }
                                          weight={
                                            removed ? 'semibold' : 'regular'
                                          }
                                        >
                                          {line}
                                        </Text>
                                        {removed && (
                                          <Badge variant="red" label="이전" />
                                        )}
                                      </HStack>
                                    );
                                  })}
                                </VStack>
                              )}
                            </VStack>

                            {/* 우측: 변경 후 */}
                            <VStack gap={1} minWidth={0}>
                              <HStack gap={1} vAlign="center">
                                <ArrowRight size={13} />
                                <Text
                                  type="supporting"
                                  weight="semibold"
                                  color="accent"
                                >
                                  변경 후
                                </Text>
                              </HStack>
                              {afterLines.length === 0 ? (
                                <Text type="code" color="secondary">
                                  (삭제됨)
                                </Text>
                              ) : (
                                <VStack gap={0.5}>
                                  {afterLines.map((line, i) => {
                                    const added = !beforeSet.has(line);
                                    return (
                                      <HStack
                                        key={`a-${i}`}
                                        gap={1}
                                        vAlign="center"
                                        wrap="wrap"
                                      >
                                        <Text
                                          type="code"
                                          color={
                                            added ? 'accent' : 'secondary'
                                          }
                                          weight={
                                            added ? 'semibold' : 'regular'
                                          }
                                        >
                                          {line}
                                        </Text>
                                        {added && (
                                          <Badge
                                            variant="green"
                                            label="변경"
                                          />
                                        )}
                                      </HStack>
                                    );
                                  })}
                                </VStack>
                              )}
                            </VStack>
                          </Grid>
                        </VStack>
                      );
                    })}
                  </VStack>
                </Collapsible>
              </Card>
            ))}
          </VStack>
        </CollapsibleGroup>
      </ScrollableArea>
    </VStack>
  );
}
