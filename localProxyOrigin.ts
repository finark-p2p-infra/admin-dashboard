/**
 * Accept a browser write only when its Origin matches this loopback HTTP host.
 * This limits cross-site form submissions to the local bridge; it is not authentication.
 */
export function isAllowedLocalWriteOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin || !host || !/^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i.test(host)) return false;
  return origin.toLowerCase() === `http://${host.toLowerCase()}`;
}

/** Accept a private case read only on a loopback connection from the dashboard's origin. */
export function isAllowedLocalCaseRead(remoteAddress: string | undefined, host: string | undefined,
  origin: string | undefined, fetchSite: string | undefined): boolean {
  const loopback = remoteAddress === '127.0.0.1' || remoteAddress === '::1' || remoteAddress === '::ffff:127.0.0.1';
  return loopback && typeof host === 'string' && /^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i.test(host)
    && (origin === undefined || (typeof origin === 'string' && isAllowedLocalWriteOrigin(origin, host)))
    && (fetchSite === undefined || fetchSite === 'same-origin');
}
