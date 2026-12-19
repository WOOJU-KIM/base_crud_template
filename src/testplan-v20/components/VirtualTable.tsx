import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react';
import type { TableColumn } from '@astryxdesign/core/Table';

/**
 * 가상 스크롤 표 (Testplan v20 전용)
 *
 * Astryx Table의 내장 행 가상화(useTableRowsVirtualization)는 커스텀
 * renderCell 열이 있으면 전체 렌더링으로 폴백한다. 이 화면들의 열은
 * 전부 커스텀 렌더러(셀 편집·쉼표 팝업·배지)라 내장 가상화를 쓸 수
 * 없어서, 기존 TableColumn 정의를 그대로 재사용하는 윈도잉 표를 둔다.
 *
 * - 보이는 행 + 오버SCAN만 마운트 (수천 행에서도 DOM은 수십 행)
 * - 전체 페이지는 고정, 이 컨테이너 안에서만 세로/가로 스크롤
 * - 헤더 sticky, stickyStartKeys 열은 왼쪽 고정
 * - 행 높이는 density 기준 고정값으로 시작해 실제 렌더 높이가 더 크면
 *   측정값으로 올린다 (전체 폼/엑셀 보기의 입력창 높이 대응)
 */

export interface VirtualTableProps<T extends Record<string, unknown>> {
  data: T[];
  columns: TableColumn<T>[];
  idKey: string;
  density?: 'compact' | 'balanced';
  dividers?: 'rows' | 'grid';
  /** 왼쪽 고정 열 key 목록 (기존 stickyColumns 플러그인 대체) */
  stickyStartKeys?: string[];
  ariaLabel?: string;
  /** 행 클릭 선택 (셀 편집이 우선, 행 선택은 동반/차우선) */
  onRowClick?: (item: T, event: MouseEvent<HTMLTableRowElement>) => void;
  isRowSelected?: (item: T) => boolean;
}

const OVERSCAN = 8;

export function VirtualTable<T extends Record<string, unknown>>({
  data,
  columns,
  idKey,
  density = 'balanced',
  dividers = 'rows',
  stickyStartKeys,
  ariaLabel,
  onRowClick,
  isRowSelected,
}: VirtualTableProps<T>) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const baseRowHeight = density === 'compact' ? 38 : 46;
  const [rowHeight, setRowHeight] = useState(baseRowHeight);
  const [headerHeight, setHeaderHeight] = useState(38);

  // density가 바뀌면(클릭 편집 ↔ 전체 폼) 행 높이 기준을 다시 잡는다
  useEffect(() => {
    setRowHeight(baseRowHeight);
  }, [baseRowHeight]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () =>
      setViewport({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 실제 행/헤더 높이를 측정해 윈도잉 계산에 반영 (더 클 때만 올림)
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const head = el.querySelector<HTMLElement>('thead tr');
    if (head && head.offsetHeight > 0 && head.offsetHeight !== headerHeight) {
      setHeaderHeight(head.offsetHeight);
    }
    const rows = el.querySelectorAll<HTMLElement>('tbody tr[data-vrow]');
    let max = 0;
    rows.forEach((r) => {
      if (r.offsetHeight > max) max = r.offsetHeight;
    });
    if (max > rowHeight + 1) setRowHeight(max);
  });

  const onScroll = useCallback(() => {
    if (rafRef.current != null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const el = scrollRef.current;
      if (el) setScrollTop(el.scrollTop);
    });
  }, []);

  useEffect(
    () => () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    },
    []
  );

  // 열 너비: pixel 고정 + proportional은 남은 폭을 비율로 분배 (최소 폭 보장)
  const columnWidths = useMemo(() => {
    const pixelSum = columns.reduce(
      (sum, c) => sum + (c.width?.type === 'pixel' ? c.width.value : 0),
      0
    );
    const propCols = columns.filter((c) => c.width?.type !== 'pixel');
    const propTotal = propCols.reduce(
      (sum, c) => sum + (c.width?.type === 'proportional' ? c.width.value : 1),
      0
    );
    const minSum = propCols.reduce(
      (sum, c) =>
        sum +
        (c.width?.type === 'proportional' ? (c.width.minWidth ?? 120) : 60),
      0
    );
    const available = Math.max(viewport.width, pixelSum + minSum);
    // 최소 폭을 기본으로 깔고 남는 폭만 비율로 나눠 원래 표 비율에 가깝게
    const extra = Math.max(0, available - pixelSum - minSum);
    return columns.map((c) => {
      if (c.width?.type === 'pixel') return c.width.value;
      const value = c.width?.type === 'proportional' ? c.width.value : 1;
      const min =
        c.width?.type === 'proportional' ? (c.width.minWidth ?? 120) : 60;
      return min + Math.floor((extra * value) / propTotal);
    });
  }, [columns, viewport.width]);

  const tableWidth = columnWidths.reduce((a, b) => a + b, 0);

  // 왼쪽 고정 열의 누적 offset
  const stickyOffsets = useMemo(() => {
    const offsets = new Map<string, number>();
    if (!stickyStartKeys?.length) return offsets;
    let left = 0;
    for (let i = 0; i < columns.length; i++) {
      const key = columns[i].key;
      if (!stickyStartKeys.includes(key)) break;
      offsets.set(key, left);
      left += columnWidths[i];
    }
    return offsets;
  }, [columns, columnWidths, stickyStartKeys]);

  const total = data.length;
  const bodyScrollTop = Math.max(0, scrollTop - headerHeight);
  const start = Math.min(
    Math.max(0, Math.floor(bodyScrollTop / rowHeight) - OVERSCAN),
    Math.max(0, total - 1)
  );
  const visibleCount =
    Math.ceil((viewport.height || 600) / rowHeight) + OVERSCAN * 2;
  const end = Math.min(total, start + visibleCount);
  const windowRows = data.slice(start, end);
  const topSpacer = start * rowHeight;
  const bottomSpacer = Math.max(0, (total - end) * rowHeight);

  const alignStyle = (align?: string): CSSProperties['textAlign'] =>
    align === 'center' ? 'center' : align === 'end' ? 'right' : 'left';

  return (
    <div
      ref={scrollRef}
      className="tp-vtable-scroll"
      onScroll={onScroll}
      role="region"
      aria-label={ariaLabel}
    >
      <table
        className={`tp-vtable${dividers === 'grid' ? ' is-grid' : ''}`}
        style={{ width: tableWidth, minWidth: '100%' }}
        aria-rowcount={total + 1}
      >
        <colgroup>
          {columnWidths.map((w, i) => (
            <col key={columns[i].key} style={{ width: w }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((col, i) => {
              const stickyLeft = stickyOffsets.get(col.key);
              return (
                <th
                  key={col.key}
                  scope="col"
                  className={stickyLeft != null ? 'is-sticky-col' : undefined}
                  style={{
                    textAlign: alignStyle(col.align),
                    ...(stickyLeft != null
                      ? { left: stickyLeft, zIndex: 4 }
                      : null),
                    width: columnWidths[i],
                  }}
                >
                  {col.header ?? col.key}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {topSpacer > 0 && (
            <tr aria-hidden="true" className="tp-vtable-spacer">
              <td colSpan={columns.length} style={{ height: topSpacer }} />
            </tr>
          )}
          {windowRows.map((item, wi) => {
            const rowIndex = start + wi;
            const selected = isRowSelected?.(item) ?? false;
            return (
              <tr
                key={String(item[idKey] ?? rowIndex)}
                data-vrow={rowIndex}
                aria-rowindex={rowIndex + 2}
                aria-selected={onRowClick ? selected : undefined}
                className={
                  [
                    selected ? 'is-selected' : null,
                    onRowClick ? 'is-clickable' : null,
                  ]
                    .filter(Boolean)
                    .join(' ') || undefined
                }
                style={{ height: rowHeight }}
                onClick={
                  onRowClick
                    ? (event) => {
                        const target = event.target as HTMLElement;
                        // 입력 요소·팝업 내부 클릭은 편집이 우선이라 행 선택에서 제외
                        if (
                          target.closest(
                            'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="listbox"], [role="menu"]'
                          )
                        ) {
                          return;
                        }
                        onRowClick(item, event);
                      }
                    : undefined
                }
              >
                {columns.map((col) => {
                  const stickyLeft = stickyOffsets.get(col.key);
                  return (
                    <td
                      key={col.key}
                      className={stickyLeft != null ? 'is-sticky-col' : undefined}
                      style={{
                        textAlign: alignStyle(col.align),
                        ...(stickyLeft != null ? { left: stickyLeft } : null),
                      }}
                    >
                      <div
                        className="tp-vtable-cell"
                        style={{
                          justifyContent:
                            col.align === 'center'
                              ? 'center'
                              : col.align === 'end'
                                ? 'flex-end'
                                : 'flex-start',
                        }}
                      >
                        {col.renderCell
                          ? col.renderCell(item)
                          : String(item[col.key] ?? '')}
                      </div>
                    </td>
                  );
                })}
              </tr>
            );
          })}
          {bottomSpacer > 0 && (
            <tr aria-hidden="true" className="tp-vtable-spacer">
              <td colSpan={columns.length} style={{ height: bottomSpacer }} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
