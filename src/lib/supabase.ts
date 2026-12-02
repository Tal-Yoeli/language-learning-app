import 'react-native-url-polyfill/auto';

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createClient,
  processLock,
  type AuthSession,
  type AuthUser,
  type SupabaseClient,
} from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

import { isSupabaseConfigured, supabasePublicConfig } from './supabaseConfig';

export type { AuthSession, AuthUser };

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          email: string | null;
          native_language: string;
          learning_language: string;
          created_at: string;
          approved: boolean;
          approval_token: string;
          /** Monthly AI allowance in micro-USD; 0 means unlimited. */
          monthly_budget_micro_usd: number;
        };
        Insert: {
          id: string;
          email?: string | null;
          native_language?: string;
          learning_language?: string;
          created_at?: string;
          approved?: boolean;
          approval_token?: string;
          monthly_budget_micro_usd?: number;
        };
        Update: {
          email?: string | null;
          native_language?: string;
          learning_language?: string;
          approved?: boolean;
          approval_token?: string;
          monthly_budget_micro_usd?: number;
        };
        Relationships: [];
      };
      flashcards: {
        Row: {
          id: string;
          user_id: string;
          term: string;
          translation: string;
          example: string | null;
          source: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          term: string;
          translation: string;
          example?: string | null;
          source?: string;
          created_at?: string;
        };
        Update: {
          term?: string;
          translation?: string;
          example?: string | null;
          source?: string;
        };
        Relationships: [];
      };
      ai_spend: {
        Row: {
          user_id: string;
          period_month: string;
          micro_usd: number;
          request_count: number;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          period_month: string;
          micro_usd?: number;
          request_count?: number;
        };
        Update: { micro_usd?: number; request_count?: number };
        Relationships: [];
      };
      user_state: {
        Row: {
          user_id: string;
          library: unknown | null;
          activity: unknown | null;
          library_updated_at: string | null;
          activity_updated_at: string | null;
          updated_at: string;
          /** Guided-lesson document (migration 20261202000000). */
          tutor: unknown | null;
          tutor_updated_at: string | null;
        };
        Insert: {
          user_id: string;
          library?: unknown | null;
          activity?: unknown | null;
          library_updated_at?: string | null;
          activity_updated_at?: string | null;
          updated_at?: string;
          tutor?: unknown | null;
          tutor_updated_at?: string | null;
        };
        Update: {
          library?: unknown | null;
          activity?: unknown | null;
          library_updated_at?: string | null;
          activity_updated_at?: string | null;
          updated_at?: string;
          tutor?: unknown | null;
          tutor_updated_at?: string | null;
        };
        Relationships: [];
      };
      card_reviews: {
        Row: {
          id: string;
          user_id: string;
          flashcard_id: string;
          result: 'known' | 'missed';
          reviewed_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          flashcard_id: string;
          result: 'known' | 'missed';
          reviewed_at?: string;
        };
        Update: {
          result?: 'known' | 'missed';
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

export const supabase: SupabaseClient<Database> | null = isSupabaseConfigured
  ? createClient<Database>(
      supabasePublicConfig.url!,
      supabasePublicConfig.anonKey!,
      {
        auth: {
          ...(Platform.OS !== 'web' ? { storage: AsyncStorage } : {}),
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: false,
          lock: processLock,
        },
      },
    )
  : null;

if (supabase && Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      supabase.auth.startAutoRefresh();
    } else {
      supabase.auth.stopAutoRefresh();
    }
  });
}

/**
 * Every person who wants to use the app must register with email + password
 * and be individually approved before anything works — the app has no
 * anonymous or local-only mode anymore. The library/progress data itself
 * still lives entirely on-device (AsyncStorage / localStorage); accounts are
 * purely an access gate, not a data store.
 */

export type AuthResult = { error: string };

export async function signUpWithPassword(
  email: string,
  password: string,
): Promise<AuthResult> {
  if (!supabase) return { error: 'Supabase is not configured.' };

  const { error } = await supabase.auth.signUp({ email, password });

  return { error: error?.message ?? '' };
}

export async function signInWithPassword(
  email: string,
  password: string,
): Promise<AuthResult> {
  if (!supabase) return { error: 'Supabase is not configured.' };

  const { error } = await supabase.auth.signInWithPassword({ email, password });

  return { error: error?.message ?? '' };
}

export async function signOut(): Promise<void> {
  await supabase?.auth.signOut();
}

export type ApprovalStatus = {
  signedIn: boolean;
  approved: boolean;
  email: string;
  /** Set when the status check itself failed, e.g. a network error. */
  error: string;
};

/**
 * Relies on the existing `profiles_select_own` RLS policy (auth.uid() = id),
 * so a signed-in user can always read their own approval flag and nothing
 * else's.
 */
export async function fetchApprovalStatus(): Promise<ApprovalStatus> {
  if (!supabase) {
    return { signedIn: false, approved: false, email: '', error: '' };
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;

  if (!user) {
    return { signedIn: false, approved: false, email: '', error: '' };
  }

  const { data, error } = await supabase
    .from('profiles')
    .select('approved')
    .eq('id', user.id)
    .maybeSingle();

  if (error) {
    return {
      signedIn: true,
      approved: false,
      email: user.email ?? '',
      error: error.message,
    };
  }

  return {
    signedIn: true,
    // The signup trigger inserts the profiles row in the same transaction as
    // auth.users, but a `null` row (not yet visible/replicated) is treated as
    // not-yet-approved rather than a crash.
    approved: Boolean(data?.approved),
    email: user.email ?? '',
    error: '',
  };
}

export function subscribeToAuthState(onChange: () => void) {
  if (!supabase) return () => {};

  const { data } = supabase.auth.onAuthStateChange(() => onChange());

  return () => data.subscription.unsubscribe();
}

export type AiBudget = {
  /** Estimated micro-USD spent this calendar month (UTC). */
  spentMicroUsd: number;
  /** Monthly allowance in micro-USD; 0 means unlimited. */
  budgetMicroUsd: number;
};

/**
 * Reads the caller's own AI spend for the current month. Relies on the
 * `ai_spend_select_own` / `profiles_select_own` RLS policies, so a user can
 * only ever see their own figures.
 *
 * This is the same estimate the server enforces against, shown so the limit
 * does not arrive as a surprise. It is not a billing figure from OpenAI.
 */
export async function fetchAiBudget(): Promise<AiBudget | null> {
  if (!supabase) return null;

  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;

  if (!userId) return null;

  const period = new Date();
  const periodMonth = `${period.getUTCFullYear()}-${String(
    period.getUTCMonth() + 1,
  ).padStart(2, '0')}-01`;

  const [profile, spend] = await Promise.all([
    supabase
      .from('profiles')
      .select('monthly_budget_micro_usd')
      .eq('id', userId)
      .maybeSingle(),
    supabase
      .from('ai_spend')
      .select('micro_usd')
      .eq('user_id', userId)
      .eq('period_month', periodMonth)
      .maybeSingle(),
  ]);

  // A failed spend read must not be reported as zero spent: the badge would
  // promise the full allowance right before the server refuses the next call.
  if (profile.error || spend.error) return null;

  return {
    spentMicroUsd: Number(spend.data?.micro_usd ?? 0) || 0,
    budgetMicroUsd: Number(profile.data?.monthly_budget_micro_usd ?? 0) || 0,
  };
}
