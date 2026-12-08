import { createSlotForgeClient } from '@slotforge/contracts';

const TOKEN_KEY = 'slotforge_jwt';

export const API_BASE_URL =
  (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3001';

export const JAEGER_BASE_URL =
  (import.meta.env.VITE_JAEGER_URL as string | undefined) ?? 'http://localhost:16686';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export const apiClient = createSlotForgeClient({
  baseUrl: API_BASE_URL,
  getToken: getStoredToken
});

export function formatMoney(cents: number, currency = 'EUR'): string {
  return new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency
  }).format(cents / 100);
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function jaegerTraceUrl(traceId: string): string {
  return `${JAEGER_BASE_URL.replace(/\/$/, '')}/trace/${traceId}`;
}
