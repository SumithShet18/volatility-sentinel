import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

interface OperatorContextValue {
  /** The admin token, held in memory for this tab only. */
  token: string | null;
  isOperator: boolean;
  setToken: (token: string | null) => void;
}

const OperatorContext = createContext<OperatorContextValue | null>(null);

/**
 * Operator mode. The admin token is kept in React state for the lifetime of
 * the tab: it is never written to local storage, a cookie or a URL.
 */
export function OperatorProvider({ children }: { children: ReactNode }) {
  const [token, setTokenState] = useState<string | null>(null);

  const setToken = useCallback((next: string | null) => {
    setTokenState(next && next.trim().length > 0 ? next.trim() : null);
  }, []);

  const value = useMemo(() => ({ token, isOperator: token !== null, setToken }), [token, setToken]);

  return <OperatorContext.Provider value={value}>{children}</OperatorContext.Provider>;
}

export function useOperator(): OperatorContextValue {
  const context = useContext(OperatorContext);
  if (!context) throw new Error('useOperator must be used inside an OperatorProvider');
  return context;
}
