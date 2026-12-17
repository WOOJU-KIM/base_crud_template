import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Card } from '@astryxdesign/core/Card';
import { Banner } from '@astryxdesign/core/Banner';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Switch } from '@astryxdesign/core/Switch';
import { Divider } from '@astryxdesign/core/Divider';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import {
  Table,
  pixel,
  proportional,
  type TableColumn,
} from '@astryxdesign/core/Table';
import {
  Upload,
  ClipboardPaste,
  FileSpreadsheet,
  CheckCircle2,
} from 'lucide-react';
import {
  downloadImportTemplate,
  getImportColumns,
  parseDelimitedText,
  parseExcelBuffer,
  stripAlgExtension,
  validateAlgFilesImport,
  validateDutImport,
  validateMasterImport,
  type AlgFileEntry,
  type ImportMode,
  type ImportTarget,
  type ImportValidationResult,
  type ValidatedImportRow,
} from '../importEngine';
import type { TpAlg, TpDut, TpItem, TpState, TpType } from '../types';

export interface SmartImportDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  state: TpState;
  target: ImportTarget;
  lockedModules?: Set<string>;
  lockedKeys?: Set<string>;
  initialSource?: 'paste' | 'file';
  initialPasteText?: string;
  onApplyDut?: (
    result: ImportValidationResult<TpDut>,
    mode: ImportMode,
    skipErrorRows: boolean
  ) => void;
  onApplyMaster?: (
    result: ImportValidationResult<TpType | TpItem | TpAlg>,
    mode: ImportMode,
    skipErrorRows: boolean
  ) => void;
}

type PreviewTableRow = {
  id: string;
  rowIndex: number;
  action: 'add' | 'update' | 'error';
  key: string;
  summary: string;
  statusText: string;
  hasError: boolean;
  hasWarning: boolean;
} & Record<string, unknown>;

export function SmartImportDialog({
  isOpen,
  onOpenChange,
  state,
  target,
  lockedModules,
  lockedKeys,
  initialSource = 'paste',
  initialPasteText = '',
  onApplyDut,
  onApplyMaster,
}: SmartImportDialogProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [sourceTab, setSourceTab] = useState<'paste' | 'file'>(initialSource);
  const [pasteText, setPasteText] = useState<string>(initialPasteText);
  const [uploadedRows, setUploadedRows] = useState<string[][]>([]);
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [uploadedSheetName, setUploadedSheetName] = useState<string>('');
  const [fileError, setFileError] = useState<string>('');

  const [mode, setMode] = useState<ImportMode>('upsert');
  const [categoryParamLayout, setCategoryParamLayout] = useState<'split' | 'unified'>('split');
  const [algPasteName, setAlgPasteName] = useState<string>('');
  const [uploadedAlgFiles, setUploadedAlgFiles] = useState<AlgFileEntry[]>([]);
  const [autoFillSpecDefaults, setAutoFillSpecDefaults] = useState<boolean>(true);
  const [skipErrorRows, setSkipErrorRows] = useState<boolean>(true);
  const [previewFilter, setPreviewFilter] = useState<'all' | 'errors'>('all');

  const isAlgFileMode = target.kind === 'algorithm';

  const effectiveTarget: ImportTarget = useMemo(() => {
    if (target.kind === 'category') {
      return { kind: 'category', unifiedParams: categoryParamLayout === 'unified' };
    }
    return target;
  }, [categoryParamLayout, target]);

  useEffect(() => {
    if (isOpen) {
      setSourceTab(initialSource);
      setPasteText(initialPasteText);
      setUploadedRows([]);
      setUploadedFileName('');
      setUploadedSheetName('');
      setUploadedAlgFiles([]);
      setAlgPasteName('');
      setFileError('');
      setPreviewFilter('all');
    }
  }, [initialPasteText, initialSource, isOpen]);

  const targetTitle = useMemo(() => {
    if (target.kind === 'dut') {
      return target.typeName === 'ALL'
        ? 'Test Plan 모듈 데이터 가져오기 (전체 Type)'
        : `${target.typeName} Test Plan 가져오기`;
    }
    if (target.kind === 'type') return 'Type Test 기준정보 가져오기';
    if (target.kind === 'category') return 'Category Test 기준정보 가져오기';
    return 'Algorithm Test 기준정보 가져오기';
  }, [target]);

  const expectedColumns = useMemo(
    () => getImportColumns(state, effectiveTarget),
    [effectiveTarget, state]
  );

  const rawRows = useMemo(() => {
    if (sourceTab === 'file') return uploadedRows;
    return parseDelimitedText(pasteText);
  }, [pasteText, sourceTab, uploadedRows]);

  const validation = useMemo(() => {
    if (effectiveTarget.kind === 'dut') {
      return {
        kind: 'dut' as const,
        result: validateDutImport(state, effectiveTarget.typeName, rawRows, mode, {
          autoFillSpecDefaults,
          lockedModules,
        }),
      };
    }
    if (isAlgFileMode) {
      const entries: AlgFileEntry[] =
        sourceTab === 'file'
          ? uploadedAlgFiles
          : pasteText.trim()
          ? [{ algorithmName: algPasteName.trim(), content: pasteText }]
          : [];
      return {
        kind: 'master' as const,
        result: validateAlgFilesImport(state, entries, mode, { lockedKeys }),
      };
    }
    return {
      kind: 'master' as const,
      result: validateMasterImport(state, effectiveTarget.kind, rawRows, mode, {
        lockedKeys,
        unifiedParams:
          effectiveTarget.kind === 'category'
            ? effectiveTarget.unifiedParams
            : undefined,
      }),
    };
  }, [
    algPasteName,
    autoFillSpecDefaults,
    effectiveTarget,
    isAlgFileMode,
    lockedKeys,
    lockedModules,
    mode,
    pasteText,
    rawRows,
    sourceTab,
    state,
    uploadedAlgFiles,
  ]);

  const summary = validation.result;
  const applicableCount = (summary.rows as ValidatedImportRow<unknown>[]).filter((r) => {
    const isLockErr = r.errors.some((e) => e.includes('결재중'));
    if (isLockErr) return false;
    return skipErrorRows ? r.errors.length === 0 : true;
  }).length;

  const previewRows: PreviewTableRow[] = useMemo(() => {
    const list = summary.rows as ValidatedImportRow<unknown>[];
    const mapped = list.map((r) => ({
      id: `imp-${r.rowIndex}`,
      rowIndex: r.rowIndex,
      action: r.action,
      key: r.key,
      summary: Object.entries(r.preview)
        .map(([k, v]) => `${k}=${v}`)
        .join(' · '),
      statusText:
        r.errors.length > 0
          ? r.errors.join(' / ')
          : r.warnings.length > 0
          ? r.warnings.join(' / ')
          : '정상',
      hasError: r.errors.length > 0,
      hasWarning: r.errors.length === 0 && r.warnings.length > 0,
    }));
    return previewFilter === 'errors' ? mapped.filter((r) => r.hasError) : mapped;
  }, [previewFilter, summary.rows]);

  const errorRowNumbersSummary = useMemo(() => {
    const errRows = (summary.rows as ValidatedImportRow<unknown>[]).filter(
      (r) => r.errors.length > 0
    );
    if (errRows.length === 0) return '';
    const offset = summary.headerDetected ? 1 : 0;
    const labels = errRows
      .slice(0, 10)
      .map((r) =>
        offset > 0
          ? `${r.rowIndex}번째 행(엑셀 ${r.rowIndex + offset}행)`
          : `${r.rowIndex}번째 행`
      );
    const tail = errRows.length > 10 ? ` 외 ${errRows.length - 10}건` : '';
    return `${labels.join(', ')}${tail}`;
  }, [summary.headerDetected, summary.rows]);

  const previewColumns: TableColumn<PreviewTableRow>[] = useMemo(
    () => [
      {
        key: 'rowIndex',
        header: '행',
        width: pixel(52),
        align: 'center',
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.rowIndex}
          </Text>
        ),
      },
      {
        key: 'action',
        header: '구분',
        width: pixel(84),
        align: 'center',
        renderCell: (item) => (
          <Badge
            variant={
              item.action === 'error'
                ? 'red'
                : item.action === 'update'
                ? 'blue'
                : 'green'
            }
            label={
              item.action === 'error'
                ? '오류'
                : item.action === 'update'
                ? '덮어쓰기'
                : '추가'
            }
          />
        ),
      },
      {
        key: 'key',
        header: '식별 키',
        width: proportional(1.2, { minWidth: 120 }),
        renderCell: (item) => <Text type="code">{item.key}</Text>,
      },
      {
        key: 'summary',
        header: '파싱 결과',
        width: proportional(2.2, { minWidth: 180 }),
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.summary}
          </Text>
        ),
      },
      {
        key: 'statusText',
        header: '검증 결과',
        width: proportional(1.8, { minWidth: 150 }),
        renderCell: (item) => (
          <Badge
            variant={
              item.hasError ? 'red' : item.hasWarning ? 'orange' : 'green'
            }
            label={item.statusText}
          />
        ),
      },
    ],
    []
  );

  const handleFileSelected = async (file: File | null) => {
    if (!file) return;
    setFileError('');
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
        const text = await file.text();
        const parsed = parseDelimitedText(text);
        setUploadedRows(parsed);
        setUploadedFileName(file.name);
        setUploadedSheetName('CSV/TSV');
      } else {
        const buf = await file.arrayBuffer();
        const preferred = target.kind === 'dut' ? target.typeName : undefined;
        const parsed = parseExcelBuffer(buf, preferred);
        setUploadedRows(parsed.rows);
        setUploadedFileName(file.name);
        setUploadedSheetName(parsed.sheetName);
      }
    } catch (err) {
      setFileError(
        `파일을 읽지 못했습니다: ${err instanceof Error ? err.message : String(err)}`
      );
      setUploadedRows([]);
    }
  };

  const handleAlgFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setFileError('');
    try {
      const next: AlgFileEntry[] = [];
      for (const file of Array.from(files)) {
        const content = await file.text();
        next.push({
          algorithmName: stripAlgExtension(file.name),
          content,
          fileName: file.name,
        });
      }
      setUploadedAlgFiles(next);
    } catch (err) {
      setFileError(
        `.alg 파일을 읽지 못했습니다: ${err instanceof Error ? err.message : String(err)}`
      );
      setUploadedAlgFiles([]);
    }
  };

  const handleApply = () => {
    if (applicableCount === 0) return;
    if (validation.kind === 'dut') {
      onApplyDut?.(validation.result, mode, skipErrorRows);
    } else {
      onApplyMaster?.(validation.result, mode, skipErrorRows);
    }
    onOpenChange(false);
  };

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      width={880}
      purpose="info"
    >
      <Layout
        defaultHasDividers
        header={
          <DialogHeader
            title={targetTitle}
            subtitle={
              isAlgFileMode
                ? '.alg 파일 다중 첨부 또는 .alg 정의 원문 붙여넣기 후 사전 검증을 거쳐 반영합니다'
                : '엑셀 복사·붙여넣기(TSV) 또는 .xlsx/.csv 파일 업로드 후 사전 검증을 거쳐 안전하게 반영합니다'
            }
            onOpenChange={onOpenChange}
          />
        }
        content={
          <LayoutContent>
            <VStack gap={3}>
              {/* Category 전용: 파라미터 양식 선택을 최상단에 배치 (위→아래 흐름) */}
              {target.kind === 'category' && (
                <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
                  <HStack gap={2} vAlign="center" wrap="wrap">
                    <Text type="supporting" weight="semibold" color="secondary">
                      파라미터 양식
                    </Text>
                    <SegmentedControl
                      label="Category 파라미터 양식 선택"
                      size="sm"
                      value={categoryParamLayout}
                      onChange={(v) =>
                        setCategoryParamLayout(v as 'split' | 'unified')
                      }
                    >
                      <SegmentedControlItem
                        value="split"
                        label="소자 / 테스트 분리 (9열)"
                      />
                      <SegmentedControlItem
                        value="unified"
                        label="인풋 파라미터 통합 (8열)"
                      />
                    </SegmentedControl>
                  </HStack>
                </HStack>
              )}

              {/* 상단: 입력 방식 + 양식 다운로드 + 반영 모드 */}
              <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
                <HStack gap={1.5} vAlign="center">
                  <SegmentedControl
                    label="가져오기 입력 방식"
                    size="sm"
                    value={sourceTab}
                    onChange={(v) => setSourceTab(v as 'paste' | 'file')}
                  >
                    <SegmentedControlItem
                      value="paste"
                      label={
                        isAlgFileMode
                          ? '.alg 내용 붙여넣기'
                          : '엑셀 붙여넣기 (Ctrl+V)'
                      }
                    />
                    <SegmentedControlItem
                      value="file"
                      label={
                        isAlgFileMode
                          ? '.alg 파일 첨부 (다중 가능)'
                          : '파일 업로드 (.xlsx · .csv)'
                      }
                    />
                  </SegmentedControl>
                  {!isAlgFileMode && (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<FileSpreadsheet size={13} />}
                      label={
                        target.kind === 'category'
                          ? categoryParamLayout === 'unified'
                            ? '인풋 통합 양식 다운로드 (.xlsx)'
                            : '소자/테스트 분리 양식 다운로드 (.xlsx)'
                          : '전용 양식 다운로드 (.xlsx)'
                      }
                      onClick={() => downloadImportTemplate(state, effectiveTarget)}
                    />
                  )}
                </HStack>

                <SegmentedControl
                  label="반영 모드"
                  size="sm"
                  value={mode}
                  onChange={(v) => setMode(v as ImportMode)}
                >
                  <SegmentedControlItem value="upsert" label="키 덮어쓰기" />
                  <SegmentedControlItem value="append" label="아래에 추가" />
                  <SegmentedControlItem value="replace" label="전체 교체" />
                </SegmentedControl>
              </HStack>

              {/* 예상 컬럼 안내 */}
              {isAlgFileMode ? (
                <Card variant="muted" padding={2}>
                  <VStack gap={0.5}>
                    <Text type="supporting" weight="semibold">
                      .alg 자동 파싱 규칙 (주석 `#` / `$` 무시)
                    </Text>
                    <Text type="supporting" color="secondary">
                      pin_keys = TERMINAL · 파라미터 = (INPUT 중 TERMINAL·token 제외) + DEVICE · 출력 = OUTPUT의 키(A)
                    </Text>
                  </VStack>
                </Card>
              ) : (
                <Card variant="muted" padding={2}>
                  <VStack gap={1}>
                    <Text type="supporting" weight="semibold">
                      표준 컬럼 순서 (* 필수) — 헤더 행이 있으면 이름 기준 자동 매핑, 없으면 아래 순서대로 매핑
                    </Text>
                    <HStack gap={1} wrap="wrap">
                      {expectedColumns.map((col) => (
                        <Badge
                          key={col.key}
                          variant={col.required ? 'blue' : 'neutral'}
                          label={col.required ? `${col.label} *` : col.label}
                        />
                      ))}
                    </HStack>
                  </VStack>
                </Card>
              )}

              {mode === 'replace' && (
                <Banner
                  status="warning"
                  collapsible={false}
                  title={
                    target.kind === 'dut'
                      ? `[전체 교체] 기존 ${target.typeName} DUT 목록이 업로드된 데이터로 교체됩니다 (다른 Type은 유지)`
                      : '[전체 교체] 기존 Test 기준정보 목록이 업로드된 데이터로 모두 교체됩니다'
                  }
                />
              )}

              {/* 입력 영역 */}
              {sourceTab === 'paste' ? (
                isAlgFileMode ? (
                  <VStack gap={2}>
                    <TextInput
                      label="알고리즘 이름 (algorithm) *"
                      size="sm"
                      placeholder="예: vth_sense_fet (첨부 시 .alg 앞 파일명으로 자동 입력)"
                      value={algPasteName}
                      onChange={setAlgPasteName}
                    />
                    <TextArea
                      label=".alg 정의 원문 붙여넣기 (INPUT / OUTPUT / DEVICE / TERMINAL)"
                      rows={6}
                      placeholder={'INPUT\n  token=STRING ""\n  PIN01=STRING\n  POLARITY=STRING "N"\nOUTPUT\n  PRE_VT_RAW=REAL 0\nDEVICE\n  AA=STRING ""\nTERMINAL\n  PIN01'}
                      value={pasteText}
                      onChange={setPasteText}
                    />
                  </VStack>
                ) : (
                  <TextArea
                    label="엑셀에서 영역을 복사(Ctrl+C)한 뒤 아래에 붙여넣기(Ctrl+V) 하세요"
                    rows={5}
                    placeholder="엑셀에서 복사한 탭(Tab) 구분 데이터를 여기에 붙여넣으세요..."
                    value={pasteText}
                    onChange={setPasteText}
                  />
                )
              ) : (
                <Card variant="muted" padding={3}>
                  <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
                    <HStack gap={2} vAlign="center" wrap="wrap">
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Upload size={13} />}
                        label={
                          isAlgFileMode
                            ? '.alg 파일 선택 (다중 선택 가능)'
                            : '.xlsx / .csv 파일 선택'
                        }
                        onClick={() => fileInputRef.current?.click()}
                      />
                      {/* @astryx-allow: 브라우저 파일 선택 API용 숨김 file input */}
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept={isAlgFileMode ? '.alg,.txt' : '.xlsx,.xls,.csv,.tsv,.txt'}
                        multiple={isAlgFileMode}
                        hidden
                        onChange={(e) => {
                          if (isAlgFileMode) {
                            void handleAlgFilesSelected(e.target.files);
                          } else {
                            void handleFileSelected(e.target.files?.[0] ?? null);
                          }
                          e.target.value = '';
                        }}
                      />
                      {isAlgFileMode ? (
                        uploadedAlgFiles.length > 0 ? (
                          <HStack gap={1} vAlign="center" wrap="wrap">
                            <Badge
                              variant="blue"
                              label={`${uploadedAlgFiles.length}개 .alg 파일`}
                            />
                            {uploadedAlgFiles.slice(0, 5).map((f) => (
                              <Badge
                                key={f.fileName || f.algorithmName}
                                variant="neutral"
                                label={f.algorithmName}
                              />
                            ))}
                            {uploadedAlgFiles.length > 5 && (
                              <Text type="supporting" color="secondary">
                                외 {uploadedAlgFiles.length - 5}건
                              </Text>
                            )}
                          </HStack>
                        ) : (
                          <Text type="supporting" color="secondary">
                            algoname.alg 파일을 1개 또는 여러 개 선택하세요 (.alg 제외한 파일명이 algorithm 이름이 됩니다).
                          </Text>
                        )
                      ) : uploadedFileName ? (
                        <HStack gap={1} vAlign="center">
                          <Badge variant="blue" label={uploadedFileName} />
                          <Text type="supporting" color="secondary">
                            시트: {uploadedSheetName} · {uploadedRows.length}행 읽음
                          </Text>
                        </HStack>
                      ) : (
                        <Text type="supporting" color="secondary">
                          전용 양식(.xlsx) 또는 CSV 파일을 선택하세요.
                        </Text>
                      )}
                    </HStack>
                    {fileError && <Badge variant="red" label={fileError} />}
                  </HStack>
                </Card>
              )}

              {/* 옵션 토글 */}
              <HStack gap={3} vAlign="center" wrap="wrap">
                {target.kind === 'dut' && (
                  <Switch
                    size="sm"
                    label="누락된 스펙 기본값 자동 채우기"
                    value={autoFillSpecDefaults}
                    onChange={setAutoFillSpecDefaults}
                  />
                )}
                <Switch
                  size="sm"
                  label="오류 행 제외하고 정상 행만 반영"
                  value={skipErrorRows}
                  onChange={setSkipErrorRows}
                />
              </HStack>

              <Divider />

              {/* 사전 검증 결과 요약 & 미리보기 테이블 */}
              {summary.errorCount > 0 && (
                <Banner
                  status="error"
                  collapsible={false}
                  title={`총 ${summary.rows.length}행 중 정상 ${summary.validCount}행 · 오류 ${summary.errorCount}행`}
                  description={`오류 발생 위치: ${errorRowNumbersSummary}`}
                />
              )}

              <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
                <HStack gap={1.5} vAlign="center" wrap="wrap">
                  <Text type="supporting" weight="semibold">
                    사전 검증 미리보기
                  </Text>
                  {summary.rows.length > 0 && (
                    <Badge
                      variant="neutral"
                      label={
                        summary.headerDetected
                          ? '헤더 자동 매핑'
                          : '컬럼 순서 매핑'
                      }
                    />
                  )}
                  <Badge variant="green" label={`정상 ${summary.validCount}행`} />
                  {summary.updateCount > 0 && (
                    <Badge
                      variant="blue"
                      label={`덮어쓰기 ${summary.updateCount}`}
                    />
                  )}
                  {summary.warningCount > 0 && (
                    <Badge
                      variant="orange"
                      label={`경고 ${summary.warningCount}`}
                    />
                  )}
                  {summary.errorCount > 0 && (
                    <Badge
                      variant="red"
                      label={`오류 ${summary.errorCount}행`}
                    />
                  )}
                </HStack>
                <HStack gap={1.5} vAlign="center">
                  {summary.errorCount > 0 && (
                    <SegmentedControl
                      label="미리보기 필터"
                      size="sm"
                      value={previewFilter}
                      onChange={(v) => setPreviewFilter(v as 'all' | 'errors')}
                    >
                      <SegmentedControlItem
                        value="all"
                        label={`전체 (${summary.rows.length})`}
                      />
                      <SegmentedControlItem
                        value="errors"
                        label={`오류만 (${summary.errorCount})`}
                      />
                    </SegmentedControl>
                  )}
                  <Text type="supporting" color="secondary">
                    반영 대상 {applicableCount}행
                  </Text>
                </HStack>
              </HStack>

              {previewRows.length === 0 ? (
                <Card variant="muted" padding={3}>
                  <HStack gap={1.5} vAlign="center">
                    <ClipboardPaste size={14} />
                    <Text type="supporting" color="secondary">
                      데이터를 붙여넣거나 파일을 업로드하면 여기에서 행별 오류를 미리 검증할 수 있습니다.
                    </Text>
                  </HStack>
                </Card>
              ) : (
                <Card padding={0} variant="default" height={240} width="100%">
                  <Table
                    idKey="id"
                    data={previewRows}
                    columns={previewColumns}
                    density="compact"
                    dividers="rows"
                    textOverflow="truncate"
                  />
                </Card>
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack hAlign="end" vAlign="center" gap={1.5}>
              <Button
                size="sm"
                variant="secondary"
                label="취소"
                onClick={() => onOpenChange(false)}
              />
              <Button
                size="sm"
                variant="primary"
                icon={<CheckCircle2 size={13} />}
                label={`${applicableCount}건 반영하기`}
                isDisabled={applicableCount === 0}
                onClick={handleApply}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
