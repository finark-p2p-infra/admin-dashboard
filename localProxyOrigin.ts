/**
 * Accept a browser write only when its Origin matches this loopback HTTP host.
 * This limits cross-site form submissions to the local bridge; it is not authentication.
 */
export function isAllowedLocalWriteOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin || !host || !/^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i.test(host)) return false;
  return origin.toLowerCase() === `http://${host.toLowerCase()}`;
}
