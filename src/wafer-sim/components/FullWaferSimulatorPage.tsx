import { useState, useMemo, useEffect, useCallback } from 'react';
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
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { HStack } from '@astryxdesign/core/HStack';
import { VStack } from '@astryxdesign/core/VStack';
import { Spinner } from '@astryxdesign/core/Spinner';
import { useToast } from '@astryxdesign/core/Toast';
import {
  Play,
  Plus,
  Database,
  Cpu,
  ShieldAlert,
  Sparkles,
  Route,
  Layers,
} from 'lucide-react';

import type {
  OrderingAlgorithmId,
  ProbeCardSpec,
  SolverEngineMode,
  SolverParameters,
  SolverResult,
} from '../types';
import {
  EXTERNAL_DB_WAFER_PRESETS,
  getExternalDbWaferById,
} from '../data/sampleWafers';
import {
  ORDERING_ALGORITHMS,
  reorderSolverResult,
} from '../solver/shotOrdering';
import { solverClient } from '../solver/solverClient';
import { ProbeCardMiniPreview } from './ProbeCardMiniPreview';
import { ProbeCardStudioModal } from './ProbeCardStudioModal';
import { WaferShotMapCanvas } from './WaferShotMapCanvas';

export interface FullWaferSimulatorPageProps {
  probeCards: ProbeCardSpec[];
  selectedProbeCardId: string;
  onSelectProbeCardId: (id: string) => void;
  onAddCustomProbeCard: (card: ProbeCardSpec) => void;
}

export function FullWaferSimulatorPage({
  probeCards,
  selectedProbeCardId,
  onSelectProbeCardId,
  onAddCustomProbeCard,
}: FullWaferSimulatorPageProps) {
  const toast = useToast();

  // 1. 외부 DB Wafer 선택 상태
  const [selectedWaferId, setSelectedWaferId] = useState<string>('WF-DB-1000');
  const wafer = useMemo(
    () => getExternalDbWaferById(selectedWaferId),
    [selectedWaferId]
  );

  // 2. 선택된 Probe Card
  const activeProbeCard = useMemo(
    () =>
      probeCards.find((c) => c.id === selectedProbeCardId) ?? probeCards[0],
    [probeCards, selectedProbeCardId]
  );
  const para = activeProbeCard.duts.length;

  // 3. 최적화 제약 파라미터 상태
  const [minParaInWafer, setMinParaInWafer] = useState<number>(() =>
    Math.max(1, Math.ceil(para / 2))
  );
  const [maxDuplicateContacts, setMaxDuplicateContacts] = useState<number>(2);
  const [orderingAlgorithm, setOrderingAlgorithm] =
    useState<OrderingAlgorithmId>('tsp-2opt');
  const [solverMode, setSolverMode] =
    useState<SolverEngineMode>('milp-hybrid');

  // 프로브카드 변경 시 minParaInWafer가 총 Para를 초과하지 않도록 자동 보정
  useEffect(() => {
    setMinParaInWafer((prev) => Math.max(1, Math.min(para, prev)));
  }, [para]);

  // 4. 커스텀 프로브카드 제작 모달 & 솔버 실행 상태
  const [isStudioOpen, setIsStudioOpen] = useState(false);
  const [isSolving, setIsSolving] = useState(false);
  const [result, setResult] = useState<SolverResult | null>(null);

  const waferOptions = useMemo(
    () =>
      EXTERNAL_DB_WAFER_PRESETS.map((w) => ({
        value: w.id,
        label: w.name,
        description: `${w.productCode} · Net Dies: ${w.targetNetDies.toLocaleString()}개`,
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
        label: `${alg.name}`,
        description: `${alg.badge} — ${alg.description}`,
      })),
    []
  );

  const runSimulation = useCallback(
    async (overrideParams?: Partial<SolverParameters>) => {
      setIsSolving(true);
      const effectiveMinPara = Math.max(
        1,
        Math.min(para, overrideParams?.minParaInWafer ?? minParaInWafer)
      );
      const effectiveMaxDup = Math.max(
        0,
        overrideParams?.maxDuplicateContacts ?? maxDuplicateContacts
      );
      const effectiveOrder =
        overrideParams?.orderingAlgorithm ?? orderingAlgorithm;
      const effectiveMode = overrideParams?.solverMode ?? solverMode;

      const timeLimitSec =
        wafer.netDieCount >= 15000
          ? 4.0
          : wafer.netDieCount >= 10000
            ? 3.2
            : 2.5;

      try {
        const res = await solverClient.solve(wafer.dies, activeProbeCard, {
          minParaInWafer: effectiveMinPara,
          maxDuplicateContacts: effectiveMaxDup,
          orderingAlgorithm: effectiveOrder,
          solverMode: effectiveMode,
          timeLimitSec,
        });
        setResult(res);

        if (res.status === 'infeasible') {
          toast({
            type: 'error',
            body: '최적해가 없습니다: 설정된 최소 내부 Para 또는 중복콘택 제한 내에서는 모든 칩을 커버할 수 없습니다.',
          });
        }
      } catch (err) {
        if (err instanceof Error && err.message === 'SOLVE_ABORTED') return;
        toast({
          type: 'error',
          body: `최적화 실행 오류: ${err instanceof Error ? err.message : String(err)}`,
        });
      } finally {
        setIsSolving(false);
      }
    },
    [
      para,
      minParaInWafer,
      maxDuplicateContacts,
      orderingAlgorithm,
      solverMode,
      wafer,
      activeProbeCard,
      toast,
    ]
  );

  // 초기 진입 시 기본 샘플로 1회 자동 최적화 수행
  useEffect(() => {
    void runSimulation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Wafer나 ProbeCard가 바뀌면 이전 결과 초기화 (혼선 방지)
  const handleWaferChange = (nextWaferId: string | null) => {
    if (!nextWaferId) return;
    setSelectedWaferId(nextWaferId);
    setResult(null);
  };

  const handleProbeCardChange = (nextPcId: string | null) => {
    if (!nextPcId) return;
    onSelectProbeCardId(nextPcId);
    const found = probeCards.find((c) => c.id === nextPcId);
    if (found) {
      setMinParaInWafer(Math.max(1, Math.ceil(found.duts.length / 2)));
    }
    setResult(null);
  };

  return (
    <div className="ws-page-root">
      <Layout
        height="fill"
        defaultHasDividers
        start={
          <LayoutPanel width={380} padding={0}>
            <div className="ws-sidebar-scroll">
              <VStack gap={3}>
                {/* 1. 외부 DB Wafer 선택 */}
                <Card padding={3}>
                  <VStack gap={2}>
                    <HStack gap={1.5} vAlign="center" hAlign="between">
                      <HStack gap={1.5} vAlign="center">
                        <Database size={15} />
                        <Heading level={4}>1. 외부 DB Wafer 로드</Heading>
                      </HStack>
                      <Badge variant="neutral" label="TB_WAFER_MAP_MST" />
                    </HStack>

                    <Selector
                      label="대상 Wafer 선택 (넷다이 1만·1.5만·2만 포함)"
                      options={waferOptions}
                      value={selectedWaferId}
                      onChange={handleWaferChange}
                      width="100%"
                    />

                    <HStack gap={1.5} style={{ flexWrap: 'wrap' }}>
                      <Badge
                        variant="teal"
                        label={`Net Dies: ${wafer.netDieCount.toLocaleString()}개`}
                      />
                      <Badge
                        variant="neutral"
                        label={`Ø${wafer.diameterMm}mm · Pitch ${wafer.dieSizeXMm}×${wafer.dieSizeYMm}mm`}
                      />
                    </HStack>
                  </VStack>
                </Card>

                {/* 2. 외부 DB / 직접 제작 Probe Card + DUT 순서 표시 */}
                <Card padding={3}>
                  <VStack gap={2}>
                    <HStack gap={1.5} vAlign="center" hAlign="between">
                      <HStack gap={1.5} vAlign="center">
                        <Cpu size={15} />
                        <Heading level={4}>2. Probe Card & DUT 구조</Heading>
                      </HStack>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Plus size={13} />}
                        label="직접 그리기"
                        onClick={() => setIsStudioOpen(true)}
                      />
                    </HStack>

                    <Selector
                      label="프로브카드 선택 (DB 로드 및 커스텀)"
                      options={probeCardOptions}
                      value={activeProbeCard.id}
                      onChange={handleProbeCardChange}
                      width="100%"
                    />

                    <ProbeCardMiniPreview
                      probeCard={activeProbeCard}
                      minParaInWafer={minParaInWafer}
                    />
                  </VStack>
                </Card>

                {/* 3. ILP / MIP 제약조건 및 정렬 설정 */}
                <Card padding={3}>
                  <VStack gap={3}>
                    <HStack gap={1.5} vAlign="center" hAlign="between">
                      <HStack gap={1.5} vAlign="center">
                        <Sparkles size={15} />
                        <Heading level={4}>3. 최적화 제약조건 (ILP/MIP)</Heading>
                      </HStack>
                      <Badge variant="blue" label="외부이탈 억제" />
                    </HStack>

                    {/* 제약 A: 최소 n개의 Para는 Wafer 내부 안착 필수 */}
                    <VStack gap={1.5}>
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
                        description={`예: ${para} Para 중 ${minParaInWafer} 설정 시, 웨이퍼 내부에 ${minParaInWafer}개 미만만 들어온 샷은 원천 배제됩니다.`}
                        width="100%"
                      />
                      <HStack gap={1} style={{ flexWrap: 'wrap' }}>
                        <Button
                          size="sm"
                          variant="ghost"
                          label="최소 1개"
                          onClick={() => setMinParaInWafer(1)}
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          label={`절반 (${Math.max(1, Math.ceil(para / 2))}개)`}
                          onClick={() =>
                            setMinParaInWafer(Math.max(1, Math.ceil(para / 2)))
                          }
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          label={`전부 내부 (${para}개)`}
                          onClick={() => setMinParaInWafer(para)}
                        />
                      </HStack>
                    </VStack>

                    {/* 제약 B: 중복콘택 횟수 제한 */}
                    <NumberInput
                      label="칩당 중복콘택 허용 횟수 제한 (추가 콘택 상한)"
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
                      description={`0회 = 중복 금지(최대 1회 콘택) · 현재 칩당 최대 ${
                        1 + maxDuplicateContacts
                      }회 콘택 허용. 바깥 이탈 방지 시 내부 중복 여유로 사용됩니다.`}
                      width="100%"
                    />

                    {/* 제약 C: Shot 경로 정렬 알고리즘 */}
                    <Selector
                      label="Shot 이동경로 정렬 알고리즘"
                      options={orderingOptions}
                      value={orderingAlgorithm}
                      onChange={(v) => {
                        if (!v) return;
                        const nextAlg = v as OrderingAlgorithmId;
                        setOrderingAlgorithm(nextAlg);
                        setResult((prev) =>
                          prev ? reorderSolverResult(prev, nextAlg) : null
                        );
                      }}
                      width="100%"
                    />

                    {/* 솔버 엔진 전략 */}
                    <VStack gap={1}>
                      <Text type="supporting" weight="semibold">
                        희소행렬(CSC) 솔버 전략
                      </Text>
                      <SegmentedControl
                        label="솔버 엔진 모드"
                        size="sm"
                        value={solverMode}
                        onChange={(v) => setSolverMode(v as SolverEngineMode)}
                      >
                        <SegmentedControlItem
                          value="milp-hybrid"
                          label="Sparse Core + MILP (고속)"
                        />
                        <SegmentedControlItem
                          value="milp-exact"
                          label="Full 행렬 MILP"
                        />
                      </SegmentedControl>
                    </VStack>

                    <Button
                      variant="primary"
                      size="md"
                      icon={<Play size={15} />}
                      isLoading={isSolving}
                      label={
                        isSolving
                          ? `${wafer.netDieCount.toLocaleString()} 다이 최적화 계산중...`
                          : '전수 Shot Map 최적화 실행'
                      }
                      onClick={() => void runSimulation()}
                    />
                  </VStack>
                </Card>
              </VStack>
            </div>
          </LayoutPanel>
        }
        content={
          <LayoutContent>
            <div className="ws-main-viewport">
              {/* 상단 핵심 지표 요약 스트립 */}
              <div className="ws-kpi-strip">
                <div className="ws-kpi-card">
                  <span className="ws-kpi-label">대상 Net Dies (전수)</span>
                  <strong className="ws-kpi-val">
                    {wafer.netDieCount.toLocaleString()}
                    <small> 개</small>
                  </strong>
                  <span className="ws-kpi-sub">
                    {result && result.status !== 'infeasible'
                      ? `커버리지 ${result.coveragePercent.toFixed(1)}% 완료`
                      : '전수 100% 커버 목표'}
                  </span>
                </div>

                <div className="ws-kpi-card">
                  <span className="ws-kpi-label">도출된 총 Shot 수</span>
                  <strong className="ws-kpi-val is-accent">
                    {result && result.status !== 'infeasible'
                      ? result.totalShots.toLocaleString()
                      : '-'}
                    <small> Shots</small>
                  </strong>
                  <span className="ws-kpi-sub">
                    이론 하한:{' '}
                    {Math.ceil(wafer.netDieCount / Math.max(1, para)).toLocaleString()}{' '}
                    Shots ({para}P)
                  </span>
                </div>

                <div className="ws-kpi-card">
                  <span className="ws-kpi-label">웨이퍼 외부 이탈 니들</span>
                  <strong
                    className={`ws-kpi-val ${
                      result && result.status !== 'infeasible'
                        ? result.totalOutWaferNeedles === 0
                          ? 'is-good'
                          : 'is-warn'
                        : ''
                    }`}
                  >
                    {result && result.status !== 'infeasible'
                      ? result.totalOutWaferNeedles.toLocaleString()
                      : '-'}
                    <small> 개</small>
                  </strong>
                  <span className="ws-kpi-sub">
                    {result && result.status !== 'infeasible'
                      ? `이탈 발생 샷: ${result.outWaferShotsCount}개 (내부 ${minParaInWafer}P↑ 보장)`
                      : `최소 내부 진입: ${minParaInWafer}/${para} Para`}
                  </span>
                </div>

                <div className="ws-kpi-card">
                  <span className="ws-kpi-label">중복 콘택 발생량</span>
                  <strong className="ws-kpi-val">
                    {result && result.status !== 'infeasible'
                      ? result.totalDuplicateContacts.toLocaleString()
                      : '-'}
                    <small> 회</small>
                  </strong>
                  <span className="ws-kpi-sub">
                    {result && result.status !== 'infeasible'
                      ? `단일 칩 최대 콘택: ${result.maxContactsOnSingleDie}회 (제한 ${
                          1 + maxDuplicateContacts
                        }회)`
                      : `허용 상한: 추가 ${maxDuplicateContacts}회 (총 ${
                          1 + maxDuplicateContacts
                        }회)`}
                  </span>
                </div>

                <div className="ws-kpi-card">
                  <span className="ws-kpi-label">
                    <Layers size={12} style={{ verticalAlign: '-1px' }} /> 희소행렬(CSC) & 연산
                  </span>
                  <strong className="ws-kpi-val">
                    {result
                      ? `${(result.solveTimeMs + result.orderingTimeMs).toFixed(0)}`
                      : '-'}
                    <small> ms</small>
                  </strong>
                  <span className="ws-kpi-sub">
                    {result
                      ? `${result.matrixStats.numRows.toLocaleString()}×${result.matrixStats.numCols.toLocaleString()} · 희소도 ${result.matrixStats.sparsityPercent.toFixed(2)}% (${result.matrixStats.sparseMemoryMb.toFixed(2)}MB)`
                      : 'CSR/CSC 압축 대기중'}
                  </span>
                </div>

                <div className="ws-kpi-card">
                  <span className="ws-kpi-label">
                    <Route size={12} style={{ verticalAlign: '-1px' }} /> 정렬 이동 거리
                  </span>
                  <strong className="ws-kpi-val">
                    {result && result.status !== 'infeasible'
                      ? result.stageTravelDistancePitch.toFixed(1)
                      : '-'}
                    <small> Pitch</small>
                  </strong>
                  <span className="ws-kpi-sub">
                    {
                      ORDERING_ALGORITHMS.find((a) => a.id === orderingAlgorithm)
                        ?.shortLabel
                    }{' '}
                    적용
                  </span>
                </div>
              </div>

              {/* 최적해가 없을 때 명확한 에러 배너 및 원클릭 완화 가이드 표시 */}
              {result?.status === 'infeasible' && (
                <Banner
                  status="error"
                  collapsible={false}
                  title="최적해가 없습니다 (Infeasible — 제약조건을 만족하는 Shot 배치 불가)"
                  description={result.infeasibleReason}
                  endContent={
                    <HStack gap={1.5}>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<ShieldAlert size={13} />}
                        label={`중복콘택 제한 완화 (${maxDuplicateContacts + 2}회) 후 재시도`}
                        onClick={() => {
                          const nextDup = maxDuplicateContacts + 2;
                          setMaxDuplicateContacts(nextDup);
                          void runSimulation({ maxDuplicateContacts: nextDup });
                        }}
                      />
                      {minParaInWafer > 1 && (
                        <Button
                          size="sm"
                          variant="secondary"
                          label={`최소 내부 Para 완화 (${Math.max(
                            1,
                            Math.floor(para / 2)
                          )}개)`}
                          onClick={() => {
                            const nextMin = Math.max(1, Math.floor(para / 2));
                            setMinParaInWafer(nextMin);
                            void runSimulation({ minParaInWafer: nextMin });
                          }}
                        />
                      )}
                    </HStack>
                  }
                />
              )}

              {/* 메인 전수 웨이퍼 Shot Map 캔버스 */}
              <div className="ws-canvas-stage">
                {isSolving && (
                  <div className="ws-solving-overlay">
                    <Card padding={3}>
                      <HStack gap={2} vAlign="center">
                        <Spinner size="md" />
                        <VStack gap={0.5}>
                          <Text type="body" weight="semibold">
                            HiGHS WASM 희소행렬(CSC) ILP/MIP 최적화 수행 중...
                          </Text>
                          <Text type="supporting" color="secondary">
                            대상 Net Dies: {wafer.netDieCount.toLocaleString()}개 · 최소 내부 진입{' '}
                            {minParaInWafer}/{para} Para · 중복콘택 제한 {maxDuplicateContacts}회
                          </Text>
                        </VStack>
                      </HStack>
                    </Card>
                  </div>
                )}

                <WaferShotMapCanvas
                  wafer={wafer}
                  probeCard={activeProbeCard}
                  result={result}
                />
              </div>
            </div>
          </LayoutContent>
        }
      />

      <ProbeCardStudioModal
        isOpen={isStudioOpen}
        onOpenChange={setIsStudioOpen}
        initialProbeCard={activeProbeCard}
        onSaveCustomProbeCard={(newCard) => {
          onAddCustomProbeCard(newCard);
          onSelectProbeCardId(newCard.id);
          setMinParaInWafer(Math.max(1, Math.ceil(newCard.duts.length / 2)));
          setResult(null);
          toast({
            type: 'info',
            body: `커스텀 프로브카드 [${newCard.name}] (DUT 1~${newCard.duts.length})가 반영되었습니다.`,
          });
        }}
      />
    </div>
  );
}
