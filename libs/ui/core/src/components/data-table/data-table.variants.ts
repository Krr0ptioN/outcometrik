import { cva } from 'class-variance-authority';

export const dataTableVariants = cva('flex w-full flex-col gap-3', {
  variants: {
    density: {
      compact: '[&_td]:py-1.5 [&_th]:h-9 [&_tr]:h-9',
      default: '[&_td]:py-2.5 [&_th]:h-10 [&_tr]:h-11',
      comfortable: '[&_td]:py-3.5 [&_th]:h-11 [&_tr]:h-13',
    },
  },
  defaultVariants: {
    density: 'default',
  },
});

export const dataTableRowVariants = cva(
  'border-b border-border transition-colors duration-150 ease-out motion-reduce:transition-none has-aria-expanded:bg-[var(--surface-hover)] data-[state=selected]:bg-accent',
  {
    variants: {
      interactive: {
        true: 'hover:bg-[var(--surface-hover)]',
        false: '',
      },
    },
    defaultVariants: {
      interactive: true,
    },
  },
);

export const dataTableHeadVariants = cva(
  'px-3.5 text-left align-middle text-[12.5px] font-medium whitespace-nowrap text-[var(--text-secondary)] [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]',
  {
    variants: {
      numeric: {
        true: 'text-right font-mono [font-variant-numeric:tabular-nums_slashed-zero]',
        false: '',
      },
    },
    defaultVariants: {
      numeric: false,
    },
  },
);
