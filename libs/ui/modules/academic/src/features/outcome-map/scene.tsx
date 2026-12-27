'use client';

import {
  OrbitControls,
  QuadraticBezierLine,
  RoundedBox,
} from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Vector3 } from 'three';
import { layoutGraph, type NodeKind } from './graph';
import { NodeCard } from './node-card';
import type { MapViewProps } from './view-props';

const TOKENS = {
  node: '--text-secondary',
  path: '--brand-gold',
  line: '--text-muted',
  faint: '--border-strong',
  panel: '--surface-subtle',
};
type Palette = Record<keyof typeof TOKENS, string>;

/** three.js cannot parse oklch(), so let the browser convert each token to RGB. */
function readPalette(): Palette {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const probe = document.createElement('span');
  document.body.appendChild(probe);
  const entries = Object.entries(TOKENS).map(([key, token]) => {
    probe.style.color = `var(${token})`;
    if (!context) return [key, 'gray'];
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = getComputedStyle(probe).color;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return [key, `rgb(${r},${g},${b})`];
  });
  probe.remove();
  return Object.fromEntries(entries) as Palette;
}

function usePalette() {
  const [palette, setPalette] = useState(readPalette);
  useEffect(() => {
    const observer = new MutationObserver(() => setPalette(readPalette()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });
    return () => observer.disconnect();
  }, []);
  return palette;
}

type Point = [number, number, number];

/** Moves the camera back until the whole map fits, whatever the screen shape. */
function FitCamera({
  width,
  height,
  resetKey,
}: {
  width: number;
  height: number;
  resetKey: number;
}) {
  const { camera, size, invalidate, controls } = useThree();
  useEffect(() => {
    const half = Math.tan((35 * Math.PI) / 360);
    const distance = Math.max(
      height / 2 / half,
      width / 2 / (half * (size.width / size.height)),
    );
    camera.position.set(distance * 0.28, distance * 0.14, distance * 0.96);
    camera.lookAt(0, 0, 0);
    const orbit = controls as unknown as {
      target: { set: (...p: number[]) => void };
      update: () => void;
    } | null;
    orbit?.target.set(0, 0, 0);
    orbit?.update();
    invalidate();
  }, [
    camera,
    controls,
    height,
    invalidate,
    resetKey,
    size.height,
    size.width,
    width,
  ]);
  return null;
}

/** Keeps each HTML label under its 3D shape. Plain DOM, so labels stay focusable buttons. */
function PinLabels({
  points,
  labels,
}: {
  points: Map<string, Point>;
  labels: Map<string, HTMLElement>;
}) {
  const invalidate = useThree((state) => state.invalidate);
  const spot = useMemo(() => new Vector3(), []);
  useEffect(() => invalidate());
  useFrame(({ camera, size }) => {
    for (const [id, [x, y, z]] of points) {
      const element = labels.get(id);
      if (!element) continue;
      spot.set(x, y - 0.55, z).project(camera);
      const left = ((spot.x + 1) / 2) * size.width;
      const top = ((1 - spot.y) / 2) * size.height;
      element.style.transform = `translate(${left}px, ${top}px) translate(-50%, -30%)`;
    }
  });
  return null;
}

function Shape({
  kind,
  color,
  opacity,
}: {
  kind: NodeKind;
  color: string;
  opacity: number;
}) {
  const material = (
    <meshStandardMaterial
      color={color}
      roughness={0.45}
      metalness={0.15}
      transparent
      opacity={opacity}
    />
  );
  if (kind === 'assessment')
    return (
      <RoundedBox args={[0.42, 0.42, 0.42]} radius={0.06}>
        {material}
      </RoundedBox>
    );
  return (
    <mesh>
      {kind === 'lo' ? (
        <sphereGeometry args={[0.26, 32, 32]} />
      ) : (
        <octahedronGeometry args={[0.38]} />
      )}
      {material}
    </mesh>
  );
}

export default function OutcomeScene({
  resetKey,
  ...props
}: MapViewProps & { resetKey: number }) {
  const { graph, path, onSelect, onHover } = props;
  const palette = usePalette();
  const labels = useRef(new Map<string, HTMLElement>()).current;
  const { points, width, height } = useMemo(() => {
    const layout = layoutGraph(graph);
    const rows = Math.max(
      1,
      ...[...layout.values()].map((p) => Math.abs(p.row) * 2 + 1),
    );
    const points = new Map<string, Point>(
      [...layout].map(([id, p]) => [
        id,
        // A gentle curve plus one plane per course gives the orbit something to reveal.
        [
          (p.column - 1) * 4.6,
          -p.row * 1.5,
          p.depth * 2.6 - Math.abs(p.column - 1) * 1.1,
        ],
      ]),
    );
    return { points, width: 12, height: rows * 1.5 + 2.6 };
  }, [graph]);
  const active = path.nodes.size > 0;

  return (
    <div className="relative h-full w-full overflow-hidden">
      <Canvas
        frameloop="demand"
        dpr={[1, 2]}
        camera={{ fov: 35 }}
        onPointerMissed={() => onSelect(null)}
        aria-label="3D outcome map. Use Tab to move between outcomes, or switch to the table view."
      >
        <ambientLight intensity={1.6} />
        <directionalLight position={[4, 8, 6]} intensity={1.8} />
        {graph.edges.map((edge) => {
          const a = points.get(edge.source);
          const b = points.get(edge.target);
          if (!a || !b) return null;
          const on = path.edges.has(edge.id);
          return (
            <QuadraticBezierLine
              key={edge.id}
              start={a}
              end={b}
              mid={[
                (a[0] + b[0]) / 2,
                (a[1] + b[1]) / 2,
                Math.max(a[2], b[2]) + 0.7,
              ]}
              color={on ? palette.path : active ? palette.faint : palette.line}
              lineWidth={(on ? 2 : 0.6) + edge.strength * 2}
              transparent
              opacity={on ? 1 : active ? 0.25 : 0.55}
            />
          );
        })}
        {graph.nodes.map((node) => {
          const at = points.get(node.id);
          if (!at) return null;
          const on = path.nodes.has(node.id);
          return (
            <group key={node.id} position={at}>
              <group
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(node.id);
                }}
                onPointerOver={(e) => {
                  e.stopPropagation();
                  onHover(node.id);
                }}
                onPointerOut={() => onHover(null)}
              >
                <Shape
                  kind={node.kind}
                  color={on ? palette.path : palette.node}
                  opacity={active && !on ? 0.2 : 1}
                />
              </group>
            </group>
          );
        })}
        <OrbitControls
          makeDefault
          enableDamping={false}
          enablePan
          minDistance={5}
          maxDistance={60}
        />
        <FitCamera width={width} height={height} resetKey={resetKey} />
        <PinLabels points={points} labels={labels} />
      </Canvas>
      <div className="pointer-events-none absolute inset-0">
        {graph.nodes.map((node) => (
          <div
            key={node.id}
            ref={(element) => {
              if (element) labels.set(node.id, element);
              return () => void labels.delete(node.id);
            }}
            className="pointer-events-auto absolute left-0 top-0 w-max"
          >
            <NodeCard node={node} {...props} compact />
          </div>
        ))}
      </div>
    </div>
  );
}
