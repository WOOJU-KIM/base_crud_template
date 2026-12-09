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
                {/* 1. Wafer 선택 */}
                <Card padding={3}>
                  <VStack gap={2}>
                    <HStack gap={1.5} vAlign="center" hAlign="between">
                      <HStack gap={1.5} vAlign="center">
                        <Database size={15} />
                        <Heading level={4}>1. Wafer</Heading>
                      </HStack>
                      <Badge
                        variant="teal"
                        label={`${wafer.netDieCount.toLocaleString()} Dies`}
                      />
                    </HStack>

                    <Selector
                      label="Wafer 선택"
                      isLabelHidden
                      options={waferOptions}
                      value={selectedWaferId}
                      onChange={handleWaferChange}
                      width="100%"
                    />

                    <Text type="supporting" color="secondary">
                      Ø{wafer.diameterMm}mm · Pitch {wafer.dieSizeXMm}×{wafer.dieSizeYMm}mm
                    </Text>
                  </VStack>
                </Card>

                {/* 2. Probe Card */}
                <Card padding={3}>
                  <VStack gap={2}>
                    <HStack gap={1.5} vAlign="center" hAlign="between">
                      <HStack gap={1.5} vAlign="center">
                        <Cpu size={15} />
                        <Heading level={4}>2. Probe Card</Heading>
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
                      label="프로브카드 선택"
                      isLabelHidden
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

                {/* 3. 최적화 조건 */}
                <Card padding={3}>
                  <VStack gap={2}>
                    <HStack gap={1.5} vAlign="center">
                      <Sparkles size={15} />
                      <Heading level={4}>3. 최적화 조건</Heading>
                    </HStack>

                    {/* 제약 A: 최소 내부 진입 Para */}
                    <VStack gap={1.5}>
                      <NumberInput
                        label="최소 내부 진입 Para"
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
                        units={`/ ${para}P`}
                        width="100%"
                      />
                      <HStack gap={1} style={{ flexWrap: 'wrap' }}>
                        <Button
                          size="sm"
                          variant="ghost"
                          label="1개"
                          onClick={() => setMinParaInWafer(1)}
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          label={`절반 (${Math.max(1, Math.ceil(para / 2))})`}
                          onClick={() =>
                            setMinParaInWafer(Math.max(1, Math.ceil(para / 2)))
                          }
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          label={`전체 (${para})`}
                          onClick={() => setMinParaInWafer(para)}
                        />
                      </HStack>
                    </VStack>

                    {/* 제약 B: 중복콘택 제한 */}
                    <NumberInput
                      label="중복 콘택 허용"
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
                      width="100%"
                    />

                    {/* 제약 C: 이동경로 정렬 */}
                    <Selector
                      label="이동 경로 정렬"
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

                    {/* 솔버 엔진 모드 */}
                    <SegmentedControl
                      label="솔버 엔진 모드"
                      size="sm"
                      value={solverMode}
                      onChange={(v) => setSolverMode(v as SolverEngineMode)}
                    >
                      <SegmentedControlItem
                        value="milp-hybrid"
                        label="고속 (Hybrid)"
                      />
                      <SegmentedControlItem
                        value="milp-exact"
                        label="정밀 (Full)"
                      />
                    </SegmentedControl>

                    <Button
                      variant="primary"
                      size="md"
                      icon={<Play size={15} />}
                      isLoading={isSolving}
                      label={isSolving ? '최적화 계산 중...' : '최적화 실행'}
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
                  <span className="ws-kpi-label">Net Dies</span>
                  <strong className="ws-kpi-val">
                    {wafer.netDieCount.toLocaleString()}
                  </strong>
                  <span className="ws-kpi-sub">
                    {result && result.status !== 'infeasible'
                      ? `커버리지 ${result.coveragePercent.toFixed(1)}%`
                      : '전수 대상'}
                  </span>
                </div>

                <div className="ws-kpi-card">
                  <span className="ws-kpi-label">총 Shot</span>
                  <strong className="ws-kpi-val is-accent">
                    {result && result.status !== 'infeasible'
                      ? result.totalShots.toLocaleString()
                      : '-'}
                  </strong>
                  <span className="ws-kpi-sub">
                    하한 {Math.ceil(wafer.netDieCount / Math.max(1, para)).toLocaleString()} ({para}P)
                  </span>
                </div>

                <div className="ws-kpi-card">
                  <span className="ws-kpi-label">외부 이탈</span>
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
                  </strong>
                  <span className="ws-kpi-sub">
                    {result && result.status !== 'infeasible'
                      ? `이탈 샷 ${result.outWaferShotsCount}개`
                      : `최소 ${minParaInWafer}/${para}P`}
                  </span>
                </div>

                <div className="ws-kpi-card">
                  <span className="ws-kpi-label">중복 콘택</span>
                  <strong className="ws-kpi-val">
                    {result && result.status !== 'infeasible'
                      ? result.totalDuplicateContacts.toLocaleString()
                      : '-'}
                  </strong>
                  <span className="ws-kpi-sub">
                    {result && result.status !== 'infeasible'
                      ? `최대 ${result.maxContactsOnSingleDie}회/칩`
                      : `제한 ${1 + maxDuplicateContacts}회/칩`}
                  </span>
                </div>

                <div className="ws-kpi-card">
                  <span className="ws-kpi-label">
                    <Layers size={12} style={{ verticalAlign: '-1px' }} /> 연산 시간
                  </span>
                  <strong className="ws-kpi-val">
                    {result
                      ? `${(result.solveTimeMs + result.orderingTimeMs).toFixed(0)}`
                      : '-'}
                    <small> ms</small>
                  </strong>
                  <span className="ws-kpi-sub">
                    {result
                      ? `희소도 ${result.matrixStats.sparsityPercent.toFixed(1)}%`
                      : '대기'}
                  </span>
                </div>

                <div className="ws-kpi-card">
                  <span className="ws-kpi-label">
                    <Route size={12} style={{ verticalAlign: '-1px' }} /> 이동 거리
                  </span>
                  <strong className="ws-kpi-val">
                    {result && result.status !== 'infeasible'
                      ? result.stageTravelDistancePitch.toFixed(1)
                      : '-'}
                    <small> P</small>
                  </strong>
                  <span className="ws-kpi-sub">
                    {
                      ORDERING_ALGORITHMS.find((a) => a.id === orderingAlgorithm)
                        ?.shortLabel
                    }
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
                        <Text type="body" weight="semibold">
                          최적화 계산 중...
                        </Text>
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
