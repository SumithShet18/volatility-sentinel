import type { AgentId, Handoff } from '@volsentry/schemas';
import { cn } from './ui/utils';

export type NodeState = 'ran' | 'degraded' | 'skipped' | 'failed';

export interface AgentNode {
  id: AgentId | 'join';
  label: string;
  state: NodeState;
  /** Why the node was skipped or degraded. Always from stored data. */
  reason?: string | null;
}

const NODE_WIDTH = 150;
const NODE_HEIGHT = 46;

interface Position {
  x: number;
  y: number;
}

const POSITIONS: Record<string, Position> = {
  supervisor: { x: 285, y: 8 },
  anomaly_investigator: { x: 285, y: 78 },
  market_analyst: { x: 20, y: 170 },
  historical_analogue: { x: 285, y: 170 },
  news_intelligence: { x: 550, y: 170 },
  join: { x: 285, y: 250 },
  risk_assessor: { x: 135, y: 320 },
  verifier: { x: 435, y: 320 },
  reporter: { x: 285, y: 390 },
};

const STATE_STYLE: Record<NodeState, { fill: string; stroke: string; text: string; dash: string }> =
  {
    ran: { fill: 'var(--panel)', stroke: 'var(--ok)', text: 'var(--fg)', dash: '' },
    degraded: { fill: 'var(--panel)', stroke: 'var(--warn)', text: 'var(--fg)', dash: '' },
    skipped: {
      fill: 'var(--panel-muted)',
      stroke: 'var(--muted)',
      text: 'var(--muted)',
      dash: '6 4',
    },
    failed: { fill: 'var(--panel)', stroke: 'var(--danger)', text: 'var(--fg)', dash: '' },
  };

const STATE_WORD: Record<NodeState, string> = {
  ran: 'Ran',
  degraded: 'Degraded',
  skipped: 'Skipped',
  failed: 'Failed',
};

function centre(node: Position): { x: number; y: number } {
  return { x: node.x + NODE_WIDTH / 2, y: node.y + NODE_HEIGHT / 2 };
}

function elbow(from: Position, to: Position): string {
  const startY = from.y + NODE_HEIGHT;
  const endY = to.y;
  const midY = (startY + endY) / 2;
  return `M ${from.x + NODE_WIDTH / 2} ${startY} L ${from.x + NODE_WIDTH / 2} ${midY} L ${
    to.x + NODE_WIDTH / 2
  } ${midY} L ${to.x + NODE_WIDTH / 2} ${endY}`;
}

const EDGES: Array<[string, string]> = [
  ['supervisor', 'anomaly_investigator'],
  ['anomaly_investigator', 'market_analyst'],
  ['anomaly_investigator', 'historical_analogue'],
  ['anomaly_investigator', 'news_intelligence'],
  ['market_analyst', 'join'],
  ['historical_analogue', 'join'],
  ['news_intelligence', 'join'],
  ['join', 'risk_assessor'],
  ['join', 'verifier'],
  ['risk_assessor', 'reporter'],
  ['verifier', 'reporter'],
];

/**
 * The fixed-layout agent graph. It shows the route the investigation actually
 * took: every node carries a word as well as a colour, and a skipped node
 * carries the stored reason.
 */
export function AgentGraph({
  nodes,
  handoffs,
  selected,
  onSelect,
}: {
  nodes: AgentNode[];
  handoffs: Handoff[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox="0 0 720 450"
        role="group"
        aria-label="How the agents worked"
        className="h-auto w-full min-w-[640px]"
      >
        <defs>
          <marker
            id="agent-arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--muted)" />
          </marker>
          <marker
            id="handoff-arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--brand)" />
          </marker>
        </defs>

        {EDGES.map(([from, to]) => {
          const fromPos = POSITIONS[from];
          const toPos = POSITIONS[to];
          if (!fromPos || !toPos) return null;
          const optional = from === 'join' && to === 'verifier';
          return (
            <path
              key={`${from}-${to}`}
              d={elbow(fromPos, toPos)}
              fill="none"
              stroke="var(--muted)"
              strokeWidth={1.5}
              strokeDasharray={optional ? '6 4' : undefined}
              markerEnd="url(#agent-arrow)"
            />
          );
        })}

        {handoffs.map((handoff) => {
          const fromPos = POSITIONS[handoff.fromAgent];
          const toPos = POSITIONS[handoff.toAgent];
          if (!fromPos || !toPos) return null;
          const start = centre(fromPos);
          const end = centre(toPos);
          return (
            <path
              key={handoff.handoffId}
              d={`M ${start.x} ${start.y} Q ${
                (start.x + end.x) / 2
              } ${Math.min(start.y, end.y) - 40} ${end.x} ${end.y}`}
              fill="none"
              stroke="var(--brand)"
              strokeWidth={2}
              markerEnd="url(#handoff-arrow)"
            >
              <title>
                {`${handoff.fromAgent} asked ${handoff.toAgent} for help: ${handoff.reason}`}
              </title>
            </path>
          );
        })}

        {nodes.map((node) => {
          const position = POSITIONS[node.id];
          if (!position) return null;
          const style = STATE_STYLE[node.state];
          const isSelected = selected === node.id;
          const description = node.reason
            ? `${node.label} ${STATE_WORD[node.state]}. ${node.reason}`
            : `${node.label} ${STATE_WORD[node.state]}`;
          return (
            <g
              key={node.id}
              role="button"
              tabIndex={0}
              aria-label={description}
              aria-pressed={isSelected}
              onClick={() => onSelect(node.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelect(node.id);
                }
              }}
              className="cursor-pointer focus:outline-none"
            >
              <rect
                x={position.x}
                y={position.y}
                width={NODE_WIDTH}
                height={NODE_HEIGHT}
                rx={10}
                fill={style.fill}
                stroke={style.stroke}
                strokeWidth={isSelected ? 3 : 1.5}
                strokeDasharray={style.dash || undefined}
              />
              <text
                x={position.x + NODE_WIDTH / 2}
                textAnchor="middle"
                xmlSpace="preserve"
                aria-hidden="true"
              >
                <tspan
                  x={position.x + NODE_WIDTH / 2}
                  y={position.y + 20}
                  fontSize={13}
                  fontWeight={600}
                  fill={style.text}
                >
                  {node.label}{' '}
                </tspan>
                <tspan
                  x={position.x + NODE_WIDTH / 2}
                  y={position.y + 35}
                  fontSize={11}
                  fill={style.stroke}
                >
                  {STATE_WORD[node.state]}
                </tspan>
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export { NODE_WIDTH, NODE_HEIGHT };
export type { Position };
export const graphNodeClass = cn;
