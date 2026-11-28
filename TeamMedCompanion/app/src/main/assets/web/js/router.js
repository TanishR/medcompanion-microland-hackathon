const VALID_ROUTES = new Set(["today", "medicines", "add", "assistant", "profile"]);

export function parseHash() {
  const raw = window.location.hash.replace(/^#\/?/, "");
  const [pathPart, queryPart] = raw.split("?");
  const route = VALID_ROUTES.has(pathPart) ? pathPart : "today";
  const params = new URLSearchParams(queryPart || "");
  return { route, params };
}

export function navigate(route, params = null) {
  const qs = params ? `?${new URLSearchParams(params).toString()}` : "";
  window.location.hash = `#/${route}${qs}`;
}

export function initRouter(onRouteChange) {
  const handle = () => {
    const parsed = parseHash();
    updateNavHighlight(parsed.route);
    onRouteChange(parsed);
  };

  window.addEventListener("hashchange", handle);
  if (!window.location.hash) {
    window.location.replace("#/today");
  } else {
    handle();
  }

  return () => window.removeEventListener("hashchange", handle);
}

function updateNavHighlight(activeRoute) {
  const links = document.querySelectorAll("[data-nav-route]");
  for (const link of links) {
    const isMatch = link.getAttribute("data-nav-route") === activeRoute;
    link.classList.toggle("active", isMatch);
    if (isMatch) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  }
}
