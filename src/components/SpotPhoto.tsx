import { useState } from 'react';
import type { CuratedSpot } from '../../schema/trip';

/** 沒有照片或打不開（離線、來源網站擋外連）時不佔版面 */
export function SpotPhoto({ spot, className }: { spot: CuratedSpot; className: string }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  if (!spot.photoUrl || failedUrl === spot.photoUrl) return null;
  return (
    <img
      src={spot.photoUrl}
      alt={spot.name}
      loading="lazy"
      decoding="async"
      onError={() => setFailedUrl(spot.photoUrl)}
      className={`no-print bg-[var(--bg-muted)] object-cover ${className}`}
    />
  );
}
