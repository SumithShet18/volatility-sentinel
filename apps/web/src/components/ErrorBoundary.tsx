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
      <div className="flex min-h-screen items-center justify-center bg-bg p-6">
        <div className="surface max-w-lg space-y-3 p-6 text-center">
          <AlertTriangle className="mx-auto text-danger" aria-hidden="true" />
          <h1 className="text-lg font-bold text-fg">The page crashed</h1>
          <p className="text-sm text-muted">
            An unexpected rendering error occurred. Reload the page to reconnect to the API.
          </p>
          <pre className="max-h-40 overflow-auto rounded bg-panel-muted p-3 text-left font-mono text-xs text-danger">
            {this.state.error.message}
          </pre>
          <button
            onClick={() => window.location.reload()}
            className="rounded-md border border-line bg-panel-muted px-3 py-1.5 text-sm text-fg hover:bg-line"
          >
            Reload
          </button>
        </div>
      </div>
    );
  }
}
