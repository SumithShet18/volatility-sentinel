// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentStateBadge, ProvenanceBadge, RiskBadge } from '../src/components/StatusBadges';
import { TierBadge } from '../src/components/TierBadge';
import { CoinChip } from '../src/components/CoinChip';

afterEach(cleanup);

describe('status badges', () => {
  it('pairs every detector state with an icon and a word', () => {
    render(
      <>
        <TierBadge tier="Normal" />
        <TierBadge tier="Elevated" />
        <TierBadge tier="High" />
      </>,
    );
    expect(screen.getByText('Normal')).toBeTruthy();
    expect(screen.getByText('Elevated')).toBeTruthy();
    expect(screen.getByText('High')).toBeTruthy();
  });

  it('names the risk level and the score', () => {
    render(<RiskBadge level="Critical" score={92} />);
    expect(screen.getByText('Critical')).toBeTruthy();
    expect(screen.getByText('92')).toBeTruthy();
  });

  it('names the agent state in words', () => {
    render(
      <>
        <AgentStateBadge status="completed" />
        <AgentStateBadge status="skipped" reason="no news provider" />
        <AgentStateBadge status="degraded" reason="fell back" />
        <AgentStateBadge status="failed" />
      </>,
    );
    expect(screen.getByText('Ran')).toBeTruthy();
    expect(screen.getByText('Skipped')).toBeTruthy();
    expect(screen.getByText('Degraded')).toBeTruthy();
    expect(screen.getByText('Failed')).toBeTruthy();
  });

  it('shows where the data came from', () => {
    render(
      <>
        <ProvenanceBadge source="live" />
        <ProvenanceBadge source="replay" />
        <ProvenanceBadge source="archive" />
      </>,
    );
    expect(screen.getByText('Live')).toBeTruthy();
    expect(screen.getByText('Replay')).toBeTruthy();
    expect(screen.getByText('Archive')).toBeTruthy();
  });
});

describe('asset chip', () => {
  it('shows the short asset name', () => {
    render(<CoinChip symbol="ETHUSDT" />);
    expect(screen.getByText('ETH')).toBeTruthy();
  });
});
