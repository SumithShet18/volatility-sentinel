import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Unhandled UI error', error, info.componentStack);
  }

  override render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-6">
        <div className="max-w-lg space-y-3 rounded-xl border border-rose-800/60 bg-slate-900 p-6 text-center">
          <AlertTriangle className="mx-auto text-rose-400" />
          <h1 className="text-lg font-bold text-slate-100">The dashboard crashed</h1>
          <p className="text-xs text-slate-400">
            An unexpected rendering error occurred. Reload the page to reconnect to the API.
          </p>
          <pre className="max-h-40 overflow-auto rounded bg-slate-950 p-3 text-left text-[11px] text-rose-300">
            {this.state.error.message}
          </pre>
          <button
            onClick={() => window.location.reload()}
            className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            Reload
          </button>
        </div>
      </div>
    );
  }
}
