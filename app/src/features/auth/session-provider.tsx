import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { queryClient } from '@/lib/query-client';
import { deleteQueue } from '@/lib/offline-queue';
import { deleteSavedCache, type SavedCache, startSavedCache } from '@/lib/saved-cache';
import { authClient } from '@/lib/auth-client';

/** Who is signed in, as the screens need it. */
export type Session = { user: { id: string; email: string; name: string } };

type SessionContextValue = {
  session: Session | null;
  /**
   * True until the app can show its first screen: the stored session is read
   * and, for someone already signed in, their saved data is restored. The
   * splash screen stays up meanwhile and no navigator renders.
   */
  isLoading: boolean;
  /**
   * True while the signed-in user's saved data is being restored, such as
   * just after signing in. Signed-in screens wait for it, so they start from
   * the saved data instead of from nothing.
   */
  isRestoring: boolean;
  /**
   * True while a flow that creates a session must finish before the app
   * switches to the signed-in screens, such as setting a new password after
   * a reset code has been accepted.
   */
  isNavigationHeld: boolean;
  setNavigationHeld: (held: boolean) => void;
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const auth = authClient.useSession();
  const user = auth.data?.user;
  const session = useMemo<Session | null>(
    () => (user ? { user: { id: user.id, email: user.email, name: user.name } } : null),
    [user],
  );
  const isReadingSession = auth.isPending;
  // Who was signed in when the app started, once the stored session is read.
  const [launchUserId, setLaunchUserId] = useState<string | null | undefined>(undefined);
  const [isNavigationHeld, setNavigationHeld] = useState(false);
  const [restoredFor, setRestoredFor] = useState<string | null>(null);
  const savedCache = useRef<{ userId: string; cache: SavedCache } | null>(null);
  // The cache of the last person signed in, once it has stopped saving.
  const stoppedCache = useRef<{ userId: string; stopped: Promise<void> } | null>(null);
  const previousUserId = useRef<string | null>(null);
  const userId = session?.user.id ?? null;

  // Remembered once, as soon as the stored session has been read.
  if (!isReadingSession && launchUserId === undefined) setLaunchUserId(userId);

  useEffect(() => {
    if (!userId) return;
    const cache = startSavedCache(queryClient, userId);
    savedCache.current = { userId, cache };
    let active = true;
    void cache.restored.then(() => {
      if (active) setRestoredFor(userId);
    });
    return () => {
      active = false;
      stoppedCache.current = { userId, stopped: cache.stop() };
      if (savedCache.current?.cache === cache) savedCache.current = null;
    };
  }, [userId]);

  // Runs after the cache above has stopped saving (React runs cleanups first).
  useEffect(() => {
    const signedOut = previousUserId.current !== null && userId === null;
    const endedUserId = previousUserId.current;
    previousUserId.current = userId;
    if (!signedOut || !endedUserId) return;
    setRestoredFor(null);
    // Never show one person's data to the next. Saving has stopped before the
    // cache is cleared, and the saved copy is deleted once no write to it is
    // still under way.
    queryClient.clear();
    const ended = stoppedCache.current?.userId === endedUserId ? stoppedCache.current : null;
    stoppedCache.current = null;
    void (ended?.stopped ?? Promise.resolve())
      .then(() => deleteSavedCache(endedUserId))
      .catch(() => console.warn('The saved data could not be deleted at sign-out.'));
    // Expenses still waiting to be sent go too: the next person to sign in
    // must never see or send them.
    void deleteQueue(endedUserId).catch(() =>
      console.warn('The offline queue could not be deleted at sign-out.'),
    );
  }, [userId]);

  const isRestoring = userId !== null && restoredFor !== userId;
  // At launch, loading lasts until the signed-in user's saved data is back.
  // The navigator must not render before then: with the signed-in screens
  // still closed, the router lands on "not found" and stays there.
  const isLoading =
    isReadingSession ||
    launchUserId === undefined ||
    (launchUserId !== null && userId === launchUserId && isRestoring);

  const value = useMemo(
    () => ({ session, isLoading, isRestoring, isNavigationHeld, setNavigationHeld }),
    [session, isLoading, isRestoring, isNavigationHeld],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) {
    throw new Error('useSession must be used inside SessionProvider.');
  }
  return value;
}

/** The signed-in user's id. Only call this from screens behind the sign-in gate. */
export function useCurrentUserId(): string {
  const { session } = useSession();
  if (!session) {
    throw new Error('useCurrentUserId was called without a signed-in user.');
  }
  return session.user.id;
}
