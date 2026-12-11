// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentGraph, type AgentNode } from '../src/components/AgentGraph';

afterEach(cleanup);

const nodes: AgentNode[] = [
  { id: 'supervisor', label: 'Supervisor', state: 'ran' },
  { id: 'anomaly_investigator', label: 'Anomaly investigator', state: 'ran' },
  { id: 'market_analyst', label: 'Market analyst', state: 'skipped', reason: 'news provider off' },
  { id: 'historical_analogue', label: 'History specialist', state: 'ran' },
  {
    id: 'news_intelligence',
    label: 'News specialist',
    state: 'skipped',
    reason: 'news provider off',
  },
  { id: 'join', label: 'Join findings', state: 'ran' },
  { id: 'risk_assessor', label: 'Risk assessor', state: 'ran' },
  { id: 'verifier', label: 'Verifier', state: 'skipped', reason: 'not in this route' },
  { id: 'reporter', label: 'Reporter', state: 'ran' },
];

describe('AgentGraph', () => {
  it('shows every node with a word for its state', () => {
    render(<AgentGraph nodes={nodes} handoffs={[]} selected={null} onSelect={() => undefined} />);

    expect(screen.getByText('Supervisor')).toBeTruthy();
    expect(screen.getByText('Market analyst')).toBeTruthy();
    // The skipped nodes carry their stored reason in the accessible name, and
    // the name matches the visible words (no colon-only mismatch for axe).
    expect(screen.getByLabelText('Market analyst Skipped. news provider off')).toBeTruthy();
  });

  it('calls back when a node is chosen', () => {
    let chosen: string | null = null;
    render(
      <AgentGraph
        nodes={nodes}
        handoffs={[]}
        selected={null}
        onSelect={(id) => {
          chosen = id;
        }}
      />,
    );
    const node = screen.getByText('Risk assessor');
    node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(chosen).toBe('risk_assessor');
  });
});
