import { useEffect } from 'react';
import { AppState } from 'react-native';

import { supabase } from '../lib/supabase';
import {
  hydrateTutorState,
  mergeTutorStates,
  syncableTutorState,
  type TutorState,
} from './state';
import { getTutorState, loadTutorState, subscribeTutorState, updateTutorState } from './tutorStore';

/**
 * Syncs the tutor document (lessons, progress, history) to the signed-in
 * account through `user_state.tutor`. Pull and merge on start and whenever the
 * app returns to the foreground; push a few seconds after local changes.
 *
 * Failure is never fatal: offline, signed out, or the column not created yet
 * (migration not applied) all leave the local copy working as before.
 */

const PUSH_DELAY_MS = 4_000;

let disabled = false;
let lastSynced = '';
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let inFlight: Promise<void> | null = null;

async function currentUserId() {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.user?.id ?? null;
}

function isMissingColumn(message: string) {
  return /tutor/i.test(message) && /column|schema cache/i.test(message);
}

function disable(reason: string) {
  disabled = true;
  if (__DEV__) console.info(`[tutor sync] disabled: ${reason}`);
}

async function push(state: TutorState, userId: string) {
  const payload = JSON.stringify(syncableTutorState(state));
  if (payload === lastSynced) return;
  const { error } = await supabase!
    .from('user_state')
    .upsert(
      {
        user_id: userId,
        tutor: JSON.parse(payload),
        tutor_updated_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    );
  if (error) {
    if (isMissingColumn(error.message)) disable(error.message);
    return;
  }
  lastSynced = payload;
}

/** Pull, merge into the local copy, and push back what the server lacks. */
export function syncTutorNow() {
  if (disabled || !supabase) return Promise.resolve();
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      await loadTutorState();
      const userId = await currentUserId();
      if (!userId) return;

      const { data, error } = await supabase!
        .from('user_state')
        .select('tutor')
        .eq('user_id', userId)
        .maybeSingle();
      if (error) {
        if (isMissingColumn(error.message)) disable(error.message);
        return;
      }

      const remote = data?.tutor ? hydrateTutorState(data.tutor) : null;
      if (remote) {
        lastSynced = JSON.stringify(syncableTutorState(remote));
        const merged = mergeTutorStates(getTutorState(), remote);
        if (JSON.stringify(merged) !== JSON.stringify(getTutorState())) {
          updateTutorState(() => merged);
        }
      }
      await push(getTutorState(), userId);
    } catch {
      // Offline or transient: the next foreground or change retries.
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

function schedulePush() {
  if (disabled || !supabase) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void (async () => {
      const userId = await currentUserId().catch(() => null);
      if (userId) await push(getTutorState(), userId).catch(() => {});
    })();
  }, PUSH_DELAY_MS);
}

/** Mount once near the app root. `enabled` waits for local data to load. */
export function useTutorSync(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !supabase) return;
    void syncTutorNow();
    const unsubscribe = subscribeTutorState(schedulePush);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void syncTutorNow();
    });
    // Signing in on a device that already has local lessons merges them in.
    // Deferred: calling Supabase inside this callback can deadlock its lock.
    const auth = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN') setTimeout(() => void syncTutorNow(), 0);
    });
    return () => {
      unsubscribe();
      subscription.remove();
      auth.data.subscription.unsubscribe();
    };
  }, [enabled]);
}
