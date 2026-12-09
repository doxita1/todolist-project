type BuildEnvironment = {
  VITE_SUPABASE_URL?: string
  VITE_SUPABASE_PUBLISHABLE_KEY?: string
}

// The shared code also runs in Node, where import.meta.env can be absent.
export const DEFAULT_SUPABASE_URL =
  (import.meta as ImportMeta & { env?: BuildEnvironment }).env?.VITE_SUPABASE_URL ||
  'https://rtkglvaelcambuacexny.supabase.co'
export const DEFAULT_SUPABASE_PUBLISHABLE_KEY =
  (import.meta as ImportMeta & { env?: BuildEnvironment }).env?.VITE_SUPABASE_PUBLISHABLE_KEY ||
  'sb_publishable_V-m01kmQ55UUej_B7tRywA_gtM_4FCB'
