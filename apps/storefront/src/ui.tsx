import { useEffect, useState } from "react";
import type { DependencyList, ReactNode } from "react";
import { errorMessage } from "./types";

export function useResource<T>(load: () => Promise<T>, dependencies: DependencyList) {
  const [revision, setRevision] = useState(0);
  const inputs = [...dependencies, revision];
  const [state, setState] = useState<{ data: T | null; error: string; loading: boolean; inputs: DependencyList }>({ data: null, error: "", loading: true, inputs });
  useEffect(() => {
    let current = true;
    setState({ data: null, error: "", loading: true, inputs });
    void load().then((data) => { if (current) setState({ data, error: "", loading: false, inputs }); }, (error: unknown) => { if (current) setState({ data: null, error: errorMessage(error), loading: false, inputs }); });
    return () => { current = false; };
    // The callers explicitly list every request input; load closures are recreated per render.
  }, [...dependencies, revision]);
  const matches = inputs.length === state.inputs.length && inputs.every((value, index) => Object.is(value, state.inputs[index]));
  return { data: matches ? state.data : null, error: matches ? state.error : "", loading: matches ? state.loading : true, reload: () => setRevision((value) => value + 1) };
}

export function ErrorMessage({ children }: { children: ReactNode }) { return children ? <p role="alert" className="error-message">{children}</p> : null; }
export function Status({ value }: { value: string }) { return <span className={`status-pill status-${value.toLowerCase()}`}>{value.replaceAll("_", " ")}</span>; }
export function Loading() { return <div className="loading-state" role="status"><span className="loading-dot" /> Loading your next move…</div>; }
export function Empty({ title, children }: { title: string; children?: ReactNode }) { return <div className="empty-state"><h2>{title}</h2>{children}</div>; }
export function ResourceState({ loading, error, retry }: { loading: boolean; error: string; retry: () => void }) {
  if (loading) return <Loading />;
  return error ? <div className="panel"><ErrorMessage>{error}</ErrorMessage><button className="button secondary" onClick={retry}>Try again</button></div> : null;
}
