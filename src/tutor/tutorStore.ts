import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import { createTutorState, hydrateTutorState, type TutorState } from './state';

/**
 * A tiny module-level store for the tutor document, persisted to AsyncStorage.
 *
 * It lives outside React on purpose: lesson generation can take a while, and
 * if the learner switches tabs meanwhile the result must still be saved even
 * though the lesson screen has unmounted.
 */

export const TUTOR_STORAGE_KEY = 'language-learning/tutor/v1';

/** Not persisted: whether content for a lesson is being generated or failed. */
export type GenerationStatus = { status: 'loading' | 'error'; message: string };

let state: TutorState = createTutorState();
let ready = false;
/** Set by the first update, so a slow initial read cannot overwrite it. */
let dirty = false;
let generation: Record<string, GenerationStatus> = {};
let loadPromise: Promise<void> | null = null;
let writeChain: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();
let snapshot = { state, ready, generation };

function emit() {
  snapshot = { state, ready, generation };
  listeners.forEach((listener) => listener());
}

export function loadTutorState() {
  if (!loadPromise) {
    loadPromise = AsyncStorage.getItem(TUTOR_STORAGE_KEY)
      .then((stored) => {
        // Anything written before the load finished wins over what was read.
        if (!dirty) state = hydrateTutorState(stored ? JSON.parse(stored) : null);
      })
      .catch(() => {
        // Unreadable data: start empty rather than block lessons. The bad
        // value stays on disk until the first successful save replaces it.
      })
      .finally(() => {
        ready = true;
        emit();
      });
  }
  return loadPromise;
}

export function getTutorState() {
  return state;
}

export function updateTutorState(update: (current: TutorState) => TutorState) {
  state = update(state);
  dirty = true;
  emit();
  const serialized = JSON.stringify(state);
  // Writes are chained so an older snapshot can never land after a newer one.
  writeChain = writeChain
    .then(() => AsyncStorage.setItem(TUTOR_STORAGE_KEY, serialized))
    .catch(() => {});
}

export function setGenerationStatus(
  lessonId: string,
  status: GenerationStatus | null,
) {
  const next = { ...generation };
  if (status) next[lessonId] = status;
  else delete next[lessonId];
  generation = next;
  emit();
}

export function getGenerationStatus(lessonId: string) {
  return generation[lessonId] ?? null;
}

/** Notified on every change (used by tutor sync to schedule uploads). */
export function subscribeTutorState(listener: () => void) {
  return subscribe(listener);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTutorState() {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}
