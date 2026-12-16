import type { MouseEvent } from 'react';

export interface MultiSelectResult {
  nextIds: Set<string>;
  nextAnchorId: string;
}

/**
 * Excel-style row header (#) selection:
 * - Plain click: select single row & set anchor
 * - Ctrl / Cmd + click: toggle row in selection
 * - Shift + click: select contiguous range from anchor to clicked row in visible order
 */
export function computeMultiRowSelection(
  visibleIds: string[],
  currentSelected: Set<string>,
  anchorId: string,
  clickedId: string,
  event: MouseEvent
): MultiSelectResult {
  if (event.shiftKey) {
    event.preventDefault();
    let effectiveAnchor = anchorId;
    if (!effectiveAnchor || visibleIds.indexOf(effectiveAnchor) < 0) {
      effectiveAnchor =
        visibleIds.find((id) => currentSelected.has(id)) ?? clickedId;
    }
    const startIdx = visibleIds.indexOf(effectiveAnchor);
    const endIdx = visibleIds.indexOf(clickedId);
    if (startIdx >= 0 && endIdx >= 0) {
      const [lo, hi] =
        startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
      const nextIds = new Set<string>(
        event.ctrlKey || event.metaKey ? currentSelected : []
      );
      for (let i = lo; i <= hi; i++) {
        nextIds.add(visibleIds[i]);
      }
      return { nextIds, nextAnchorId: effectiveAnchor };
    }
  }

  if (event.ctrlKey || event.metaKey) {
    const nextIds = new Set<string>(currentSelected);
    if (nextIds.has(clickedId)) {
      nextIds.delete(clickedId);
    } else {
      nextIds.add(clickedId);
    }
    return { nextIds, nextAnchorId: clickedId };
  }

  return {
    nextIds: new Set<string>([clickedId]),
    nextAnchorId: clickedId,
  };
}
