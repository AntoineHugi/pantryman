import { useSyncExternalStore } from 'react';
import { onlineManager, useMutationState } from '@tanstack/react-query';
import { isQueued } from '../offlineQueue';

function useIsOnline() {
  return useSyncExternalStore(
    (onChange) => onlineManager.subscribe(onChange),
    () => onlineManager.isOnline()
  );
}

// Changes made on this device that the server hasn't confirmed yet (offlineQueue.ts)
function usePendingChangeCount() {
  return useMutationState({
    filters: { status: 'pending', predicate: (mutation) => isQueued(mutation.options.mutationKey) },
  }).length;
}

/**
 * Shown when the server can't be reached: no connection, a request without an answer (network.ts,
 * e.g. while the server wakes up) or a failed fetch. Lists, items and meal plans can still be
 * changed then; the banner says how many changes are waiting to be sent.
 */
export default function OfflineBanner({ error }: { error?: unknown }) {
  const isOnline = useIsOnline();
  const waiting = usePendingChangeCount();

  if (isOnline && !error) return null;
  const changes = waiting === 1 ? '1 change is' : `${waiting} changes are`;
  return (
    <p className="offline-banner" role="status">
      Can't reach the server. Showing the copy on this device.
      {waiting > 0 && ` ${changes} saved here and will be sent as soon as it answers.`}
    </p>
  );
}
