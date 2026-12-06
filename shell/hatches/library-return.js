export default (screen, { signal }) => {
  screen.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target?.closest?.("a.nav-back-link[href], a.deck-empty-back[href]");
    const stack = window.navigation;
    if (!link || link.target || link.hasAttribute("download") || !stack?.canGoBack) return;

    const destination = new URL(link.href);
    const library = destination.pathname.replace(/\/$/, "");
    const shelves = [library, `${library}/gallery`, `${library}/mine`];
    const prefix = `${library}/explore/`;
    const deck = location.pathname.startsWith(prefix) ? location.pathname.slice(prefix.length).split("/")[0] : "";
    const deckPath = `${prefix}${deck}`;
    const entries = stack.entries();

    for (let index = stack.currentEntry.index - 1; index >= 0; index--) {
      const previous = entries[index];
      if (!previous?.url) return;
      const from = new URL(previous.url);
      if (from.origin !== destination.origin) return;
      const path = from.pathname.replace(/\/$/, "");
      if (shelves.includes(path)) {
        event.preventDefault();
        stack.traverseTo(previous.key);
        return;
      }
      if (!deck || (path !== deckPath && !path.startsWith(`${deckPath}/`))) return;
    }
  }, { signal });
  return () => {};
};
