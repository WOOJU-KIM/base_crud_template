import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import {
  ALL_LINES,
  GANTT_NOW_MIN,
  LINE_DATA,
  ganttClock,
  ganttSchedule,
  avgEtaMin,
  avgOee,
  endingSoonEquipment,
  errorEquipment,
  filterEquipment,
  nextLotsOf,
  sortQueue,
  statusCounts,
  urgentLots,
  wipSummary,
  type AlarmActionStatus,
  type Equipment,
  type EquipmentStatus,
  type EquipmentType,
  type GanttSegment,
  type LineData,
} from './mainDashboardData';
import './mainDashboard.css';

/**
 * 메인 — DC 측정 현황 (DC 설비 100대+ 규모 전제)
 * 상단 라인 탭(DC 1/2/3라인, 탭마다 에러 대수 배지)으로 한 라인을 골라
 * 보고, KPI·지금 봐야 할 것·대기 큐는 전부 선택 라인
 * 기준으로 계산한다. 전체 합산은 탭 옆 작은 숫자로만 표시한다.
 * 온도 구간(상온/고온/저온/Retest)은 그룹 기준이 아니라 설비·lot
 * 속성으로만 표시한다. 지금 봐야 할 것은 에러·종료 임박·긴급 대기·Hold Lot이다.
 * 대기 lot에는 예상 Test 시간(셋업·온도 안정화 + 매수 × 매당 시간)을 표시한다.
 * 설비현황은 00~24시 타임 간트다. 그룹 없이 설비 행만 쭉 나오고,
 * 완료/진행 중/진행 예정 lot을 색으로 구분한다. lot에 마우스를 올리면
 * lot 상세가 바로 뜨고, 설비명에 올리면 설비 상세 팝업이 뜬다.
 * 실제 MES 연동 전이라 시뮬레이션 데이터. 모든 숫자는
 * mainDashboardData의 같은 데이터에서 계산한다.
 */

const STATUS_META: Record<
  EquipmentStatus,
  { label: string; color: string }
> = {
  running: { label: '가동', color: 'var(--color-success, #16a34a)' },
  idle: { label: '대기', color: 'var(--color-text-secondary, #737373)' },
  maintenance: { label: '점검', color: '#d97706' },
  error: { label: '에러', color: 'var(--color-error, #dc2626)' },
};
const fmt = (n: number) => n.toLocaleString('ko-KR');
const fmtRemain = (min: number) =>
  min >= 999 ? '홀드' : min < 60 ? `${min}분` : `${Math.floor(min / 60)}시간 ${min % 60}분`;
const fmtWait = (min: number) =>
  min < 60 ? `${min}분 대기` : `${Math.floor(min / 60)}시간 ${min % 60}분 대기`;
/** 예상 Test 시간 등 분 단위 소요 시간 */
const fmtDuration = (min: number) =>
  min < 60 ? `${min}분` : `${Math.floor(min / 60)}시간 ${min % 60}분`;

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function useCountUp(target: number, flashKey?: number, duration = 700): number {
  const [value, setValue] = useState(target);
  const fromRef = useRef(value);
  const tickRef = useRef(flashKey);
  useEffect(() => {
    const tickChanged = flashKey !== undefined && tickRef.current !== undefined && flashKey !== tickRef.current;
    tickRef.current = flashKey;
    if (prefersReducedMotion() || !tickChanged) {
      fromRef.current = target;
      setValue(target);
      return;
    }
    const from = fromRef.current;
    if (from === target) return;
    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      const eased = 1 - Math.pow(1 - t, 3);
      const v = from + (target - from) * eased;
      fromRef.current = v;
      setValue(v);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, flashKey, duration]);
  return value;
}

/**
 * 자동 갱신(tick)이 바뀔 때 값이 달라진 숫자만 잠깐 하이라이트한다.
 * 탭 전환(flashKey 동일)에는 하이라이트가 뜨지 않는다.
 */
function useFlashOnTick(value: number | string, flashKey?: number): boolean {
  const [flashing, setFlashing] = useState(false);
  const prevRef = useRef<{ value: number | string; flashKey?: number }>({ value, flashKey });
  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = { value, flashKey };
    if (
      flashKey !== undefined &&
      prev.flashKey !== undefined &&
      flashKey !== prev.flashKey &&
      value !== prev.value &&
      !prefersReducedMotion()
    ) {
      setFlashing(true);
      const t = window.setTimeout(() => setFlashing(false), 900);
      return () => window.clearTimeout(t);
    }
  }, [value, flashKey]);
  return flashing;
}

function CountUp({ value, flashKey }: { value: number; flashKey?: number }) {
  const animated = useCountUp(value, flashKey);
  const flashing = useFlashOnTick(value, flashKey);
  return <span className={`md-count${flashing ? ' is-flash' : ''}`}>{fmt(Math.round(animated))}</span>;
}

/** 카운트업 없이 하이라이트만 — 원래 정적 표시였던 숫자용 */
function FlashText({ value, flashKey }: { value: string; flashKey?: number }) {
  const flashing = useFlashOnTick(value, flashKey);
  return <span className={`md-count${flashing ? ' is-flash' : ''}`}>{value}</span>;
}

/* ---------- KPI·요약 아이콘 (직접 그린 SVG) ---------- */

type MiniIconKind =
  | 'production'
  | 'yield'
  | 'wip'
  | 'running'
  | 'error'
  | 'eta'
  | 'urgent'
  | 'bottleneck';

function MiniIcon({ kind }: { kind: MiniIconKind }) {
  const common = {
    viewBox: '0 0 24 24',
    className: 'md-mini-icon',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  switch (kind) {
    case 'production': // 웨이퍼 디스크 + 다이 그리드
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 3.5v17M3.5 12h17M6 6l12 12M18 6L6 18" opacity="0.55" />
          <path d="M9.5 20.2h5" />
        </svg>
      );
    case 'yield': // 게이지
      return (
        <svg {...common}>
          <path d="M4 16a8 8 0 1 1 16 0" />
          <path d="M12 16l4.2-5.2" />
          <circle cx="12" cy="16" r="1.6" fill="currentColor" stroke="none" />
          <path d="M4.5 19.5h15" opacity="0.55" />
        </svg>
      );
    case 'wip': // 쌓인 레이어
      return (
        <svg {...common}>
          <path d="M12 3.5 21 8l-9 4.5L3 8z" />
          <path d="M3 12.5l9 4.5 9-4.5" opacity="0.7" />
          <path d="M3 16.8l9 4.5 9-4.5" opacity="0.45" />
        </svg>
      );
    case 'running': // 활동 파형
      return (
        <svg {...common}>
          <rect x="3" y="4.5" width="18" height="15" rx="3" />
          <path d="M6 12h3l1.8-4 2.6 7 1.8-3H18" />
        </svg>
      );
    case 'error': // 경고 삼각형
      return (
        <svg {...common}>
          <path d="M12 4 21 19.5H3z" />
          <path d="M12 10v4.2" />
          <circle cx="12" cy="17" r="1.1" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'eta': // 시계
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5V12l3.2 2" />
        </svg>
      );
    case 'urgent': // 번개
      return (
        <svg {...common}>
          <path d="M13 2.8 5.5 13H11l-1 8.2L17.5 11H12z" />
        </svg>
      );
    case 'bottleneck': // 깔때기
      return (
        <svg {...common}>
          <path d="M4 5h16l-6.2 7v5.4L10.2 20v-8z" />
          <path d="M7.5 8.5h9" opacity="0.55" />
        </svg>
      );
  }
}

/* ---------- 설비 아이콘 (상세 패널용, 직접 그린 SVG) ---------- */

function WaferDisc({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  const id = `wf-${cx}-${cy}-${r}`;
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} className="md-icon-fill" />
      <clipPath id={id}>
        <circle cx={cx} cy={cy} r={r} />
      </clipPath>
      <g clipPath={`url(#${id})`} className="md-icon-grid">
        {[-0.66, -0.33, 0, 0.33, 0.66].map((f) => (
          <line key={`v${f}`} x1={cx + f * r} y1={cy - r} x2={cx + f * r} y2={cy + r} />
        ))}
        {[-0.66, -0.33, 0, 0.33, 0.66].map((f) => (
          <line key={`h${f}`} x1={cx - r} y1={cy + f * r} x2={cx + r} y2={cy + f * r} />
        ))}
      </g>
      <line x1={cx - r * 0.45} y1={cy + r * 0.9} x2={cx + r * 0.45} y2={cy + r * 0.9} />
    </g>
  );
}

function EquipmentIcon({ type }: { type: EquipmentType }) {
  const common = {
    viewBox: '0 0 48 48',
    className: 'md-eq-icon',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  switch (type) {
    case 'prober':
      return (
        <svg {...common}>
          <path d="M10 8h28l-4 7H14z" className="md-icon-fill" />
          {[17, 21.5, 26, 30.5].map((x) => (
            <path key={x} d={`M${x} 15l${x < 24 ? -1.5 : 1.5} 7`} className="md-icon-accent-stroke" />
          ))}
          <WaferDisc cx={24} cy={32} r={10} />
          <path d="M8 44h32" />
        </svg>
      );
    case 'tester':
      return (
        <svg {...common}>
          <rect x="12" y="5" width="24" height="38" rx="2" className="md-icon-fill" />
          <rect x="16" y="9" width="16" height="10" rx="1" />
          <path d="M17 14h3l1.5-3 2 6 1.5-3H30" className="md-icon-accent-stroke" />
          {[24, 29, 34].map((y) => (
            <g key={y}>
              <line x1="16" y1={y} x2="27" y2={y} />
              <circle cx="31.5" cy={y} r="1.4" className="md-icon-dot" stroke="none" />
            </g>
          ))}
          <line x1="16" y1="39" x2="32" y2="39" />
        </svg>
      );
    case 'inspection':
      return (
        <svg {...common}>
          <path d="M15 6h18l3 9H12z" className="md-icon-fill" />
          <circle cx="24" cy="19" r="4" />
          <circle cx="24" cy="19" r="1.6" className="md-icon-dot" stroke="none" />
          <path d="M17 23l-5 11M31 23l5 11" className="md-icon-accent-stroke" strokeDasharray="3 3" />
          <ellipse cx="24" cy="39" rx="14" ry="4.5" className="md-icon-fill" />
          <path d="M14 39h20" className="md-icon-grid-line" />
        </svg>
      );
  }
}

/* ---------- 설비 타임 간트 (00~24시) ---------- */

const GANTT_KIND_META: Record<GanttSegment['kind'], string> = {
  completed: '완료',
  running: '진행 중',
  upcoming: '진행 예정',
  error: '에러 · 홀드',
  maintenance: '점검',
  idle: '대기 · 유휴',
};

interface GanttHover {
  eq: Equipment;
  seg: GanttSegment;
  x: number;
  y: number;
}

function GanttRow({
  line,
  eq,
  selected,
  onHoverLot,
  onLeaveLot,
  onHoverEquip,
  onLeaveEquip,
}: {
  line: LineData;
  eq: Equipment;
  selected: boolean;
  onHoverLot: (hover: GanttHover) => void;
  onLeaveLot: () => void;
  onHoverEquip: (id: string, el: HTMLElement) => void;
  onLeaveEquip: (id: string) => void;
}) {
  const segments = useMemo(() => ganttSchedule(line, eq), [line, eq]);
  const meta = STATUS_META[eq.status];
  const pct = (min: number) => `${(min / 1440) * 100}%`;
  return (
    <div
      id={`md-gantt-row-${eq.id}`}
      className={`md-gantt-row${selected ? ' is-selected' : ''}`}
    >
      <button
        type="button"
        id={`md-cell-${eq.id}`}
        className="md-gantt-equip"
        aria-label={`${eq.id} ${eq.name} ${eq.process} ${meta.label} 상세`}
        onMouseEnter={(e) => onHoverEquip(eq.id, e.currentTarget)}
        onMouseLeave={() => onLeaveEquip(eq.id)}
        onFocus={(e) => onHoverEquip(eq.id, e.currentTarget)}
        onBlur={() => onLeaveEquip(eq.id)}
      >
        <span
          className={`md-status-dot${eq.status === 'error' ? ' is-pulse' : eq.status === 'maintenance' ? ' is-breathe' : ''}`}
          style={{ background: meta.color }}
        />
        <span className="md-gantt-equip-main">
          <strong>{eq.id}</strong>
          <span>{eq.process}</span>
        </span>
        <span className="md-gantt-equip-status" style={{ color: meta.color }}>
          {meta.label}
        </span>
      </button>
      <div className="md-gantt-track">
        {segments.map((seg) => {
          const progress =
            seg.kind === 'running' && seg.wafers
              ? Math.round(((seg.wafersDone ?? 0) / seg.wafers) * 100)
              : null;
          const label =
            seg.lotId ??
            (seg.kind === 'maintenance' ? '점검' : seg.kind === 'idle' ? '대기' : '');
          return (
            <button
              key={seg.key}
              type="button"
              className={`md-gantt-seg is-${seg.kind}${seg.priority === '긴급' ? ' is-urgent' : ''}`}
              style={{ left: pct(seg.startMin), width: pct(seg.endMin - seg.startMin) }}
              aria-label={`${GANTT_KIND_META[seg.kind]} ${seg.lotId ?? ''} ${ganttClock(seg.startMin)}부터 ${ganttClock(seg.endMin)}까지`}
              onMouseEnter={(e) =>
                onHoverLot({ eq, seg, x: e.clientX, y: e.clientY })
              }
              onMouseMove={(e) =>
                onHoverLot({ eq, seg, x: e.clientX, y: e.clientY })
              }
              onMouseLeave={onLeaveLot}
              onFocus={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                onHoverLot({ eq, seg, x: r.left, y: r.bottom });
              }}
              onBlur={onLeaveLot}
            >
              {progress !== null && (
                <span className="md-gantt-seg-progress" style={{ width: `${progress}%` }} />
              )}
              <span className="md-gantt-seg-label">
                {label}
                {seg.queueOrder ? <em>후속{seg.queueOrder}</em> : null}
              </span>
            </button>
          );
        })}
        <span className="md-gantt-now" style={{ left: pct(GANTT_NOW_MIN) }} aria-hidden="true" />
      </div>
    </div>
  );
}

function GanttTooltip({ hover }: { hover: GanttHover }) {
  const { eq, seg } = hover;
  const W = 320;
  const x = Math.max(8, Math.min(hover.x + 14, window.innerWidth - W - 8));
  const y = Math.max(8, Math.min(hover.y + 16, window.innerHeight - 340));
  const progress =
    seg.wafers && seg.wafersDone !== undefined
      ? Math.round((seg.wafersDone / seg.wafers) * 100)
      : null;
  return (
    <div
      className={`md-gantt-tip is-${seg.kind}`}
      style={{ left: x, top: y, width: W }}
      role="tooltip"
    >
      <div className="md-gantt-tip-head">
        <span className="md-gantt-tip-kind">{GANTT_KIND_META[seg.kind]}</span>
        <strong>{seg.lotId ?? eq.id}</strong>
        {seg.priority && seg.priority !== '일반' && (
          <span className={seg.priority === '긴급' ? 'md-urgent' : 'md-high'}>
            {seg.priority}
          </span>
        )}
        <span className="md-gantt-tip-time">
          {ganttClock(seg.startMin)} ~ {ganttClock(seg.endMin)}
        </span>
      </div>
      <dl>
        <div><dt>설비</dt><dd>{eq.id} · {eq.name}</dd></div>
        {seg.product && (
          <div><dt>제품</dt><dd>{seg.product}{seg.device ? ` · ${seg.device}` : ''}</dd></div>
        )}
        <div><dt>측정 구간</dt><dd>{seg.process}{seg.testItem ? ` · ${seg.testItem}` : ''}</dd></div>
        {seg.wafers !== undefined && (
          <div>
            <dt>웨이퍼</dt>
            <dd>
              {seg.kind === 'running' || seg.kind === 'error'
                ? `${seg.wafersDone ?? 0} / ${seg.wafers}매 (${progress}%)`
                : `${seg.wafers}매`}
            </dd>
          </div>
        )}
        {seg.estTestMin !== undefined && (
          <div>
            <dt>예상 Test 시간</dt>
            <dd>
              {fmtDuration(seg.estTestMin)}
              {seg.minPerWafer ? ` (${seg.minPerWafer}분/매)` : ''}
            </dd>
          </div>
        )}
        {seg.kind === 'completed' &&
          seg.actualTestMin !== undefined &&
          seg.estTestMin !== undefined &&
          (() => {
            const diff = seg.actualTestMin - seg.estTestMin;
            const pct = (diff / seg.estTestMin) * 100;
            const sign = diff > 0 ? '+' : '';
            return (
              <div>
                <dt>실제 Test 시간</dt>
                <dd>
                  {fmtDuration(seg.actualTestMin)}{' '}
                  <span className={diff > 0 ? 'md-gantt-tip-over' : 'md-gantt-tip-under'}>
                    ({sign}
                    {diff}분 · {sign}
                    {pct.toFixed(1)}%)
                  </span>
                </dd>
              </div>
            );
          })()}
        {seg.queueOrder !== undefined && (
          <div>
            <dt>후속 순서</dt>
            <dd>{seg.queueOrder}번째{seg.waitMin !== undefined ? ` · ${fmtWait(seg.waitMin)}` : ''}</dd>
          </div>
        )}
        {seg.note && <div><dt>비고</dt><dd>{seg.note}</dd></div>}
      </dl>
    </div>
  );
}

/* ---------- 상세 패널 ---------- */

const ACTION_CYCLE: AlarmActionStatus[] = ['대기', '분석중', '진행중', '부품대기'];

function DetailPanel({
  line,
  eq,
  onClose,
  onCycleAction,
  onResolveAlarm,
  popupStyle,
  popupRef,
  onPopupEnter,
  onPopupLeave,
}: {
  line: LineData;
  eq: Equipment;
  onClose: () => void;
  onCycleAction: (id: string) => void;
  onResolveAlarm: (id: string) => void;
  popupStyle?: React.CSSProperties;
  popupRef?: React.RefObject<HTMLElement | null>;
  onPopupEnter?: () => void;
  onPopupLeave?: () => void;
}) {
  const meta = STATUS_META[eq.status];
  const next = nextLotsOf(line, eq.id);
  const progress = eq.lot ? (eq.lot.wafersDone / eq.lot.wafersTotal) * 100 : 0;
  return (
    <section
      ref={popupRef}
      className={`md-detail md-detail-popup is-${eq.status}`}
      style={popupStyle}
      role="dialog"
      aria-label={`${eq.id} 상세`}
      onMouseEnter={onPopupEnter}
      onMouseLeave={onPopupLeave}
    >
      <header className="md-detail-head">
        <span className="md-detail-icon">
          <EquipmentIcon type={eq.type} />
        </span>
        <div className="md-detail-title">
          <div className="md-detail-name">
            <strong>{eq.id}</strong>
            <span>{eq.name}</span>
          </div>
          <Text type="supporting" color="secondary">
            {eq.process} · OEE {eq.oee.toFixed(1)}%
          </Text>
        </div>
        <span className="md-status-pill" style={{ color: meta.color }}>
          <span
            className={`md-status-dot${eq.status === 'error' ? ' is-pulse' : eq.status === 'maintenance' ? ' is-breathe' : ''}`}
            style={{ background: meta.color }}
          />
          {meta.label}
        </span>
        <button type="button" className="md-detail-close" onClick={onClose} aria-label="상세 닫기">
          ×
        </button>
      </header>

      {eq.note && (
        <p className={`md-detail-note is-${eq.status}`}>
          {eq.since && <span>{eq.since}부터 · </span>}
          {eq.note}
        </p>
      )}

      {eq.alarm && (
        <div className="md-alarm-box">
          <div className="md-alarm-box-head">
            <strong>활성 알람 {eq.alarm.code}</strong>
            <button
              type="button"
              className={`md-action-badge is-${eq.alarm.actionStatus}`}
              onClick={() => onCycleAction(eq.id)}
              title="클릭하여 조치 상태 변경"
            >
              {eq.alarm.actionStatus} · 변경
            </button>
          </div>
          <p>
            발생 {eq.since} · 경과 {fmtRemain(eq.alarm.elapsedMin)} · 담당 {eq.alarm.owner}
          </p>
          <button type="button" className="md-resolve-btn" onClick={() => onResolveAlarm(eq.id)}>
            알람 해제 및 가동 재개 (시뮬레이션)
          </button>
        </div>
      )}

      {eq.lot ? (
        <div className="md-detail-lot">
          <div className="md-detail-lot-row">
            <span className="md-detail-lot-id">{eq.lot.lotId}</span>
            {eq.holdLot && <span className="md-hold">홀드</span>}
            <span className="md-detail-lot-eta">
              {eq.status === 'running' ? (
                <>
                  종료 <strong>{eq.lot.eta}</strong> · {fmtRemain(eq.lot.remainMin)} 남음
                </>
              ) : (
                '종료 예정 없음'
              )}
            </span>
          </div>
          <div className="md-detail-product">
            <strong>{eq.lot.product}</strong>
            <span>{eq.lot.device}</span>
            <span className="md-detail-yield">
              오늘 DC 수율 {line.productYield[eq.lot.product]?.toFixed(1)}%
            </span>
          </div>
          <div
            className="md-progress"
            role="progressbar"
            aria-valuenow={Math.round(progress)}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className={`md-progress-fill${eq.status === 'running' ? ' is-running' : ''}`}
              style={{
                width: `${progress}%`,
                background:
                  eq.status === 'error'
                    ? 'var(--color-error, #dc2626)'
                    : 'var(--color-accent, #2563eb)',
              }}
            />
          </div>
          <div className="md-detail-lot-meta">
            <span>
              {eq.lot.wafersDone} / {eq.lot.wafersTotal} wafer ({Math.round(progress)}%)
            </span>
            <span>{eq.lot.startedAt} 시작</span>
            <span>
              {eq.lot.testItem} · 예상 Test {fmtDuration(eq.lot.estTestMin)} ({eq.lot.minPerWafer}분/매)
            </span>
          </div>
          <div
            className="md-wafer-slots"
            role="img"
            aria-label={`웨이퍼 ${eq.lot.wafersTotal}매 중 ${eq.lot.wafersDone}매 완료`}
          >
            {Array.from({ length: eq.lot.wafersTotal }, (_, i) => {
              const slot = i + 1;
              const cls =
                slot <= eq.lot!.wafersDone
                  ? slot === eq.lot!.wafersDone && eq.status === 'running'
                    ? 'is-done is-just-done'
                    : 'is-done'
                  : slot === eq.lot!.wafersDone + 1
                    ? eq.status === 'error'
                      ? 'is-err'
                      : 'is-active'
                    : '';
              return <span key={slot} className={`md-wafer-slot ${cls}`} title={`Slot #${slot}`} />;
            })}
          </div>
          <div className="md-wafer-legend">
            <span className="is-done">● 완료</span>
            <span className="is-active">● 진행중</span>
            <span className="is-err">● 중단</span>
            <span>□ 대기</span>
          </div>
        </div>
      ) : (
        <Text type="supporting" color="secondary">
          걸린 lot 없음
        </Text>
      )}

      <div className="md-detail-next">
        <div className="md-detail-next-head">
          <span>후속 대기 lot</span>
          <span>{next.length}건</span>
        </div>
        {next.length === 0 ? (
          <Text type="supporting" color="secondary">
            없음
          </Text>
        ) : (
          <ul>
            {next.map((w) => (
              <li key={w.lotId}>
                <span className="md-next-lot">{w.lotId}</span>
                <span className="md-next-product">
                  {w.product} · {w.wafers}매 · 예상 Test {fmtDuration(w.estTestMin)} · {fmtWait(w.waitMin)}
                </span>
                {w.priority === '긴급' && <span className="md-urgent">긴급</span>}
                {w.priority === '우선' && <span className="md-high">우선</span>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="md-detail-logs">
        <div className="md-detail-next-head">
          <span>최근 로그</span>
          <span>{eq.logs.length}건</span>
        </div>
        <ul>
          {eq.logs.map((log, i) => (
            <li key={`${log.time}-${i}`}>
              <span className="md-log-time">{log.time}</span>
              <span className={`md-log-level is-${log.level.toLowerCase()}`}>{log.level}</span>
              <span className="md-log-msg">{log.msg}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ---------- 화면 ---------- */

export function MainDashboardPage() {
  const [statusFilter, setStatusFilter] = useState<EquipmentStatus | 'all'>('all');
  const [query, setQuery] = useState('');
  // 라인 탭 — 한 라인을 골라 본다. 설비 그리드는 기본 전체 표시.
  const [selectedLineId, setSelectedLineId] = useState(LINE_DATA[0].id);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // 설비 상세 팝업 — 셀 호버 즉시 표시, 클릭 고정은 없다
  const [popup, setPopup] = useState<{
    id: string;
    x: number;
    y: number;
  } | null>(null);
  const [ganttHover, setGanttHover] = useState<GanttHover | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const popupRef = useRef<HTMLElement | null>(null);
  const [tick, setTick] = useState(0);
  const [updatedAt, setUpdatedAt] = useState(() => new Date());
  const [autoRefresh, setAutoRefresh] = useState(true);
  // 알람 조치 상태 변경·해제 시뮬레이션
  const [actionOverrides, setActionOverrides] = useState<Record<string, AlarmActionStatus>>({});
  const [resolvedIds, setResolvedIds] = useState<ReadonlySet<string>>(new Set());
  // 대기 큐 테이블 필터
  const [queueQuery, setQueueQuery] = useState('');
  const [queuePriority, setQueuePriority] = useState<'all' | '긴급' | '우선' | '일반'>('all');
  const [queueState, setQueueState] = useState<'all' | '대기' | '이송중' | '보류'>('all');

  const refreshNow = () => {
    setTick((v) => v + 1);
    setUpdatedAt(new Date());
  };

  // 시뮬레이션: 30초마다 가동 중 lot이 1 wafer씩 진행된다
  useEffect(() => {
    if (!autoRefresh) return;
    const t = setInterval(() => {
      setTick((v) => v + 1);
      setUpdatedAt(new Date());
    }, 30000);
    return () => clearInterval(t);
  }, [autoRefresh]);

  const selectedBase =
    LINE_DATA.find((l) => l.id === selectedLineId) ?? LINE_DATA[0];
  // 알람 조치·해제·진행 시뮬레이션은 전체 라인에 적용해 탭 배지까지 맞춘다
  const allLine = useMemo<LineData>(
    () => ({
      ...ALL_LINES,
      equipment: ALL_LINES.equipment.map((raw) => {
        let eq = raw;
        if (resolvedIds.has(eq.id) && eq.status === 'error') {
          const remainMin = eq.lot
            ? Math.max(12, (eq.lot.wafersTotal - eq.lot.wafersDone) * 3)
            : 45;
          const etaDate = new Date(Date.now() + remainMin * 60000);
          eq = {
            ...eq,
            status: 'running',
            note: undefined,
            since: undefined,
            holdLot: false,
            alarm: undefined,
            oee: Math.min(96, Math.round((eq.oee + 5.2) * 10) / 10),
            lot: eq.lot
              ? {
                  ...eq.lot,
                  remainMin,
                  eta: etaDate.toLocaleTimeString('ko-KR', {
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                  }),
                }
              : eq.lot,
            logs: [
              {
                time: new Date().toLocaleTimeString('ko-KR', { hour12: false }),
                level: 'INFO' as const,
                msg: `${raw.alarm?.code ?? '알람'} 해제 완료 — 설비 자동 가동 재개 (RUN)`,
              },
              ...eq.logs,
            ],
          };
        }
        if (eq.alarm && actionOverrides[eq.id]) {
          eq = { ...eq, alarm: { ...eq.alarm, actionStatus: actionOverrides[eq.id] } };
        }
        if (eq.status === 'running' && eq.lot) {
          eq = {
            ...eq,
            lot: {
              ...eq.lot,
              wafersDone: Math.min(eq.lot.wafersTotal, eq.lot.wafersDone + tick),
              remainMin: Math.max(1, eq.lot.remainMin - tick),
            },
          };
        }
        return eq;
      }),
    }),
    [tick, resolvedIds, actionOverrides]
  );

  // 선택 라인 데이터 — KPI·요약·큐의 공통 기준
  const line = useMemo<LineData>(
    () => ({
      ...selectedBase,
      equipment: allLine.equipment.filter((eq) => eq.line === selectedBase.label),
      waiting: selectedBase.waiting,
    }),
    [selectedBase, allLine]
  );

  const tabStats = useMemo(
    () =>
      LINE_DATA.map((l) => ({
        id: l.id,
        label: l.label,
        total: l.equipment.length,
        error: allLine.equipment.filter(
          (eq) => eq.line === l.label && eq.status === 'error'
        ).length,
      })),
    [allLine]
  );
  const totalError = tabStats.reduce((sum, t) => sum + t.error, 0);

  const cycleAction = (id: string) => {
    const eq = line.equipment.find((e) => e.id === id);
    if (!eq?.alarm) return;
    const idx = ACTION_CYCLE.indexOf(eq.alarm.actionStatus);
    const next = ACTION_CYCLE[(idx + 1) % ACTION_CYCLE.length];
    setActionOverrides((prev) => ({ ...prev, [id]: next }));
  };

  const resolveAlarm = (id: string) => {
    setResolvedIds((prev) => new Set(prev).add(id));
  };

  const counts = useMemo(() => statusCounts(line), [line]);
  const errors = useMemo(() => errorEquipment(line), [line]);
  // 새 알람만 리스트 상단에서 슬라이드 — 처음 본 라인·첫 렌더는 제외
  const seenAlarmRef = useRef<{ lineId: string; ids: Set<string> } | null>(null);
  const newAlarmIds = useMemo(() => {
    const prev = seenAlarmRef.current;
    if (!prev || prev.lineId !== selectedLineId) return new Set<string>();
    return new Set(errors.filter((e) => !prev.ids.has(e.id)).map((e) => e.id));
  }, [errors, selectedLineId]);
  useEffect(() => {
    seenAlarmRef.current = {
      lineId: selectedLineId,
      ids: new Set(errors.map((e) => e.id)),
    };
  }, [errors, selectedLineId]);
  const endingSoon = useMemo(() => endingSoonEquipment(line), [line]);
  const queue = useMemo(() => sortQueue(line.waiting), [line]);
  const filteredQueue = useMemo(() => {
    const q = queueQuery.trim().toLowerCase();
    return queue.filter((w) => {
      if (queuePriority !== 'all' && w.priority !== queuePriority) return false;
      if (queueState !== 'all' && w.state !== queueState) return false;
      if (!q) return true;
      return [w.lotId, w.product, w.device, w.equipId, w.line, w.process, w.testItem]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [queue, queueQuery, queuePriority, queueState]);
  const wip = useMemo(() => wipSummary(line), [line]);
  const urgent = useMemo(() => urgentLots(line), [line]);
  const holdLots = useMemo(() => line.equipment.filter((e) => e.holdLot && e.lot), [line]);

  const filtering = statusFilter !== 'all' || query.trim() !== '';
  const visible = useMemo(
    () => filterEquipment(line, statusFilter, query),
    [line, statusFilter, query]
  );
  // 간트 행 — 그룹 없이. 에러·홀드 설비가 맨 위, 그 아래는 기존 순서 유지.
  const shownEquipment = useMemo(() => {
    const priority = (eq: (typeof visible)[number]) =>
      eq.status === 'error' || eq.holdLot ? 0 : 1;
    return visible
      .map((eq, index) => ({ eq, index }))
      .sort((a, b) => priority(a.eq) - priority(b.eq) || a.index - b.index)
      .map(({ eq }) => eq);
  }, [visible]);
  const utilization = line.equipment.length
    ? Math.round((counts.running / line.equipment.length) * 100)
    : 0;
  const popupEq = popup
    ? (line.equipment.find((e) => e.id === popup.id) ?? null)
    : null;

  const POPUP_W = 384;
  const popupPos = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const x =
      r.right + 10 + POPUP_W <= window.innerWidth - 8
        ? r.right + 10
        : Math.max(8, r.left - POPUP_W - 10);
    const y = Math.max(8, Math.min(r.top, window.innerHeight - 568));
    return { x, y };
  };
  const clearHideTimer = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };
  const openPopup = (id: string, el: HTMLElement) => {
    clearHideTimer();
    setSelectedId(id);
    setPopup({ id, ...popupPos(el) });
  };
  // 셀에 마우스를 올리면 바로 상세 팝업 (기존 툴팁 + 상세)
  const hoverStart = (id: string, el: HTMLElement) => {
    clearHideTimer();
    if (popup?.id === id) return;
    openPopup(id, el);
  };
  const hoverEnd = (id: string) => {
    if (popup?.id === id) {
      clearHideTimer();
      hideTimerRef.current = window.setTimeout(() => setPopup(null), 160);
    }
  };
  const closePopup = () => {
    clearHideTimer();
    setPopup(null);
  };
  // 팝업 실제 높이에 맞춰 화면 밖으로 나가지 않게 보정
  useEffect(() => {
    if (!popup || !popupRef.current) return;
    const h = popupRef.current.offsetHeight;
    const maxY = Math.max(8, window.innerHeight - h - 8);
    if (popup.y > maxY) setPopup((prev) => (prev ? { ...prev, y: maxY } : prev));
  }, [popup]);
  // 스크롤·Esc·리사이즈 시 팝업 닫기 (위치가 어긋나지 않게)
  useEffect(() => {
    if (!popup) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePopup();
    };
    const onScroll = (e: Event) => {
      if (popupRef.current?.contains(e.target as Node)) return;
      setPopup(null);
    };
    const onResize = () => setPopup(null);
    // 팝업·셀 바깥 아무데나 누르면 닫힌다
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (popupRef.current?.contains(target)) return;
      if (document.getElementById(`md-cell-${popup.id}`)?.contains(target)) return;
      closePopup();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('scroll', onScroll, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', onResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [popup]);

  const achievement = Math.round(
    (line.production.doneLots / line.production.targetLots) * 1000
  ) / 10;
  const yieldDelta = Math.round((line.yieldToday - line.yieldTarget) * 10) / 10;
  const holdCount = line.equipment.filter((e) => e.holdLot).length;
  const firstEnding = endingSoon[0]?.lot?.eta;

  const scrollToId = (elementId: string) => {
    // 펼침 렌더가 끝난 뒤에 이동한다
    setTimeout(() => {
      document
        .getElementById(elementId)
        ?.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }, 60);
  };

  // 라인 탭 전환 — 이전 라인의 필터·선택·큐 검색은 초기화한다
  const switchLine = (lineId: string) => {
    if (lineId === selectedLineId) return;
    setSelectedLineId(lineId);
    setStatusFilter('all');
    setQuery('');
    setSelectedId(null);
    setPopup(null);
    setQueueQuery('');
  };

  // 큐·요약에서 설비를 고르면 필터를 풀고 셀로 이동만 한다.
  // 상세 팝업은 셀에 마우스를 올렸을 때만 뜬다.
  const jumpToEquipment = (id: string) => {
    setStatusFilter('all');
    setQuery('');
    setSelectedId(id);
    setPopup(null);
    scrollToId(`md-gantt-row-${id}`);
  };


  return (
    <div className="md-page">
      <VStack gap={3}>
        {/* 헤더 */}
        <section className="md-header">
          <div className="md-header-title">
            <span className="md-brand-chip" aria-hidden="true">
              <MiniIcon kind="production" />
            </span>
            <div>
              <div className="md-header-name">
                <h2 className="md-header-h">DC 측정 현황</h2>
                <Badge variant="orange" label="시뮬레이션 데이터" />
              </div>
              <p className="md-header-sub">DC 공정 · 테스터/프로버</p>
            </div>
          </div>
          <div className="md-header-actions">
            <span className="md-updated">
              갱신{' '}
              {updatedAt.toLocaleTimeString('ko-KR', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false,
              })}
            </span>
            <button
              type="button"
              className={`md-refresh-btn${autoRefresh ? ' is-on' : ''}`}
              onClick={() => setAutoRefresh((v) => !v)}
              aria-pressed={autoRefresh}
              title="30초 주기 자동 갱신"
            >
              <span className={`md-status-dot${autoRefresh ? ' is-pulse' : ''}`} />
              자동 갱신 {autoRefresh ? 'ON' : 'OFF'}
            </button>
            <button type="button" className="md-refresh-btn" onClick={refreshNow}>
              ↻ 지금 갱신
            </button>
          </div>
        </section>

        {/* 라인 탭 — 한 라인을 골라 보고, 전체 합산은 옆에 작게만 */}
        <section className="md-line-tabs-wrap">
          <div className="md-line-tabs" role="tablist" aria-label="DC 라인 선택">
            {tabStats.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={t.id === selectedLineId}
                className={`md-line-tab${t.id === selectedLineId ? ' is-active' : ''}`}
                onClick={() => switchLine(t.id)}
              >
                <span>{t.label}</span>
                <span className="md-line-tab-count">{t.total}대</span>
                {t.error > 0 && (
                  <span className="md-line-tab-error" aria-label={`에러 ${t.error}대`}>
                    {t.error}
                  </span>
                )}
              </button>
            ))}
          </div>
          <span className="md-line-total">
            전체 <strong>{ALL_LINES.equipment.length}</strong>대 · 에러{' '}
            <strong className="is-error">{totalError}</strong>대 · 대기{' '}
            <strong>{ALL_LINES.waiting.length}</strong> lot
          </span>
        </section>

        {/* DC KPI 스트립 — 한 스트립 6칸, 세로 구분선만 */}
        <section className="md-kpi" aria-label="DC 측정 지표">
          <div className="md-kpi-item">
            <span className="md-kpi-label">오늘 DC 측정 실적</span>
            <span className="md-kpi-value">
              <CountUp value={line.production.doneLots} flashKey={tick} />
              <span className="md-kpi-unit">/ {fmt(line.production.targetLots)} lot</span>
            </span>
            <span className="md-kpi-bar" aria-hidden="true">
              <span style={{ width: `${Math.min(100, achievement)}%` }} />
            </span>
            <span className="md-kpi-sub">
              목표 달성률 <FlashText value={achievement.toFixed(1)} flashKey={tick} />%
            </span>
          </div>
          <div className="md-kpi-item">
            <span className="md-kpi-label">오늘 DC 수율</span>
            <span className="md-kpi-value">
              <FlashText value={line.yieldToday.toFixed(1)} flashKey={tick} />
              <span className="md-kpi-unit">%</span>
              <span className={`md-kpi-delta${yieldDelta < 0 ? ' is-bad' : ''}`}>
                {yieldDelta >= 0 ? '▲ +' : '▼ '}
                {yieldDelta.toFixed(1)}%p
              </span>
            </span>
            <span className="md-kpi-sub">목표 {line.yieldTarget.toFixed(1)}% 대비</span>
          </div>
          <button
            type="button"
            className="md-kpi-item"
            onClick={() => scrollToId('md-queue')}
            title="DC 대기 Lot 큐로 이동"
          >
            <span className="md-kpi-label">
              DC WIP 재공 <span className="md-kpi-hint">큐 보기 ↓</span>
            </span>
            <span className="md-kpi-value">
              <CountUp value={wip.lots} flashKey={tick} />
              <span className="md-kpi-unit">lot</span>
            </span>
            <span className="md-kpi-sub">
              대기 {wip.waitingLots} · {fmt(wip.wafers)} wafer
            </span>
          </button>
          <button
            type="button"
            className="md-kpi-item"
            onClick={() => {
              setStatusFilter(statusFilter === 'running' ? 'all' : 'running');
              scrollToId('md-groups');
            }}
            title="가동 설비만 보기"
          >
            <span className="md-kpi-label">
              가동 설비 <span className="md-kpi-hint">가동만 보기</span>
            </span>
            <span className="md-kpi-value">
              <CountUp value={counts.running} flashKey={tick} />
              <span className="md-kpi-unit">/ {line.equipment.length}대</span>
            </span>
            <span className="md-kpi-sub">평균 OEE {avgOee(line).toFixed(1)}%</span>
          </button>
          <button
            type="button"
            className="md-kpi-item is-error-kpi"
            onClick={() => {
              setStatusFilter(statusFilter === 'error' ? 'all' : 'error');
              scrollToId('md-groups');
            }}
            title="에러 설비만 보기"
          >
            <span className="md-kpi-label">
              에러 설비 <span className="md-kpi-hint">에러만 보기</span>
            </span>
            <span className={`md-kpi-value${errors.length > 0 ? ' is-alert' : ''}`}>
              <CountUp value={errors.length} flashKey={tick} />
              <span className="md-kpi-unit">대</span>
            </span>
            <span className="md-kpi-sub">
              {errors.length > 0 ? `홀드 ${holdCount}건 · 즉시 조치` : '정상 가동 중'}
            </span>
          </button>
          <div className="md-kpi-item">
            <span className="md-kpi-label">평균 잔여시간</span>
            <span className="md-kpi-value md-kpi-value-text">
              <FlashText value={fmtDuration(avgEtaMin(line))} flashKey={tick} />
            </span>
            <span className="md-kpi-sub">
              가동 {counts.running}대{firstEnding ? ` · 첫 종료 ${firstEnding}` : ''}
            </span>
          </div>
        </section>

        {/* 지금 봐야 할 것 — 첫 화면 요약 */}
        <section className="md-attention" aria-label="지금 봐야 할 것">
          <div className="md-attention-head">
            <Heading level={5}>지금 봐야 할 것</Heading>
          </div>
          <div className="md-attention-grid">
            <article className="md-attention-card is-error-card">
              <header>
                <span className="md-attention-title">에러 설비</span>
                <strong className={errors.length > 0 ? 'is-alert' : ''}>
                  <CountUp value={errors.length} flashKey={tick} />
                  <span className="md-kpi-unit">대</span>
                </strong>
              </header>
              {errors.length === 0 ? (
                <p className="md-attention-empty">에러 설비가 없습니다.</p>
              ) : (
                <ul>
                  {errors.slice(0, 2).map((eq) => (
                    <li key={eq.id} className={`md-alarm-row${newAlarmIds.has(eq.id) ? ' is-new' : ''}`}>
                      <button
                        type="button"
                        className="md-attention-row"
                        onClick={() => jumpToEquipment(eq.id)}
                        title={`${eq.id} 상세 보기`}
                      >
                        <span className="md-attention-row-top">
                          <strong>{eq.id}</strong>
                          {eq.alarm && <span className="md-alarm-code">{eq.alarm.code}</span>}
                          {eq.holdLot && <span className="md-hold">홀드</span>}
                        </span>
                        <span className="md-attention-row-sub">{eq.note}</span>
                        <span className="md-attention-row-sub">
                          발생 {eq.since} · 경과 {eq.alarm ? fmtDuration(eq.alarm.elapsedMin) : '-'}
                          {eq.alarm ? ` · 담당 ${eq.alarm.owner}` : ''}
                        </span>
                      </button>
                      {eq.alarm && (
                        <button
                          type="button"
                          className={`md-action-badge is-${eq.alarm.actionStatus}`}
                          onClick={() => cycleAction(eq.id)}
                          title="클릭하여 조치 상태 변경"
                        >
                          {eq.alarm.actionStatus}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {errors.length > 2 && (
                <button
                  type="button"
                  className="md-attention-more"
                  onClick={() => {
                    setStatusFilter('error');
                    scrollToId('md-groups');
                  }}
                >
                  에러 설비만 보기 (외 {errors.length - 2}대)
                </button>
              )}
            </article>

            <article className="md-attention-card">
              <header>
                <span className="md-attention-title">1시간 내 종료</span>
                <strong>
                  <CountUp value={endingSoon.length} flashKey={tick} />
                  <span className="md-kpi-unit">건</span>
                </strong>
              </header>
              {endingSoon.length === 0 ? (
                <p className="md-attention-empty">1시간 내 종료 예정 lot이 없습니다.</p>
              ) : (
                <ul>
                  {endingSoon.slice(0, 3).map((eq) => (
                    <li key={eq.id}>
                      <button
                        type="button"
                        className="md-attention-row is-oneline"
                        onClick={() => jumpToEquipment(eq.id)}
                        title={`${eq.id} 상세 보기`}
                      >
                        <span className="md-attention-row-top">
                          <strong>{eq.lot?.eta}</strong>
                          <span>
                            {eq.id} · {eq.lot?.lotId}
                          </span>
                          <span className="md-attention-row-side">
                            {eq.lot?.remainMin}분 남음
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </article>

            <article className="md-attention-card">
              <header>
                <span className="md-attention-title">긴급 대기 lot</span>
                <strong className={urgent.length > 0 ? 'is-alert' : ''}>
                  <CountUp value={urgent.length} flashKey={tick} />
                  <span className="md-kpi-unit">건</span>
                </strong>
              </header>
              {urgent.length === 0 ? (
                <p className="md-attention-empty">긴급 대기 lot이 없습니다.</p>
              ) : (
                <ul>
                  {urgent.slice(0, 3).map((w) => (
                    <li key={w.lotId}>
                      <button
                        type="button"
                        className="md-attention-row"
                        onClick={() => jumpToEquipment(w.equipId)}
                        title={`투입 예정 설비 ${w.equipId} 상세 보기`}
                      >
                        <span className="md-attention-row-top">
                          <strong>{w.lotId}</strong>
                          <span>{w.product}</span>
                          <span className="md-attention-row-side">{fmtWait(w.waitMin)}</span>
                        </span>
                        <span className="md-attention-row-sub">
                          {w.process} · {w.testItem} · 예상 Test {fmtDuration(w.estTestMin)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </article>

            <article className="md-attention-card">
              <header>
                <span className="md-attention-title">Hold Lot</span>
                <strong className={holdLots.length > 0 ? 'is-alert' : ''}>
                  <CountUp value={holdLots.length} flashKey={tick} />
                  <span className="md-kpi-unit">건</span>
                </strong>
              </header>
              {holdLots.length === 0 ? (
                <p className="md-attention-empty">Hold 중인 lot이 없습니다.</p>
              ) : (
                <ul>
                  {holdLots.slice(0, 3).map((eq) => (
                    <li key={eq.id}>
                      <button
                        type="button"
                        className="md-attention-row"
                        onClick={() => jumpToEquipment(eq.id)}
                        title={`${eq.id} 상세 보기`}
                      >
                        <span className="md-attention-row-top">
                          <strong>{eq.lot?.lotId}</strong>
                          <span>{eq.lot?.product}</span>
                          <span className="md-hold">홀드</span>
                          <span className="md-attention-row-side">{eq.id}</span>
                        </span>
                        <span className="md-attention-row-sub">
                          {eq.process} · {eq.lot?.testItem} · wafer {eq.lot?.wafersDone}/{eq.lot?.wafersTotal}매
                          {eq.since ? ` · ${eq.since}부터` : ''}
                          {eq.alarm ? ` · 경과 ${fmtDuration(eq.alarm.elapsedMin)} · 담당 ${eq.alarm.owner}` : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          </div>
        </section>

        {/* 툴바: 검색 + 상태 칩 + 밀도 */}
        <div className="md-toolbar">
          <div className="md-search md-search-pill">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setQuery('');
              }}
              placeholder="설비 ID · lot · 제품 · Test 항목 · 측정 구간 검색"
              aria-label="설비 ID, lot, 제품, Test 항목, 측정 구간 검색"
            />
            {query && (
              <button
                type="button"
                className="md-search-clear"
                onClick={() => setQuery('')}
                aria-label="검색 지우기"
              >
                ×
              </button>
            )}
          </div>
          <div className="md-summary">
            <button
              type="button"
              className={`md-summary-chip${statusFilter === 'all' ? ' is-active' : ''}`}
              onClick={() => setStatusFilter('all')}
            >
              전체 <strong>{line.equipment.length}</strong>
            </button>
            {(Object.keys(STATUS_META) as EquipmentStatus[]).map((st) => (
              <button
                key={st}
                type="button"
                className={`md-summary-chip${statusFilter === st ? ' is-active' : ''}${
                  st === 'error' && counts.error > 0 ? ' is-error-chip' : ''
                }`}
                onClick={() => setStatusFilter(statusFilter === st ? 'all' : st)}
              >
                <span className="md-status-dot" style={{ background: STATUS_META[st].color }} />
                {STATUS_META[st].label} <strong>{counts[st]}</strong>
              </button>
            ))}
            <span className="md-visible-note">
              {filtering ? (
                <>
                  {visible.length} / {line.equipment.length}대 매칭
                  <button
                    type="button"
                    className="md-reset"
                    onClick={() => {
                      setStatusFilter('all');
                      setQuery('');
                    }}
                  >
                    필터 초기화
                  </button>
                </>
              ) : (
                <>설비 {line.equipment.length}대</>
              )}
            </span>
          </div>
        </div>

        <div className="md-layout">
          {/* 선택 라인 설비 — 기본 전체 표시, 필터·검색 시 매칭만 */}
          <div id="md-groups" className="md-groups">
            <div className="md-groups-head">
              <Heading level={5}>설비 현황</Heading>
              <Text type="supporting" color="secondary">
                lot에 마우스를 올리면 상세가 바로 뜹니다
              </Text>
            </div>
            <section
              className={`md-group is-open${errors.length > 0 ? ' has-error' : ''}`}
              aria-label="설비 현황"
            >
              <div className="md-group-head is-static">
                <span className="md-group-stat">
                  {line.equipment.length}대 · 가동률 {utilization}%
                </span>
                <span
                  className="md-group-dist"
                  role="img"
                  aria-label={`가동 ${counts.running}대, 대기 ${counts.idle}대, 점검 ${counts.maintenance}대, 에러 ${counts.error}대, 앞 대기 ${line.waiting.length} lot`}
                  title={`가동 ${counts.running} · 대기 ${counts.idle} · 점검 ${counts.maintenance} · 에러 ${counts.error} · 앞 대기 ${line.waiting.length} lot`}
                >
                  {counts.running > 0 && (
                    <span style={{ width: `${(counts.running / line.equipment.length) * 100}%`, background: STATUS_META.running.color }} />
                  )}
                  {counts.error > 0 && (
                    <span style={{ width: `${(counts.error / line.equipment.length) * 100}%`, background: STATUS_META.error.color }} />
                  )}
                  {counts.maintenance > 0 && (
                    <span style={{ width: `${(counts.maintenance / line.equipment.length) * 100}%`, background: STATUS_META.maintenance.color }} />
                  )}
                  {counts.idle > 0 && (
                    <span style={{ width: `${(counts.idle / line.equipment.length) * 100}%`, background: STATUS_META.idle.color, opacity: 0.55 }} />
                  )}
                </span>
                {line.waiting.length > 0 && (
                  <span className="md-group-stat">앞 대기 {line.waiting.length} lot</span>
                )}
                {errors.length > 0 && (
                  <span className="md-group-error">에러 {errors.length}대</span>
                )}
                <span className="md-gantt-legend" aria-label="간트 색 범례">
                  <span><i className="is-completed" />완료</span>
                  <span><i className="is-running" />진행 중</span>
                  <span><i className="is-upcoming" />진행 예정</span>
                  <span><i className="is-error" />에러</span>
                  <span><i className="is-maintenance" />점검</span>
                </span>
              </div>
              <div className="md-group-body md-gantt-body">
                {shownEquipment.length > 0 ? (
                  <div className="md-gantt" key={selectedLineId}>
                    <div className="md-gantt-head">
                      <span className="md-gantt-head-equip">
                        설비 · 현재 {ganttClock(GANTT_NOW_MIN)}
                      </span>
                      <span className="md-gantt-head-track">
                        {Array.from({ length: 25 }, (_, h) => (
                          <span
                            key={h}
                            className="md-gantt-hour"
                            style={{ left: `${(h / 24) * 100}%` }}
                          >
                            {String(h).padStart(2, '0')}
                          </span>
                        ))}
                        <span
                          className="md-gantt-now-label"
                          style={{ left: `${(GANTT_NOW_MIN / 1440) * 100}%` }}
                        >
                          현재
                        </span>
                      </span>
                    </div>
                    {shownEquipment.map((eq) => (
                      <GanttRow
                        key={eq.id}
                        line={line}
                        eq={eq}
                        selected={eq.id === selectedId}
                        onHoverLot={setGanttHover}
                        onLeaveLot={() => setGanttHover(null)}
                        onHoverEquip={hoverStart}
                        onLeaveEquip={hoverEnd}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="md-empty">
                    <Text type="supporting" color="secondary">
                      조건에 맞는 설비가 없습니다.
                    </Text>
                    <button
                      type="button"
                      className="md-reset"
                      onClick={() => {
                        setStatusFilter('all');
                        setQuery('');
                      }}
                    >
                      필터 초기화
                    </button>
                  </div>
                )}
              </div>
            </section>
          </div>

        </div>

        {/* DC 대기 Lot 큐 테이블 (예상 Test 시간 포함) */}
        <section id="md-queue" className="md-queue-table-section" aria-label="DC 대기 Lot 큐">
          <div className="md-queue-top">
            <div className="md-queue-table-head">
              <Heading level={5}>DC 대기 Lot 큐</Heading>
              <Text type="supporting" color="secondary">
                총 {queue.length} lot · {fmt(queue.reduce((sum, w) => sum + w.wafers, 0))} wafer ·
                긴급 {urgent.length}건 · 총 예상 Test 시간{' '}
                {fmtDuration(queue.reduce((sum, w) => sum + w.estTestMin, 0))}
              </Text>
            </div>
            <div className="md-queue-controls">
              <div className="md-search">
                <input
                  type="search"
                  value={queueQuery}
                  onChange={(e) => setQueueQuery(e.target.value)}
                  placeholder="Lot · 제품 · 측정 구간 · Test 항목 · 투입 설비 검색"
                  aria-label="DC 대기 Lot 검색"
                />
                {queueQuery && (
                  <button
                    type="button"
                    className="md-search-clear"
                    onClick={() => setQueueQuery('')}
                    aria-label="검색 지우기"
                  >
                    ×
                  </button>
                )}
              </div>
              <select
                className="md-select"
                value={queuePriority}
                onChange={(e) => setQueuePriority(e.target.value as typeof queuePriority)}
                aria-label="우선순위 필터"
              >
                <option value="all">전체 우선순위</option>
                <option value="긴급">긴급</option>
                <option value="우선">우선</option>
                <option value="일반">일반</option>
              </select>
              <select
                className="md-select"
                value={queueState}
                onChange={(e) => setQueueState(e.target.value as typeof queueState)}
                aria-label="상태 필터"
              >
                <option value="all">전체 상태</option>
                <option value="대기">대기</option>
                <option value="이송중">이송중</option>
                <option value="보류">보류</option>
              </select>
              <button
                type="button"
                className="md-reset"
                onClick={() => {
                  setQueueQuery('');
                  setQueuePriority('all');
                  setQueueState('all');
                }}
              >
                초기화
              </button>
            </div>
          </div>
          <div className="md-table-wrap">
            <table className="md-table">
              <thead>
                <tr>
                  <th>Lot ID</th>
                  <th>제품·디바이스</th>
                  <th>측정 구간</th>
                  <th>웨이퍼</th>
                  <th>우선순위</th>
                  <th>상태</th>
                  <th>대기 시간</th>
                  <th>예상 Test 시간</th>
                  <th>투입 예정 설비</th>
                </tr>
              </thead>
              <tbody>
                {filteredQueue.map((w) => (
                  <tr key={w.lotId}>
                    <td className="md-mono-strong">{w.lotId}</td>
                    <td>
                      {w.product}
                      <span className="md-table-sub"> · {w.device}</span>
                    </td>
                    <td>
                      {w.process}
                      <span className="md-table-sub"> · {w.testItem}</span>
                    </td>
                    <td>{w.wafers}매</td>
                    <td>
                      {w.priority === '긴급' ? (
                        <span className="md-urgent">긴급</span>
                      ) : w.priority === '우선' ? (
                        <span className="md-high">우선</span>
                      ) : (
                        <span className="md-priority-normal">일반</span>
                      )}
                    </td>
                    <td>
                      <span className={`md-qstate is-${w.state}`}>{w.state}</span>
                    </td>
                    <td className={w.waitMin >= 90 ? 'md-wait-high' : w.waitMin >= 60 ? 'md-wait-mid' : ''}>
                      {fmtDuration(w.waitMin)}
                    </td>
                    <td>
                      <span className="md-test-time">{fmtDuration(w.estTestMin)}</span>
                      <span className="md-table-sub">
                        {' '}
                        ({w.minPerWafer}분/매 + 셋업 {w.setupMin}분)
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="md-eqp-link"
                        onClick={() => jumpToEquipment(w.equipId)}
                        title={`${w.equipId} 설비로 이동`}
                      >
                        {w.equipId} ›
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredQueue.length === 0 && (
                  <tr>
                    <td colSpan={9} className="md-table-empty">
                      조건에 맞는 대기 Lot이 없습니다.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="md-queue-foot">전체 {filteredQueue.length}건</div>
        </section>
      </VStack>

      {/* 간트 lot 호버 상세 — 즉시 표시 */}
      {ganttHover && <GanttTooltip hover={ganttHover} />}

      {/* 설비 상세 팝업 — 설비명 호버 즉시 표시 */}
      {popup && popupEq && (
        <DetailPanel
          line={line}
          eq={popupEq}
          onClose={closePopup}
          onCycleAction={cycleAction}
          onResolveAlarm={resolveAlarm}
          popupStyle={{ left: popup.x, top: popup.y }}
          popupRef={popupRef}
          onPopupEnter={clearHideTimer}
          onPopupLeave={() => {
            clearHideTimer();
            hideTimerRef.current = window.setTimeout(() => setPopup(null), 160);
          }}
        />
      )}
    </div>
  );
}
