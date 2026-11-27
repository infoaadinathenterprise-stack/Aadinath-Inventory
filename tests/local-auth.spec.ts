import { test, expect } from '@playwright/test';

// The local dev auth server (scripts/local-auth-server.mjs) stands in for the
// production Cloudflare worker. These prove login + RLS end-to-end locally.
const AUTH = 'http://localhost:8788';
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

test('admin logs in with correct PIN and gets an admin token', async ({ request }) => {
  const res = await request.post(`${AUTH}/login`, { data: { username: 'Raju Patel', pin: '1234' } });
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  expect(body.ok).toBe(true);
  expect(body.role).toBe('admin');
  expect(typeof body.token).toBe('string');
});

test('staff logs in and gets a staff role', async ({ request }) => {
  const body = await (await request.post(`${AUTH}/login`, { data: { username: 'Mary Wanjiku', pin: '1111' } })).json();
  expect(body.ok).toBe(true);
  expect(body.role).toBe('staff');
});

test('wrong PIN is rejected with no token', async ({ request }) => {
  const res = await request.post(`${AUTH}/login`, { data: { username: 'Raju Patel', pin: '9999' } });
  expect(res.status()).toBe(401);
  const body = await res.json();
  expect(body.token).toBeFalsy();
});

test('minted admin token is honored by Supabase RLS on an admin-only table', async ({ request }) => {
  const login = await (await request.post(`${AUTH}/login`, { data: { username: 'Raju Patel', pin: '1234' } })).json();
  const res = await request.get('http://127.0.0.1:54321/rest/v1/suppliers?select=supplier_id&limit=1', {
    headers: { apikey: ANON, Authorization: `Bearer ${login.token}` },
  });
  expect(res.ok()).toBeTruthy();
  const rows = await res.json();
  expect(Array.isArray(rows)).toBe(true);
  expect(rows.length).toBeGreaterThan(0);
});
