'use client';

import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewportStore,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useEffect } from 'react';
import { KIND_LABEL, layoutGraph, type MapNode } from './graph';
import type { MapViewProps } from './view-props';
import { NodeCard } from './node-card';

type FlowData = Record<string, unknown> & {
  node: MapNode;
  props: MapViewProps;
};

const COLUMN = 340;
const ROW = 92;

const NARROW = 560;

/** Small screens show codes only; the evidence panel carries the titles. */
function FlowCard(props: React.ComponentProps<typeof NodeCard>) {
  const compact = useViewportStore((state) => state.width < NARROW);
  return <NodeCard {...props} compact={compact} />;
}

function MapFlowNode({ data }: NodeProps<Node<FlowData>>) {
  const { node, props } = data;
  return (
    <>
      {node.kind !== 'assessment' && (
        <Handle type="target" position={Position.Left} className="!opacity-0" />
      )}
      <FlowCard node={node} {...props} />
      {node.kind !== 'po' && (
        <Handle
          type="source"
          position={Position.Right}
          className="!opacity-0"
        />
      )}
    </>
  );
}

/** Refits when the canvas changes width, e.g. when the evidence panel opens. */
function Refit() {
  const { fitView } = useReactFlow();
  const width = useViewportStore((state) => state.width);
  useEffect(() => {
    void fitView({ padding: 0.08 });
  }, [fitView, width]);
  return null;
}

const nodeTypes = { outcome: MapFlowNode };

export default function FlowView(props: MapViewProps) {
  return (
    <ReactFlowProvider>
      <Flow {...props} />
    </ReactFlowProvider>
  );
}

function Flow(props: MapViewProps) {
  const { graph, path, onSelect } = props;
  const layout = layoutGraph(graph);
  const narrow = useViewportStore(
    (state) => state.width > 0 && state.width < NARROW,
  );
  const column = narrow ? 130 : COLUMN;
  const active = path.nodes.size > 0;

  const nodes: Node<FlowData>[] = graph.nodes.map((node) => {
    const at = layout.get(node.id);
    return {
      id: node.id,
      type: 'outcome',
      position: { x: (at?.column ?? 0) * column, y: (at?.row ?? 0) * ROW },
      data: { node, props },
      ariaLabel: `${KIND_LABEL[node.kind]} ${node.code}`,
    };
  });
  const edges: Edge[] = graph.edges.map((edge) => {
    const on = path.edges.has(edge.id);
    const color = on ? 'var(--brand-gold)' : 'var(--text-muted)';
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      // Weights appear on the traced path only, so the overview stays readable.
      label: on ? edge.label : undefined,
      markerEnd: { type: MarkerType.ArrowClosed, color },
      style: {
        stroke: color,
        strokeWidth: 1 + edge.strength * 2.5,
        opacity: active && !on ? 0.12 : on ? 1 : 0.45,
      },
      labelStyle: {
        fill: 'var(--text-primary)',
        fontSize: 12,
        fontWeight: 600,
      },
      labelBgStyle: { fill: 'var(--surface-raised)' },
      labelBgPadding: [6, 3],
      zIndex: on ? 1 : 0,
    };
  });

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      fitView
      fitViewOptions={{ padding: 0.12 }}
      minZoom={0.2}
      nodesDraggable={false}
      nodesConnectable={false}
      nodesFocusable={false}
      edgesFocusable={false}
      onPaneClick={() => onSelect(null)}
      proOptions={{ hideAttribution: false }}
      style={
        {
          '--xy-background-color': 'transparent',
          '--xy-controls-button-background-color': 'var(--surface-raised)',
          '--xy-controls-button-background-color-hover': 'var(--surface-hover)',
          '--xy-controls-button-color': 'var(--text-primary)',
          '--xy-controls-button-border-color': 'var(--border-strong)',
          '--xy-attribution-background-color': 'transparent',
        } as React.CSSProperties
      }
    >
      <Refit />
      <Background gap={24} color="var(--border-strong)" />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}
