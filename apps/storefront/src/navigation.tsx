import { useEffect, useState } from "react";
import type { AnchorHTMLAttributes, MouseEvent } from "react";

export function navigate(path: string, replace = false, scroll = true): void {
  if (!path.startsWith("/") || path.startsWith("//")) path = "/";
  window.history[replace ? "replaceState" : "pushState"]({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
  if (scroll) window.scrollTo?.({ top: 0 });
}

export function useLocation(): string {
  const read = () => window.location.pathname + window.location.search;
  const [value, setValue] = useState(read);
  useEffect(() => { const change = () => setValue(read()); window.addEventListener("popstate", change); return () => window.removeEventListener("popstate", change); }, []);
  return value;
}

export function Link({ href, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  function click(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || props.target === "_blank") return;
    event.preventDefault(); navigate(href);
  }
  return <a {...props} href={href} onClick={click} />;
}
