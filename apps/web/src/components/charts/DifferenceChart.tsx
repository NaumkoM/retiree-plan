import { useEffect, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Box, Typography, useTheme } from '@mui/material';

export interface DifferencePoint {
  age: number;
  before: number;
  after: number;
}

interface Props {
  data: DifferencePoint[];
  /** What the line measures, for the title and screen readers. */
  label: string;
  height?: number;
}

const MARGIN = { top: 12, right: 16, bottom: 36, left: 60 };
const dollars = (n: number) =>
  n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });

/** How far a change moves one amount at each age: above the zero line is ahead of the plan now. */
export function DifferenceChart({ data, label, height = 240 }: Props) {
  const theme = useTheme();
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hovered, setHovered] = useState<DifferencePoint | null>(null);

  useEffect(() => {
    const element = container.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  if (data.length === 0) return null;

  const innerWidth = Math.max(80, width - MARGIN.left - MARGIN.right);
  const innerHeight = height - MARGIN.top - MARGIN.bottom;
  const x = d3.scaleLinear().domain([data[0].age, data[data.length - 1].age]).range([0, innerWidth]);
  const change = (d: DifferencePoint) => d.after - d.before;
  const y = d3.scaleLinear().domain([Math.min(0, d3.min(data, change)!), Math.max(1, d3.max(data, change)!)]).range([innerHeight, 0]).nice(5);
  const path = d3.line<DifferencePoint>().x((d) => x(d.age)).y((d) => y(change(d)))(data) ?? '';

  const ink = theme.palette.text.secondary;
  const color = theme.palette.secondary.main;

  const onMove = (event: React.PointerEvent<SVGRectElement>) => {
    const left = event.currentTarget.getBoundingClientRect().left;
    const age = x.invert(event.clientX - left);
    setHovered(data.reduce((a, b) => (Math.abs(b.age - age) < Math.abs(a.age - age) ? b : a)));
  };

  return (
    <Box ref={container} sx={{ position: 'relative', width: '100%' }}>
      <Typography variant="body2" sx={{ mb: 0.5 }}>{label}</Typography>
      <svg width="100%" height={height} role="img" aria-label={`${label}, by age`}>
        <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
          {y.ticks(5).map((tick) => (
            <g key={tick} transform={`translate(0,${y(tick)})`}>
              <line x2={innerWidth} stroke={tick === 0 ? ink : theme.palette.divider} />
              <text x={-8} dy="0.32em" textAnchor="end" fontSize={11} fill={ink}>{`${tick < 0 ? '-' : ''}$${d3.format('~s')(Math.abs(tick))}`}</text>
            </g>
          ))}
          {x.ticks(Math.min(data.length, innerWidth < 400 ? 5 : 9)).map((tick) => (
            <text key={tick} x={x(tick)} y={innerHeight + 16} textAnchor="middle" fontSize={11} fill={ink}>{tick}</text>
          ))}
          <text x={innerWidth / 2} y={innerHeight + 32} textAnchor="middle" fontSize={11} fill={ink}>Age</text>
          <path d={path} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
          {hovered && (
            <g pointerEvents="none">
              <line x1={x(hovered.age)} x2={x(hovered.age)} y2={innerHeight} stroke={ink} strokeWidth={1} opacity={0.6} />
              <circle cx={x(hovered.age)} cy={y(change(hovered))} r={4} fill={color}
                stroke={theme.palette.background.paper} strokeWidth={2} />
            </g>
          )}
          <rect width={innerWidth} height={innerHeight} fill="transparent"
            onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHovered(null)} />
        </g>
      </svg>
      {hovered && (
        <Box
          sx={{
            position: 'absolute', top: 32, pointerEvents: 'none', px: 1.5, py: 1, borderRadius: 1,
            bgcolor: 'background.default', border: '1px solid', borderColor: 'divider',
            ...(x(hovered.age) < innerWidth / 2
              ? { left: MARGIN.left + x(hovered.age) + 12 }
              : { right: width - MARGIN.left - x(hovered.age) + 12 }),
          }}
        >
          <Typography variant="caption" component="div" sx={{ fontWeight: 600 }}>Age {hovered.age}</Typography>
          <Typography variant="caption" component="div">Now: {dollars(hovered.before)}</Typography>
          <Typography variant="caption" component="div">With this move: {dollars(hovered.after)}</Typography>
          <Typography variant="caption" component="div">Difference: {dollars(change(hovered))}</Typography>
        </Box>
      )}
    </Box>
  );
}
