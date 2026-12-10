import { useState } from 'react';
import { Link } from 'react-router';
import { CirclePause, CirclePlay, RotateCcw, TriangleAlert } from 'lucide-react';
import { EmptyState, ErrorNotice, Loading } from '../components/AsyncState';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { SelectField } from '../components/ui/select-field';
import { useConfigQuery } from '../lib/queries';
import { getJson } from '../lib/api';
import { replayEventsResponseSchema, type ReplayEvent } from '@volsentry/schemas';
import { useQuery } from '@tanstack/react-query';

const SPEEDS = [
  { value: '1', label: 'Real time' },
  { value: '10', label: '10× faster' },
  { value: '60', label: '60× faster' },
];

/**
 * The Replay Lab. It is only reachable when the backend feature flag is on,
 * and it shows nothing that the replay service did not report.
 */
export default function ReplayPage() {
  const config = useConfigQuery();
  const [selected, setSelected] = useState<string>('');
  const [speed, setSpeed] = useState('10');

  const events = useQuery({
    queryKey: ['replay-events'],
    queryFn: ({ signal }) => getJson('/api/replay/events', replayEventsResponseSchema, signal),
    retry: false,
    enabled: config.data?.features.replay === true,
  });

  const enabled = config.data?.features.replay === true;

  if (!enabled) {
    return (
      <div className="space-y-4">
        <header className="max-w-3xl">
          <h1 className="text-2xl font-bold tracking-tight text-fg sm:text-3xl">Replay Lab</h1>
          <p className="mt-2 text-base leading-relaxed text-muted sm:text-lg">
            This page runs a labelled historical crisis through the same detector and the same
            agents.
          </p>
        </header>
        <EmptyState
          title="The replay runner is not enabled in this build"
          detail="Replay needs the evaluation runner from the next phase of the project. It is switched off here, so no replay is advertised."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="max-w-3xl">
        <h1 className="text-2xl font-bold tracking-tight text-fg sm:text-3xl">Replay Lab</h1>
        <p className="mt-2 text-base leading-relaxed text-muted sm:text-lg">
          This page runs a labelled historical crisis through the same detector and the same agents.
        </p>
      </header>

      <Card className="border-info/40 bg-info/10 p-4 text-sm text-info">
        A replay re-runs stored market data through the real detector and the real agent graph.
        Model answers are recorded, not written live.
      </Card>

      {events.isPending ? (
        <Loading label="Loading the replay catalogue…" />
      ) : events.isError ? (
        <ErrorNotice message={events.error.message} />
      ) : (events.data?.events.length ?? 0) === 0 ? (
        <EmptyState
          title="No labelled events are available"
          detail="The replay catalogue is empty in this build. A labelled event needs a date range, an asset and a one-line description."
        />
      ) : (
        <>
          <Card className="p-4">
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1">
                <span className="text-xs font-medium text-muted">Event</span>
                <SelectField
                  value={selected}
                  onChange={(event) => setSelected(event.target.value)}
                  aria-label="Choose a historical event"
                >
                  <option value="">Choose an event…</option>
                  {events.data?.events.map((event: ReplayEvent) => (
                    <option key={event.id} value={event.id}>
                      {event.name} ({event.date})
                    </option>
                  ))}
                </SelectField>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-xs font-medium text-muted">Speed</span>
                <SelectField
                  value={speed}
                  onChange={(event) => setSpeed(event.target.value)}
                  aria-label="Choose the replay speed"
                >
                  {SPEEDS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </SelectField>
              </div>
              <Button variant="primary" disabled={!selected}>
                <CirclePlay size={15} aria-hidden="true" />
                Start the replay
              </Button>
              <Button variant="secondary" disabled>
                <CirclePause size={15} aria-hidden="true" />
                Pause
              </Button>
              <Button variant="secondary" disabled>
                <RotateCcw size={15} aria-hidden="true" />
                Restart
              </Button>
            </div>
          </Card>

          <EmptyState
            title="The replay has not started"
            detail="Choose an event and press start. The chart, the clock and the agent timeline are filled in by the replay service."
          />

          <p className="text-sm text-muted">
            Looking for a finished investigation instead?{' '}
            <Link to="/investigations" className="text-brand hover:underline">
              Open the investigations
            </Link>
            .
          </p>
        </>
      )}

      <p className="flex items-start gap-2 text-xs text-muted">
        <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
        Monitoring only. Not financial or trading advice.
      </p>
    </div>
  );
}
