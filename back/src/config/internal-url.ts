const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/**
 * A bare host-run `back` uses localhost OpenWA mapping, but the Dockerized
 * OpenWA container reaches the host through host.docker.internal. Rewrite only
 * in development when both URLs are local; Compose deployments (openwa/back
 * hostnames) stay untouched.
 */
export function resolveInternalUrl(
  openwaUrl: string,
  internalUrl: string,
  isProduction = process.env.NODE_ENV === "production",
): string {
  if (isProduction) return internalUrl;
  const openwaHost = hostnameOf(openwaUrl);
  const internalHost = hostnameOf(internalUrl);
  if (!openwaHost || !internalHost) return internalUrl;
  if (!LOCAL_HOSTS.has(openwaHost) || !LOCAL_HOSTS.has(internalHost)) return internalUrl;
  const url = new URL(internalUrl);
  url.hostname = "host.docker.internal";
  return url.toString().replace(/\/$/, "");
}
