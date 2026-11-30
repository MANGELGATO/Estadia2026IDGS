import crypto from 'node:crypto';
import { getMexicoTodayYmd } from './dateMexico';

/**
 * Genera folios institucionales criptográficamente únicos con fecha en `America/Mexico_City`:
 * `<PREFIX>-YYYYMMDD-<8 caracteres hex aleatorios>` (4 bytes = 4.29 × 10^9 combinaciones/día).
 * Usa la fecha local de Guadalajara/CDMX para que después de las 18:00 no salte al día siguiente por UTC.
 */
export function generateFolio(
  prefix: 'RES' | 'ESP' | 'INC' | 'CUR',
  baseDate: Date = new Date()
): string {
  const datePart = getMexicoTodayYmd(baseDate).replace(/-/g, '');
  const randomPart = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `${prefix}-${datePart}-${randomPart}`;
}

/**
 * Genera llaves primarias únicas (`max_length: 64`) compatibles con Directus.
 */
export function generateEntityId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}
