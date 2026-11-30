export interface PublicSystemConfig {
  labName: string;
  labLocation: string;
  adminEmail: string;
  maxReservationHours: number;
  maxAdvanceDays: number;
  allowPublicView: boolean;
}

export const DEFAULT_PUBLIC_CONFIG: PublicSystemConfig = {
  labName: 'SOLUCIONES PLAi',
  labLocation: 'Torre C, Ciudad Creativa Digital, Guadalajara, Jalisco',
  adminEmail: 'plai.ayuda@plai.mx',
  maxReservationHours: 2,
  maxAdvanceDays: 14,
  allowPublicView: true,
};

const CACHE_KEY = 'plai_public_config_v1';
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos

let memoryCache: { data: PublicSystemConfig; expiresAt: number } | null = null;
let inflightPromise: Promise<PublicSystemConfig> | null = null;

function readSessionCache(): PublicSystemConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: PublicSystemConfig; expiresAt?: number };
    if (parsed?.data && typeof parsed.expiresAt === 'number' && parsed.expiresAt > Date.now()) {
      return { ...DEFAULT_PUBLIC_CONFIG, ...parsed.data };
    }
  } catch {
    // sessionStorage deshabilitado o corrupto
  }
  return null;
}

function writeSessionCache(data: PublicSystemConfig, expiresAt: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(CACHE_KEY, JSON.stringify({ data, expiresAt }));
  } catch {
    // Ignorar cuota llena o modo privado
  }
}

export function invalidatePublicSystemConfigCache(): void {
  memoryCache = null;
  inflightPromise = null;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(CACHE_KEY);
    } catch {
      // Ignorar
    }
  }
}

/**
 * Obtiene la configuración pública (`/api/configuracion?scope=public`) con caché en memoria
 * y `sessionStorage` (TTL 5 min) y deduplicación de peticiones simultáneas.
 */
export async function fetchPublicSystemConfig(): Promise<PublicSystemConfig> {
  const now = Date.now();
  if (memoryCache && memoryCache.expiresAt > now) {
    return memoryCache.data;
  }

  const fromSession = readSessionCache();
  if (fromSession) {
    memoryCache = { data: fromSession, expiresAt: now + CACHE_TTL_MS };
    return fromSession;
  }

  if (inflightPromise) {
    return inflightPromise;
  }

  inflightPromise = fetch('/api/configuracion?scope=public')
    .then(async (res) => {
      if (!res.ok) return DEFAULT_PUBLIC_CONFIG;
      const json = await res.json().catch(() => null);
      if (!json?.success || !json.data) return DEFAULT_PUBLIC_CONFIG;
      const merged: PublicSystemConfig = {
        labName:
          typeof json.data.labName === 'string' && json.data.labName.trim()
            ? json.data.labName.trim()
            : DEFAULT_PUBLIC_CONFIG.labName,
        labLocation:
          typeof json.data.labLocation === 'string' && json.data.labLocation.trim()
            ? json.data.labLocation.trim()
            : DEFAULT_PUBLIC_CONFIG.labLocation,
        adminEmail:
          typeof json.data.adminEmail === 'string' && json.data.adminEmail.trim()
            ? json.data.adminEmail.trim()
            : DEFAULT_PUBLIC_CONFIG.adminEmail,
        maxReservationHours:
          Number.isFinite(Number(json.data.maxReservationHours)) &&
          Number(json.data.maxReservationHours) >= 1 &&
          Number(json.data.maxReservationHours) <= 8
            ? Number(json.data.maxReservationHours)
            : DEFAULT_PUBLIC_CONFIG.maxReservationHours,
        maxAdvanceDays:
          Number.isFinite(Number(json.data.maxAdvanceDays)) &&
          Number(json.data.maxAdvanceDays) >= 1 &&
          Number(json.data.maxAdvanceDays) <= 90
            ? Number(json.data.maxAdvanceDays)
            : DEFAULT_PUBLIC_CONFIG.maxAdvanceDays,
        allowPublicView:
          typeof json.data.allowPublicView === 'boolean'
            ? json.data.allowPublicView
            : DEFAULT_PUBLIC_CONFIG.allowPublicView,
      };
      const expiresAt = Date.now() + CACHE_TTL_MS;
      memoryCache = { data: merged, expiresAt };
      writeSessionCache(merged, expiresAt);
      return merged;
    })
    .catch(() => DEFAULT_PUBLIC_CONFIG)
    .finally(() => {
      inflightPromise = null;
    });

  return inflightPromise;
}
