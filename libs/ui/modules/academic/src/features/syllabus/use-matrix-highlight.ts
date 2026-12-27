import { useCallback, useState } from 'react';

interface ActiveCell {
  row: number;
  col: number;
}

export const HIGHLIGHT_CLASS = 'bg-primary/10';

/**
 * Tracks the hovered or focused cell of a matrix so its row and column can be
 * highlighted. Keyboard focus and pointer hover share the same state, so the
 * highlight follows whichever the user touched last.
 */
export function useMatrixHighlight() {
  const [active, setActive] = useState<ActiveCell | null>(null);

  const clear = useCallback(() => setActive(null), []);

  const cellProps = useCallback(
    (row: number, col: number) => ({
      onMouseEnter: () => setActive({ row, col }),
      onMouseLeave: clear,
      onFocus: () => setActive({ row, col }),
      onBlur: clear,
    }),
    [clear],
  );

  return {
    rowActive: (row: number) => active?.row === row,
    colActive: (col: number) => active?.col === col,
    cellProps,
  };
}
