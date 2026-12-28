import { useEffect, useRef, type ReactNode } from 'react';
import {
  Cpu,
  Table2,
  Sliders,
  ListFilter,
  Disc,
  Grid3X3,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  PinOff,
  Code2,
  Layers,
  Compass,
  Database,
  FlaskConical,
  Stamp,
  LayoutDashboard,
  ClipboardList,
} from 'lucide-react';

export type ActivePageTab =
  | 'main-dashboard'
  | 'dashboard-2'
  | 'analysis-spec'
  | 'spreadsheet-io'
  | 'spec-workbench'
  | 'flat-db-table'
  | 'wafer-full-sim'
  | 'wafer-l2-sim'
  | 'design-master'
  | 'testplan-master'
  | 'testplan-dut-spec'
  | 'testplan-approvals'
  | 'dc-measurement-request';

export type NavMenuGroupId =
  | 'main'
  | 'base-crud'
  | 'wafer-sim'
  | 'design-master'
  | 'testplan';

export interface NavSubMenuItem {
  id: ActivePageTab;
  label: string;
  description: string;
}

export interface NavMenuItem {
  id: ActivePageTab;
  number: number;
  group: NavMenuGroupId;
  label: string;
  shortLabel: string;
  description: string;
  badge?: string;
  icon: ReactNode;
  children?: NavSubMenuItem[];
}

export interface NavMenuGroup {
  id: NavMenuGroupId;
  label: string;
  shortTag: string;
}

export const NAV_MENU_GROUPS: NavMenuGroup[] = [
  {
    id: 'main',
    label: '메인',
    shortTag: 'MAIN',
  },
  {
    id: 'base-crud',
    label: 'Base CRUD',
    shortTag: 'BASE',
  },
  {
    id: 'wafer-sim',
    label: 'Wafer Map',
    shortTag: 'MAP',
  },
  {
    id: 'design-master',
    label: 'Design Master',
    shortTag: 'DSN',
  },
  {
    id: 'testplan',
    label: 'Testplan',
    shortTag: 'TP',
  },
];

/**
 * 전체 메뉴 레지스트리 (순서대로 자동 번호 부여: 1, 2, 3, ...)
 * 추후 새로운 메뉴/화면을 추가할 때 이 배열 끝에 항목을 추가하면 자동으로 다음 번호가 매겨집니다.
 */
const RAW_NAV_MENU_ITEMS: (Omit<NavMenuItem, 'number'> & { number?: number })[] = [
  {
    // 메인은 00번 — 기존 메뉴 번호(01~10)를 밀지 않는다
    id: 'main-dashboard',
    number: 0,
    group: 'main',
    label: '메인',
    shortLabel: '메인',
    description: '생산현황 · 설비상태 · 에러설비',
    icon: <LayoutDashboard size={15} />,
  },
  {
    // 대시보드2도 00번 — 기존 메뉴 번호(01~10)를 밀지 않고 메인 바로 다음에 둔다
    id: 'dashboard-2',
    number: 0,
    group: 'main',
    label: '대시보드2',
    shortLabel: '대시보드2',
    description: 'FAB M14 DC 병목 인사이트 (비교용)',
    icon: <LayoutDashboard size={15} />,
  },
  {
    id: 'analysis-spec',
    group: 'base-crud',
    label: '트리 + Drawer',
    shortLabel: '트리 + Drawer',
    description: '계층 트리 · 테이블 · 상세 폼',
    icon: <Cpu size={15} />,
  },
  {
    id: 'spreadsheet-io',
    group: 'base-crud',
    label: '스프레드시트 I/O',
    shortLabel: '스프레드시트 I/O',
    description: '인라인 편집 · 엑셀 붙여넣기',
    icon: <Table2 size={15} />,
  },
  {
    id: 'spec-workbench',
    group: 'base-crud',
    label: '워크벤치 & 셔틀',
    shortLabel: '워크벤치 & 셔틀',
    description: '규격 편집 · 대상 셔틀 매핑',
    icon: <Sliders size={15} />,
  },
  {
    id: 'flat-db-table',
    group: 'base-crud',
    label: '단순 DB 테이블',
    shortLabel: '단순 DB 테이블',
    description: '단일 테이블 필터 · 조회',
    icon: <ListFilter size={15} />,
  },
  {
    id: 'wafer-full-sim',
    group: 'wafer-sim',
    label: '전수 Shot Map',
    shortLabel: 'Full Wafer',
    description: 'Full Wafer 최적화',
    icon: <Disc size={15} />,
  },
  {
    id: 'wafer-l2-sim',
    group: 'wafer-sim',
    label: '후속 Shot Map (5×5)',
    shortLabel: 'L2~L3 5×5',
    description: 'L2~L3 Multi-Wafer 최적화',
    icon: <Grid3X3 size={15} />,
  },
  {
    id: 'design-master',
    group: 'design-master',
    label: '디자인 기준정보',
    shortLabel: '디자인 기준정보',
    description: '신규 · 조회·결재 · 매핑',
    icon: <Compass size={15} />,
  },
  {
    id: 'testplan-dut-spec',
    group: 'testplan',
    label: 'Test Plan',
    shortLabel: 'Test Plan',
    description: '모듈 · DUT · 스펙 · 최종 플랜',
    icon: <FlaskConical size={15} />,
  },
  {
    id: 'testplan-master',
    group: 'testplan',
    label: 'Test 기준정보',
    shortLabel: 'Test 기준정보',
    description: 'Type · Category · Algorithm 관리',
    icon: <Database size={15} />,
  },
  {
    id: 'testplan-approvals',
    group: 'testplan',
    label: '결재함',
    shortLabel: '결재함',
    description: 'N단 결재 · 전·후 비교(Diff) · 승인/반려',
    icon: <Stamp size={15} />,
  },
  {
    // 11번은 통합 의뢰(feat/unified-request-20261225, main 미머지) 자리라 비워두고 12번으로 둔다
    id: 'dc-measurement-request',
    number: 12,
    group: 'testplan',
    label: 'DC공정 측정의뢰',
    shortLabel: 'DC 측정의뢰',
    description: '복수 Lot 조회 · 웨이퍼 그룹핑 · 그룹별 조건 할당',
    icon: <ClipboardList size={15} />,
  },
];

export const NAV_MENU_ITEMS: NavMenuItem[] = RAW_NAV_MENU_ITEMS.map(
  (item, index) => ({
    ...item,
    // 메인·대시보드2가 둘 다 00번이라 이후 메뉴는 index-1로 기존 01~10 유지
    number: item.number ?? index - 1,
  })
);

export interface FloatingNavMenuProps {
  /** 메뉴 항목 우측 건수 배지 (예: Testplan DUT/기준정보/결재 대기 수) */
  itemBadges?: Partial<Record<ActivePageTab, number>>;
  /** 하단 상태 표시 (예: Testplan DB 연결 상태) */
  footerStatus?: { label: string; tone: 'ok' | 'bad' | 'idle' } | null;
  activeTab: ActivePageTab;
  onSelectTab: (tab: ActivePageTab) => void;
  isExpanded: boolean;
  onToggleExpanded: () => void;
  onCollapse: () => void;
  isPinned: boolean;
  onTogglePinned: () => void;
  onOpenGuide: () => void;
}

export function FloatingNavMenu({
  itemBadges,
  footerStatus,
  activeTab,
  onSelectTab,
  isExpanded,
  onToggleExpanded,
  onCollapse,
  isPinned,
  onTogglePinned,
  onOpenGuide,
}: FloatingNavMenuProps) {
  const containerRef = useRef<HTMLElement | null>(null);

  // 플로팅(비고정) 상태로 펼쳐져 있을 때 외부 영역 클릭 또는 ESC 키로 슬림 레일로 접기
  useEffect(() => {
    if (!isExpanded || isPinned) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        onCollapse();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCollapse();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isExpanded, isPinned, onCollapse]);

  const formatNum = (n: number) => String(n).padStart(2, '0');

  return (
    <aside
      ref={containerRef}
      aria-label="전체 화면 플로팅 메뉴"
      className={[
        'float-nav',
        isExpanded ? 'is-expanded' : 'is-collapsed',
        isPinned ? 'is-pinned' : 'is-floating',
      ].join(' ')}
    >
      {/* 상단 헤더 */}
      <div className="float-nav-header">
        {isExpanded ? (
          <>
            <div className="float-nav-brand">
              <span className="float-nav-brand-icon">
                <Layers size={14} />
              </span>
              <span className="float-nav-brand-title">메뉴</span>
            </div>
            <div className="float-nav-header-actions">
              <button
                type="button"
                className={`float-nav-icon-btn ${isPinned ? 'is-active' : ''}`}
                onClick={onTogglePinned}
                title={isPinned ? '고정 해제 (플로팅 모드)' : '좌측에 메뉴 고정'}
                aria-label={isPinned ? '고정 해제' : '메뉴 고정'}
              >
                {isPinned ? <PinOff size={14} /> : <Pin size={14} />}
              </button>
              <button
                type="button"
                className="float-nav-icon-btn"
                onClick={onToggleExpanded}
                title="번호 레일로 접기"
                aria-label="메뉴 접기"
              >
                <PanelLeftClose size={15} />
              </button>
            </div>
          </>
        ) : (
          <button
            type="button"
            className="float-nav-expand-btn"
            onClick={onToggleExpanded}
            title="전체 메뉴 펼치기"
            aria-label="전체 메뉴 펼치기"
          >
            <PanelLeftOpen size={16} />
          </button>
        )}
      </div>

      {/* 그룹별 번호 메뉴 리스트 */}
      <nav className="float-nav-body">
        {NAV_MENU_GROUPS.map((group, groupIdx) => {
          const groupItems = NAV_MENU_ITEMS.filter(
            (item) => item.group === group.id
          );
          if (groupItems.length === 0) return null;

          const firstNum = groupItems[0].number;
          const lastNum = groupItems[groupItems.length - 1].number;

          return (
            <div
              key={group.id}
              className={`float-nav-group ${groupIdx > 0 ? 'has-divider' : ''}`}
            >
              {isExpanded ? (
                <div className="float-nav-group-header">
                  <span className="float-nav-group-label">{group.label}</span>
                  <span className="float-nav-group-range">
                    {firstNum === lastNum ? formatNum(firstNum) : `${firstNum}~${lastNum}`}
                  </span>
                </div>
              ) : (
                <div
                  className="float-nav-rail-tag"
                  title={`${group.label} (${firstNum}~${lastNum})`}
                >
                  {group.shortTag}
                </div>
              )}

              <ul className="float-nav-list">
                {groupItems.map((item) => {
                  const hasChildren = Boolean(item.children && item.children.length > 0);
                  const isSelected =
                    activeTab === item.id ||
                    (hasChildren &&
                      item.children!.some((c) => c.id === activeTab));
                  return (
                    <li key={item.id} className="float-nav-item-wrap">
                      <button
                        type="button"
                        className={`float-nav-item ${
                          isSelected ? 'is-selected' : ''
                        } ${group.id === 'wafer-sim' ? 'is-wafer' : 'is-base'}`}
                        onClick={() => onSelectTab(item.id)}
                        aria-current={isSelected ? 'page' : undefined}
                        title={
                          !isExpanded
                            ? `${item.number}. ${item.label} — ${item.description}`
                            : undefined
                        }
                      >
                        <span className="float-nav-num">
                          {isExpanded ? formatNum(item.number) : item.number}
                        </span>

                        {isExpanded ? (
                          <div className="float-nav-item-top">
                            <span className="float-nav-item-icon">
                              {item.icon}
                            </span>
                            <span className="float-nav-item-title">
                              {item.label}
                            </span>
                            {itemBadges?.[item.id] !== undefined && (
                              <span className="float-nav-item-badge">
                                {itemBadges[item.id]}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="float-nav-rail-tooltip" role="tooltip">
                            <strong>
                              {item.number}. {item.label}
                            </strong>
                          </span>
                        )}
                      </button>

                      {isExpanded && hasChildren && (
                        <ul className="float-nav-sublist">
                          {item.children!.map((sub) => {
                            const isSubActive = activeTab === sub.id;
                            return (
                              <li key={sub.id}>
                                <button
                                  type="button"
                                  className={`float-nav-subitem ${
                                    isSubActive ? 'is-active' : ''
                                  }`}
                                  onClick={() => onSelectTab(sub.id)}
                                  aria-current={isSubActive ? 'page' : undefined}
                                >
                                  <span className="float-nav-subitem-title">
                                    {sub.label}
                                  </span>
                                  <span className="float-nav-subitem-desc">
                                    {sub.description}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      {/* 하단 유틸리티 영역 */}
      <div className="float-nav-footer">
        {footerStatus && (
          <div className="float-nav-status" title={footerStatus.label}>
            <span className={`float-nav-status-dot is-${footerStatus.tone}`} />
            {isExpanded && <span>{footerStatus.label}</span>}
          </div>
        )}
        <button
          type="button"
          className="float-nav-guide-btn"
          onClick={onOpenGuide}
          title="템플릿 가이드"
        >
          <Code2 size={14} />
          {isExpanded && <span>템플릿 가이드</span>}
        </button>
      </div>
    </aside>
  );
}
