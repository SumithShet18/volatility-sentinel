import type { ReactNode } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Database,
  GitBranch,
  Radio,
  RefreshCw,
  Server,
} from 'lucide-react';
import { CoinChip } from '../components/CoinChip';
import { EmptyState, ErrorNotice, Loading, Panel } from '../components/AsyncState';
import { useApi } from '../hooks/useApi';
import { api } from '../lib/api';
import { EM_DASH, formatNumber, formatRelative, formatTimestamp } from '../lib/format';

export function PipelinePage() {
  const pipeline = useApi('pipeline', (signal) => api.pipeline(signal), 5_000);
  const data = pipeline.data;

  return (
    <div className="space-y-6">
      <Panel
        title="Streaming pipeline"
        subtitle="Broker state, consumer lag, service health and data freshness read from the API"
        icon={<GitBranch size={15} />}
        actions={
          <button
            onClick={pipeline.reload}
            className="flex items-center gap-1 rounded border border-slate-800 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-300 hover:text-white"
          >
            <RefreshCw size={11} /> Refresh
          </button>
        }
      >
        <div className="overflow-x-auto py-2">
          <div className="flex min-w-[820px] items-center justify-between gap-2 text-xs">
            <Node icon={<Radio size={14} />} title="Binance WS" detail="kline_1m stream" />
            <ArrowRight size={15} className="shrink-0 text-slate-600" />
            <Node
              icon={<Cpu size={14} />}
              title="Producer"
              detail="Backfill + Kafka"
              status={serviceStatus(data?.services, 'producer')}
            />
            <ArrowRight size={15} className="shrink-0 text-slate-600" />
            <Node
              icon={<Database size={14} />}
              title="Kafka"
              detail={`${data?.topics.length ?? 0} topic(s)`}
              status={data ? (data.broker.status === 'ok' ? 'ok' : 'unavailable') : undefined}
            />
            <ArrowRight size={15} className="shrink-0 text-slate-600" />
            <Node
              icon={<Cpu size={14} />}
              title="Processor"
              detail="Detector + features"
              status={serviceStatus(data?.services, 'processor')}
            />
            <ArrowRight size={15} className="shrink-0 text-slate-600" />
            <Node
              icon={<Server size={14} />}
              title="Sink + API"
              detail="TimescaleDB + SSE"
              status={serviceStatus(data?.services, 'sink')}
            />
          </div>
        </div>

        {!data ? (
          pipeline.error ? (
            <ErrorNotice message={pipeline.error} />
          ) : (
            <Loading label="Reading pipeline health…" />
          )
        ) : (
          <div className="grid grid-cols-1 gap-3 border-t border-slate-800/80 pt-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              label="Kafka broker"
              value={
                data.broker.status === 'ok'
                  ? `Reachable · ${data.broker.brokers.length} broker(s)`
                  : 'Unavailable'
              }
              ok={data.broker.status === 'ok'}
              detail={data.broker.error ?? data.broker.brokers.join(', ')}
            />
            <Stat
              label="TimescaleDB"
              value={
                data.database.status === 'ok'
                  ? `OK · ${data.database.latencyMs ?? EM_DASH} ms`
                  : 'Unavailable'
              }
              ok={data.database.status === 'ok'}
            />
            <Stat
              label="Consumer groups"
              value={`${data.groups.filter((group) => group.members > 0).length} active / ${data.groups.length}`}
              ok={data.groups.some((group) => group.members > 0)}
              detail="Groups with live members are counted as active"
            />
            <Stat
              label="Snapshot"
              value={formatTimestamp(data.generatedAt)}
              ok
              detail={`Refreshed ${formatRelative(data.generatedAt)}`}
            />
          </div>
        )}
      </Panel>

      {data && (
        <>
          <Panel
            title="Consumer lag"
            subtitle="Committed offsets vs log-end offsets for the configured groups"
          >
            {data.groups.length === 0 ? (
              <EmptyState
                title="No consumer groups reported"
                detail="Kafka is reachable but returned no group descriptions. Start the producer, processor and sink to create committed offsets."
              />
            ) : (
              <div className="space-y-4">
                {data.groups.map((group) => (
                  <div
                    key={group.groupId}
                    className="rounded-lg border border-slate-800 bg-slate-950/50"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 px-3 py-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-200">
                          {group.groupId}
                        </span>
                        <span className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-300">
                          {group.state}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {group.members} member(s)
                        </span>
                      </div>
                      <span
                        className={`font-mono text-xs font-bold ${
                          group.totalLag === null
                            ? 'text-slate-500'
                            : group.totalLag > 1000
                              ? 'text-amber-300'
                              : 'text-emerald-300'
                        }`}
                      >
                        lag {group.totalLag === null ? EM_DASH : formatNumber(group.totalLag)}
                      </span>
                    </div>
                    {group.error && (
                      <div className="px-3 py-2 font-mono text-[10px] text-amber-300/80">
                        {group.error}
                      </div>
                    )}
                    <table className="w-full text-left text-[11px] font-mono">
                      <thead className="text-slate-500">
                        <tr className="border-b border-slate-800/50">
                          <th className="px-3 py-1.5">Topic</th>
                          <th className="px-3 py-1.5">Partition</th>
                          <th className="px-3 py-1.5 text-right">Committed</th>
                          <th className="px-3 py-1.5 text-right">Log end</th>
                          <th className="px-3 py-1.5 text-right">Lag</th>
                        </tr>
                      </thead>
                      <tbody className="text-slate-300">
                        {group.partitions.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-3 py-2 text-slate-500">
                              No committed partitions.
                            </td>
                          </tr>
                        ) : (
                          group.partitions.map((partition) => (
                            <tr
                              key={`${partition.topic}-${partition.partition}`}
                              className="border-b border-slate-800/30"
                            >
                              <td className="px-3 py-1.5">{partition.topic}</td>
                              <td className="px-3 py-1.5">{partition.partition}</td>
                              <td className="px-3 py-1.5 text-right">
                                {partition.committed ?? EM_DASH}
                              </td>
                              <td className="px-3 py-1.5 text-right">
                                {partition.logEnd ?? EM_DASH}
                              </td>
                              <td
                                className={`px-3 py-1.5 text-right ${
                                  partition.lag === null
                                    ? 'text-slate-500'
                                    : partition.lag > 1000
                                      ? 'text-amber-300'
                                      : 'text-emerald-300'
                                }`}
                              >
                                {partition.lag ?? EM_DASH}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Panel
              title="Topics"
              subtitle="Partition count and retained messages (high − low watermark)"
            >
              {data.topics.length === 0 ? (
                <EmptyState
                  title="No topic metadata"
                  detail="Kafka metadata was unavailable for the configured topics."
                />
              ) : (
                <table className="w-full text-left text-[11px] font-mono">
                  <thead className="text-slate-500">
                    <tr className="border-b border-slate-800">
                      <th className="py-1.5 pr-3">Topic</th>
                      <th className="py-1.5 pr-3 text-right">Partitions</th>
                      <th className="py-1.5 text-right">Messages</th>
                    </tr>
                  </thead>
                  <tbody className="text-slate-300">
                    {data.topics.map((topic) => (
                      <tr key={topic.topic} className="border-b border-slate-800/40">
                        <td className="py-1.5 pr-3">{topic.topic}</td>
                        <td className="py-1.5 pr-3 text-right">{topic.partitions}</td>
                        <td className="py-1.5 text-right">{formatNumber(topic.messages)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>

            <Panel title="Service health" subtitle="Direct /healthz probes from the API">
              <table className="w-full text-left text-[11px] font-mono">
                <thead className="text-slate-500">
                  <tr className="border-b border-slate-800">
                    <th className="py-1.5 pr-3">Service</th>
                    <th className="py-1.5 pr-3">Status</th>
                    <th className="py-1.5 text-right">Latency</th>
                  </tr>
                </thead>
                <tbody className="text-slate-300">
                  {data.services.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-2 text-slate-500">
                        No service probes configured.
                      </td>
                    </tr>
                  ) : (
                    data.services.map((service) => (
                      <tr key={service.name} className="border-b border-slate-800/40">
                        <td className="py-1.5 pr-3">{service.name}</td>
                        <td
                          className={`py-1.5 pr-3 ${
                            service.status === 'ok' ? 'text-emerald-300' : 'text-rose-300'
                          }`}
                        >
                          {service.status}
                        </td>
                        <td className="py-1.5 text-right">
                          {service.latencyMs === null ? EM_DASH : `${service.latencyMs} ms`}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </Panel>
          </div>

          <Panel title="Data freshness" subtitle="Latest stored row and row counts per symbol">
            {data.freshness.length === 0 ? (
              <EmptyState
                title="No freshness data"
                detail="The database query failed or returned no symbols."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px] font-mono">
                  <thead className="text-slate-500">
                    <tr className="border-b border-slate-800">
                      <th className="py-1.5 pr-3">Asset</th>
                      <th className="py-1.5 pr-3">Latest volatility</th>
                      <th className="py-1.5 pr-3">Latest candle</th>
                      <th className="py-1.5 pr-3">Latest alert</th>
                      <th className="py-1.5 pr-3 text-right">Vol rows</th>
                      <th className="py-1.5 pr-3 text-right">Candles</th>
                      <th className="py-1.5 text-right">Alerts</th>
                    </tr>
                  </thead>
                  <tbody className="text-slate-300">
                    {data.freshness.map((row) => (
                      <tr key={row.symbol} className="border-b border-slate-800/40">
                        <td className="py-1.5 pr-3">
                          <CoinChip symbol={row.symbol} size="sm" />
                        </td>
                        <td className="py-1.5 pr-3">
                          {row.latestVolatility ? formatRelative(row.latestVolatility) : EM_DASH}
                        </td>
                        <td className="py-1.5 pr-3">
                          {row.latestCandle ? formatRelative(row.latestCandle) : EM_DASH}
                        </td>
                        <td className="py-1.5 pr-3">
                          {row.latestAlert ? formatRelative(row.latestAlert) : EM_DASH}
                        </td>
                        <td className="py-1.5 pr-3 text-right">
                          {formatNumber(row.volatilityRows)}
                        </td>
                        <td className="py-1.5 pr-3 text-right">{formatNumber(row.candleRows)}</td>
                        <td className="py-1.5 text-right">{formatNumber(row.alertRows)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}

function serviceStatus(
  services: Array<{ name: string; status: 'ok' | 'unavailable' }> | undefined,
  name: string,
): 'ok' | 'unavailable' | undefined {
  return services?.find((service) => service.name === name)?.status;
}

function Node({
  icon,
  title,
  detail,
  status,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  status?: 'ok' | 'unavailable';
}) {
  return (
    <div className="flex-1 rounded-lg border border-slate-800 bg-slate-950 p-3 text-center">
      <div className="flex items-center justify-center gap-1.5 font-bold text-cyan-300">
        {icon}
        {title}
      </div>
      <div className="mt-1 font-mono text-[10px] text-slate-500">{detail}</div>
      {status && (
        <div
          className={`mt-1.5 rounded border py-0.5 font-mono text-[10px] font-semibold ${
            status === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
          }`}
        >
          {status === 'ok' ? 'Healthy' : 'Unavailable'}
        </div>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  ok,
  detail,
}: {
  label: string;
  value: string;
  ok: boolean;
  detail?: string;
}) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
      <div
        className={`mt-1 flex items-center gap-1.5 text-sm font-bold ${
          ok ? 'text-emerald-300' : 'text-rose-300'
        }`}
      >
        {ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
        {value}
      </div>
      {detail && <div className="mt-1 truncate font-mono text-[10px] text-slate-500">{detail}</div>}
    </div>
  );
}
