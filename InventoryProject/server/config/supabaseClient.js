import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';
import ws from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Try loading .env from InventoryProject root (local dev),
// then fall back to the server/ directory itself (cPanel production).
const envPaths = [
  path.resolve(__dirname, '../../.env'), // Local dev: InventoryProject/.env
  path.resolve(__dirname, '../.env'),    // cPanel: one level up from server/
  path.resolve(__dirname, '.env'),       // cPanel fallback: server/.env
];

for (const envPath of envPaths) {
  const result = dotenv.config({ path: envPath });
  if (!result.error) break;
}

// Support both standard SUPABASE_URL and frontend VITE_SUPABASE_URL
const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

// No anon-key fallback: with RLS locked down, an anon key silently returns empty data.
if (!supabaseUrl || !supabaseKey) {
  throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment variables (the anon SUPABASE_KEY is not accepted).");
}

export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: {
    persistSession: false // The service-role client is stateless; there is no browser session to persist
  },
  realtime: {
    transport: ws // Fixes the Node 20 WebSocket error on cPanel / cloud hosts
  }
});
