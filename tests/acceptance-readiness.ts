/// <reference lib="dom" />
export function prontoReady(): boolean {
  if (document.documentElement.hasAttribute("data-navigating")) return false;
  if (
    !document.querySelector(".shell-screen:not([hidden]):not([inert]) .screen")
  ) return false;
  if (document.querySelector("[data-served]")) return false;
  if (
    Array.from(document.querySelectorAll('[data-pending="true"]')).some((el) =>
      !el.closest(".shell-screen[hidden]")
    )
  ) return false;
  const busyFn = (globalThis as unknown as {
    __prontoBusy?: () => { regions: number; waits: number };
  }).__prontoBusy;
  const busy = busyFn?.();
  const clock =
    (globalThis as unknown as { __prontoClock?: { due(): { in: number }[] } })
      .__prontoClock;
  return Boolean(
    busy && busy.regions === 0 &&
      (clock ? !clock.due().some((wait) => wait.in <= 0) : busy.waits === 0),
  );
}

export function prontoState() {
  const runtime = globalThis as any
  return {
    path: location.pathname,
    busy: runtime.__prontoBusy?.(),
    regions: Array.from(document.querySelectorAll('[data-hydrating],[data-served],[data-pending="true"]'), el => ({
      id: el.id, table: el.getAttribute('data-live'), screen: el.closest('[data-screen]')?.getAttribute('data-screen'),
      hidden: Boolean(el.closest('.shell-screen[hidden]')),
    })),
    collections: Object.entries(runtime.__mechaClient?.collections ?? {}).map(([table, c]: [string, any]) => ({
      table, status: c.status, loadingSubset: c.isLoadingSubset, size: c.size,
    })),
    views: [...(runtime.__prontoViews ?? [])].map(([query, entry]: any) => ({
      query, refs: entry.refs, status: entry.view.status, loadingSubset: entry.view.isLoadingSubset,
      reloading: entry.reloading, failure: entry.failure ? String(entry.failure.error) : null,
    })),
    generation: Array.from(document.querySelectorAll('.studio-container,#preview-card-container,.preview-selection,.gen-job-row'), el => ({
      id: el.id, set: el.getAttribute('data-set-id'), status: el.getAttribute('data-status'), tier: el.getAttribute('data-tier-emoji'),
    })),
  }
}
