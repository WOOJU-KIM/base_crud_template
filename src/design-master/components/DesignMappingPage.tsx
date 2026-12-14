import { useMemo, useState } from 'react';
import { Layout, LayoutContent, LayoutHeader } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import {
  Table,
  pixel,
  proportional,
  type TableColumn,
} from '@astryxdesign/core/Table';
import { useToast } from '@astryxdesign/core/Toast';
import { GitMerge, Plus, Trash2 } from 'lucide-react';
import { IconButton } from '@astryxdesign/core/IconButton';
import type { DesignMappingItem, DesignMasterRecord } from '../types';

export interface DesignMappingPageProps {
  records: DesignMasterRecord[];
  mappings: DesignMappingItem[];
  onAddMapping: (mapping: DesignMappingItem) => void;
  onToggleMappingActive: (id: string, isActive: boolean) => void;
  onDeleteMapping: (id: string) => void;
}

type MappingRow = DesignMappingItem & Record<string, unknown>;

export function DesignMappingPage({
  records,
  mappings,
  onAddMapping,
  onToggleMappingActive,
  onDeleteMapping,
}: DesignMappingPageProps) {
  const toast = useToast();
  const [productCode, setProductCode] = useState('');
  const [deviceFamily, setDeviceFamily] = useState('Logic 3nm');
  const [processStep, setProcessStep] = useState('M1_PCM');
  const [selectedDesignCode, setSelectedDesignCode] = useState<string>(
    records[0]?.designCode ?? ''
  );

  const designOptions = useMemo(
    () =>
      records.map((r) => ({
        value: r.designCode,
        label: `${r.designCode} · ${r.designName} (${r.status})`,
      })),
    [records]
  );

  const handleCreateMapping = () => {
    const code = productCode.trim();
    if (!code) {
      toast({ body: '매핑할 제품 코드를 입력하세요.' });
      return;
    }
    const targetDesign = records.find((r) => r.designCode === selectedDesignCode);
    if (!targetDesign) {
      toast({ body: '매핑할 디자인 기준정보를 선택하세요.' });
      return;
    }
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const mappedAt = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(
      now.getDate()
    )} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

    onAddMapping({
      id: `map-${Date.now()}`,
      productCode: code,
      deviceFamily,
      processStep,
      designCode: targetDesign.designCode,
      designName: targetDesign.designName,
      mappedAt,
      isActive: true,
    });
    setProductCode('');
    toast({
      body: `[${code}] ↔ [${targetDesign.designCode}] 디자인 매핑이 등록되었습니다.`,
    });
  };

  const rows: MappingRow[] = useMemo(
    () => mappings.map((m) => ({ ...m })),
    [mappings]
  );

  const columns: TableColumn<MappingRow>[] = useMemo(
    () => [
      {
        key: 'productCode',
        header: '제품 코드',
        width: pixel(145),
        renderCell: (item) => (
          <Text type="supporting" weight="semibold">
            {item.productCode}
          </Text>
        ),
      },
      {
        key: 'deviceFamily',
        header: '디바이스군',
        width: pixel(115),
        renderCell: (item) => (
          <Badge variant="neutral" label={item.deviceFamily} />
        ),
      },
      {
        key: 'processStep',
        header: '공정 스텝',
        width: pixel(115),
        renderCell: (item) => (
          <Badge variant="teal" label={item.processStep} />
        ),
      },
      {
        key: 'designCode',
        header: '연결 디자인',
        width: proportional(1, { minWidth: 200 }),
        renderCell: (item) => (
          <VStack gap={0.5}>
            <Text type="supporting" weight="medium">
              {item.designCode}
            </Text>
            <Text type="supporting" color="secondary">
              {item.designName}
            </Text>
          </VStack>
        ),
      },
      {
        key: 'mappedAt',
        header: '매핑 일시',
        width: pixel(135),
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.mappedAt}
          </Text>
        ),
      },
      {
        key: 'isActive',
        header: '사용',
        width: pixel(72),
        align: 'center',
        renderCell: (item) => (
          <Switch
            label={`${item.productCode} 활성화`}
            isLabelHidden
            size="sm"
            value={item.isActive}
            onChange={(checked) => onToggleMappingActive(item.id, checked)}
          />
        ),
      },
      {
        key: 'actions',
        header: '삭제',
        width: pixel(56),
        align: 'end',
        renderCell: (item) => (
          <IconButton
            size="sm"
            variant="ghost"
            label="매핑 삭제"
            icon={<Trash2 size={14} />}
            onClick={() => onDeleteMapping(item.id)}
          />
        ),
      },
    ],
    [onDeleteMapping, onToggleMappingActive]
  );

  return (
    <Layout
      defaultHasDividers
      header={
        <LayoutHeader padding={3}>
          <HStack hAlign="between" vAlign="center">
            <HStack gap={2} vAlign="center">
              <GitMerge size={18} />
              <Heading level={4}>디자인 매핑 관리</Heading>
              <Badge variant="purple" label={`${mappings.length}건`} />
            </HStack>
            <Text type="supporting" color="secondary">
              승인된 디자인 기준정보를 제품·공정 스텝에 연결합니다.
            </Text>
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={3}>
          <VStack gap={3} height="100%" minHeight={0}>
            <Card padding={3} variant="muted">
              <HStack gap={2} vAlign="end">
                <TextInput
                  label="제품 코드"
                  size="sm"
                  width={160}
                  placeholder="예: PRD-N2-9100"
                  value={productCode}
                  onChange={setProductCode}
                />
                <Selector
                  label="디바이스군"
                  size="sm"
                  width={150}
                  value={deviceFamily}
                  onChange={setDeviceFamily}
                  options={[
                    { value: 'Logic 3nm', label: 'Logic 3nm' },
                    { value: 'Logic 2nm', label: 'Logic 2nm' },
                    { value: 'DRAM HBM4', label: 'DRAM HBM4' },
                    { value: 'CIS Sensor', label: 'CIS Sensor' },
                  ]}
                />
                <Selector
                  label="공정 스텝"
                  size="sm"
                  width={140}
                  value={processStep}
                  onChange={setProcessStep}
                  options={[
                    { value: 'M1_PCM', label: 'M1_PCM' },
                    { value: 'FINAL_PAD', label: 'FINAL_PAD' },
                    { value: 'EDS_SORT', label: 'EDS_SORT' },
                  ]}
                />
                <StackItem size="fill">
                  <Selector
                    label="연결할 디자인 기준정보"
                    size="sm"
                    value={selectedDesignCode}
                    onChange={setSelectedDesignCode}
                    options={designOptions}
                    hasSearch
                  />
                </StackItem>
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Plus size={14} />}
                  label="매핑 등록"
                  onClick={handleCreateMapping}
                />
              </HStack>
            </Card>

            <StackItem size="fill" isScrollable>
              <Table
                idKey="id"
                data={rows}
                columns={columns}
                density="balanced"
                dividers="rows"
              />
            </StackItem>
          </VStack>
        </LayoutContent>
      }
    />
  );
}
