const API_HOST = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
const ENV_ORIGIN = typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_URL
  ? String(import.meta.env.VITE_API_URL).replace(/\/+$/, '')
  : '';

export const API_ORIGIN = ENV_ORIGIN || `http://${API_HOST}:5050`;
export const API_BASE = `${API_ORIGIN}/api`;
