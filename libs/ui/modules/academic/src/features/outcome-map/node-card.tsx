import { memo } from 'react';
import { KIND_LABEL, type MapNode, type NodeKind } from './graph';
import type { MapViewProps } from './view-props';

/** Shape tells the kind apart, so colour is free to mean "on the traced path". */
const SHAPE: Record<NodeKind, string> = {
  assessment: 'rounded-[3px]',
  lo: 'rounded-full',
  po: 'rotate-45 rounded-[2px]',
};

export const KindMark = memo(function KindMark({ kind }: { kind: NodeKind }) {
  return (
    <span
      aria-hidden
      className={`size-2.5 shrink-0 bg-[var(--text-secondary)] ${SHAPE[kind]}`}
    />
  );
});

export function NodeCard({
  node,
  path,
  selected,
  averages,
  onSelect,
  onHover,
  compact,
}: Omit<MapViewProps, 'graph'> & { node: MapNode; compact?: boolean }) {
  const on = path.nodes.has(node.id);
  const dim = path.nodes.size > 0 && !on;
  const average = averages.get(node.id);
  return (
    <button
      type="button"
      aria-pressed={selected === node.id}
      aria-label={`${KIND_LABEL[node.kind]} ${node.code} ${node.title} ${node.course}${average ? `, ${average}` : ''}`}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(selected === node.id ? null : node.id);
      }}
      onPointerEnter={() => onHover(node.id)}
      onPointerLeave={() => onHover(null)}
      onFocus={() => onHover(node.id)}
      onBlur={() => onHover(null)}
      className={`nodrag nopan flex cursor-pointer items-center gap-2 border bg-card text-left text-card-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        compact
          ? 'whitespace-nowrap rounded-md px-2 py-1 text-xs'
          : 'w-52 rounded-lg px-3 py-2 text-sm'
      } ${on ? 'border-brand-gold ring-1 ring-brand-gold' : 'border-border'} ${dim ? 'opacity-35' : ''}`}
    >
      <KindMark kind={node.kind} />
      <span className="min-w-0">
        <span className="block truncate font-semibold">{node.code}</span>
        {!compact && (node.title || node.course) && (
          <span className="block truncate text-xs text-muted-foreground">
            {node.title || node.course}
          </span>
        )}
        {average && (
          <span className="block text-xs tabular-nums">{average}</span>
        )}
      </span>
    </button>
  );
}
