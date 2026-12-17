import { encodeHashToBase64 } from '@holochain/client';
import type { Item } from '../tempo/client';

/**
 * Whether `read` already includes `shown`: it has the same latest revision, or its update
 * tree holds the latest revision of `shown`. A deleted `shown` needs a deleted `read`.
 */
export function covers(read: Item, shown: Item): boolean {
  if (shown.deleted && !read.deleted) return false;
  const want = encodeHashToBase64(shown.latest);
  if (encodeHashToBase64(read.latest) === want) return true;
  return (read.revisions ?? []).some((r) => encodeHashToBase64(r) === want);
}
