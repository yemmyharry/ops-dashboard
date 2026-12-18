import { createClient } from '@supabase/supabase-js';

const STORAGE_KEY = 'koya_ops_connection_override';

export function getConnectionConfig() {
  let stored = {};
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    stored = {};
  }

  const supabaseUrl = (stored.supabaseUrl || import.meta.env.VITE_SUPABASE_URL || '').trim();
  const supabaseAnonKey = (stored.supabaseAnonKey || import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const webhookUrl = (stored.webhookUrl || import.meta.env.VITE_N8N_WEBHOOK_URL || '').trim();

  const isConfigured =
    Boolean(supabaseUrl) &&
    Boolean(supabaseAnonKey) &&
    !supabaseUrl.includes('YOUR_PROJECT_REF') &&
    !supabaseAnonKey.includes('YOUR_SUPABASE_ANON_KEY');

  return { supabaseUrl, supabaseAnonKey, webhookUrl, isConfigured };
}

export function saveConnectionConfig(cfg) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
}

export function clearConnectionConfig() {
  localStorage.removeItem(STORAGE_KEY);
}

export function createSupabaseClientIfConfigured() {
  const { supabaseUrl, supabaseAnonKey, isConfigured } = getConnectionConfig();
  if (!isConfigured) return null;
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false },
  });
}
