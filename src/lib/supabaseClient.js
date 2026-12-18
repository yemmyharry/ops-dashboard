import { createClient } from '@supabase/supabase-js';

export function getConnectionConfig() {
  const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
  const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const webhookUrl = (import.meta.env.VITE_N8N_WEBHOOK_URL || '').trim();

  const isConfigured =
    Boolean(supabaseUrl) &&
    Boolean(supabaseAnonKey) &&
    !supabaseUrl.includes('YOUR_PROJECT_REF') &&
    !supabaseAnonKey.includes('YOUR_SUPABASE_ANON_KEY');

  return { supabaseUrl, supabaseAnonKey, webhookUrl, isConfigured };
}

export function createSupabaseClientIfConfigured() {
  const { supabaseUrl, supabaseAnonKey, isConfigured } = getConnectionConfig();
  if (!isConfigured) return null;
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false },
  });
}
