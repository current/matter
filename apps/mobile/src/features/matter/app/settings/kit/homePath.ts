/** A server path with its home folder as `~`, so the part that tells paths apart fits. */
export function homePath(path: string): string {
  return path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
}
