import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { supabase } from '@/lib/supabase';
import { AuthStore } from './authStore';

export type ProPlan = 'none' | 'yearly' | 'monthly' | 'lifetime';

export interface SubscriptionPlanInfo {
  id: Exclude<ProPlan, 'none'>;
  title: string;
  subtitle: string;
  priceInr: number;
  durationDays: number | null;
}

export interface PlanTransaction {
  id: string;
  plan: ProPlan;
  planTitle: string;
  amount: number;
  date: string;
  status: 'success' | 'failed';
  failureReason?: string;
}

export interface SubscriptionState {
  isSubscribed: boolean;
  plan: ProPlan;
  trialActive: boolean;
  trialStartDate: string;
  trialExpiresAt: string;
  isTrialExpired: boolean;
  activePlanExpiry: string;
  lastTransaction?: PlanTransaction;
}

const DEFAULT_SUB_STATE: SubscriptionState = {
  isSubscribed: false,
  plan: 'none',
  trialActive: false,
  trialStartDate: '',
  trialExpiresAt: '',
  isTrialExpired: false,
  activePlanExpiry: '',
};

let currentSubscription: SubscriptionState = { ...DEFAULT_SUB_STATE };
let cachedPlans: SubscriptionPlanInfo[] = [];
const listeners = new Set<(state: SubscriptionState) => void>();
const planListeners = new Set<(plans: SubscriptionPlanInfo[]) => void>();

function storageKeyForUser(userId: string | null): string {
  return `gpspro_sub_v2_${userId || 'guest'}`;
}

const PLANS_CACHE_KEY = 'gpspro_plans_cache_v1';

function notify() {
  listeners.forEach((fn) => {
    try {
      fn(currentSubscription);
    } catch {
      // Suppress listener errors
    }
  });
}

function notifyPlans() {
  planListeners.forEach((fn) => {
    try {
      fn(cachedPlans);
    } catch {
      // Suppress listener errors
    }
  });
}

async function persistSubscription(userId: string | null) {
  if (Platform.OS === 'web' && typeof window === 'undefined') return;
  try {
    await AsyncStorage.setItem(storageKeyForUser(userId), JSON.stringify(currentSubscription));
  } catch {
    // Ignore storage errors
  }
}

const TRIAL_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

function buildNewUserTrialState(
  trialStartIso: string,
  lastTx?: PlanTransaction,
  serverClockOffsetMs = 0
): SubscriptionState | null {
  const startServerMs = new Date(trialStartIso).getTime();
  if (isNaN(startServerMs)) return null;
  const nowDeviceMs = Date.now();
  const serverNowMs = nowDeviceMs + serverClockOffsetMs;
  const expServerMs = startServerMs + TRIAL_DURATION_MS;
  const remainingMs = expServerMs - serverNowMs;
  const isExpired = remainingMs <= 0;
  // Convert to device-clock ISO so local countdown & date display align with the user's device clock
  const localStartIso = new Date(nowDeviceMs - Math.max(0, serverNowMs - startServerMs)).toISOString();
  const localExpIso = new Date(nowDeviceMs + remainingMs).toISOString();
  return {
    isSubscribed: false,
    plan: 'none',
    trialActive: !isExpired,
    trialStartDate: localStartIso,
    trialExpiresAt: localExpIso,
    isTrialExpired: isExpired,
    activePlanExpiry: localExpIso.split('T')[0],
    lastTransaction: lastTx ?? currentSubscription.lastTransaction,
  };
}

function mapServerSubRow(
  row: any,
  lastTx?: PlanTransaction,
  userCreatedAt?: string | null,
  serverClockOffsetMs = 0
): SubscriptionState {
  const nowDeviceMs = Date.now();
  const serverNowMs = nowDeviceMs + serverClockOffsetMs;

  if (row) {
    const status = row.status as string;
    const planId = (row.plan_id as ProPlan) || 'none';

    if (status === 'active') {
      const expIso = row.plan_expires_at as string | null;
      const expServerMs = expIso ? new Date(expIso).getTime() : NaN;
      const isExpired = !isNaN(expServerMs) ? expServerMs <= serverNowMs : false;
      const localExpIso =
        !isNaN(expServerMs) && serverClockOffsetMs !== 0
          ? new Date(nowDeviceMs + (expServerMs - serverNowMs)).toISOString()
          : expIso;
      return {
        isSubscribed: !isExpired,
        plan: planId,
        trialActive: false,
        trialStartDate: row.trial_starts_at || '',
        trialExpiresAt: row.trial_expires_at || '',
        isTrialExpired: isExpired,
        activePlanExpiry:
          planId === 'lifetime' ? 'Lifetime' : localExpIso ? localExpIso.split('T')[0] : '',
        lastTransaction: lastTx ?? currentSubscription.lastTransaction,
      };
    }

    if (status === 'trial') {
      const trialExpIso = row.trial_expires_at as string;
      const trialExpServerMs = trialExpIso ? new Date(trialExpIso).getTime() : NaN;
      if (!isNaN(trialExpServerMs) && trialExpServerMs > serverNowMs) {
        const trialStartServerMs = row.trial_starts_at ? new Date(row.trial_starts_at).getTime() : NaN;
        const localExpIso =
          serverClockOffsetMs !== 0
            ? new Date(nowDeviceMs + (trialExpServerMs - serverNowMs)).toISOString()
            : trialExpIso;
        const localStartIso =
          !isNaN(trialStartServerMs) && serverClockOffsetMs !== 0
            ? new Date(nowDeviceMs + (trialStartServerMs - serverNowMs)).toISOString()
            : row.trial_starts_at || '';
        return {
          isSubscribed: false,
          plan: 'none',
          trialActive: true,
          trialStartDate: localStartIso,
          trialExpiresAt: localExpIso,
          isTrialExpired: false,
          activePlanExpiry: localExpIso.split('T')[0],
          lastTransaction: lastTx ?? currentSubscription.lastTransaction,
        };
      }
    }
  }

  // Ensure every new email/phone account gets its own 7-day trial even if the backend
  // device-level check skipped or returned an immediately-expired row on a shared device.
  const serverStartMs = row?.trial_starts_at ? new Date(row.trial_starts_at).getTime() : NaN;
  const serverExpMs = row?.trial_expires_at ? new Date(row.trial_expires_at).getTime() : NaN;
  const hadGenuineMultiDayTrial =
    !isNaN(serverStartMs) &&
    !isNaN(serverExpMs) &&
    serverExpMs - serverStartMs >= 24 * 60 * 60 * 1000 &&
    serverExpMs <= serverNowMs;

  if (!hadGenuineMultiDayTrial) {
    const startAnchor = userCreatedAt || new Date(serverNowMs).toISOString();
    const accountTrial = buildNewUserTrialState(startAnchor, lastTx, serverClockOffsetMs);
    if (accountTrial && accountTrial.trialActive) {
      return accountTrial;
    }
  }

  if (!row) {
    return { ...DEFAULT_SUB_STATE, lastTransaction: lastTx };
  }

  const planId = (row.plan_id as ProPlan) || 'none';
  return {
    isSubscribed: false,
    plan: planId,
    trialActive: false,
    trialStartDate: row.trial_starts_at || '',
    trialExpiresAt: row.trial_expires_at || '',
    isTrialExpired: true,
    activePlanExpiry: row.plan_expires_at
      ? String(row.plan_expires_at).split('T')[0]
      : row.trial_expires_at
        ? String(row.trial_expires_at).split('T')[0]
        : 'Expired',
    lastTransaction: lastTx ?? currentSubscription.lastTransaction,
  };
}

export class SubscriptionStore {
  static applyServerSubscription(
    row: any,
    userCreatedAt?: string | null,
    serverClockOffsetMs?: number
  ) {
    const auth = AuthStore.getAuth();
    currentSubscription = mapServerSubRow(
      row,
      undefined,
      userCreatedAt ?? auth.createdAt,
      serverClockOffsetMs ?? auth.serverClockOffsetMs
    );
    void persistSubscription(AuthStore.getUserId());
    notify();
  }

  static async initForUser(userId: string | null): Promise<void> {
    if (!userId) {
      currentSubscription = { ...DEFAULT_SUB_STATE };
      notify();
      return;
    }

    // 1. Load offline cached subscription & plans immediately
    if (!(Platform.OS === 'web' && typeof window === 'undefined')) {
      try {
        const [savedSub, savedPlans] = await Promise.all([
          AsyncStorage.getItem(storageKeyForUser(userId)),
          AsyncStorage.getItem(PLANS_CACHE_KEY),
        ]);
        if (savedPlans) {
          const parsedPlans = JSON.parse(savedPlans);
          if (Array.isArray(parsedPlans)) {
            cachedPlans = parsedPlans;
            notifyPlans();
          }
        }
        if (savedSub) {
          currentSubscription = { ...DEFAULT_SUB_STATE, ...JSON.parse(savedSub) };
          this.isAccessAllowed(); // Re-evaluate dates offline
          notify();
        }
      } catch {
        // Ignore cache error
      }
    }

    // 2. Sync latest from Supabase
    await Promise.all([this.fetchPlans(), this.syncFromServer(userId)]);
  }

  static async fetchPlans(): Promise<SubscriptionPlanInfo[]> {
    try {
      const { data, error } = await supabase
        .from('subscription_plans')
        .select('id, title, subtitle, price_inr, duration_days')
        .eq('is_active', true)
        .order('price_inr', { ascending: true });

      if (!error && Array.isArray(data)) {
        cachedPlans = data.map((row: any) => ({
          id: row.id as Exclude<ProPlan, 'none'>,
          title: row.title,
          subtitle: row.subtitle || '',
          priceInr: Number(row.price_inr),
          durationDays: row.duration_days !== null ? Number(row.duration_days) : null,
        }));
        if (!(Platform.OS === 'web' && typeof window === 'undefined')) {
          void AsyncStorage.setItem(PLANS_CACHE_KEY, JSON.stringify(cachedPlans));
        }
        notifyPlans();
      }
    } catch {
      // Offline: keep cachedPlans
    }
    return cachedPlans;
  }

  static getPlans(): SubscriptionPlanInfo[] {
    return cachedPlans;
  }

  static async syncFromServer(explicitUserId?: string | null): Promise<SubscriptionState> {
    const userId = explicitUserId ?? AuthStore.getUserId();
    if (!userId) return currentSubscription;

    try {
      const [{ data: subRow }, { data: txRow }] = await Promise.all([
        supabase
          .from('user_subscriptions')
          .select('*')
          .eq('user_id', userId)
          .maybeSingle(),
        supabase
          .from('payment_transactions')
          .select('*, subscription_plans(title)')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      const mappedTx: PlanTransaction | undefined = txRow
        ? {
            id: txRow.gateway_txn_id || txRow.id,
            plan: txRow.plan_id as ProPlan,
            planTitle: txRow.subscription_plans?.title || txRow.plan_id,
            amount: Number(txRow.amount_inr),
            date: txRow.created_at,
            status: txRow.status,
            failureReason: txRow.failure_reason || undefined,
          }
        : undefined;

      let createdAt = AuthStore.getAuth().createdAt;
      if (!createdAt) {
        const { data: sessionData } = await supabase.auth.getSession();
        createdAt = sessionData?.session?.user?.created_at ?? null;
      }

      currentSubscription = mapServerSubRow(
        subRow,
        mappedTx,
        createdAt,
        AuthStore.getAuth().serverClockOffsetMs
      );
      await persistSubscription(userId);
      notify();
    } catch {
      // Offline at sea: keep cached state
    }

    return currentSubscription;
  }

  static getState(): SubscriptionState {
    return currentSubscription;
  }

  static isAccessAllowed(): boolean {
    if (!AuthStore.isLoggedIn()) return false;

    if (currentSubscription.isSubscribed) {
      if (
        currentSubscription.plan !== 'lifetime' &&
        currentSubscription.activePlanExpiry &&
        currentSubscription.activePlanExpiry !== 'Lifetime'
      ) {
        const planExp = new Date(currentSubscription.activePlanExpiry).getTime();
        if (!isNaN(planExp) && Date.now() > planExp + 86400000) {
          currentSubscription = {
            ...currentSubscription,
            isSubscribed: false,
            isTrialExpired: true,
          };
          return false;
        }
      }
      return true;
    }

    if (currentSubscription.trialActive && !currentSubscription.isTrialExpired) {
      const expDate = new Date(currentSubscription.trialExpiresAt).getTime();
      if (isNaN(expDate) || Date.now() > expDate) {
        currentSubscription = {
          ...currentSubscription,
          isTrialExpired: true,
          trialActive: false,
        };
        return false;
      }
      return true;
    }

    return false;
  }

  static getTrialTimeRemaining(
    sub: SubscriptionState = currentSubscription,
    nowMs: number = Date.now()
  ): {
    days: number;
    hours: number;
    minutes: number;
    totalMs: number;
    totalDurationMs: number;
  } {
    if (!sub.trialActive || sub.isTrialExpired) {
      return { days: 0, hours: 0, minutes: 0, totalMs: 0, totalDurationMs: TRIAL_DURATION_MS };
    }
    if (!sub.trialExpiresAt) {
      return { days: 0, hours: 0, minutes: 0, totalMs: 0, totalDurationMs: TRIAL_DURATION_MS };
    }
    const exp = new Date(sub.trialExpiresAt).getTime();
    if (isNaN(exp)) {
      return { days: 0, hours: 0, minutes: 0, totalMs: 0, totalDurationMs: TRIAL_DURATION_MS };
    }
    const totalMs = Math.max(0, exp - nowMs);
    const start = sub.trialStartDate ? new Date(sub.trialStartDate).getTime() : NaN;
    const totalDurationMs =
      !isNaN(start) && exp > start ? exp - start : TRIAL_DURATION_MS;

    const hourMs = 1000 * 60 * 60;
    const dayMs = hourMs * 24;
    const days = Math.floor(totalMs / dayMs);
    const hours = Math.floor((totalMs % dayMs) / hourMs);
    const minutes = Math.floor((totalMs % hourMs) / (1000 * 60));

    return { days, hours, minutes, totalMs, totalDurationMs };
  }

  static getTrialDaysRemaining(
    sub: SubscriptionState = currentSubscription,
    nowMs: number = Date.now()
  ): number {
    if (sub.isSubscribed) return 365;
    const { totalMs } = this.getTrialTimeRemaining(sub, nowMs);
    if (totalMs <= 0) return 0;
    return Math.max(0, Math.ceil(totalMs / (1000 * 60 * 60 * 24)));
  }

  static getPlanDaysRemaining(
    sub: SubscriptionState = currentSubscription,
    nowMs: number = Date.now()
  ): number {
    if (!sub.isSubscribed) return 0;
    if (sub.plan === 'lifetime') return 9999;
    if (!sub.activePlanExpiry) return 0;
    const exp = new Date(sub.activePlanExpiry).getTime();
    if (isNaN(exp)) return 0;
    const diffMs = exp - nowMs;
    if (diffMs <= 0) return 0;
    return Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
  }

  static isTrialExpired(): boolean {
    return currentSubscription.isTrialExpired;
  }

  static async processPayment(
    plan: Exclude<ProPlan, 'none'>,
    paymentMethod: string,
    status: 'success' | 'failed',
    failureReason?: string
  ): Promise<{ tx?: PlanTransaction; error?: string }> {
    const gatewayTxnId =
      (status === 'success' ? 'TXN-' : 'TXN-FAIL-') +
      `${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

    try {
      const { data, error } = await supabase.rpc('record_subscription_payment', {
        p_plan_id: plan,
        p_payment_method: paymentMethod,
        p_gateway_txn_id: gatewayTxnId,
        p_status: status,
        p_failure_reason: failureReason || null,
      });

      if (error) {
        return { error: error.message };
      }

      const planMeta = cachedPlans.find((p) => p.id === plan);
      const txRow = data?.transaction;
      const tx: PlanTransaction = {
        id: txRow?.gateway_txn_id || gatewayTxnId,
        plan,
        planTitle: planMeta?.title || plan,
        amount: Number(txRow?.amount_inr ?? planMeta?.priceInr ?? 0),
        date: txRow?.created_at || new Date().toISOString(),
        status,
        failureReason: txRow?.failure_reason || failureReason,
      };

      if (data?.subscription) {
        const auth = AuthStore.getAuth();
        currentSubscription = mapServerSubRow(
          data.subscription,
          tx,
          auth.createdAt,
          auth.serverClockOffsetMs
        );
      } else {
        currentSubscription = { ...currentSubscription, lastTransaction: tx };
      }

      await persistSubscription(AuthStore.getUserId());
      notify();
      return { tx };
    } catch (err: any) {
      return { error: err?.message || 'Payment request failed.' };
    }
  }

  static subscribe(fn: (state: SubscriptionState) => void): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }

  static subscribePlans(fn: (plans: SubscriptionPlanInfo[]) => void): () => void {
    planListeners.add(fn);
    return () => {
      planListeners.delete(fn);
    };
  }
}

AuthStore.registerSubscriptionSyncHandler((subRow, userCreatedAt, serverClockOffsetMs) => {
  SubscriptionStore.applyServerSubscription(subRow, userCreatedAt, serverClockOffsetMs);
});
