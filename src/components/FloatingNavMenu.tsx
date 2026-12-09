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
} from 'lucide-react';

export type ActivePageTab =
  | 'analysis-spec'
  | 'spreadsheet-io'
  | 'spec-workbench'
  | 'flat-db-table'
  | 'wafer-full-sim'
  | 'wafer-l2-sim';

export type NavMenuGroupId = 'base-crud' | 'wafer-sim';

export interface NavMenuItem {
  id: ActivePageTab;
  number: number;
  group: NavMenuGroupId;
  label: string;
  shortLabel: string;
  description: string;
  badge?: string;
  icon: ReactNode;
}

export interface NavMenuGroup {
  id: NavMenuGroupId;
  label: string;
  shortTag: string;
}

export const NAV_MENU_GROUPS: NavMenuGroup[] = [
  {
    id: 'base-crud',
    label: 'Base CRUD 템플릿',
    shortTag: 'BASE',
  },
  {
    id: 'wafer-sim',
    label: 'Wafer Shot Map',
    shortTag: 'WAFER',
  },
];

/**
 * 전체 메뉴 레지스트리 (순서대로 자동 번호 부여: 1, 2, 3, ...)
 * 추후 새로운 메뉴/화면을 추가할 때 이 배열 끝에 항목을 추가하면 자동으로 다음 번호가 매겨집니다.
 */
const RAW_NAV_MENU_ITEMS: Omit<NavMenuItem, 'number'>[] = [
  {
    id: 'analysis-spec',
    group: 'base-crud',
    label: '트리 + Drawer 폼형',
    shortLabel: '트리 + Drawer',
    description: 'N단 계층 트리 · 가상화 테이블 · Slide-over 폼',
    badge: 'CRUD',
    icon: <Cpu size={15} />,
  },
  {
    id: 'spreadsheet-io',
    group: 'base-crud',
    label: '트리 + 스프레드시트 I/O형',
    shortLabel: '스프레드시트 I/O',
    description: '인라인 엑셀 셀 편집 · Ctrl+C/V 대량 입출력',
    badge: 'EXCEL',
    icon: <Table2 size={15} />,
  },
  {
    id: 'spec-workbench',
    group: 'base-crud',
    label: '상하 분할 워크벤치 & 셔틀형',
    shortLabel: '워크벤치 & 셔틀',
    description: '규격 마스터 폼 · 스펙 게이지 · Dual-List 매핑',
    badge: 'SPEC',
    icon: <Sliders size={15} />,
  },
  {
    id: 'flat-db-table',
    group: 'base-crud',
    label: '단순 DB 테이블 조회 · 관리형',
    shortLabel: '단순 DB 테이블',
    description: '단일 RDB 다중 필터 · 페이징/가상스크롤',
    badge: 'RDB',
    icon: <ListFilter size={15} />,
  },
  {
    id: 'wafer-full-sim',
    group: 'wafer-sim',
    label: '전수 테스트 Shot Map',
    shortLabel: 'Full Wafer',
    description: 'Full Wafer · Sparse ILP/MIP Shot 최적화',
    badge: 'FULL',
    icon: <Disc size={15} />,
  },
  {
    id: 'wafer-l2-sim',
    group: 'wafer-sim',
    label: '후속 테스트 Shot Map (L2~L3)',
    shortLabel: 'L2~L3 5×5',
    description: '5×5 Multi-Wafer 동시 최적화 · 재생 애니메이션',
    badge: '5×5',
    icon: <Grid3X3 size={15} />,
  },
];

export const NAV_MENU_ITEMS: NavMenuItem[] = RAW_NAV_MENU_ITEMS.map(
  (item, index) => ({
    ...item,
    number: index + 1,
  })
);

export interface FloatingNavMenuProps {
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
              <div className="float-nav-brand-text">
                <span className="float-nav-brand-title">전체 메뉴</span>
                <span className="float-nav-brand-count">
                  총 {NAV_MENU_ITEMS.length}개 화면
                </span>
              </div>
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
                    {firstNum}~{lastNum}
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
                  const isSelected = activeTab === item.id;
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
                          <div className="float-nav-item-content">
                            <div className="float-nav-item-top">
                              <span className="float-nav-item-icon">
                                {item.icon}
                              </span>
                              <span className="float-nav-item-title">
                                {item.label}
                              </span>
                            </div>
                            <span className="float-nav-item-desc">
                              {item.description}
                            </span>
                          </div>
                        ) : (
                          <span className="float-nav-rail-tooltip" role="tooltip">
                            <strong>
                              {item.number}. {item.label}
                            </strong>
                            <span>{item.description}</span>
                          </span>
                        )}
                      </button>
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
        <button
          type="button"
          className="float-nav-guide-btn"
          onClick={onOpenGuide}
          title="Base CRUD 4종 템플릿 재사용 가이드"
        >
          <Code2 size={14} />
          {isExpanded && <span>CRUD 4종 가이드</span>}
        </button>
        {isExpanded && (
          <div className="float-nav-shortcut-hint">
            <kbd>Alt</kbd> + <kbd>1~{NAV_MENU_ITEMS.length}</kbd> 빠른 전환
          </div>
        )}
      </div>
    </aside>
  );
}
