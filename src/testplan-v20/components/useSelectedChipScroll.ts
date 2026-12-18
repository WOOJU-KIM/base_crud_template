import {
  useCallback,
  useEffect,
  useState,
  type DependencyList,
  type RefCallback,
} from 'react';

function scrollChipIntoRow(row: HTMLDivElement, chip: HTMLElement) {
  const rowRect = row.getBoundingClientRect();
  const chipRect = chip.getBoundingClientRect();
  const edgePadding = 4;

  if (chipRect.left < rowRect.left) {
    row.scrollTo({
      left: row.scrollLeft - (rowRect.left - chipRect.left) - edgePadding,
      behavior: 'smooth',
    });
  } else if (chipRect.right > rowRect.right) {
    row.scrollTo({
      left: row.scrollLeft + (chipRect.right - rowRect.right) + edgePadding,
      behavior: 'smooth',
    });
  }
}

/**
 * 가로 스크롤 필터 행에서 선택된 칩이 보이는 범위를 벗어나면
 * 행 내부 스크롤만 움직여 선택 칩을 다시 보이게 한다.
 */
export function useSelectedChipScroll(
  deps: DependencyList
): RefCallback<HTMLDivElement> {
  const [row, setRow] = useState<HTMLDivElement | null>(null);
  const rowRef = useCallback((node: HTMLDivElement | null) => {
    setRow(node);
  }, []);

  useEffect(() => {
    if (!row) return;

    const handleClick = (event: MouseEvent) => {
      const chip = (event.target as HTMLElement).closest<HTMLElement>(
        '.tp-filter-chip'
      );
      if (chip) scrollChipIntoRow(row, chip);
    };

    // 세로 휠을 가로 스크롤로 변환한다. 끝에 닿으면 막지 않고
    // 페이지 스크롤로 전파되게 둔다.
    const handleWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const maxScrollLeft = row.scrollWidth - row.clientWidth;
      if (maxScrollLeft <= 0) return;
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? row.clientWidth
            : 1;
      const delta = event.deltaY * unit;
      const canScroll =
        (delta > 0 && row.scrollLeft < maxScrollLeft - 1) ||
        (delta < 0 && row.scrollLeft > 1);
      if (!canScroll) return;
      event.preventDefault();
      row.scrollLeft += delta;
    };

    row.addEventListener('click', handleClick);
    row.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      row.removeEventListener('click', handleClick);
      row.removeEventListener('wheel', handleWheel);
    };
  }, [row]);

  useEffect(() => {
    if (!row) return;

    const selected = [
      ...row.querySelectorAll<HTMLElement>('.tp-filter-chip.is-selected'),
    ];
    const rowRect = row.getBoundingClientRect();
    const hasVisibleSelected = selected.some((chip) => {
      const chipRect = chip.getBoundingClientRect();
      return chipRect.left >= rowRect.left && chipRect.right <= rowRect.right;
    });
    if (!hasVisibleSelected && selected[0]) {
      scrollChipIntoRow(row, selected[0]);
    }
    // deps는 호출부가 선택 상태 변경 시점을 명시하기 위한 것이다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row, ...deps]);

  return rowRef;
}
