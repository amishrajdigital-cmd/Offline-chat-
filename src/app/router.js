export function createRouter({ onNavigate }) {
  const routes = ["chat", "models", "settings", "about"];

  function current() {
    const hash = location.hash.replace(/^#\/?/, "").split("?")[0];
    return routes.includes(hash) ? hash : "chat";
  }

  function handle() {
    onNavigate(current());
  }

  window.addEventListener("hashchange", handle);

  return {
    start() {
      handle();
    },
    navigate(view) {
      const target = routes.includes(view) ? view : "chat";
      if (current() === target) {
        onNavigate(target);
      } else {
        location.hash = `#/${target}`;
      }
    },
    current,
  };
}
