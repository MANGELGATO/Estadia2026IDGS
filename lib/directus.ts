import { env } from './env';
import { logger } from './logger';

export const DIRECTUS_TIMEOUT_MS = 7_000;
const DIRECTUS_PING_TIMEOUT_MS = 5_000;

export interface DirectusResponse<T> {
  data: T;
  meta?: {
    total_count?: number;
    filter_count?: number;
  };
}

export class DirectusError extends Error {
  public readonly status: number;
  public readonly collection: string;
  public readonly details?: unknown;

  constructor(message: string, status: number, collection: string, details?: unknown) {
    super(message);
    this.name = 'DirectusError';
    this.status = status;
    this.collection = collection;
    this.details = details;
  }
}

/**
 * Resuelve el nombre completo de una colección con el prefijo exclusivo de esta app
 * (`DIRECTUS_COLLECTION_PREFIX`, por defecto `lab_recursos_`) para evitar cualquier
 * colisión con colecciones de otras aplicaciones alojadas en admin.plai.mx.
 */
export function directusCollection(baseName: string): string {
  const prefix = env.directusCollectionPrefix;
  if (baseName.startsWith(prefix)) return baseName;
  return `${prefix}${baseName}`;
}

function isTimeoutOrAbortError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'TimeoutError' || error.name === 'AbortError';
}

/**
 * Cliente REST estricto para la API oficial de Directus (admin.plai.mx).
 * - Todas las peticiones llevan `AbortSignal.timeout(DIRECTUS_TIMEOUT_MS)` para evitar colgar
 *   la aplicación hasta el timeout de 60 s de NGINX; ante timeout o caída lanza `DirectusError(503)`.
 * - Todas las lecturas usan `cache: 'no-store'` para evitar datos obsoletos tras escrituras.
 * - Todos los errores HTTP o de red se propagan mediante `DirectusError` (nunca se ocultan).
 */
class DirectusClient {
  private ensureConfigured(collection: string): string {
    const baseUrl = env.directusUrl;
    if (!baseUrl) {
      throw new DirectusError(
        'DIRECTUS_URL no está configurado. Define la URL de Directus en las variables de entorno.',
        503,
        collection
      );
    }
    if (!env.directusToken) {
      throw new DirectusError(
        'DIRECTUS_TOKEN no está configurado (usar Docker secret /run/secrets/plai_recursos_directus_token o DIRECTUS_TOKEN_FILE).',
        503,
        collection
      );
    }
    return baseUrl;
  }

  private get headers(): HeadersInit {
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${env.directusToken}`,
    };
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    collection: string,
    timeoutMs = DIRECTUS_TIMEOUT_MS
  ): Promise<Response> {
    try {
      return await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const timedOut = isTimeoutOrAbortError(error);
      logger.error(
        timedOut
          ? `Timeout (${timeoutMs}ms) al comunicarse con Directus (${collection})`
          : `Error de red al comunicarse con Directus (${collection})`,
        { status: 503, collection },
        error
      );
      throw new DirectusError(
        timedOut
          ? `Tiempo de espera agotado al consultar Directus (${collection}).`
          : `No fue posible establecer conexión con Directus (${collection}).`,
        503,
        collection
      );
    }
  }

  private async parseErrorBody(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      try {
        return await response.text();
      } catch {
        return undefined;
      }
    }
  }

  async ping(): Promise<boolean> {
    if (!env.hasDirectusConfig) return false;
    try {
      const response = await fetch(`${env.directusUrl}/server/ping`, {
        method: 'GET',
        cache: 'no-store',
        signal: AbortSignal.timeout(DIRECTUS_PING_TIMEOUT_MS),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  async getItems<T>(
    collection: string,
    queryParams: Record<string, string | number> = {}
  ): Promise<T[]> {
    const col = directusCollection(collection);
    const baseUrl = this.ensureConfigured(col);

    const url = new URL(`${baseUrl}/items/${encodeURIComponent(col)}`);
    if (!('limit' in queryParams)) {
      url.searchParams.set('limit', '-1');
    }
    for (const [key, value] of Object.entries(queryParams)) {
      url.searchParams.set(key, String(value));
    }

    const response = await this.fetchWithTimeout(
      url.toString(),
      {
        method: 'GET',
        headers: this.headers,
        cache: 'no-store',
      },
      col
    );

    if (!response.ok) {
      const details = await this.parseErrorBody(response);
      logger.error(`Error HTTP ${response.status} al consultar colección Directus: ${col}`, {
        status: response.status,
        collection: col,
      });
      throw new DirectusError(
        `Error al consultar Directus (${col}): HTTP ${response.status}`,
        response.status,
        col,
        details
      );
    }

    const json: DirectusResponse<T[]> = await response.json();
    return Array.isArray(json.data) ? json.data : [];
  }

  /**
   * Consulta un ítem por `id` mediante filtro de colección (`filter[id][_eq]`) en lugar de
   * `GET /items/<col>/<id>`. En Directus 11, el endpoint por ID responde HTTP 403 tanto para
   * falta de permisos como para registros inexistentes; filtrar sobre la colección devuelve
   * siempre HTTP 200 con `data: []` cuando el registro no existe y 403 solo si faltan permisos.
   */
  async getItemById<T>(collection: string, id: string | number): Promise<T | null> {
    const items = await this.getItems<T>(collection, {
      'filter[id][_eq]': String(id),
      limit: 1,
    });
    return items[0] ?? null;
  }

  async createItem<T>(collection: string, data: Partial<T>): Promise<T> {
    const col = directusCollection(collection);
    const baseUrl = this.ensureConfigured(col);

    const response = await this.fetchWithTimeout(
      `${baseUrl}/items/${encodeURIComponent(col)}`,
      {
        method: 'POST',
        headers: this.headers,
        cache: 'no-store',
        body: JSON.stringify(data),
      },
      col
    );

    if (!response.ok) {
      const details = await this.parseErrorBody(response);
      logger.error(`Error HTTP ${response.status} al crear item en Directus: ${col}`, {
        status: response.status,
        collection: col,
      });
      throw new DirectusError(
        `Error al crear registro en Directus (${col}): HTTP ${response.status}`,
        response.status,
        col,
        details
      );
    }

    const json: DirectusResponse<T> = await response.json();
    return json.data;
  }

  async updateItem<T>(
    collection: string,
    id: string | number,
    data: Partial<T>
  ): Promise<T> {
    const col = directusCollection(collection);
    const baseUrl = this.ensureConfigured(col);

    const response = await this.fetchWithTimeout(
      `${baseUrl}/items/${encodeURIComponent(col)}/${encodeURIComponent(String(id))}`,
      {
        method: 'PATCH',
        headers: this.headers,
        cache: 'no-store',
        body: JSON.stringify(data),
      },
      col
    );

    if (!response.ok) {
      const details = await this.parseErrorBody(response);
      logger.error(`Error HTTP ${response.status} al actualizar item Directus: ${col}/${id}`, {
        status: response.status,
        collection: col,
      });
      throw new DirectusError(
        `Error al actualizar registro en Directus (${col}/${id}): HTTP ${response.status}`,
        response.status,
        col,
        details
      );
    }

    const json: DirectusResponse<T> = await response.json();
    return json.data;
  }

  async upsertItem<T>(
    collection: string,
    id: string | number,
    data: Partial<T>
  ): Promise<T> {
    const existing = await this.getItemById<T>(collection, id);
    if (existing) {
      return this.updateItem<T>(collection, id, data);
    }
    return this.createItem<T>(collection, { id, ...data } as Partial<T>);
  }

  async deleteItem(collection: string, id: string | number): Promise<void> {
    const existing = await this.getItemById(collection, id);
    if (!existing) {
      return;
    }

    const col = directusCollection(collection);
    const baseUrl = this.ensureConfigured(col);

    const response = await this.fetchWithTimeout(
      `${baseUrl}/items/${encodeURIComponent(col)}/${encodeURIComponent(String(id))}`,
      {
        method: 'DELETE',
        headers: this.headers,
        cache: 'no-store',
      },
      col
    );

    if (response.status === 404) {
      return;
    }

    if (!response.ok) {
      const details = await this.parseErrorBody(response);
      logger.error(`Error HTTP ${response.status} al eliminar item Directus: ${col}/${id}`, {
        status: response.status,
        collection: col,
      });
      throw new DirectusError(
        `Error al eliminar registro en Directus (${col}/${id}): HTTP ${response.status}`,
        response.status,
        col,
        details
      );
    }
  }
}

export const directus = new DirectusClient();
