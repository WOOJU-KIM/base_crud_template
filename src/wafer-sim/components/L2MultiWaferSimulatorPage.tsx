import { useState, useMemo, useEffect, useRef, useCallback, memo } from 'react';
import {
  Layout,
  LayoutPanel,
  LayoutContent,
} from '@astryxdesign/core/Layout';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { FileInput } from '@astryxdesign/core/FileInput';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack } from '@astryxdesign/core/HStack';
import { VStack } from '@astryxdesign/core/VStack';
import { useToast } from '@astryxdesign/core/Toast';
import {
  Play,
  Square,
  Plus,
  Download,
  FolderUp,
  Server,
  Sparkles,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react';

import type {
  L2WaferBatchItem,
  OrderingAlgorithmId,
  ProbeCardSpec,
  SolverEngineMode,
} from '../types';
import {
  L2_BIN_DB_LOT_PRESETS,
  MAX_L2_WAFERS,
  buildSampleL2UploadJson,
  loadL2LotFromBinDb,
  parseUploadedL2WaferFiles,
} from '../data/sampleWafers';
import {
  ORDERING_ALGORITHMS,
  reorderSolverResult,
} from '../solver/shotOrdering';
import { solverClient } from '../solver/solverClient';
import { ProbeCardMiniPreview } from './ProbeCardMiniPreview';
import { ProbeCardStudioModal } from './ProbeCardStudioModal';
import { WaferShotMapCanvas } from './WaferShotMapCanvas';

export interface L2MultiWaferSimulatorPageProps {
  probeCards: ProbeCardSpec[];
  selectedProbeCardId: string;
  onSelectProbeCardId: (id: string) => void;
  onAddCustomProbeCard: (card: ProbeCardSpec) => void;
}

interface L2WaferGridCardProps {
  item: L2WaferBatchItem;
  index: number;
  probeCard: ProbeCardSpec;
  minParaInWafer: number;
  maxDuplicateContacts: number;
  onExpand: (idx: number) => void;
}

const L2WaferGridCard = memo(function L2WaferGridCard({
  item,
  index,
  probeCard,
  minParaInWafer,
  maxDuplicateContacts,
  onExpand,
}: L2WaferGridCardProps) {
  const yieldPct =
    item.wafer.netDieCount > 0
      ? ((item.wafer.goodDieCount / item.wafer.netDieCount) * 100).toFixed(1)
      : '0.0';

  const handleExpand = useCallback(() => {
    onExpand(index);
  }, [onExpand, index]);

  return (
    <div className={`ws-l2-wafer-card is-${item.runStatus}`}>
      <div className="ws-l2-card-header">
        <HStack gap={1} vAlign="center" hAlign="between">
          <span className="ws-l2-slot-title" title={item.wafer.name}>
            #{String(index + 1).padStart(2, '0')} · {item.wafer.id}
          </span>

          {item.runStatus === 'waiting' && (
            <span className="ws-status-pill is-waiting">
              <StatusDot variant="neutral" label="대기중" />
              대기중
            </span>
          )}
          {item.runStatus === 'running' && (
            <span className="ws-status-pill is-running">
              <Spinner size="sm" />
              진행중
            </span>
          )}
          {item.runStatus === 'completed' && (
            <span className="ws-status-pill is-completed">
              <StatusDot variant="success" label="완료" />
              완료 ({item.result?.totalShots ?? 0}S)
            </span>
          )}
          {(item.runStatus === 'infeasible' || item.runStatus === 'error') && (
            <span className="ws-status-pill is-infeasible">
              <StatusDot variant="error" label="최적해 없음" />
              최적해 없음
            </span>
          )}
        </HStack>

        <div className="ws-l2-card-meta">
          <span>
            Good: <strong>{item.wafer.goodDieCount.toLocaleString()}</strong>/
            {item.wafer.netDieCount.toLocaleString()} ({yieldPct}%)
          </span>
          {item.runStatus === 'completed' && item.result && (
            <span>
              이탈:{' '}
              <strong
                className={
                  item.result.totalOutWaferNeedles > 0 ? 'is-warn' : 'is-ok'
                }
              >
                {item.result.totalOutWaferNeedles}
              </strong>{' '}
              · 중복: {item.result.totalDuplicateContacts}
            </span>
          )}
        </div>
      </div>

      <div className="ws-l2-card-map-area">
        <WaferShotMapCanvas
          wafer={item.wafer}
          probeCard={probeCard}
          result={item.result}
          compact
          onExpandClick={handleExpand}
        />

        {item.runStatus === 'running' && (
          <div className="ws-l2-card-overlay is-running">
            <Spinner size="md" />
            <span>ILP/MIP 최적화 중...</span>
          </div>
        )}

        {item.runStatus === 'infeasible' && (
          <div className="ws-l2-card-overlay is-infeasible">
            <AlertTriangle size={18} />
            <strong>최적해가 없습니다</strong>
            <span>
              최소 내부 {minParaInWafer}P / 중복 {maxDuplicateContacts}회 불충족
            </span>
          </div>
        )}
      </div>
    </div>
  );
});

export function L2MultiWaferSimulatorPage({
  probeCards,
  selectedProbeCardId,
  onSelectProbeCardId,
  onAddCustomProbeCard,
}: L2MultiWaferSimulatorPageProps) {
  const toast = useToast();

  // 1. L2/L3 Wafer 입력 소스: 타 DB(L1/EDS Bin DB) vs 파일 불러오기(.json/.csv)
  const [inputMode, setInputMode] = useState<'bin-db' | 'file-upload'>('bin-db');
  const [selectedLotPresetId, setSelectedLotPresetId] =
    useState<string>('LOT-FOUP-25-316');
  const [uploadedFiles, setUploadedFiles] = useState<File[] | null>(null);

  // 최대 25개 웨이퍼 배열 상태 (각 항목별 대기중/진행중/완료/최적해없음 상태 보유)
  const [batchItems, setBatchItems] = useState<L2WaferBatchItem[]>(() =>
    loadL2LotFromBinDb('LOT-FOUP-25-316').map((wafer) => ({
      wafer,
      runStatus: 'waiting',
      result: null,
    }))
  );

  // 2. Probe Card 선택 및 스튜디오 모달
  const activeProbeCard = useMemo(
    () =>
      probeCards.find((c) => c.id === selectedProbeCardId) ?? probeCards[0],
    [probeCards, selectedProbeCardId]
  );
  const para = activeProbeCard.duts.length;
  const [isStudioOpen, setIsStudioOpen] = useState(false);

  // 3. 전수와 동일한 최적화 제약 파라미터
  const [minParaInWafer, setMinParaInWafer] = useState<number>(() =>
    Math.max(1, Math.ceil(para / 2))
  );
  const [maxDuplicateContacts, setMaxDuplicateContacts] = useState<number>(2);
  const [orderingAlgorithm, setOrderingAlgorithm] =
    useState<OrderingAlgorithmId>('tsp-2opt');
  const [solverMode, setSolverMode] =
    useState<SolverEngineMode>('milp-hybrid');

  useEffect(() => {
    setMinParaInWafer((prev) => Math.max(1, Math.min(para, prev)));
  }, [para]);

  // 4. 순차 최적화 배치 컨트롤러 상태
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const cancelRef = useRef(false);
  const [expandedIndex, setExpandedIndex] = useState<number | null>(null);
  const handleExpandCard = useCallback((idx: number) => {
    setExpandedIndex(idx);
  }, []);

  // 언마운트 시 진행중 배치 안전 종료
  useEffect(() => {
    return () => {
      cancelRef.current = true;
    };
  }, []);

  const lotPresetOptions = useMemo(
    () =>
      L2_BIN_DB_LOT_PRESETS.map((p) => ({
        value: p.id,
        label: p.name,
        description: `${p.avgYieldDesc} · ${p.description}`,
      })),
    []
  );

  const probeCardOptions = useMemo(
    () =>
      probeCards.map((pc) => ({
        value: pc.id,
        label: pc.name,
        description: `${pc.source === 'CUSTOM_USER' ? '[직접 설계]' : '[외부 DB]'} ${pc.duts.length} Para · ${pc.width}×${pc.height} Pitch`,
      })),
    [probeCards]
  );

  const orderingOptions = useMemo(
    () =>
      ORDERING_ALGORITHMS.map((alg) => ({
        value: alg.id,
        label: alg.name,
        description: `${alg.badge} — ${alg.description}`,
      })),
    []
  );

  const handleSelectLotPreset = (nextPresetId: string | null) => {
    if (!nextPresetId) return;
    if (isBatchRunning) {
      cancelRef.current = true;
      solverClient.abortAll();
      setIsBatchRunning(false);
    }
    setSelectedLotPresetId(nextPresetId);
    const loaded = loadL2LotFromBinDb(nextPresetId).slice(0, MAX_L2_WAFERS);
    setBatchItems(
      loaded.map((wafer) => ({
        wafer,
        runStatus: 'waiting',
        result: null,
      }))
    );
  };

  const handleFilesSelected = async (filesInput: File | File[] | null) => {
    const fileArr = Array.isArray(filesInput)
      ? filesInput
      : filesInput
        ? [filesInput]
        : [];
    setUploadedFiles(fileArr.length > 0 ? fileArr : null);
    if (fileArr.length === 0) return;

    if (isBatchRunning) {
      cancelRef.current = true;
      solverClient.abortAll();
      setIsBatchRunning(false);
    }

    try {
      const { wafers, truncatedFromCount } =
        await parseUploadedL2WaferFiles(fileArr);

      if (wafers.length === 0) {
        toast({
          type: 'error',
          body: '유효한 웨이퍼 좌표 데이터가 없습니다. JSON 또는 CSV 형식을 확인해 주세요.',
        });
        return;
      }

      setBatchItems(
        wafers.map((wafer) => ({
          wafer,
          runStatus: 'waiting',
          result: null,
        }))
      );

      if (truncatedFromCount !== null) {
        toast({
          type: 'info',
          body: `파일 내 총 ${truncatedFromCount}매 중 최대 허용치인 상위 ${MAX_L2_WAFERS}매(5×5 배열)만 불러왔습니다.`,
        });
      } else {
        toast({
          type: 'info',
          body: `총 ${wafers.length}매의 Good Chip 맵이 5×5 배열에 대기 상태로 배치되었습니다.`,
        });
      }
    } catch (err) {
      toast({
        type: 'error',
        body: `파일 파싱 실패: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  };

  const handleDownloadSampleFile = () => {
    const jsonStr = buildSampleL2UploadJson(15);
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample_l2_good_chip_lot_15wafers.json';
    a.click();
    URL.revokeObjectURL(url);
    toast({
      type: 'info',
      body: '샘플 L2 파일이 다운로드되었습니다. 파일 불러오기 탭에 업로드해 테스트할 수 있습니다.',
    });
  };

  /**
   * 불러온 모든 웨이퍼(최대 25매)를 1번부터 끝번까지 "하나씩 순차적으로" 최적화 수행!
   * 대기중(waiting) -> 진행중(running) -> 완료(completed) / 최적해없음(infeasible) 상태를 실시간 갱신
   */
  const startSequentialBatchOptimization = useCallback(async () => {
    if (batchItems.length === 0) return;

    cancelRef.current = false;
    setIsBatchRunning(true);

    // 1. 모든 카드를 '대기중(waiting)' 상태로 초기화하여 순차 진행이 명확히 보이도록 설정
    const wafersSnapshot = batchItems.map((b) => b.wafer);
    setBatchItems(
      wafersSnapshot.map((wafer) => ({
        wafer,
        runStatus: 'waiting',
        result: null,
      }))
    );

    const effectiveMinPara = Math.max(1, Math.min(para, minParaInWafer));
    const effectiveMaxDup = Math.max(0, maxDuplicateContacts);

    let infeasibleCount = 0;
    let completedCount = 0;

    for (let idx = 0; idx < wafersSnapshot.length; idx++) {
      if (cancelRef.current) break;

      const currentWafer = wafersSnapshot[idx];

      // 현재 순서 웨이퍼를 '진행중(running)'으로 표시
      setBatchItems((prev) =>
        prev.map((item, i) =>
          i === idx ? { ...item, runStatus: 'running', result: null } : item
        )
      );

      // UI 프레임 페인트 보장 (시각적 진행중 상태 즉시 반영)
      await new Promise((r) => setTimeout(r, 35));
      if (cancelRef.current) break;

      const timeLimitSec =
        currentWafer.goodDieCount >= 8000
          ? 3.0
          : currentWafer.goodDieCount >= 2000
            ? 2.2
            : 1.8;

      try {
        const res = await solverClient.solve(
          currentWafer.dies,
          activeProbeCard,
          {
            minParaInWafer: effectiveMinPara,
            maxDuplicateContacts: effectiveMaxDup,
            orderingAlgorithm,
            solverMode,
            timeLimitSec,
          }
        );

        if (cancelRef.current) break;

        if (res.status === 'infeasible') {
          infeasibleCount++;
          setBatchItems((prev) =>
            prev.map((item, i) =>
              i === idx
                ? { ...item, runStatus: 'infeasible', result: res }
                : item
            )
          );
        } else if (res.status === 'error') {
          setBatchItems((prev) =>
            prev.map((item, i) =>
              i === idx ? { ...item, runStatus: 'error', result: res } : item
            )
          );
        } else {
          completedCount++;
          setBatchItems((prev) =>
            prev.map((item, i) =>
              i === idx
                ? { ...item, runStatus: 'completed', result: res }
                : item
            )
          );
        }
      } catch (err) {
        if (err instanceof Error && err.message === 'SOLVE_ABORTED') {
          break;
        }
        setBatchItems((prev) =>
          prev.map((item, i) =>
            i === idx ? { ...item, runStatus: 'error', result: null } : item
          )
        );
      }
    }

    setIsBatchRunning(false);

    if (!cancelRef.current) {
      if (infeasibleCount > 0) {
        toast({
          type: 'error',
          body: `순차 최적화 종료: 완료 ${completedCount}매 / 최적해 없음 ${infeasibleCount}매`,
        });
      } else {
        toast({
          type: 'info',
          body: `전체 ${completedCount}매 웨이퍼 순차 최적화 완료! 순서 숫자에 마우스를 올려 좌표를 확인하세요.`,
        });
      }
    }
  }, [
    batchItems,
    para,
    minParaInWafer,
    maxDuplicateContacts,
    activeProbeCard,
    orderingAlgorithm,
    solverMode,
    toast,
  ]);

  const stopSequentialBatch = () => {
    cancelRef.current = true;
    solverClient.abortAll();
    setIsBatchRunning(false);
    setBatchItems((prev) =>
      prev.map((item) =>
        item.runStatus === 'running'
          ? { ...item, runStatus: 'waiting' }
          : item
      )
    );
    toast({
      type: 'info',
      body: '순차 최적화가 중단되었습니다 (완료된 웨이퍼 결과 유지).',
    });
  };

  // 집계 통계
  const summaryStats = useMemo(() => {
    let waiting = 0;
    let running = 0;
    let completed = 0;
    let infeasible = 0;
    let totalShotsSum = 0;
    let totalGoodSum = 0;
    let totalOutNeedlesSum = 0;
    let runningSlotLabel = '';

    for (const item of batchItems) {
      totalGoodSum += item.wafer.goodDieCount;
      if (item.runStatus === 'waiting') waiting++;
      else if (item.runStatus === 'running') {
        running++;
        runningSlotLabel = item.wafer.name;
      } else if (item.runStatus === 'completed') {
        completed++;
        totalShotsSum += item.result?.totalShots ?? 0;
        totalOutNeedlesSum += item.result?.totalOutWaferNeedles ?? 0;
      } else if (item.runStatus === 'infeasible' || item.runStatus === 'error') {
        infeasible++;
      }
    }

    const finishedTotal = completed + infeasible;
    return {
      total: batchItems.length,
      waiting,
      running,
      completed,
      infeasible,
      finishedTotal,
      totalShotsSum,
      totalGoodSum,
      totalOutNeedlesSum,
      runningSlotLabel,
    };
  }, [batchItems]);

  const expandedItem =
    expandedIndex !== null ? (batchItems[expandedIndex] ?? null) : null;

  return (
    <div className="ws-page-root">
      <Layout
        height="fill"
        defaultHasDividers
        start={
          <LayoutPanel width={380} padding={0}>
            <div className="ws-sidebar-scroll">
              <VStack gap={3}>
                {/* 1. L2/L3 Wafer 입력 (타 DB vs 파일 불러오기, 최대 25개) */}
                <Card padding={3}>
                  <VStack gap={2}>
                    <HStack gap={1.5} vAlign="center" hAlign="between">
                      <HStack gap={1.5} vAlign="center">
                        <Server size={15} />
                        <Heading level={4}>1. 후속(L2~L3) Wafer 소스</Heading>
                      </HStack>
                      <Badge
                        variant="purple"
                        label={`최대 ${MAX_L2_WAFERS}매 (5×5)`}
                      />
                    </HStack>

                    <SegmentedControl
                      label="L2 웨이퍼 입력 방식"
                      size="sm"
                      value={inputMode}
                      onChange={(v) => setInputMode(v as 'bin-db' | 'file-upload')}
                    >
                      <SegmentedControlItem
                        value="bin-db"
                        label="타 DB (L1 양품 DB)"
                      />
                      <SegmentedControlItem
                        value="file-upload"
                        label="파일 불러오기"
                        icon={<FolderUp size={13} />}
                      />
                    </SegmentedControl>

                    {inputMode === 'bin-db' ? (
                      <Selector
                        label="L1 테스트 생존(Good Chip) Lot DB 선택"
                        options={lotPresetOptions}
                        value={selectedLotPresetId}
                        onChange={handleSelectLotPreset}
                        width="100%"
                      />
                    ) : (
                      <VStack gap={2}>
                        <FileInput
                          label="Good Chip 웨이퍼 맵 파일 (.json, .csv)"
                          value={uploadedFiles}
                          onChange={handleFilesSelected}
                          accept=".json,.csv,.txt"
                          isMultiple
                          maxFiles={MAX_L2_WAFERS}
                          mode="dropzone"
                          description={`최대 ${MAX_L2_WAFERS}개 웨이퍼까지 반영됩니다 (Good 칩만 최적화 대상 반영)`}
                          width="100%"
                        />
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<Download size={13} />}
                          label="테스트용 샘플 L2 파일(.json) 다운로드"
                          onClick={handleDownloadSampleFile}
                        />
                      </VStack>
                    )}

                    <HStack gap={1.5} style={{ flexWrap: 'wrap' }}>
                      <Badge
                        variant="teal"
                        label={`로드된 웨이퍼: ${batchItems.length} / ${MAX_L2_WAFERS}매`}
                      />
                      <Badge
                        variant="neutral"
                        label={`총 생존 Good Chip: ${summaryStats.totalGoodSum.toLocaleString()}개`}
                      />
                    </HStack>
                  </VStack>
                </Card>

                {/* 2. Probe Card & DUT 순서 표시 */}
                <Card padding={3}>
                  <VStack gap={2}>
                    <HStack gap={1.5} vAlign="center" hAlign="between">
                      <Heading level={4}>2. Probe Card & DUT 구조</Heading>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Plus size={13} />}
                        label="직접 그리기"
                        onClick={() => setIsStudioOpen(true)}
                      />
                    </HStack>

                    <Selector
                      label="프로브카드 선택"
                      options={probeCardOptions}
                      value={activeProbeCard.id}
                      onChange={(nextId) => {
                        if (!nextId) return;
                        onSelectProbeCardId(nextId);
                        const found = probeCards.find((c) => c.id === nextId);
                        if (found) {
                          setMinParaInWafer(
                            Math.max(1, Math.ceil(found.duts.length / 2))
                          );
                        }
                      }}
                      width="100%"
                    />

                    <ProbeCardMiniPreview
                      probeCard={activeProbeCard}
                      minParaInWafer={minParaInWafer}
                      maxHeight={155}
                    />
                  </VStack>
                </Card>

                {/* 3. 전수와 동일한 최적화 제약조건 + 순차 배치 실행 */}
                <Card padding={3}>
                  <VStack gap={2}>
                    <HStack gap={1.5} vAlign="center" hAlign="between">
                      <HStack gap={1.5} vAlign="center">
                        <Sparkles size={15} />
                        <Heading level={4}>3. 최적화 제약 & 순차 실행</Heading>
                      </HStack>
                      <Badge variant="blue" label="Good Chip 전용" />
                    </HStack>

                    <NumberInput
                      label={`웨이퍼 내부 최소 진입 Para 수 (1 ~ ${para})`}
                      value={minParaInWafer}
                      onChange={(v) => {
                        if (v !== null) {
                          setMinParaInWafer(Math.max(1, Math.min(para, v)));
                        }
                      }}
                      min={1}
                      max={para}
                      step={1}
                      isIntegerOnly
                      hasNumberSteppers
                      units={`/ ${para} Para`}
                      description={`${minParaInWafer}개 미만만 실리콘 웨이퍼 내부에 걸치는 샷은 사용 불가`}
                      width="100%"
                    />

                    <NumberInput
                      label="Good 칩 중복콘택 허용 횟수 제한"
                      value={maxDuplicateContacts}
                      onChange={(v) => {
                        if (v !== null) {
                          setMaxDuplicateContacts(Math.max(0, Math.min(20, v)));
                        }
                      }}
                      min={0}
                      max={20}
                      step={1}
                      isIntegerOnly
                      hasNumberSteppers
                      units="회"
                      description={`0회 = 중복 금지 · 현재 양품 칩당 최대 ${
                        1 + maxDuplicateContacts
                      }회 콘택 허용`}
                      width="100%"
                    />

                    <Selector
                      label="Shot 이동경로 정렬 알고리즘"
                      options={orderingOptions}
                      value={orderingAlgorithm}
                      onChange={(v) => {
                        if (!v) return;
                        const nextAlg = v as OrderingAlgorithmId;
                        setOrderingAlgorithm(nextAlg);
                        setBatchItems((prev) =>
                          prev.map((item) =>
                            item.result
                              ? {
                                  ...item,
                                  result: reorderSolverResult(
                                    item.result,
                                    nextAlg
                                  ),
                                }
                              : item
                          )
                        );
                      }}
                      width="100%"
                    />

                    <SegmentedControl
                      label="솔버 모드"
                      size="sm"
                      value={solverMode}
                      onChange={(v) => setSolverMode(v as SolverEngineMode)}
                    >
                      <SegmentedControlItem
                        value="milp-hybrid"
                        label="Sparse Core + MILP"
                      />
                      <SegmentedControlItem
                        value="milp-exact"
                        label="Full 행렬 MILP"
                      />
                    </SegmentedControl>

                    {!isBatchRunning ? (
                      <HStack gap={1.5}>
                        <Button
                          variant="primary"
                          size="md"
                          icon={<Play size={15} />}
                          isDisabled={batchItems.length === 0}
                          label={`전체 ${batchItems.length}매 순차 최적화 시작`}
                          onClick={() => void startSequentialBatchOptimization()}
                        />
                        {summaryStats.finishedTotal > 0 && (
                          <Button
                            variant="secondary"
                            size="md"
                            icon={<RotateCcw size={14} />}
                            label="초기화"
                            onClick={() =>
                              setBatchItems((prev) =>
                                prev.map((b) => ({
                                  ...b,
                                  runStatus: 'waiting',
                                  result: null,
                                }))
                              )
                            }
                          />
                        )}
                      </HStack>
                    ) : (
                      <Button
                        variant="destructive"
                        size="md"
                        icon={<Square size={14} />}
                        label="순차 최적화 중단"
                        onClick={stopSequentialBatch}
                      />
                    )}
                  </VStack>
                </Card>
              </VStack>
            </div>
          </LayoutPanel>
        }
        content={
          <LayoutContent>
            <div className="ws-l2-viewport">
              {/* 상단 진행 상태 및 5×5 멀티 웨이퍼 배치 현황 바 */}
              <Card padding={3}>
                <VStack gap={2}>
                  <HStack
                    gap={2}
                    vAlign="center"
                    hAlign="between"
                    style={{ flexWrap: 'wrap' }}
                  >
                    <HStack gap={2} vAlign="center" style={{ flexWrap: 'wrap' }}>
                      <Heading level={4}>
                        L2~L3 멀티 웨이퍼 Shot Map (5 × 5 배열 · 총 {summaryStats.total}매)
                      </Heading>
                      <HStack gap={2} vAlign="center">
                        <HStack gap={1} vAlign="center">
                          <StatusDot variant="neutral" label="대기중" />
                          <Text type="supporting">
                            대기중 <strong>{summaryStats.waiting}</strong>
                          </Text>
                        </HStack>
                        <HStack gap={1} vAlign="center">
                          <StatusDot
                            variant="accent"
                            isPulsing={summaryStats.running > 0}
                            label="진행중"
                          />
                          <Text type="supporting">
                            진행중 <strong>{summaryStats.running}</strong>
                          </Text>
                        </HStack>
                        <HStack gap={1} vAlign="center">
                          <StatusDot variant="success" label="완료" />
                          <Text type="supporting">
                            완료 <strong>{summaryStats.completed}</strong>
                          </Text>
                        </HStack>
                        {summaryStats.infeasible > 0 && (
                          <HStack gap={1} vAlign="center">
                            <StatusDot variant="error" label="최적해 없음" />
                            <Text type="supporting">
                              최적해 없음 <strong>{summaryStats.infeasible}</strong>
                            </Text>
                          </HStack>
                        )}
                      </HStack>
                    </HStack>

                    <HStack gap={1.5} vAlign="center">
                      <Badge
                        variant="blue"
                        label={`누적 총 Shot: ${summaryStats.totalShotsSum.toLocaleString()}회`}
                      />
                      <Badge
                        variant={
                          summaryStats.totalOutNeedlesSum === 0 ? 'teal' : 'orange'
                        }
                        label={`누적 외부이탈 니들: ${summaryStats.totalOutNeedlesSum.toLocaleString()}개`}
                      />
                    </HStack>
                  </HStack>

                  <ProgressBar
                    label={
                      isBatchRunning
                        ? `순차 최적화 진행중: ${summaryStats.runningSlotLabel || '준비중'} (${summaryStats.finishedTotal} / ${summaryStats.total}매 처리 완료)`
                        : summaryStats.finishedTotal > 0
                          ? `최적화 처리 현황 (${summaryStats.finishedTotal} / ${summaryStats.total}매 완료 — 각 맵의 순서 숫자 위에 마우스를 올리면 상세 좌표가 표시됩니다)`
                          : '우측 5×5 배열에 로드된 웨이퍼들이 대기중입니다. [전체 순차 최적화 시작] 버튼을 눌러 1번부터 차례대로 실행하세요.'
                    }
                    value={summaryStats.finishedTotal}
                    max={Math.max(1, summaryStats.total)}
                    hasValueLabel
                    formatValueLabel={(v, m) => `${v} / ${m} 매`}
                    variant={
                      summaryStats.infeasible > 0
                        ? 'warning'
                        : summaryStats.finishedTotal === summaryStats.total &&
                            summaryStats.total > 0
                          ? 'success'
                          : 'accent'
                    }
                  />
                </VStack>
              </Card>

              {summaryStats.infeasible > 0 && (
                <Banner
                  status="warning"
                  collapsible={false}
                  title={`총 ${summaryStats.infeasible}매의 웨이퍼에서 현재 제약조건(내부 ${minParaInWafer}/${para} Para · 중복콘택 ${maxDuplicateContacts}회)으로 최적해가 존재하지 않습니다.`}
                  description="붉은색 테두리로 표시된 웨이퍼 카드를 확인하시고, 필요 시 중복콘택 제한을 완화하거나 최소 내부 진입 Para 수를 조정한 뒤 다시 실행해 보세요."
                />
              )}

              {/* 5 × 5 2차원 배열 그리드 (세로 스크롤 자연스럽게 지원, 상세 테이블 없음) */}
              <div className="ws-l2-grid-scroll">
                <div className="ws-l2-5x5-grid">
                  {batchItems.map((item, idx) => (
                    <L2WaferGridCard
                      key={item.wafer.id}
                      item={item}
                      index={idx}
                      probeCard={activeProbeCard}
                      minParaInWafer={minParaInWafer}
                      maxDuplicateContacts={maxDuplicateContacts}
                      onExpand={handleExpandCard}
                    />
                  ))}
                </div>
              </div>
            </div>
          </LayoutContent>
        }
      />

      {/* 개별 웨이퍼 크게보기 & Shot 애니메이션 모달 */}
      <Dialog
        isOpen={expandedItem !== null}
        onOpenChange={(open) => {
          if (!open) setExpandedIndex(null);
        }}
        width="min(1180px, 94vw)"
        maxHeight="94dvh"
        purpose="info"
      >
        {expandedItem && (
          <Layout
            defaultHasDividers
            header={
              <DialogHeader
                title={`${expandedItem.wafer.name} — L2/L3 Shot Map & 이동 애니메이션`}
                subtitle={`생존 Good Chip: ${expandedItem.wafer.goodDieCount.toLocaleString()} / ${expandedItem.wafer.netDieCount.toLocaleString()}개 · 도출 Shot: ${
                  expandedItem.result?.totalShots ?? 0
                }회 · 이동 거리: ${
                  expandedItem.result
                    ? expandedItem.result.stageTravelDistancePitch.toFixed(1)
                    : '-'
                } Pitch`}
                onOpenChange={(open) => {
                  if (!open) setExpandedIndex(null);
                }}
              />
            }
            content={
              <LayoutContent>
                <VStack gap={2}>
                  <HStack gap={2} vAlign="center" hAlign="between" style={{ flexWrap: 'wrap' }}>
                    <Badge
                      variant="blue"
                      label="하단 컨트롤 바의 [처음부터 재생] 버튼으로 Shot 생성 및 스테이지 이동 애니메이션을 확인할 수 있습니다"
                    />
                    <Selector
                      label="모달 내 이동경로 전환"
                      isLabelHidden
                      variant="secondary"
                      width={265}
                      options={orderingOptions}
                      value={orderingAlgorithm}
                      onChange={(v) => {
                        if (!v) return;
                        const nextAlg = v as OrderingAlgorithmId;
                        setOrderingAlgorithm(nextAlg);
                        setBatchItems((prev) =>
                          prev.map((item) =>
                            item.result
                              ? {
                                  ...item,
                                  result: reorderSolverResult(
                                    item.result,
                                    nextAlg
                                  ),
                                }
                              : item
                          )
                        );
                      }}
                    />
                  </HStack>

                  {expandedItem.runStatus === 'infeasible' &&
                    expandedItem.result?.infeasibleReason && (
                      <Banner
                        status="error"
                        collapsible={false}
                        title="최적해가 없습니다 (Infeasible)"
                        description={expandedItem.result.infeasibleReason}
                      />
                    )}
                  <div
                    style={{
                      height:
                        expandedItem.runStatus === 'infeasible'
                          ? 'clamp(340px, calc(94dvh - 290px), 660px)'
                          : 'clamp(380px, calc(94dvh - 215px), 740px)',
                      border: '1px solid rgba(128,128,128,0.24)',
                      borderRadius: 10,
                      overflow: 'hidden',
                      display: 'flex',
                    }}
                  >
                    <WaferShotMapCanvas
                      wafer={expandedItem.wafer}
                      probeCard={activeProbeCard}
                      result={expandedItem.result}
                    />
                  </div>
                </VStack>
              </LayoutContent>
            }
          />
        )}
      </Dialog>

      <ProbeCardStudioModal
        isOpen={isStudioOpen}
        onOpenChange={setIsStudioOpen}
        initialProbeCard={activeProbeCard}
        onSaveCustomProbeCard={(newCard) => {
          onAddCustomProbeCard(newCard);
          onSelectProbeCardId(newCard.id);
          setMinParaInWafer(Math.max(1, Math.ceil(newCard.duts.length / 2)));
          toast({
            type: 'info',
            body: `커스텀 프로브카드 [${newCard.name}] (DUT 1~${newCard.duts.length})가 반영되었습니다.`,
          });
        }}
      />
    </div>
  );
}
