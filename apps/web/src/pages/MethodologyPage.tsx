import { Info, ShieldCheck } from 'lucide-react';
import { Panel } from '../components/AsyncState';
import type { PublicConfig } from '../lib/api';
import { EM_DASH } from '../lib/format';

export function MethodologyPage({ config }: { config: PublicConfig | null }) {
  const detector = (config?.detector ?? {}) as Record<string, number>;
  const number = (key: string, fallback: string): string => {
    const value = detector[key];
    return typeof value === 'number' ? String(value) : fallback;
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex items-center gap-2.5">
          <span className="rounded-lg border border-cyan-500/30 bg-cyan-500/15 p-2 text-cyan-400">
            <Info size={18} />
          </span>
          <div>
            <h2 className="text-base font-bold text-slate-100">Methodology</h2>
            <p className="text-xs text-slate-400">
              What is measured, how it is measured, and what this deployment does not claim.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel title="Data sources" subtitle="No synthetic market data in production paths">
          <div className="space-y-3 text-xs leading-relaxed text-slate-300">
            <p>
              Live rows come from the Binance WebSocket kline stream, flow through Kafka, and are
              written to TimescaleDB by the sink. Historical candles in this deployment were
              imported from the public Binance Vision 1-minute archive (Oct 2026) with{' '}
              <code className="text-cyan-300">npm run db:import-candles</code>.
            </p>
            <p>
              Gaps in the exchange archive are preserved as gaps. The loader never forward-fills or
              interpolates candles, and the detector records a gap-minute count per row.
            </p>
            <p className="text-slate-400">
              Demo or random series are not used by the API or these pages. If a table is empty, the
              UI says so.
            </p>
          </div>
        </Panel>

        <Panel title="Volatility estimators" subtitle="Per-minute log returns unless stated">
          <dl className="space-y-2 text-xs">
            {[
              ['5-minute', 'Standard deviation of the last 5 one-minute log returns'],
              ['15-minute', 'Standard deviation of the last 15 one-minute log returns'],
              ['1-hour', 'Standard deviation of the last 60 one-minute log returns'],
              ['24-hour', 'Standard deviation of the last 1,440 one-minute log returns'],
              [
                'EWMA',
                `RiskMetrics-style exponential weighting, lambda = ${number('ewmaLambda', '0.94')}`,
              ],
              ['Parkinson', 'High-low range estimator over the 15-minute window'],
            ].map(([label, detail]) => (
              <div key={label} className="rounded border border-slate-800 bg-slate-950/50 p-2.5">
                <dt className="font-mono font-semibold text-slate-200">{label}</dt>
                <dd className="mt-0.5 text-[11px] text-slate-400">{detail}</dd>
              </div>
            ))}
          </dl>
        </Panel>

        <Panel title="Baseline and tiers" subtitle="Non-overlapping grid, empirical percentile">
          <div className="space-y-3 text-xs leading-relaxed text-slate-300">
            <p>
              The detector compares the current 15-minute realized volatility with the previous{' '}
              <strong className="text-slate-100">
                {number('baselineWindowMinutes', '1440')} minutes
              </strong>{' '}
              sampled on a{' '}
              <strong className="text-slate-100">
                {number('baselineGridMinutes', '15')}-minute grid
              </strong>
              . That produces{' '}
              <strong className="text-slate-100">
                {number('baselinePoints', '96')} non-overlapping points
              </strong>{' '}
              rather than 1,440 overlapping ones.
            </p>
            <p>
              Z-score = (current volatility − baseline mean) / baseline standard deviation. A row is
              marked warming up until at least{' '}
              <strong className="text-slate-100">{number('minBaselinePoints', '24')}</strong>{' '}
              baseline points exist. The percentile is empirical: the share of stored baseline
              points at or below the current value.
            </p>
            <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
              <Tile label="Elevated" value={`${number('elevatedZ', '3')}σ`} />
              <Tile label="High" value={`${number('highZ', '5')}σ`} />
              <Tile label="Exit" value={`${number('exitZ', '2')}σ`} />
              <Tile label="Cooldown" value={`${number('cooldownMinutes', '30')} min`} />
            </div>
            <p className="text-slate-400">
              Episodes open at Elevated, escalate to High, and close only after the exit threshold
              and cooldown are satisfied. A close event is published to the alerts topic.
            </p>
          </div>
        </Panel>

        <Panel
          title="Investigation layer"
          subtitle="Only what is implemented is shown"
          icon={<ShieldCheck size={15} />}
        >
          <div className="space-y-3 text-xs leading-relaxed text-slate-300">
            <p>
              The LangGraph investigation layer is introduced in P3. This deployment stores and
              displays investigation reports, agent traces and threshold proposals, but the
              dashboard does not generate them and does not simulate agent output.
            </p>
            <p>
              The contract is fixed: every report is schema-validated, risk is computed
              deterministically first, and any LLM adjustment is clamped to ±15 points with a
              written justification. Percentiles shown in reports must be empirical. News is
              attached only from a grounded provider; when none is configured the report must say so
              rather than invent sources.
            </p>
            <p className="text-slate-400">
              Manual investigation requests return HTTP 501 until the agents service exists. That is
              intentional and visible in the API reference.
            </p>
          </div>
        </Panel>

        <Panel
          title="Historical explorer caveat"
          subtitle="Browser-side estimate vs detector output"
        >
          <p className="text-xs leading-relaxed text-slate-300">
            The historical page computes a trailing standard deviation of archived one-minute log
            returns in the browser so a range can be inspected before detector rows exist. That
            estimate is labelled as such and is not presented as the production detector output. The
            event-study and compare pages read the same stored candles and likewise do not invent
            alerts.
          </p>
        </Panel>

        <Panel title="Reproducibility" subtitle="Verification built into the repository">
          <div className="space-y-2 text-xs leading-relaxed text-slate-300">
            <p>
              A one-month replay can be compared with the offline backtest using{' '}
              <code className="text-cyan-300">npm run verify-replay</code>. The API exposes the
              OpenAPI document at{' '}
              <a className="text-cyan-300 hover:underline" href="/openapi.json">
                /openapi.json
              </a>{' '}
              and a human-readable reference at{' '}
              <a className="text-cyan-300 hover:underline" href="/docs">
                /docs
              </a>
              .
            </p>
            <p className="text-slate-400">
              Detector configuration hash:{' '}
              <code className="text-slate-300">{config?.configVersion ?? EM_DASH}</code>
            </p>
          </div>
        </Panel>
      </div>
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-slate-800 bg-slate-950/60 p-2">
      <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
      <div className="mt-0.5 text-sm font-bold text-cyan-300">{value}</div>
    </div>
  );
}
