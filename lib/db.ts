import { directus, DirectusError } from './directus';
import { generateEntityId } from './folio';
import { getMexicoTodayYmd, isMexicoDateTimePast, mexicoLocalToUtcIso } from './dateMexico';
import { LAB_CLOSING_MINUTES, LAB_CLOSING_TIME } from './reservation';
import { extractMediaFileId, deleteDirectusMediaFile } from './directusMedia';
import {
  normalizeReservacionTipo,
  reservationRequiresEquipment,
  validateReservacionTransition,
  type ReservacionTipo,
} from './reservationState';
import type { DeviceItem, AppItem } from './mockData';

export type { DeviceItem };

/**
 * Error de conflicto de estado de negocio (HTTP 409 Conflict).
 * Se lanza cuando se intenta reservar, entregar o liberar un equipo cuya transición
 * de estado no es válida (ej. ya prestado, en mantenimiento o con préstamo activo).
 */
export class EquipoStateConflictError extends Error {
  public readonly statusCode = 409;
  public readonly code = 'EQUIPO_STATE_CONFLICT';

  constructor(message: string) {
    super(message);
    this.name = 'EquipoStateConflictError';
  }
}

/**
 * Error de recurso no encontrado en la capa de negocio (HTTP 404 Not Found).
 */
export class EntityNotFoundError extends Error {
  public readonly statusCode = 404;
  public readonly code = 'ENTITY_NOT_FOUND';

  constructor(message: string) {
    super(message);
    this.name = 'EntityNotFoundError';
  }
}

/**
 * Capa de persistencia 100% respaldada por la API oficial de Directus (admin.plai.mx).
 * - Sin conexiones directas a PostgreSQL/Neon.
 * - Sin respaldo silencioso en memoria: cualquier fallo de Directus se propaga con error real.
 * - Colecciones prefijadas (`DIRECTUS_COLLECTION_PREFIX`, default `lab_recursos_`) para no
 *   colisionar con otras aplicaciones en la misma instancia de Directus.
 */

export async function checkDatabaseConnection(): Promise<boolean> {
  return directus.ping();
}

const CATEGORY_MAP: Record<string, DeviceItem['category']> = {
  'realidad-virtual': 'Realidad Virtual',
  robotica: 'Robótica',
  'fabricacion-digital': 'Fabricación digital',
  drones: 'Drones',
  'computo-multimedia': 'Cómputo',
};

const CATEGORY_TO_ID_MAP: Record<string, string> = {
  'Realidad Virtual': 'realidad-virtual',
  Robótica: 'robotica',
  'Fabricación digital': 'fabricacion-digital',
  'Fabricación Digital': 'fabricacion-digital',
  Drones: 'drones',
  Cómputo: 'computo-multimedia',
};

function parseStringArray(val: unknown, fallback: string[]): string[] {
  if (Array.isArray(val)) return val.map(String);
  if (typeof val === 'string' && val.trim().length > 0) {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      return [val];
    }
  }
  return fallback;
}

function formatTimestamp(val: string | Date | null | undefined): string {
  if (!val) return '';
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

/**
 * Normaliza fechas provenientes de inputs locales de México (`YYYY-MM-DDTHH:mm` o `YYYY-MM-DD HH:mm:ss`)
 * o timestamps ISO-8601 a UTC (`...Z`) para campos `timestamp` reales en Directus/PostgreSQL.
 * Nunca depende de la zona horaria del contenedor.
 */
function toIsoTimestamp(val: string | Date | null | undefined): string {
  if (!val) return new Date().toISOString();
  return mexicoLocalToUtcIso(val);
}

const VALID_EQUIPO_TRANSITIONS: Record<DeviceItem['status'], DeviceItem['status'][]> = {
  Disponible: ['Reservado', 'En uso', 'En mantenimiento', 'Fuera de servicio', 'No disponible'],
  Reservado: ['Reservado', 'En uso', 'Disponible', 'En mantenimiento'],
  'En uso': ['Disponible', 'Reservado', 'En mantenimiento'],
  'En mantenimiento': ['Disponible', 'Reservado', 'Fuera de servicio', 'No disponible'],
  'Fuera de servicio': ['En mantenimiento', 'Disponible', 'No disponible'],
  'No disponible': ['Disponible', 'En mantenimiento', 'Fuera de servicio'],
};

function hhmmToMinutes(val?: string | null): number {
  const [h, m] = String(val || '00:00')
    .slice(0, 5)
    .split(':')
    .map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/**
 * Determina si dos intervalos `[startA, endA)` y `[startB, endB)` en el mismo día se traslapan.
 */
export function timeRangesOverlap(
  startA: string,
  endA: string,
  startB: string,
  endB: string
): boolean {
  return hhmmToMinutes(startA) < hhmmToMinutes(endB) && hhmmToMinutes(startB) < hhmmToMinutes(endA);
}

function extractSpaceKey(r: {
  codigo_plai_asignado?: string | null;
  actividad?: string | null;
}): string {
  const code = (r.codigo_plai_asignado || '').trim().toUpperCase();
  if (code) return code;
  const match = /\[ESPACIO:\s*([^\]]+)\]/i.exec(r.actividad || '');
  return match ? match[1].trim().toUpperCase() : '';
}

/**
 * Busca si un equipo ya tiene otra reservación en la misma fecha cuyo horario se traslape.
 * - Las reservaciones `Aprobada` y `En uso` bloquean ese bloque horario para cualquier usuario.
 * - Las solicitudes `Pendiente` NO bloquean a otros usuarios (salvo si `includePending: true` o
 *   si pertenecen al mismo `sameUserEmail` para evitar envíos duplicados del mismo solicitante).
 */
export async function findOverlappingEquipmentReservationInDB(params: {
  equipoId: string;
  fechaUso: string;
  horaInicio: string;
  horaFin: string;
  includePending?: boolean;
  sameUserEmail?: string;
  excludeReservaId?: string;
}): Promise<ReservacionRow | null> {
  const targetDate = String(params.fechaUso || '').split('T')[0];
  if (!targetDate) return null;

  const rows = await directus.getItems<ReservacionRow>('reservaciones', {
    'filter[equipo_id][_eq]': params.equipoId,
    'filter[fecha_uso][_eq]': targetDate,
  });

  const normalizedRequester = params.sameUserEmail?.trim().toLowerCase();

  for (const r of rows) {
    if (params.excludeReservaId && r.id === params.excludeReservaId) continue;
    const isConfirmed = r.estado === 'Aprobada' || r.estado === 'En uso';
    const isBlockingPending =
      r.estado === 'Pendiente' &&
      (Boolean(params.includePending) ||
        (Boolean(normalizedRequester) &&
          String(r.usuario_email || '').trim().toLowerCase() === normalizedRequester));

    if (!isConfirmed && !isBlockingPending) continue;

    const rowDate = String(r.fecha_uso || '').split('T')[0];
    if (rowDate !== targetDate) continue;
    if ((r.estado === 'Aprobada' || r.estado === 'Pendiente') && isReservacionExpired(rowDate, r.hora_fin)) {
      continue;
    }
    if (timeRangesOverlap(params.horaInicio, params.horaFin, r.hora_inicio, r.hora_fin)) {
      return r;
    }
  }
  return null;
}

/**
 * Busca si un espacio físico (`tipo === 'espacio'`) ya tiene otra solicitud `Aprobada` o `En uso`
 * en la misma fecha con horario traslapado, O si existe un curso/visita institucional (`tipo === 'curso'`)
 * aprobado o en uso que ocupe ese mismo espacio o todo el laboratorio en ese horario.
 */
export async function findOverlappingSpaceReservationInDB(params: {
  spaceKey: string;
  fechaUso: string;
  horaInicio: string;
  horaFin: string;
  excludeReservaId?: string;
}): Promise<ReservacionRow | null> {
  const cleanSpaceKey = params.spaceKey.trim().toUpperCase();
  const targetDate = String(params.fechaUso || '').split('T')[0];
  if (!cleanSpaceKey || !targetDate) return null;

  const rows = await directus.getItems<ReservacionRow>('reservaciones', {
    'filter[fecha_uso][_eq]': targetDate,
  });

  for (const r of rows) {
    if (params.excludeReservaId && r.id === params.excludeReservaId) continue;
    const rowTipo = normalizeReservacionTipo(r.tipo);
    if (rowTipo !== 'espacio' && rowTipo !== 'curso') continue;
    if (r.estado !== 'Aprobada' && r.estado !== 'En uso') continue;
    const rowDate = String(r.fecha_uso || '').split('T')[0];
    if (rowDate !== targetDate) continue;
    if (r.estado === 'Aprobada' && isReservacionExpired(rowDate, r.hora_fin)) continue;

    const rowSpaceKey = extractSpaceKey(r);
    if (rowTipo === 'espacio' && rowSpaceKey !== cleanSpaceKey) continue;
    // Si el curso especifica un espacio concreto (ESPACIO-...), solo bloquea ese mismo espacio;
    // si es una visita general sin espacio concreto, bloquea cualquier espacio.
    if (rowTipo === 'curso' && rowSpaceKey && rowSpaceKey !== cleanSpaceKey) continue;

    if (timeRangesOverlap(params.horaInicio, params.horaFin, r.hora_inicio, r.hora_fin)) {
      return r;
    }
  }
  return null;
}

/**
 * Busca si un curso o visita institucional (`tipo === 'curso'`) se traslapa con cualquier otro
 * curso/visita o solicitud de espacio físico `Aprobada` o `En uso` en la misma fecha y horario.
 * Si se indica `spaceKey` (espacio específico), solo entra en conflicto con ese mismo espacio
 * o con cursos generales sin espacio acotado.
 */
export async function findOverlappingCourseReservationInDB(params: {
  fechaUso: string;
  horaInicio: string;
  horaFin: string;
  spaceKey?: string;
  excludeReservaId?: string;
}): Promise<ReservacionRow | null> {
  const targetDate = String(params.fechaUso || '').split('T')[0];
  if (!targetDate) return null;
  const cleanSpaceKey = (params.spaceKey || '').trim().toUpperCase();

  const rows = await directus.getItems<ReservacionRow>('reservaciones', {
    'filter[fecha_uso][_eq]': targetDate,
  });

  for (const r of rows) {
    if (params.excludeReservaId && r.id === params.excludeReservaId) continue;
    const rowTipo = normalizeReservacionTipo(r.tipo);
    if (rowTipo !== 'espacio' && rowTipo !== 'curso') continue;
    if (r.estado !== 'Aprobada' && r.estado !== 'En uso') continue;
    const rowDate = String(r.fecha_uso || '').split('T')[0];
    if (rowDate !== targetDate) continue;
    if (r.estado === 'Aprobada' && isReservacionExpired(rowDate, r.hora_fin)) continue;

    if (cleanSpaceKey) {
      const rowSpaceKey = extractSpaceKey(r);
      // Si ambos especifican espacios diferentes, no hay conflicto
      if (rowSpaceKey && rowSpaceKey !== cleanSpaceKey) continue;
    }

    if (timeRangesOverlap(params.horaInicio, params.horaFin, r.hora_inicio, r.hora_fin)) {
      return r;
    }
  }
  return null;
}

/**
 * Comprueba si un equipo tiene un préstamo actualmente `Activo` en la bitácora cuyo rango
 * `[fecha_entrega, fecha_devolucion_estimada]` se traslapa con el horario solicitado.
 * - Si el préstamo activo YA VENCIÓ (`fecha_devolucion_estimada <= ahora`) y el equipo aún no ha sido
 *   devuelto, se trata como préstamo abierto indefinidamente hasta su devolución física.
 * - Si el préstamo activo está vigente y termina antes de una reservación futura, permite aprobarla.
 */
export async function findOverlappingActiveBitacoraLoanInDB(params: {
  equipoId: string;
  fechaUso: string;
  horaInicio: string;
  horaFin: string;
}): Promise<BitacoraRow | null> {
  const activeLoans = await directus.getItems<BitacoraRow>('bitacora_uso', {
    'filter[equipo_id][_eq]': params.equipoId,
    'filter[estado_prestamo][_eq]': 'Activo',
  });
  if (activeLoans.length === 0) return null;

  const targetDate = String(params.fechaUso || '').split('T')[0];
  const targetStartMs = new Date(
    mexicoLocalToUtcIso(targetDate, String(params.horaInicio || '08:00').slice(0, 5))
  ).getTime();
  const targetEndMs = new Date(
    mexicoLocalToUtcIso(targetDate, String(params.horaFin || '20:00').slice(0, 5))
  ).getTime();
  const nowMs = Date.now();

  for (const loan of activeLoans) {
    if (!loan.fecha_entrega || !loan.fecha_devolucion_estimada) {
      // Sin ventana temporal registrada, proteger conservadoramente
      return loan;
    }
    const loanStartMs = new Date(toIsoTimestamp(loan.fecha_entrega)).getTime();
    const loanEndMs = new Date(toIsoTimestamp(loan.fecha_devolucion_estimada)).getTime();
    if (
      Number.isNaN(loanStartMs) ||
      Number.isNaN(loanEndMs) ||
      Number.isNaN(targetStartMs) ||
      Number.isNaN(targetEndMs)
    ) {
      return loan;
    }
    // Si el préstamo activo ya excedió su hora estimada de devolución sin cerrarse,
    // el equipo sigue físicamente fuera con retorno incierto -> bloquear nuevas aprobaciones.
    if (loanEndMs <= nowMs) {
      return loan;
    }
    if (loanStartMs < targetEndMs && targetStartMs < loanEndMs) {
      return loan;
    }
  }

  return null;
}

/**
 * Comprueba si un equipo tiene un préstamo actualmente `Activo` en la bitácora de uso.
 */
export async function hasActiveBitacoraLoanInDB(equipoId: string): Promise<boolean> {
  const activeLoans = await directus.getItems<BitacoraRow>('bitacora_uso', {
    'filter[equipo_id][_eq]': equipoId,
    'filter[estado_prestamo][_eq]': 'Activo',
    limit: 1,
  });
  return activeLoans.length > 0;
}

/**
 * Comprueba si un equipo tiene alguna reservación vigente (`En uso` o `Aprobada` cuyo horario aún no vence).
 * Ignora reservaciones `Aprobada` ya vencidas para no bloquear edición ni mantenimiento mientras
 * nadie haya abierto el módulo de Reservaciones.
 */
export async function hasActiveReservacionForEquipoInDB(equipoId: string): Promise<boolean> {
  const reservas = await directus.getItems<ReservacionRow>('reservaciones', {
    'filter[equipo_id][_eq]': equipoId,
  });
  const now = new Date();
  return reservas.some((r) => {
    if (r.estado === 'En uso') return true;
    if (r.estado === 'Aprobada') {
      if (!r.fecha_uso || !/^\d{4}-\d{2}-\d{2}/.test(String(r.fecha_uso))) {
        return true;
      }
      return !isReservacionExpired(r.fecha_uso, r.hora_fin, now);
    }
    return false;
  });
}

/**
 * Comprueba si un equipo tiene incidencias de mantenimiento aún abiertas (`estado !== 'Resuelta'`).
 */
export async function hasOpenIncidenciasForEquipoInDB(
  equipoId: string,
  excludeIncidenciaId?: string
): Promise<boolean> {
  const incidencias = await directus.getItems<IncidenciaRow>('incidencias', {
    'filter[equipo_id][_eq]': equipoId,
  });
  return incidencias.some(
    (inc) => inc.estado !== 'Resuelta' && (!excludeIncidenciaId || inc.id !== excludeIncidenciaId)
  );
}

/**
 * Determina el estado destino al liberar un equipo:
 * 1. Si existen incidencias abiertas (o se reportó una nueva en la devolución) -> "En mantenimiento".
 * 2. Si aún tiene otra reservación "Aprobada" vigente (no vencida) -> "Reservado".
 * 3. En caso contrario -> "Disponible".
 */
async function resolveReleaseTargetStatus(
  equipoId: string,
  forceMaintenance = false,
  excludeReservaId?: string
): Promise<DeviceItem['status']> {
  if (forceMaintenance || (await hasOpenIncidenciasForEquipoInDB(equipoId))) {
    return 'En mantenimiento';
  }
  const activeReservas = await directus.getItems<ReservacionRow>('reservaciones', {
    'filter[equipo_id][_eq]': equipoId,
    'filter[estado][_eq]': 'Aprobada',
  });
  const now = new Date();
  const hasOtherValidApproval = activeReservas.some(
    (r) =>
      (!excludeReservaId || r.id !== excludeReservaId) &&
      !isReservacionExpired(r.fecha_uso, r.hora_fin, now)
  );
  if (hasOtherValidApproval) {
    return 'Reservado';
  }
  return 'Disponible';
}

/**
 * Punto único y centralizado para transicionar el estado operativo de un equipo en Directus.
 * Lee el estado actual en servidor y solo permite transiciones válidas:
 * - Disponible -> Reservado (al aprobar)
 * - Reservado / Disponible -> En uso (al entregar)
 * - En uso -> Disponible / En mantenimiento (al devolver)
 * - Reservado -> Disponible (al cancelar/rechazar una reservación previamente aprobada)
 * Lanza `EquipoStateConflictError` (HTTP 409) si el estado actual no permite la transición.
 *
 * Nota sobre concurrencia: Directus REST API no expone transacciones SQL multi-petición ni
 * bloqueos pesimistas (`SELECT ... FOR UPDATE`), por lo que la verificación lectura-escritura
 * es optimista. A escala operativa de un laboratorio (pocos administradores simultáneos) es
 * aceptable; si llegaran dos aprobaciones exactamente al mismo milisegundo sobre el mismo equipo,
 * la segunda sobrescribiría el estado y se reflejaría en la bitácora/reservaciones.
 */
export async function transitionEquipoStatusInDB(
  equipoId: string,
  targetStatus: DeviceItem['status'],
  options?: {
    allowFrom?: DeviceItem['status'][];
    contextLabel?: string;
  }
): Promise<EquipoRow> {
  const current = await directus.getItemById<EquipoRow>('equipos', equipoId);
  if (!current) {
    throw new EquipoStateConflictError('El equipo seleccionado no existe en el inventario.');
  }

  const isAllowed = options?.allowFrom
    ? options.allowFrom.includes(current.estado)
    : VALID_EQUIPO_TRANSITIONS[current.estado]?.includes(targetStatus);

  if (!isAllowed) {
    const context = options?.contextLabel ? ` (${options.contextLabel})` : '';
    throw new EquipoStateConflictError(
      `El equipo ${current.codigo_plai} no puede pasar a "${targetStatus}"${context} porque su estado actual es "${current.estado}".`
    );
  }

  const updated = await directus.updateItem<EquipoRow>('equipos', equipoId, {
    estado: targetStatus,
  });
  return updated ?? { ...current, estado: targetStatus };
}

/**
 * Elimina un archivo en Directus Files si ya no está referenciado por ningún equipo ni aplicación.
 * Evita acumular imágenes huérfanas en el Directus compartido (`admin.plai.mx`).
 */
export async function cleanupOrphanMediaIfUnused(imageUrl?: string | null): Promise<void> {
  const fileId = extractMediaFileId(imageUrl);
  if (!fileId || !imageUrl) return;

  try {
    const [equiposUsing, appsUsing] = await Promise.all([
      directus.getItems<EquipoRow>('equipos', {
        'filter[imagen_url][_eq]': imageUrl,
        limit: 1,
      }),
      directus.getItems<AplicacionRow>('aplicaciones', {
        'filter[imagen_url][_eq]': imageUrl,
        limit: 1,
      }),
    ]);

    if (equiposUsing.length === 0 && appsUsing.length === 0) {
      await deleteDirectusMediaFile(fileId);
    }
  } catch {
    // Best-effort: nunca debe romper la operación principal de inventario/aplicaciones
  }
}

// ====================================================================
// 1. EQUIPOS (colección: <prefix>equipos)
// ====================================================================
interface EquipoRow {
  id: string;
  categoria_id: string;
  tipo_equipo?: string | null;
  nombre: string;
  marca: string;
  modelo: string;
  almacenamiento?: string | null;
  numero_serie: string;
  codigo_plai: string;
  estado: DeviceItem['status'];
  ubicacion: string;
  especificaciones?: string[] | string | null;
  accesorios?: string[] | string | null;
  imagen_emoji?: string | null;
  imagen_url?: string | null;
  responsable?: string | null;
  observaciones?: string | null;
  date_created?: string | null;
}

export function mapRowToDeviceItem(row: EquipoRow): DeviceItem {
  const category = CATEGORY_MAP[row.categoria_id] || 'Realidad Virtual';
  const specs = parseStringArray(row.especificaciones, ['Especificaciones estándar PLAi']);
  const accessories = parseStringArray(row.accesorios, ['Equipo estándar']);

  let dateAdded = new Date().toISOString().split('T')[0];
  if (row.date_created) {
    dateAdded = String(row.date_created).split('T')[0];
  }

  return {
    id: row.id,
    name: row.nombre,
    category,
    deviceType: row.tipo_equipo || undefined,
    brand: row.marca,
    model: row.modelo,
    storage: row.almacenamiento || 'N/A',
    serialNumber: row.numero_serie,
    inventoryNumber: row.codigo_plai,
    status: row.estado,
    location: row.ubicacion,
    specs,
    accessories,
    imageEmoji: row.imagen_emoji || '📦',
    imageUrl: row.imagen_url || undefined,
    responsible: row.responsable || 'Laboratorio de Innovación PLAi',
    observations: row.observaciones || undefined,
    dateAdded,
  };
}

/**
 * Lectura estrictamente de solo lectura del inventario de equipos en Directus.
 * - Nunca dispara escrituras secundarias desde el GET público.
 * - Si un equipo aparece "Reservado" pero TODAS sus reservaciones "Aprobada" ya vencieron
 *   en `America/Mexico_City`, proyecta su estado en memoria como "Disponible" para no mostrar
 *   falsos ocupados en el catálogo aunque nadie haya abierto el panel de Reservaciones.
 */
export async function getEquiposFromDB(): Promise<DeviceItem[]> {
  const rows = await directus.getItems<EquipoRow>('equipos', { sort: 'nombre' });
  const reservedRows = rows.filter((r) => r.estado === 'Reservado');

  if (reservedRows.length > 0) {
    try {
      const approved = await directus.getItems<ReservacionRow>('reservaciones', {
        'filter[estado][_eq]': 'Aprobada',
      });
      if (approved.length > 0) {
        const byEquipo = new Map<string, ReservacionRow[]>();
        for (const res of approved) {
          if (!res.equipo_id) continue;
          const list = byEquipo.get(res.equipo_id) ?? [];
          list.push(res);
          byEquipo.set(res.equipo_id, list);
        }
        const now = new Date();
        for (const eq of reservedRows) {
          const eqApprovals = byEquipo.get(eq.id);
          if (
            eqApprovals &&
            eqApprovals.length > 0 &&
            eqApprovals.every((r) => isReservacionExpired(r.fecha_uso, r.hora_fin, now))
          ) {
            eq.estado = 'Disponible';
          }
        }
      }
    } catch {
      // Solo lectura: no interrumpir catálogo si reservaciones no responde en un mock parcial
    }
  }

  return rows.map(mapRowToDeviceItem);
}

function isDirectusUniqueConstraintError(error: unknown): boolean {
  if (!(error instanceof DirectusError)) return false;
  const serialized = JSON.stringify(error.details ?? '').toLowerCase();
  return (
    serialized.includes('record_not_unique') ||
    serialized.includes('has to be unique') ||
    serialized.includes('duplicate key') ||
    serialized.includes('unique constraint')
  );
}

const MANUAL_INVENTORY_STATUSES = new Set<DeviceItem['status']>([
  'Disponible',
  'En mantenimiento',
  'Fuera de servicio',
  'No disponible',
]);

export async function insertEquipoInDB(item: DeviceItem): Promise<DeviceItem> {
  const categoriaId = CATEGORY_TO_ID_MAP[item.category] || 'realidad-virtual';
  const previous = await directus.getItemById<EquipoRow>('equipos', item.id);
  const nextImageUrl = item.imageUrl || null;

  let resolvedStatus: DeviceItem['status'] = item.status;

  if (!previous) {
    // Al dar de alta un equipo nuevo, los estados operativos 'En uso' y 'Reservado'
    // solo pueden asignarse mediante Reservaciones/Bitácora.
    if (!MANUAL_INVENTORY_STATUSES.has(item.status)) {
      throw new EquipoStateConflictError(
        `No se puede registrar un equipo nuevo directamente en estado "${item.status}". Usa "Disponible", "En mantenimiento", "Fuera de servicio" o "No disponible".`
      );
    }
  } else if (item.status !== previous.estado) {
    // Edición de equipo existente con cambio de estado: validar contra la máquina de estados
    // sin ejecutar un PATCH previo separado (upsertItem persiste el estado en una sola petición).
    const hasLoanNow = await hasActiveBitacoraLoanInDB(item.id);
    const hasActiveReservaNow = await hasActiveReservacionForEquipoInDB(item.id);
    // Si el equipo estaba "Reservado" pero ya no tiene ninguna reservación vigente ni préstamo activo
    // (p. ej. porque su aprobación venció y nadie abrió Reservaciones), permitir editar su estado manual.
    const isStaleReserved =
      previous.estado === 'Reservado' && !hasLoanNow && !hasActiveReservaNow;

    if (previous.estado === 'En uso' || (previous.estado === 'Reservado' && !isStaleReserved)) {
      throw new EquipoStateConflictError(
        `El equipo ${previous.codigo_plai} se encuentra actualmente "${previous.estado}" y su estado solo puede cambiarse desde Reservaciones o Bitácora. Recarga la página para ver el estado actualizado antes de editar.`
      );
    }

    if (!MANUAL_INVENTORY_STATUSES.has(item.status)) {
      throw new EquipoStateConflictError(
        `No se puede cambiar manualmente el estado del equipo ${previous.codigo_plai} a "${item.status}". Ese estado se gestiona desde Reservaciones y Bitácora.`
      );
    }

    if (hasLoanNow || hasActiveReservaNow) {
      throw new EquipoStateConflictError(
        `El equipo ${previous.codigo_plai} tiene una reservación aprobada o un préstamo activo y su estado no puede editarse manualmente. Recarga la página para ver el estado actualizado antes de editar.`
      );
    }

    if (item.status === 'Disponible' && (await hasOpenIncidenciasForEquipoInDB(item.id))) {
      throw new EquipoStateConflictError(
        `El equipo ${previous.codigo_plai} tiene incidencias de mantenimiento abiertas; resuélvelas en Mantenimiento antes de marcarlo como "Disponible". Recarga la página para ver el estado actualizado antes de editar.`
      );
    }

    if (!VALID_EQUIPO_TRANSITIONS[previous.estado]?.includes(item.status)) {
      throw new EquipoStateConflictError(
        `El equipo ${previous.codigo_plai} no puede pasar a "${item.status}" (edición de inventario) porque su estado actual es "${previous.estado}". Recarga la página para ver el estado actualizado antes de editar.`
      );
    }

    resolvedStatus = item.status;
  } else {
    resolvedStatus = previous.estado;
  }

  // Validar unicidad de código PLAi antes de escribir para responder 409 claro en vez de 500 genérico
  const existingByCode = await getEquipoByCodigoPLAi(item.inventoryNumber);
  if (existingByCode && existingByCode.id !== item.id) {
    throw new EquipoStateConflictError(
      `Ya existe un equipo registrado con el código PLAi "${item.inventoryNumber}" (${existingByCode.name}).`
    );
  }

  try {
    await directus.upsertItem<EquipoRow>('equipos', item.id, {
      id: item.id,
      categoria_id: categoriaId,
      ...(item.deviceType ? { tipo_equipo: item.deviceType } : {}),
      nombre: item.name,
      marca: item.brand,
      modelo: item.model,
      almacenamiento: item.storage || 'N/A',
      numero_serie: item.serialNumber,
      codigo_plai: item.inventoryNumber,
      estado: resolvedStatus,
      ubicacion: item.location,
      especificaciones: item.specs,
      accesorios: item.accessories,
      imagen_emoji: item.imageEmoji || '📦',
      imagen_url: nextImageUrl,
      responsable: item.responsible || 'Laboratorio de Innovación PLAi',
      observaciones: item.observations || null,
    });
  } catch (error) {
    if (isDirectusUniqueConstraintError(error)) {
      throw new EquipoStateConflictError(
        `Ya existe un equipo registrado con el código PLAi "${item.inventoryNumber}".`
      );
    }
    throw error;
  }

  if (previous?.imagen_url && previous.imagen_url !== nextImageUrl) {
    await cleanupOrphanMediaIfUnused(previous.imagen_url);
  }

  return { ...item, status: resolvedStatus };
}

export async function deleteEquipoInDB(id: string): Promise<boolean> {
  const existing = await directus.getItemById<EquipoRow>('equipos', id);
  if (!existing) {
    return false;
  }

  const hasLoan = await hasActiveBitacoraLoanInDB(id);
  const hasActiveReserva = await hasActiveReservacionForEquipoInDB(id);
  const isStaleReserved = existing.estado === 'Reservado' && !hasLoan && !hasActiveReserva;

  if (
    existing.estado === 'En uso' ||
    (existing.estado === 'Reservado' && !isStaleReserved) ||
    hasLoan ||
    hasActiveReserva
  ) {
    throw new EquipoStateConflictError(
      `No se puede eliminar el equipo ${existing.codigo_plai} porque se encuentra "${existing.estado}" o tiene un préstamo/reservación vigente.`
    );
  }

  await directus.deleteItem('equipos', id);
  if (existing.imagen_url) {
    await cleanupOrphanMediaIfUnused(existing.imagen_url);
  }
  return true;
}

export async function getEquipoByCodigoPLAi(codigo: string): Promise<DeviceItem | null> {
  const trimmed = codigo.trim();
  if (!trimmed) return null;

  // 1. Búsqueda exacta por `_eq` (índice único, evita truncamiento con prefijos compartidos como -1 vs -10..-19)
  const exactRows = await directus.getItems<EquipoRow>('equipos', {
    'filter[codigo_plai][_eq]': trimmed,
    limit: 1,
  });
  const directMatch = exactRows.find(
    (r) => r.codigo_plai.trim().toLowerCase() === trimmed.toLowerCase()
  );
  if (directMatch) {
    return mapRowToDeviceItem(directMatch);
  }

  // 2. Reintento en mayúsculas (formato estándar institucional PLAI-...)
  const upper = trimmed.toUpperCase();
  if (upper !== trimmed) {
    const upperRows = await directus.getItems<EquipoRow>('equipos', {
      'filter[codigo_plai][_eq]': upper,
      limit: 1,
    });
    const upperMatch = upperRows.find(
      (r) => r.codigo_plai.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (upperMatch) {
      return mapRowToDeviceItem(upperMatch);
    }
  }

  // 3. Respaldo insensible a mayúsculas sin límite artificial de 5 resultados
  const rows = await directus.getItems<EquipoRow>('equipos', {
    'filter[codigo_plai][_icontains]': trimmed,
  });
  const exact = rows.find(
    (r) => r.codigo_plai.trim().toLowerCase() === trimmed.toLowerCase()
  );
  return exact ? mapRowToDeviceItem(exact) : null;
}

// ====================================================================
// 2. APLICACIONES (colección: <prefix>aplicaciones)
// ====================================================================
interface AplicacionRow {
  id: string;
  nombre: string;
  desarrollador: string;
  version: string;
  categoria: string;
  plataforma: AppItem['platform'];
  clasificacion_edad?: string | null;
  descripcion?: string | null;
  imagen_url?: string | null;
  equipos_instalados?: number | null;
  estado?: 'Activa' | 'Inactiva' | null;
}

export async function getAplicacionesFromDB(): Promise<AppItem[]> {
  const rows = await directus.getItems<AplicacionRow>('aplicaciones', { sort: 'nombre' });
  return rows.map((r) => ({
    id: r.id,
    name: r.nombre,
    developer: r.desarrollador,
    version: r.version || '1.0',
    category: r.categoria,
    platform: r.plataforma || 'Meta Quest',
    ageRating: r.clasificacion_edad || 'Todas las edades',
    description: r.descripcion || '',
    imageUrl: r.imagen_url || undefined,
    devicesInstalled: Number(r.equipos_instalados ?? 1),
    status: r.estado || 'Activa',
  }));
}

export async function insertAplicacionInDB(app: AppItem): Promise<boolean> {
  const estadoVal: 'Activa' | 'Inactiva' =
    app.status === 'Inactiva' ? 'Inactiva' : 'Activa';
  const previous = await directus.getItemById<AplicacionRow>('aplicaciones', app.id);
  const nextImageUrl = app.imageUrl || null;

  await directus.upsertItem<AplicacionRow>('aplicaciones', app.id, {
    id: app.id,
    nombre: app.name,
    desarrollador: app.developer,
    version: app.version || '1.0',
    categoria: app.category,
    plataforma: app.platform || 'Meta Quest',
    clasificacion_edad: app.ageRating || 'Todas las edades',
    descripcion: app.description || '',
    imagen_url: nextImageUrl,
    equipos_instalados: Number(app.devicesInstalled ?? 1),
    estado: estadoVal,
  });

  if (previous?.imagen_url && previous.imagen_url !== nextImageUrl) {
    await cleanupOrphanMediaIfUnused(previous.imagen_url);
  }

  return true;
}

export async function deleteAplicacionInDB(id: string): Promise<boolean> {
  const existing = await directus.getItemById<AplicacionRow>('aplicaciones', id);
  await directus.deleteItem('aplicaciones', id);
  if (existing?.imagen_url) {
    await cleanupOrphanMediaIfUnused(existing.imagen_url);
  }
  return true;
}

// ====================================================================
// 3. BITÁCORA DE USO (colección: <prefix>bitacora_uso)
// ====================================================================
export interface BitacoraItem {
  id: string;
  reservacionId?: string;
  equipoId: string;
  codigoPlai: string;
  equipoNombre: string;
  usuarioNombre: string;
  usuarioEmail: string;
  usuarioDependencia?: string;
  fechaEntrega: string;
  fechaDevolucionEstimada: string;
  fechaDevolucionReal?: string;
  estadoPrestamo: 'Activo' | 'Devuelto' | 'Con Incidencia';
  condicionEntrega: 'Excelente' | 'Bueno' | 'Regular';
  condicionDevolucion?: 'Excelente' | 'Bueno' | 'Observación' | 'En revisión' | 'Dañado';
  accesoriosEntregados: string;
  accesoriosDevueltos?: string;
  observacionesEntrega?: string;
  observacionesDevolucion?: string;
  incidenciaGenerada?: boolean;
  adminEntrega: string;
  adminRecibe?: string;
  createdAt?: string;
}

interface BitacoraRow {
  id: string;
  reservacion_id?: string | null;
  equipo_id: string;
  codigo_plai: string;
  equipo_nombre: string;
  usuario_nombre: string;
  usuario_email: string;
  usuario_dependencia?: string | null;
  fecha_entrega: string;
  fecha_devolucion_estimada: string;
  fecha_devolucion_real?: string | null;
  estado_prestamo: BitacoraItem['estadoPrestamo'];
  condicion_entrega: BitacoraItem['condicionEntrega'];
  condicion_devolucion?: BitacoraItem['condicionDevolucion'] | null;
  accesorios_entregados: string;
  accesorios_devueltos?: string | null;
  observaciones_entrega?: string | null;
  observaciones_devolucion?: string | null;
  incidencia_generada?: boolean | null;
  admin_entrega: string;
  admin_recibe?: string | null;
  date_created?: string | null;
}

function mapBitacoraRow(r: BitacoraRow): BitacoraItem {
  return {
    id: r.id,
    reservacionId: r.reservacion_id || undefined,
    equipoId: r.equipo_id,
    codigoPlai: r.codigo_plai,
    equipoNombre: r.equipo_nombre,
    usuarioNombre: r.usuario_nombre,
    usuarioEmail: r.usuario_email,
    usuarioDependencia: r.usuario_dependencia || undefined,
    fechaEntrega: formatTimestamp(r.fecha_entrega),
    fechaDevolucionEstimada: formatTimestamp(r.fecha_devolucion_estimada),
    fechaDevolucionReal: r.fecha_devolucion_real
      ? formatTimestamp(r.fecha_devolucion_real)
      : undefined,
    estadoPrestamo: r.estado_prestamo,
    condicionEntrega: r.condicion_entrega,
    condicionDevolucion: r.condicion_devolucion || undefined,
    accesoriosEntregados: r.accesorios_entregados,
    accesoriosDevueltos: r.accesorios_devueltos || undefined,
    observacionesEntrega: r.observaciones_entrega || undefined,
    observacionesDevolucion: r.observaciones_devolucion || undefined,
    incidenciaGenerada: Boolean(r.incidencia_generada),
    adminEntrega: r.admin_entrega,
    adminRecibe: r.admin_recibe || undefined,
    createdAt: r.date_created || undefined,
  };
}

export async function getBitacoraFromDB(): Promise<BitacoraItem[]> {
  const rows = await directus.getItems<BitacoraRow>('bitacora_uso', {
    sort: '-fecha_entrega',
  });
  return rows.map(mapBitacoraRow);
}

export async function insertBitacoraEntregaInDB(
  item: BitacoraItem,
  reservaId?: string,
  options?: { skipEquipoTransition?: boolean }
): Promise<boolean> {
  const linkedReservacionId = (reservaId || item.reservacionId || '').trim() || null;

  // 1. Validar la reservación vinculada ANTES de tocar ningún equipo ni crear registros en Directus.
  //    Cuando `skipEquipoTransition` es true, `PUT /api/reservaciones` ya validó la reservación y
  //    transicionó su estado y el del equipo; en entrega manual (`POST /api/bitacora`), exigimos
  //    que exista (404), sea de tipo 'equipo', esté 'Aprobada' y coincida con el equipo entregado (409).
  if (linkedReservacionId && !options?.skipEquipoTransition) {
    const linkedReserva = await directus.getItemById<ReservacionRow>(
      'reservaciones',
      linkedReservacionId
    );
    if (!linkedReserva) {
      throw new EntityNotFoundError(
        `No se encontró la reservación vinculada con ID "${linkedReservacionId}".`
      );
    }

    const linkedTipo = normalizeReservacionTipo(linkedReserva.tipo);
    if (!reservationRequiresEquipment({ tipo: linkedTipo })) {
      throw new EquipoStateConflictError(
        `La reservación ${linkedReserva.folio} es de tipo "${linkedTipo}" y no admite entrega física de equipo en Bitácora.`
      );
    }

    if (linkedReserva.estado !== 'Aprobada') {
      throw new EquipoStateConflictError(
        `Solo se pueden entregar reservaciones en estado "Aprobada". La reservación ${linkedReserva.folio} se encuentra en "${linkedReserva.estado}".`
      );
    }

    if (!linkedReserva.equipo_id) {
      throw new EquipoStateConflictError(
        `La reservación ${linkedReserva.folio} no tiene un equipo físico asignado. Asigna primero un dispositivo en Reservaciones.`
      );
    }

    if (linkedReserva.equipo_id !== item.equipoId) {
      throw new EquipoStateConflictError(
        `El equipo entregado (${item.codigoPlai}) no coincide con el equipo asignado a la reservación ${linkedReserva.folio} (${linkedReserva.codigo_plai_asignado || linkedReserva.equipo_id}). Entrega el equipo asignado o reasígnalo primero en Reservaciones.`
      );
    }

    const scheduledDate = String(linkedReserva.fecha_uso || '').split('T')[0];
    if (scheduledDate && /^\d{4}-\d{2}-\d{2}$/.test(scheduledDate)) {
      if (isReservacionExpired(scheduledDate, linkedReserva.hora_fin)) {
        const startHm = String(linkedReserva.hora_inicio || '09:00').slice(0, 5);
        const endHm = String(linkedReserva.hora_fin || '11:00').slice(0, 5);
        throw new EquipoStateConflictError(
          `La reservación ${linkedReserva.folio} ya venció (${scheduledDate} ${startHm}–${endHm}); reprográmala a una fecha y horario vigentes antes de entregarla.`
        );
      }
      const todayMexico = getMexicoTodayYmd();
      if (scheduledDate !== todayMexico) {
        throw new EquipoStateConflictError(
          scheduledDate > todayMexico
            ? `Solo se puede entregar el equipo el día programado de la reservación (${scheduledDate}). Si deseas entregarlo hoy, primero actualiza la fecha de la reservación.`
            : `No se puede registrar la entrega de una reservación con fecha pasada (${scheduledDate}).`
        );
      }
    }
  }

  let previousEquipoEstado: DeviceItem['status'] | null = null;

  if (item.equipoId) {
    // Impedir doble préstamo activo sobre el mismo equipo
    const alreadyLoaned = await hasActiveBitacoraLoanInDB(item.equipoId);
    if (alreadyLoaned) {
      throw new EquipoStateConflictError(
        `El equipo ${item.codigoPlai} ya tiene un préstamo activo en la bitácora y no puede entregarse nuevamente.`
      );
    }

    if (!options?.skipEquipoTransition) {
      const currentEquipo = await directus.getItemById<EquipoRow>('equipos', item.equipoId);
      if (!currentEquipo) {
        throw new EntityNotFoundError(
          `No se encontró el equipo ${item.codigoPlai} en el inventario.`
        );
      }

      if (currentEquipo.estado === 'Reservado') {
        const holdingReservas = await directus.getItems<ReservacionRow>('reservaciones', {
          'filter[equipo_id][_eq]': item.equipoId,
          'filter[estado][_eq]': 'Aprobada',
        });

        const loanStartMs = new Date(toIsoTimestamp(item.fechaEntrega)).getTime();
        const loanEndMs = new Date(toIsoTimestamp(item.fechaDevolucionEstimada)).getTime();

        const now = new Date();
        const ownedByAnotherInSameWindow = holdingReservas.some((r) => {
          if (linkedReservacionId && r.id === linkedReservacionId) return false;
          // Si el registro en mock o DB no tiene fecha_uso, proteger conservadoramente
          if (!r.fecha_uso || !/^\d{4}-\d{2}-\d{2}/.test(String(r.fecha_uso))) {
            return true;
          }
          if (isReservacionExpired(r.fecha_uso, r.hora_fin, now)) {
            return false;
          }
          const resDate = String(r.fecha_uso).split('T')[0];
          const resStartMs = new Date(
            mexicoLocalToUtcIso(resDate, String(r.hora_inicio || '08:00').slice(0, 5))
          ).getTime();
          const resEndMs = new Date(
            mexicoLocalToUtcIso(resDate, String(r.hora_fin || '20:00').slice(0, 5))
          ).getTime();
          if (Number.isNaN(loanStartMs) || Number.isNaN(loanEndMs)) return true;
          return loanStartMs < resEndMs && resStartMs < loanEndMs;
        });

        if (ownedByAnotherInSameWindow) {
          throw new EquipoStateConflictError(
            `El equipo ${item.codigoPlai} está reservado por otra solicitud aprobada en ese horario y no puede entregarse sin vincularla.`
          );
        }
      }

      previousEquipoEstado = currentEquipo.estado;
      await transitionEquipoStatusInDB(item.equipoId, 'En uso', {
        allowFrom: ['Reservado', 'Disponible'],
        contextLabel: 'registrar entrega en bitácora',
      });
    }
  }

  try {
    await directus.createItem<BitacoraRow>('bitacora_uso', {
      id: item.id,
      reservacion_id: linkedReservacionId,
      equipo_id: item.equipoId,
      codigo_plai: item.codigoPlai,
      equipo_nombre: item.equipoNombre,
      usuario_nombre: item.usuarioNombre,
      usuario_email: item.usuarioEmail,
      usuario_dependencia: item.usuarioDependencia || null,
      fecha_entrega: toIsoTimestamp(item.fechaEntrega),
      fecha_devolucion_estimada: toIsoTimestamp(item.fechaDevolucionEstimada),
      estado_prestamo: item.estadoPrestamo || 'Activo',
      condicion_entrega: item.condicionEntrega || 'Excelente',
      accesorios_entregados: item.accesoriosEntregados || 'Equipo completo',
      observaciones_entrega: item.observacionesEntrega || null,
      incidencia_generada: false,
      admin_entrega: item.adminEntrega || 'Administrador PLAi',
    });
  } catch (createError) {
    // Compensación: si falló la creación en bitacora_uso tras transicionar el equipo,
    // restaurar su estado anterior para no dejarlo atorado en "En uso" sin préstamo.
    if (item.equipoId && previousEquipoEstado && !options?.skipEquipoTransition) {
      await directus
        .updateItem<EquipoRow>('equipos', item.equipoId, { estado: previousEquipoEstado })
        .catch(() => {});
    }
    throw createError;
  }

  // Sincronizar reservación vinculada (ya validada como Aprobada + mismo equipo)
  if (linkedReservacionId && !options?.skipEquipoTransition) {
    await directus.updateItem<ReservacionRow>('reservaciones', linkedReservacionId, {
      estado: 'En uso',
    });
  }

  return true;
}

export async function updateBitacoraDevolucionInDB(
  id: string,
  devolucion: {
    fechaDevolucionReal: string;
    condicionDevolucion: BitacoraItem['condicionDevolucion'];
    accesoriosDevueltos: string;
    observacionesDevolucion?: string;
    incidenciaGenerada?: boolean;
    adminRecibe: string;
  }
): Promise<(BitacoraItem & { equipoEstadoFinal?: DeviceItem['status'] }) | null> {
  const existingLog = await directus.getItemById<BitacoraRow>('bitacora_uso', id);
  if (!existingLog) {
    return null;
  }

  // Impide doble devolución por doble clic o pestaña desactualizada (HTTP 409)
  if (existingLog.estado_prestamo !== 'Activo') {
    throw new EquipoStateConflictError(
      `El préstamo "${id}" ya fue cerrado anteriormente con estado "${existingLog.estado_prestamo}" y no puede devolverse nuevamente.`
    );
  }

  const estadoPrestamo = devolucion.incidenciaGenerada ? 'Con Incidencia' : 'Devuelto';
  const updated = await directus.updateItem<BitacoraRow>('bitacora_uso', id, {
    fecha_devolucion_real: toIsoTimestamp(devolucion.fechaDevolucionReal),
    condicion_devolucion: devolucion.condicionDevolucion || null,
    accesorios_devueltos: devolucion.accesoriosDevueltos,
    observaciones_devolucion: devolucion.observacionesDevolucion || null,
    incidencia_generada: Boolean(devolucion.incidenciaGenerada),
    estado_prestamo: estadoPrestamo,
    admin_recibe: devolucion.adminRecibe,
  });

  const mergedRow: BitacoraRow = updated ?? {
    ...existingLog,
    fecha_devolucion_real: toIsoTimestamp(devolucion.fechaDevolucionReal),
    condicion_devolucion: devolucion.condicionDevolucion || null,
    accesorios_devueltos: devolucion.accesoriosDevueltos,
    observaciones_devolucion: devolucion.observacionesDevolucion || null,
    incidencia_generada: Boolean(devolucion.incidenciaGenerada),
    estado_prestamo: estadoPrestamo,
    admin_recibe: devolucion.adminRecibe,
  };

  let equipoEstadoFinal: DeviceItem['status'] | undefined;

  if (mergedRow.equipo_id) {
    // Solo libera el equipo si actualmente está "En uso" y no quedan otros préstamos activos
    const stillHasActiveLoan = await hasActiveBitacoraLoanInDB(mergedRow.equipo_id);
    if (!stillHasActiveLoan) {
      const currentEq = await directus.getItemById<EquipoRow>('equipos', mergedRow.equipo_id);
      if (currentEq && currentEq.estado === 'En uso') {
        const nuevoEstadoEquipo = await resolveReleaseTargetStatus(
          mergedRow.equipo_id,
          Boolean(devolucion.incidenciaGenerada)
        );
        await transitionEquipoStatusInDB(mergedRow.equipo_id, nuevoEstadoEquipo, {
          allowFrom: ['En uso'],
          contextLabel: 'devolución en bitácora',
        });
        equipoEstadoFinal = nuevoEstadoEquipo;
      } else if (currentEq) {
        equipoEstadoFinal = currentEq.estado;
      }
    } else {
      equipoEstadoFinal = 'En uso';
    }

    // Completar EXCLUSIVAMENTE la reservación vinculada a esta entrada de bitácora
    if (existingLog.reservacion_id) {
      const linkedReserva = await directus.getItemById<ReservacionRow>(
        'reservaciones',
        existingLog.reservacion_id
      );
      if (linkedReserva && linkedReserva.estado === 'En uso') {
        await directus.updateItem<ReservacionRow>('reservaciones', linkedReserva.id, {
          estado: 'Completada',
        });
      }
    } else if (!stillHasActiveLoan) {
      // Compatibilidad con registros históricos sin reservacion_id:
      // solo cierra reservaciones "En uso" del mismo equipo y mismo correo de usuario
      const activas = await directus.getItems<ReservacionRow>('reservaciones', {
        'filter[equipo_id][_eq]': mergedRow.equipo_id,
        'filter[estado][_eq]': 'En uso',
      });
      const targetEmail = (existingLog.usuario_email || '').trim().toLowerCase();
      for (const res of activas) {
        if (!targetEmail || res.usuario_email.trim().toLowerCase() === targetEmail) {
          await directus.updateItem<ReservacionRow>('reservaciones', res.id, {
            estado: 'Completada',
          });
        }
      }
    }
  }

  return {
    ...mapBitacoraRow(mergedRow),
    ...(equipoEstadoFinal ? { equipoEstadoFinal } : {}),
  };
}

// ====================================================================
// 4. RESERVACIONES (colección: <prefix>reservaciones)
// ====================================================================
export interface ReservacionItem {
  id: string;
  folio: string;
  /** Tipo inmutable fijado por el servidor al crear la reservación */
  tipo: ReservacionTipo;
  categoriaId: string;
  equipoId?: string;
  codigoPlaiAsignado?: string;
  /** Identificador `sub` del usuario en Keycloak (texto sin FK local rota) */
  usuarioId?: string;
  usuarioNombre: string;
  usuarioEmail: string;
  usuarioTelefono?: string;
  usuarioInstitucion?: string;
  fechaUso: string;
  horaInicio: string;
  horaFin: string;
  actividad: string;
  estado: 'Pendiente' | 'Aprobada' | 'Rechazada' | 'Vencida' | 'En uso' | 'Completada';
  accesoriosIncluidos?: string;
  condicionSalida?: string;
  observacionesAdmin?: string;
  aprobadoPor?: string;
  createdAt?: string;
}

interface ReservacionRow {
  id: string;
  folio: string;
  tipo?: ReservacionTipo | null;
  categoria_id: string;
  equipo_id?: string | null;
  codigo_plai_asignado?: string | null;
  usuario_keycloak_id?: string | null;
  usuario_nombre: string;
  usuario_email: string;
  usuario_telefono?: string | null;
  usuario_institucion?: string | null;
  fecha_uso: string;
  hora_inicio: string;
  hora_fin: string;
  actividad: string;
  estado: ReservacionItem['estado'];
  accesorios_incluidos?: string | null;
  condicion_salida?: string | null;
  observaciones_admin?: string | null;
  aprobado_por?: string | null;
  date_created?: string | null;
}

/**
 * Margen de tolerancia (minutos después de `hora_fin`) antes de considerar vencida una
 * reservación. Se aplica de forma uniforme en vencimiento automático, catálogo, bloqueos
 * de inventario/mantenimiento, detección de traslapes, aprobación y entrega.
 */
export const RESERVACION_EXPIRATION_GRACE_MINUTES = 15;

/**
 * Indica si una reservación ya venció en `America/Mexico_City`, aplicando de forma
 * consistente el margen de tolerancia (`RESERVACION_EXPIRATION_GRACE_MINUTES`),
 * pero acotado estrictamente a la hora de cierre del laboratorio (`LAB_CLOSING_TIME = 19:00`):
 * después de las 19:00 hrs del día programado la reservación vence de inmediato y no se permiten entregas.
 */
export function isReservacionExpired(
  fechaUso?: string | null,
  horaFin?: string | null,
  now: Date = new Date()
): boolean {
  const cleanDate = String(fechaUso || '').split('T')[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return false;
  const cleanEnd = String(horaFin || '00:00').slice(0, 5);
  const endMs = new Date(mexicoLocalToUtcIso(cleanDate, cleanEnd)).getTime();
  const closingMs = new Date(mexicoLocalToUtcIso(cleanDate, LAB_CLOSING_TIME)).getTime();
  const nowMs = now.getTime();
  if (!Number.isNaN(endMs) && !Number.isNaN(closingMs)) {
    if (nowMs >= closingMs) {
      return true;
    }
    const graceDeadlineMs = Math.min(
      endMs + RESERVACION_EXPIRATION_GRACE_MINUTES * 60_000,
      closingMs
    );
    return nowMs > graceDeadlineMs;
  }
  return isMexicoDateTimePast(
    cleanDate,
    cleanEnd,
    now,
    RESERVACION_EXPIRATION_GRACE_MINUTES
  );
}

/**
 * Extensión máxima de cortesía (en minutos) cuando un equipo se entrega tarde dentro de la
 * ventana de tolerancia (después de `hora_fin`). Evita premiar llegadas tardías con la
 * duración completa y evita préstamos que nazcan vencidos o se extiendan tras el cierre.
 */
export const LATE_DELIVERY_EXTENSION_MINUTES = 15;

/**
 * Calcula el instante UTC (ms) estimado de devolución al registrar una entrega:
 * - Si se entrega antes de `hora_fin`, respeta `hora_fin` (acotada al cierre `19:00`).
 * - Si se entrega tarde dentro de la tolerancia (`nowMs >= endMs` y antes de `19:00`), otorga una extensión
 *   corta (`LATE_DELIVERY_EXTENSION_MINUTES = 15 min`, o la duración reservada si fue menor),
 *   siempre acotada a la hora de cierre (`19:00`) para no generar devoluciones fuera de horario.
 */
export function computeDeliveryEstimatedReturnMs(
  fechaUso: string,
  horaInicio: string,
  horaFin: string,
  nowMs: number = Date.now()
): number {
  const cleanDate = String(fechaUso || '').split('T')[0];
  const cleanStart = String(horaInicio || '09:00').slice(0, 5);
  const cleanEnd = String(horaFin || '11:00').slice(0, 5);
  const startMs = new Date(mexicoLocalToUtcIso(cleanDate, cleanStart)).getTime();
  const endMs = new Date(mexicoLocalToUtcIso(cleanDate, cleanEnd)).getTime();
  const closingMs = new Date(mexicoLocalToUtcIso(cleanDate, LAB_CLOSING_TIME)).getTime();
  if (Number.isNaN(endMs)) {
    return nowMs + LATE_DELIVERY_EXTENSION_MINUTES * 60_000;
  }
  const plannedDurationMs =
    !Number.isNaN(startMs) && endMs > startMs
      ? endMs - startMs
      : LATE_DELIVERY_EXTENSION_MINUTES * 60_000;
  if (nowMs < endMs) {
    return !Number.isNaN(closingMs) ? Math.min(endMs, closingMs) : endMs;
  }
  const shortExtensionMs = Math.min(
    plannedDurationMs,
    LATE_DELIVERY_EXTENSION_MINUTES * 60_000
  );
  const extendedMs = nowMs + shortExtensionMs;
  return !Number.isNaN(closingMs) ? Math.min(extendedMs, closingMs) : extendedMs;
}

function projectEffectiveReservacionEstado(
  r: ReservacionRow,
  now: Date
): ReservacionItem['estado'] {
  if (r.estado !== 'Pendiente' && r.estado !== 'Aprobada') {
    return r.estado;
  }
  if (!isReservacionExpired(r.fecha_uso, r.hora_fin, now)) {
    return r.estado;
  }
  if (r.estado === 'Pendiente') {
    return 'Vencida';
  }
  const tipo = normalizeReservacionTipo(r.tipo);
  return tipo === 'espacio' || tipo === 'curso' ? 'Completada' : 'Vencida';
}

function mapReservacionRow(r: ReservacionRow): ReservacionItem {
  return {
    id: r.id,
    folio: r.folio,
    tipo: normalizeReservacionTipo(r.tipo),
    categoriaId: r.categoria_id,
    equipoId: r.equipo_id || undefined,
    codigoPlaiAsignado: r.codigo_plai_asignado || undefined,
    usuarioId: r.usuario_keycloak_id || undefined,
    usuarioNombre: r.usuario_nombre,
    usuarioEmail: r.usuario_email,
    usuarioTelefono: r.usuario_telefono || undefined,
    usuarioInstitucion: r.usuario_institucion || undefined,
    fechaUso: String(r.fecha_uso).split('T')[0],
    horaInicio: String(r.hora_inicio).slice(0, 5),
    horaFin: String(r.hora_fin).slice(0, 5),
    actividad: r.actividad,
    estado: r.estado,
    accesoriosIncluidos: r.accesorios_incluidos || undefined,
    condicionSalida: r.condicion_salida || undefined,
    observacionesAdmin: r.observaciones_admin || undefined,
    aprobadoPor: r.aprobado_por || undefined,
    createdAt: r.date_created || undefined,
  };
}

/**
 * Procesa automáticamente reservaciones cuyo horario ya venció en `America/Mexico_City`
 * (respetando el margen de tolerancia de 15 minutos tras `hora_fin`):
 * - `Pendiente` (cualquier tipo): pasa a `Vencida` (nunca fue aprobada a tiempo) y si es curso pasa a `Cancelado`.
 * - `Aprobada` de `tipo === 'equipo'`: pasa a `Vencida` (no acudió por el equipo) y libera el equipo si aplica.
 * - `Aprobada` de `tipo === 'espacio'` o `tipo === 'curso'`: pasa a `Completada` (y `Finalizado` en `cursos_agenda`)
 *   porque los espacios y cursos aprobados no pasan por entrega física en Bitácora; nunca se marcan como Cancelado/Rechazada.
 */
export async function expireOverdueApprovedReservationsInDB(
  rows: ReservacionRow[]
): Promise<number> {
  let expiredCount = 0;
  const now = new Date();

  for (const r of rows) {
    if (r.estado !== 'Aprobada' && r.estado !== 'Pendiente') continue;
    if (!isReservacionExpired(r.fecha_uso, r.hora_fin, now)) {
      continue;
    }

    const tipo = normalizeReservacionTipo(r.tipo);

    if (r.estado === 'Pendiente') {
      const noteSuffix =
        '[Vencida automáticamente: solicitud pendiente cuyo horario concluyó sin aprobación]';
      const nextObs = r.observaciones_admin
        ? r.observaciones_admin.includes(noteSuffix)
          ? r.observaciones_admin
          : `${r.observaciones_admin} ${noteSuffix}`
        : noteSuffix;

      r.estado = 'Vencida';
      r.observaciones_admin = nextObs;
      expiredCount++;

      await directus
        .updateItem<ReservacionRow>('reservaciones', r.id, {
          estado: 'Vencida',
          observaciones_admin: nextObs,
        })
        .catch(() => {});

      if (tipo === 'curso' && r.folio) {
        const existingCurso = await directus
          .getItemById<CursoRow>('cursos_agenda', r.folio)
          .catch(() => null);
        if (existingCurso && existingCurso.estado === 'En revisión') {
          await directus
            .updateItem<CursoRow>('cursos_agenda', r.folio, { estado: 'Cancelado' })
            .catch(() => {});
        }
      }
      continue;
    }

    // r.estado === 'Aprobada'
    if (tipo === 'espacio' || tipo === 'curso') {
      const noteSuffix = '[Finalizada automáticamente al concluir el horario programado]';
      const nextObs = r.observaciones_admin
        ? r.observaciones_admin.includes(noteSuffix)
          ? r.observaciones_admin
          : `${r.observaciones_admin} ${noteSuffix}`
        : noteSuffix;

      r.estado = 'Completada';
      r.observaciones_admin = nextObs;
      expiredCount++;

      await directus
        .updateItem<ReservacionRow>('reservaciones', r.id, {
          estado: 'Completada',
          observaciones_admin: nextObs,
        })
        .catch(() => {});

      if (tipo === 'curso' && r.folio) {
        const existingCurso = await directus
          .getItemById<CursoRow>('cursos_agenda', r.folio)
          .catch(() => null);
        if (
          existingCurso &&
          existingCurso.estado !== 'Finalizado' &&
          existingCurso.estado !== 'Cancelado'
        ) {
          await directus
            .updateItem<CursoRow>('cursos_agenda', r.folio, { estado: 'Finalizado' })
            .catch(() => {});
        }
      }
      continue;
    }

    // tipo === 'equipo' en estado 'Aprobada' sin recolección -> Vencida (no Rechazada)
    const noteSuffix = '[Vencida automáticamente: horario concluido sin recolección]';
    const nextObs = r.observaciones_admin
      ? r.observaciones_admin.includes(noteSuffix)
        ? r.observaciones_admin
        : `${r.observaciones_admin} ${noteSuffix}`
      : noteSuffix;

    r.estado = 'Vencida';
    r.observaciones_admin = nextObs;
    expiredCount++;

    await directus
      .updateItem<ReservacionRow>('reservaciones', r.id, {
        estado: 'Vencida',
        observaciones_admin: nextObs,
      })
      .catch(() => {});

    if (r.equipo_id) {
      const currentEq = await directus
        .getItemById<EquipoRow>('equipos', r.equipo_id)
        .catch(() => null);
      const hasLoan = await hasActiveBitacoraLoanInDB(r.equipo_id).catch(() => false);
      if (currentEq && currentEq.estado === 'Reservado' && !hasLoan) {
        const releaseTarget = await resolveReleaseTargetStatus(r.equipo_id, false, r.id);
        if (releaseTarget !== 'Reservado') {
          await transitionEquipoStatusInDB(r.equipo_id, releaseTarget, {
            allowFrom: ['Reservado'],
            contextLabel: 'liberar equipo por reservación vencida',
          }).catch(() => {});
        }
      }
    }
  }

  return expiredCount;
}

export async function getReservacionByIdFromDB(id: string): Promise<ReservacionItem | null> {
  const row = await directus.getItemById<ReservacionRow>('reservaciones', id);
  return row ? mapReservacionRow(row) : null;
}

export async function getReservacionesByDateFromDB(fechaUso: string): Promise<ReservacionItem[]> {
  const cleanDate = String(fechaUso || '').split('T')[0];
  if (!cleanDate) return [];
  const rows = await directus.getItems<ReservacionRow>('reservaciones', {
    'filter[fecha_uso][_eq]': cleanDate,
  });
  return rows.map(mapReservacionRow);
}

export async function getReservacionesFromDB(
  filterByEmail?: string,
  filterByUserId?: string,
  options?: { expireOverdue?: boolean }
): Promise<ReservacionItem[]> {
  const params: Record<string, string | number> = { sort: '-date_created' };
  const normalizedEmail = filterByEmail?.trim().toLowerCase();
  const normalizedUserId = filterByUserId?.trim();

  if (normalizedEmail && normalizedUserId) {
    params['filter[_or][0][usuario_keycloak_id][_eq]'] = normalizedUserId;
    params['filter[_or][1][usuario_email][_icontains]'] = normalizedEmail;
  } else if (normalizedEmail) {
    params['filter[usuario_email][_icontains]'] = normalizedEmail;
  } else if (normalizedUserId) {
    params['filter[usuario_keycloak_id][_eq]'] = normalizedUserId;
  }

  const rows = await directus.getItems<ReservacionRow>('reservaciones', params);
  const shouldExpire = options?.expireOverdue ?? !(normalizedEmail || normalizedUserId);
  if (shouldExpire) {
    await expireOverdueApprovedReservationsInDB(rows);
  }

  const now = new Date();
  const filtered =
    normalizedEmail || normalizedUserId
      ? rows.filter((r) => {
          const matchesId =
            Boolean(normalizedUserId) &&
            Boolean(r.usuario_keycloak_id) &&
            r.usuario_keycloak_id === normalizedUserId;
          const matchesEmail =
            Boolean(normalizedEmail) && r.usuario_email.toLowerCase() === normalizedEmail;
          return matchesId || matchesEmail;
        })
      : rows;

  return filtered.map((r) => {
    const mapped = mapReservacionRow(r);
    if (!shouldExpire) {
      mapped.estado = projectEffectiveReservacionEstado(r, now);
    }
    return mapped;
  });
}

export async function insertReservacionInDB(item: ReservacionItem): Promise<boolean> {
  await directus.createItem<ReservacionRow>('reservaciones', {
    id: item.id,
    folio: item.folio,
    tipo: normalizeReservacionTipo(item.tipo),
    categoria_id: item.categoriaId,
    equipo_id: item.equipoId || null,
    codigo_plai_asignado: item.codigoPlaiAsignado || null,
    usuario_keycloak_id: item.usuarioId || null,
    usuario_nombre: item.usuarioNombre,
    usuario_email: item.usuarioEmail.toLowerCase(),
    usuario_telefono: item.usuarioTelefono || null,
    usuario_institucion: item.usuarioInstitucion || null,
    fecha_uso: item.fechaUso,
    hora_inicio: item.horaInicio,
    hora_fin: item.horaFin,
    actividad: item.actividad,
    estado: item.estado || 'Pendiente',
    accesorios_incluidos: item.accesoriosIncluidos || null,
    condicion_salida: item.condicionSalida || 'Excelente',
    observaciones_admin: item.observacionesAdmin || null,
    aprobado_por: item.aprobadoPor || null,
  });
  return true;
}

export async function updateReservacionInDB(
  id: string,
  update: Partial<ReservacionItem>
): Promise<boolean> {
  const existing = await directus.getItemById<ReservacionRow>('reservaciones', id);
  if (!existing) {
    return false;
  }

  const prevEstado = existing.estado;
  const nextEstado = update.estado ?? existing.estado;
  const targetEquipoId = update.equipoId ?? existing.equipo_id ?? undefined;
  // Seguridad: el tipo es inmutable y solo se lee de la fila persistida (nunca de texto editable)
  const effectiveTipo = normalizeReservacionTipo(existing.tipo);
  const requiresEquipment = reservationRequiresEquipment({ tipo: effectiveTipo });
  const effectiveFechaUso = String(update.fechaUso ?? existing.fecha_uso ?? '').split('T')[0];
  const effectiveHoraInicio = String(update.horaInicio ?? existing.hora_inicio ?? '10:00').slice(0, 5);
  const effectiveHoraFin = String(update.horaFin ?? existing.hora_fin ?? '12:00').slice(0, 5);

  // Comprobar si existe un préstamo activo en bitácora (para distinguir En uso con/sin préstamo)
  const hasActiveLoan = targetEquipoId ? await hasActiveBitacoraLoanInDB(targetEquipoId) : false;

  // 0. Validar la máquina de estados de la reservación ANTES de tocar equipos o Directus
  const estadoValidation = validateReservacionTransition(prevEstado, nextEstado, {
    requiresEquipment,
    hasActiveBitacoraLoan: hasActiveLoan,
  });
  if (!estadoValidation.valid) {
    throw new EquipoStateConflictError(estadoValidation.message);
  }

  // Las reservaciones de equipo NO pueden aprobarse ni pasar a "En uso" sin un equipo físico válido
  if (requiresEquipment && (nextEstado === 'Aprobada' || nextEstado === 'En uso') && !targetEquipoId) {
    throw new EquipoStateConflictError(
      `No se puede cambiar la reservación ${existing.folio} a "${nextEstado}" sin asignar un equipo físico disponible del inventario.`
    );
  }

  // No permitir aprobar ni entregar una reservación cuyo horario + tolerancia ya venció.
  // Se evalúa sobre la fecha/hora efectiva para permitir reprogramar y aprobar en la misma acción.
  const isTransitioningToAprobadaGlobal = prevEstado !== 'Aprobada' && nextEstado === 'Aprobada';
  const isTransitioningToEnUsoGlobal = prevEstado !== 'En uso' && nextEstado === 'En uso';
  const nowCheck = new Date();
  if (
    (isTransitioningToAprobadaGlobal || isTransitioningToEnUsoGlobal) &&
    isReservacionExpired(effectiveFechaUso, effectiveHoraFin, nowCheck)
  ) {
    throw new EquipoStateConflictError(
      `La reservación ${existing.folio} ya venció (${effectiveFechaUso} ${effectiveHoraInicio}–${effectiveHoraFin}); reprográmala a una fecha y horario vigentes antes de ${isTransitioningToEnUsoGlobal ? 'entregarla' : 'aprobarla'}.`
    );
  }

  // Mientras una reservación está "En uso", no se puede cambiar el equipo asignado
  if (
    prevEstado === 'En uso' &&
    update.equipoId &&
    existing.equipo_id &&
    update.equipoId !== existing.equipo_id
  ) {
    throw new EquipoStateConflictError(
      'No se puede cambiar el equipo asignado mientras la reservación se encuentra "En uso".'
    );
  }

  // Validar que espacios y cursos/visitas no se traslapen entre sí ni con otro espacio igual
  if (
    (effectiveTipo === 'espacio' || effectiveTipo === 'curso') &&
    (nextEstado === 'Aprobada' || nextEstado === 'En uso')
  ) {
    const resolvedSpaceKey = extractSpaceKey({
      codigo_plai_asignado: update.codigoPlaiAsignado ?? existing.codigo_plai_asignado,
      actividad: update.actividad ?? existing.actividad,
    });
    const overlapping =
      effectiveTipo === 'espacio'
        ? await findOverlappingSpaceReservationInDB({
            spaceKey: resolvedSpaceKey,
            fechaUso: effectiveFechaUso,
            horaInicio: effectiveHoraInicio,
            horaFin: effectiveHoraFin,
            excludeReservaId: id,
          })
        : await findOverlappingCourseReservationInDB({
            fechaUso: effectiveFechaUso,
            horaInicio: effectiveHoraInicio,
            horaFin: effectiveHoraFin,
            spaceKey: resolvedSpaceKey || undefined,
            excludeReservaId: id,
          });
    if (overlapping) {
      const conflictLabel =
        normalizeReservacionTipo(overlapping.tipo) === 'curso'
          ? 'un curso o visita institucional'
          : 'otra reservación de espacio';
      throw new EquipoStateConflictError(
        `El horario solicitado se traslapa con ${conflictLabel} (${overlapping.folio}) el ${effectiveFechaUso} de ${String(overlapping.hora_inicio).slice(0, 5)} a ${String(overlapping.hora_fin).slice(0, 5)}.`
      );
    }
  }

  // 1. Validar y aplicar transición de estado del equipo ANTES de guardar la reservación
  if (requiresEquipment && nextEstado && targetEquipoId) {
    const existingFechaUso = String(existing.fecha_uso ?? '').split('T')[0];
    const existingHoraInicio = String(existing.hora_inicio ?? '10:00').slice(0, 5);
    const existingHoraFin = String(existing.hora_fin ?? '12:00').slice(0, 5);
    const isTransitioningToAprobada = prevEstado !== 'Aprobada' && nextEstado === 'Aprobada';
    const scheduleOrDeviceChanged =
      effectiveFechaUso !== existingFechaUso ||
      effectiveHoraInicio !== existingHoraInicio ||
      effectiveHoraFin !== existingHoraFin ||
      (existing.equipo_id ?? undefined) !== targetEquipoId;

    if (
      (nextEstado === 'Aprobada' && (isTransitioningToAprobada || scheduleOrDeviceChanged)) ||
      nextEstado === 'En uso'
    ) {
      const overlappingEq = await findOverlappingEquipmentReservationInDB({
        equipoId: targetEquipoId,
        fechaUso: effectiveFechaUso,
        horaInicio: effectiveHoraInicio,
        horaFin: effectiveHoraFin,
        includePending: false,
        excludeReservaId: id,
      });
      if (overlappingEq) {
        throw new EquipoStateConflictError(
          `El equipo seleccionado ya cuenta con otra reservación aprobada o en uso (${overlappingEq.folio}) el ${effectiveFechaUso} de ${String(overlappingEq.hora_inicio).slice(0, 5)} a ${String(overlappingEq.hora_fin).slice(0, 5)}.`
        );
      }
    }

    if (nextEstado === 'Aprobada') {
      // Solo validar contra préstamos activos/vencidos al aprobar o al cambiar fecha, horario o equipo;
      // editar únicamente notas/observaciones en una reservación ya Aprobada no debe bloquearse.
      if (isTransitioningToAprobada || scheduleOrDeviceChanged) {
        const overlappingLoan = await findOverlappingActiveBitacoraLoanInDB({
          equipoId: targetEquipoId,
          fechaUso: effectiveFechaUso,
          horaInicio: effectiveHoraInicio,
          horaFin: effectiveHoraFin,
        });
        if (overlappingLoan) {
          throw new EquipoStateConflictError(
            isTransitioningToAprobada
              ? 'El equipo seleccionado tiene un préstamo activo o vencido en bitácora que impide aprobar ese horario.'
              : 'El equipo seleccionado tiene un préstamo activo o vencido en bitácora que impide reprogramar o reasignar este horario.'
          );
        }
      }

      const alreadyApprovedSameDevice =
        prevEstado === 'Aprobada' && existing.equipo_id === targetEquipoId;
      if (!alreadyApprovedSameDevice) {
        const currentTargetEq = await directus.getItemById<EquipoRow>('equipos', targetEquipoId);
        if (!currentTargetEq) {
          throw new EquipoStateConflictError('El equipo seleccionado no existe en el inventario.');
        }

        // Si el equipo está "En uso" en otro bloque horario (sin traslape con esta reserva futura),
        // se aprueba la reservación futura conservando "En uso" hasta que cierre el préstamo actual;
        // al devolverse, resolveReleaseTargetStatus lo dejará automáticamente en "Reservado".
        if (currentTargetEq.estado === 'Disponible') {
          await transitionEquipoStatusInDB(targetEquipoId, 'Reservado', {
            allowFrom: ['Disponible'],
            contextLabel: 'aprobar reservación',
          });
        } else if (currentTargetEq.estado !== 'Reservado' && currentTargetEq.estado !== 'En uso') {
          throw new EquipoStateConflictError(
            `El equipo ${currentTargetEq.codigo_plai} no puede aprobarse para reservación porque su estado actual es "${currentTargetEq.estado}".`
          );
        }

        // Si se reasignó de un equipo previamente Aprobado a otro nuevo, liberar el anterior
        if (prevEstado === 'Aprobada' && existing.equipo_id && existing.equipo_id !== targetEquipoId) {
          const prevEq = await directus.getItemById<EquipoRow>('equipos', existing.equipo_id);
          const prevHasLoan = await hasActiveBitacoraLoanInDB(existing.equipo_id);
          if (prevEq && prevEq.estado === 'Reservado' && !prevHasLoan) {
            const releaseTarget = await resolveReleaseTargetStatus(existing.equipo_id, false, id);
            if (releaseTarget !== 'Reservado') {
              await transitionEquipoStatusInDB(existing.equipo_id, releaseTarget, {
                allowFrom: ['Reservado'],
                contextLabel: 'liberar equipo anterior por reasignación',
              });
            }
          }
        }
      }
    } else if (nextEstado === 'En uso') {
      const alreadyInUseSameDevice =
        prevEstado === 'En uso' && existing.equipo_id === targetEquipoId;
      if (!alreadyInUseSameDevice) {
        const todayMexico = getMexicoTodayYmd();
        if (effectiveFechaUso && effectiveFechaUso !== todayMexico) {
          throw new EquipoStateConflictError(
            effectiveFechaUso > todayMexico
              ? `Solo se puede entregar el equipo el día programado de la reservación (${effectiveFechaUso}). Si deseas entregarlo hoy, primero actualiza la fecha de la reservación.`
              : `No se puede registrar la entrega de una reservación con fecha pasada (${effectiveFechaUso}).`
          );
        }

        if (await hasActiveBitacoraLoanInDB(targetEquipoId)) {
          throw new EquipoStateConflictError(
            'El equipo seleccionado ya tiene un préstamo activo en bitácora.'
          );
        }

        // Verificar que entregar "ahora" hasta la devolución estimada (incluyendo entregas tardías
        // dentro de la tolerancia) no se traslape con otra reservación Aprobada hoy
        const nowMs = nowCheck.getTime();
        const estReturnMs = computeDeliveryEstimatedReturnMs(
          effectiveFechaUso,
          effectiveHoraInicio,
          effectiveHoraFin,
          nowMs
        );
        const todaysApprovals = await directus.getItems<ReservacionRow>('reservaciones', {
          'filter[equipo_id][_eq]': targetEquipoId,
          'filter[estado][_eq]': 'Aprobada',
          'filter[fecha_uso][_eq]': effectiveFechaUso,
        });
        const conflictsWithOtherToday = todaysApprovals.find((r) => {
          if (r.id === id) return false;
          const resDate = String(r.fecha_uso || '').split('T')[0];
          if (resDate !== effectiveFechaUso) return false;
          if (isReservacionExpired(resDate, r.hora_fin, nowCheck)) return false;
          const rStartMs = new Date(
            mexicoLocalToUtcIso(resDate, String(r.hora_inicio || '08:00').slice(0, 5))
          ).getTime();
          const rEndMs = new Date(
            mexicoLocalToUtcIso(resDate, String(r.hora_fin || '20:00').slice(0, 5))
          ).getTime();
          if (Number.isNaN(estReturnMs) || Number.isNaN(rStartMs) || Number.isNaN(rEndMs)) {
            return false;
          }
          return nowMs < rEndMs && rStartMs < estReturnMs;
        });
        if (conflictsWithOtherToday) {
          throw new EquipoStateConflictError(
            `No se puede entregar este equipo en este momento porque entra en conflicto con otra reservación aprobada hoy (${conflictsWithOtherToday.folio}, ${String(conflictsWithOtherToday.hora_inicio).slice(0, 5)}-${String(conflictsWithOtherToday.hora_fin).slice(0, 5)}).`
          );
        }

        // Si esta misma reservación ya estaba Aprobada con ese equipo, transiciona Reservado -> En uso.
        // De lo contrario, exige que el equipo esté Disponible para no apropiarse de la reserva de otro usuario.
        const ownedReservation = prevEstado === 'Aprobada' && existing.equipo_id === targetEquipoId;
        await transitionEquipoStatusInDB(targetEquipoId, 'En uso', {
          allowFrom: ownedReservation ? ['Reservado', 'Disponible'] : ['Disponible'],
          contextLabel: 'registrar entrega de reservación',
        });
      }
    } else if (nextEstado === 'Rechazada') {
      // Rechazar una solicitud Pendiente NO debe tocar jamás el estado del equipo.
      // Solo libera si esta misma reservación ya estaba Aprobada (tenía el equipo en Reservado)
      // y no existe otro préstamo activo ni otra reservación que lo posea.
      if (prevEstado === 'Aprobada' && existing.equipo_id === targetEquipoId) {
        const currentEq = await directus.getItemById<EquipoRow>('equipos', targetEquipoId);
        const hasLoan = await hasActiveBitacoraLoanInDB(targetEquipoId);
        if (currentEq && currentEq.estado === 'Reservado' && !hasLoan) {
          const releaseTarget = await resolveReleaseTargetStatus(targetEquipoId, false, id);
          if (releaseTarget !== 'Reservado') {
            await transitionEquipoStatusInDB(targetEquipoId, releaseTarget, {
              allowFrom: ['Reservado'],
              contextLabel: 'liberar equipo de reservación rechazada',
            });
          }
        }
      }
    } else if (nextEstado === 'Completada') {
      // Solo libera el equipo si esta misma reservación estaba Aprobada (las En uso se cierran por Bitácora)
      if (prevEstado === 'Aprobada' && existing.equipo_id === targetEquipoId) {
        const currentEq = await directus.getItemById<EquipoRow>('equipos', targetEquipoId);
        const hasLoan = await hasActiveBitacoraLoanInDB(targetEquipoId);
        if (currentEq && !hasLoan && currentEq.estado === 'Reservado') {
          const otherInUse = await directus.getItems<ReservacionRow>('reservaciones', {
            'filter[equipo_id][_eq]': targetEquipoId,
            'filter[estado][_in]': 'Aprobada,En uso',
          });
          if (!otherInUse.some((r) => r.id !== id && (r.estado === 'En uso' || !isReservacionExpired(r.fecha_uso, r.hora_fin, nowCheck)))) {
            const releaseTarget = await resolveReleaseTargetStatus(targetEquipoId, false, id);
            if (releaseTarget !== 'Reservado') {
              await transitionEquipoStatusInDB(targetEquipoId, releaseTarget, {
                allowFrom: ['Reservado'],
                contextLabel: 'completar reservación',
              });
            }
          }
        }
      }
    }
  }

  const payload: Partial<ReservacionRow> = {};
  if (update.estado !== undefined) payload.estado = update.estado;
  if (update.equipoId !== undefined) payload.equipo_id = update.equipoId || null;
  if (update.codigoPlaiAsignado !== undefined)
    payload.codigo_plai_asignado = update.codigoPlaiAsignado || null;
  if (update.accesoriosIncluidos !== undefined)
    payload.accesorios_incluidos = update.accesoriosIncluidos;
  if (update.condicionSalida !== undefined) payload.condicion_salida = update.condicionSalida;
  if (update.observacionesAdmin !== undefined)
    payload.observaciones_admin = update.observacionesAdmin;
  if (update.aprobadoPor !== undefined) payload.aprobado_por = update.aprobadoPor;
  if (update.usuarioNombre !== undefined) payload.usuario_nombre = update.usuarioNombre;
  if (update.fechaUso !== undefined) payload.fecha_uso = update.fechaUso;
  if (update.horaInicio !== undefined) payload.hora_inicio = update.horaInicio;
  if (update.horaFin !== undefined) payload.hora_fin = update.horaFin;
  if (update.actividad !== undefined) payload.actividad = update.actividad;

  await directus.updateItem<ReservacionRow>('reservaciones', id, payload);

  // Sincronizar estado y horario en cursos_agenda cuando la reservación es de tipo 'curso'
  if (effectiveTipo === 'curso' && existing.folio) {
    const cursoEstado = mapReservacionEstadoToCursoEstado(nextEstado);
    const cursoPatch: Partial<CursoRow> = { estado: cursoEstado };
    if (update.fechaUso !== undefined) {
      cursoPatch.fecha = update.fechaUso;
    }
    if (update.horaInicio !== undefined || update.horaFin !== undefined) {
      cursoPatch.hora = `${effectiveHoraInicio} - ${effectiveHoraFin}`;
    }
    const existingCurso = await directus
      .getItemById<CursoRow>('cursos_agenda', existing.folio)
      .catch(() => null);
    if (existingCurso) {
      await directus.updateItem<CursoRow>('cursos_agenda', existing.folio, cursoPatch);
    }
  }

  return true;
}

// ====================================================================
// 5. INCIDENCIAS DE MANTENIMIENTO (colección: <prefix>incidencias)
// ====================================================================
export interface IncidenciaItem {
  id: string;
  folio: string;
  equipoId: string;
  codigoPlai: string;
  equipoNombre: string;
  origen: 'Devolución de Préstamo' | 'Revisión Periódica' | 'Reporte de Usuario' | 'Falla Operativa';
  tipoFalla: 'Hardware' | 'Software' | 'Calibración' | 'Daño Físico' | 'Accesorio Faltante' | 'Limpieza y Óptica';
  severidad: 'Baja' | 'Media' | 'Alta' | 'Crítica';
  descripcion: string;
  estado: 'Reportada' | 'En diagnóstico' | 'En reparación' | 'Esperando piezas' | 'Resuelta';
  tecnicoResponsable: string;
  fechaReporte: string;
  fechaResolucion?: string;
  accionesRealizadas?: string;
  createdAt?: string;
}

interface IncidenciaRow {
  id: string;
  folio: string;
  equipo_id: string;
  codigo_plai: string;
  equipo_nombre: string;
  origen: IncidenciaItem['origen'];
  tipo_falla: IncidenciaItem['tipoFalla'];
  severidad: IncidenciaItem['severidad'];
  descripcion: string;
  estado: IncidenciaItem['estado'];
  tecnico_responsable: string;
  fecha_reporte: string;
  fecha_resolucion?: string | null;
  acciones_realizadas?: string | null;
  date_created?: string | null;
}

export async function getIncidenciasFromDB(): Promise<IncidenciaItem[]> {
  const rows = await directus.getItems<IncidenciaRow>('incidencias', {
    sort: '-fecha_reporte',
  });
  return rows.map((r) => ({
    id: r.id,
    folio: r.folio,
    equipoId: r.equipo_id,
    codigoPlai: r.codigo_plai,
    equipoNombre: r.equipo_nombre,
    origen: r.origen,
    tipoFalla: r.tipo_falla,
    severidad: r.severidad,
    descripcion: r.descripcion,
    estado: r.estado,
    tecnicoResponsable: r.tecnico_responsable,
    fechaReporte: formatTimestamp(r.fecha_reporte),
    fechaResolucion: r.fecha_resolucion ? formatTimestamp(r.fecha_resolucion) : undefined,
    accionesRealizadas: r.acciones_realizadas || undefined,
    createdAt: r.date_created || undefined,
  }));
}

export async function insertIncidenciaInDB(incidencia: IncidenciaItem): Promise<boolean> {
  let shouldMoveToMaintenance = false;

  if (incidencia.equipoId) {
    const currentEq = await directus.getItemById<EquipoRow>('equipos', incidencia.equipoId);
    if (!currentEq) {
      throw new EntityNotFoundError(
        `No se encontró el equipo "${incidencia.codigoPlai || incidencia.equipoId}" en el inventario.`
      );
    }

    if (incidencia.estado !== 'Resuelta') {
      // Solo transicionar a "En mantenimiento" si el equipo está libre (Disponible, Fuera de servicio
      // o un "Reservado" caducado sin reservación vigente) y sin préstamo ni reservación activa.
      const hasLoan = await hasActiveBitacoraLoanInDB(incidencia.equipoId);
      const hasReserva = await hasActiveReservacionForEquipoInDB(incidencia.equipoId);
      if (
        !hasLoan &&
        !hasReserva &&
        (currentEq.estado === 'Disponible' ||
          currentEq.estado === 'Fuera de servicio' ||
          currentEq.estado === 'Reservado')
      ) {
        shouldMoveToMaintenance = true;
      }
    }
  }

  await directus.createItem<IncidenciaRow>('incidencias', {
    id: incidencia.id,
    folio: incidencia.folio,
    equipo_id: incidencia.equipoId,
    codigo_plai: incidencia.codigoPlai,
    equipo_nombre: incidencia.equipoNombre,
    origen: incidencia.origen,
    tipo_falla: incidencia.tipoFalla,
    severidad: incidencia.severidad,
    descripcion: incidencia.descripcion,
    estado: incidencia.estado || 'Reportada',
    tecnico_responsable: incidencia.tecnicoResponsable,
    fecha_reporte: toIsoTimestamp(incidencia.fechaReporte),
    fecha_resolucion: incidencia.fechaResolucion ? toIsoTimestamp(incidencia.fechaResolucion) : null,
    acciones_realizadas: incidencia.accionesRealizadas || null,
  });

  if (shouldMoveToMaintenance && incidencia.equipoId) {
    await transitionEquipoStatusInDB(incidencia.equipoId, 'En mantenimiento', {
      allowFrom: ['Disponible', 'Fuera de servicio', 'Reservado'],
      contextLabel: 'registrar incidencia de mantenimiento',
    });
  }

  return true;
}

export async function updateIncidenciaStatusInDB(
  id: string,
  estado: IncidenciaItem['estado'],
  accionesRealizadas?: string
): Promise<boolean> {
  const existing = await directus.getItemById<IncidenciaRow>('incidencias', id);
  if (!existing) {
    return false;
  }

  const equipoId = existing.equipo_id;
  const currentEq = equipoId ? await directus.getItemById<EquipoRow>('equipos', equipoId) : null;

  // Si se reabre una incidencia ya resuelta (o se mueve a un estado abierto), impedir
  // corromper un equipo que actualmente está prestado ("En uso") o "Reservado".
  if (estado !== 'Resuelta' && equipoId && currentEq) {
    const isReopening = existing.estado === 'Resuelta';
    const hasLoan = await hasActiveBitacoraLoanInDB(equipoId);
    const hasReserva = await hasActiveReservacionForEquipoInDB(equipoId);

    if (
      isReopening &&
      (currentEq.estado === 'En uso' || currentEq.estado === 'Reservado' || hasLoan || hasReserva)
    ) {
      throw new EquipoStateConflictError(
        `No se puede reabrir la incidencia porque el equipo ${currentEq.codigo_plai} se encuentra actualmente "${currentEq.estado}" o tiene un préstamo/reservación activa.`
      );
    }

    if (
      !hasLoan &&
      !hasReserva &&
      (currentEq.estado === 'Disponible' || currentEq.estado === 'Fuera de servicio')
    ) {
      await transitionEquipoStatusInDB(equipoId, 'En mantenimiento', {
        allowFrom: ['Disponible', 'Fuera de servicio'],
        contextLabel: 'actualizar incidencia de mantenimiento',
      });
    }
  }

  const payload: Partial<IncidenciaRow> = {
    estado,
    fecha_resolucion: estado === 'Resuelta' ? new Date().toISOString() : null,
  };
  if (accionesRealizadas !== undefined) payload.acciones_realizadas = accionesRealizadas;

  await directus.updateItem<IncidenciaRow>('incidencias', id, payload);

  // Al resolver la incidencia, liberar el equipo de "En mantenimiento" usando la misma regla
  // que las devoluciones (`resolveReleaseTargetStatus`):
  // 1. Si aún quedan otras incidencias abiertas o hay préstamo activo -> no tocar.
  // 2. Si tiene una reservación futura Aprobada vigente -> pasar a "Reservado" (evita atorarse en mantenimiento).
  // 3. En caso contrario -> pasar a "Disponible".
  if (estado === 'Resuelta' && equipoId && currentEq && currentEq.estado === 'En mantenimiento') {
    const otherOpen = await hasOpenIncidenciasForEquipoInDB(equipoId, id);
    const hasLoan = await hasActiveBitacoraLoanInDB(equipoId);

    if (!otherOpen && !hasLoan) {
      const targetStatus = await resolveReleaseTargetStatus(equipoId, false);
      if (targetStatus !== 'En mantenimiento') {
        await transitionEquipoStatusInDB(equipoId, targetStatus, {
          allowFrom: ['En mantenimiento'],
          contextLabel: 'resolver incidencia de mantenimiento',
        });
      }
    }
  }

  return true;
}

/**
 * Si un equipo ya tiene una incidencia abierta y en una devolución se captura una nueva
 * descripción de falla, anexa esa información a la incidencia abierta existente para no perderla.
 */
export async function appendNoteToOpenIncidenciaInDB(
  equipoId: string,
  note: string
): Promise<boolean> {
  const cleanNote = note.trim();
  if (!equipoId || !cleanNote) return false;

  const incidencias = await directus.getItems<IncidenciaRow>('incidencias', {
    'filter[equipo_id][_eq]': equipoId,
  });
  const openInc = incidencias.find((inc) => inc.estado !== 'Resuelta');
  if (!openInc) return false;

  const nextDesc = openInc.descripcion
    ? `${openInc.descripcion}\n[Reporte adicional en devolución]: ${cleanNote}`
    : cleanNote;

  await directus.updateItem<IncidenciaRow>('incidencias', openInc.id, {
    descripcion: nextDesc,
  });
  return true;
}

// ====================================================================
// 6. DIRECTORIO DE USUARIOS (colección: <prefix>usuarios — sin contraseñas; auth vive en Keycloak)
// ====================================================================
export interface UsuarioItem {
  id: string;
  name: string;
  email: string;
  role: 'Administrador' | 'Colaborador' | 'Usuario Final';
  status: 'Activo' | 'Inactivo';
  dependencia?: string;
  telefono?: string;
  lastLogin: string;
  reservations: number;
}

interface UsuarioRow {
  id: string;
  nombre: string;
  email: string;
  rol: 'admin' | 'colaborador' | 'usuario';
  estado: 'Activo' | 'Inactivo';
  telefono?: string | null;
  dependencia?: string | null;
  ultimo_login?: string | null;
}

function mapDbRoleToLabel(rol: string): UsuarioItem['role'] {
  if (rol === 'admin') return 'Administrador';
  if (rol === 'colaborador') return 'Colaborador';
  return 'Usuario Final';
}

function mapLabelToDbRole(role: UsuarioItem['role']): 'admin' | 'colaborador' | 'usuario' {
  if (role === 'Administrador') return 'admin';
  if (role === 'Colaborador') return 'colaborador';
  return 'usuario';
}

export async function getUsuariosFromDB(): Promise<UsuarioItem[]> {
  const [rows, reservaciones] = await Promise.all([
    directus.getItems<UsuarioRow>('usuarios', { sort: 'nombre' }),
    directus.getItems<ReservacionRow>('reservaciones'),
  ]);

  const countByEmail = new Map<string, number>();
  for (const r of reservaciones) {
    const key = r.usuario_email.toLowerCase();
    countByEmail.set(key, (countByEmail.get(key) || 0) + 1);
  }

  return rows.map((u) => ({
    id: u.id,
    name: u.nombre,
    email: u.email,
    role: mapDbRoleToLabel(u.rol),
    status: u.estado === 'Inactivo' ? 'Inactivo' : 'Activo',
    dependencia: u.dependencia || undefined,
    telefono: u.telefono || undefined,
    lastLogin: u.ultimo_login ? formatTimestamp(u.ultimo_login) : 'Administrado por Keycloak',
    reservations: countByEmail.get(u.email.toLowerCase()) || 0,
  }));
}

export async function upsertUsuarioInDB(user: UsuarioItem): Promise<UsuarioItem> {
  const dbRol = mapLabelToDbRole(user.role);
  try {
    await directus.upsertItem<UsuarioRow>('usuarios', user.id, {
      id: user.id,
      nombre: user.name,
      email: user.email.toLowerCase(),
      rol: dbRol,
      estado: user.status,
      telefono: user.telefono || null,
      dependencia: user.dependencia || 'Comunidad PLAi',
    });
  } catch (error) {
    if (isDirectusUniqueConstraintError(error)) {
      throw new EquipoStateConflictError(
        `Ya existe un usuario registrado con el correo "${user.email.toLowerCase()}".`
      );
    }
    throw error;
  }
  return {
    id: user.id,
    name: user.name,
    email: user.email.toLowerCase(),
    role: user.role,
    status: user.status,
    dependencia: user.dependencia,
    telefono: user.telefono,
    lastLogin: user.lastLogin,
    reservations: user.reservations,
  };
}

/**
 * Sincroniza automáticamente un usuario autenticado por Keycloak en `<prefix>usuarios`.
 * - Si el usuario ya existe y está marcado como `Inactivo`, devuelve `{ allowed: false }`
 *   para bloquear su acceso al laboratorio.
 * - Si existe y está `Activo`, actualiza nombre, rol (desde Keycloak) y `ultimo_login`.
 * - Si no existe, lo registra automáticamente para que aparezca en el directorio operativo.
 */
export async function syncKeycloakUserInDB(params: {
  id: string;
  name: string;
  email: string;
  role: 'admin' | 'colaborador' | 'usuario';
  emailVerified?: boolean;
}): Promise<{ allowed: boolean; status: 'Activo' | 'Inactivo'; reason?: 'inactive' | 'email_unverified' }> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const nowIso = new Date().toISOString();

  // Seguridad: todo inicio de sesión exige correo verificado en Keycloak (email_verified === true)
  if (!params.emailVerified) {
    return { allowed: false, status: 'Inactivo', reason: 'email_unverified' };
  }

  // 1. Buscar primero por ID exacto (`sub` de Keycloak)
  let existing = await directus.getItemById<UsuarioRow>('usuarios', params.id);

  // 2. Si no existe por `sub`, comprobar si existe un perfil pre-registrado por correo.
  if (!existing) {
    const byEmail = await directus.getItems<UsuarioRow>('usuarios', {
      'filter[email][_eq]': normalizedEmail,
      limit: 1,
    });
    const preRegistered = byEmail[0] ?? null;
    if (preRegistered) {
      if (preRegistered.estado === 'Inactivo') {
        return { allowed: false, status: 'Inactivo', reason: 'inactive' };
      }
      existing = preRegistered;
    }
  }

  if (existing) {
    if (existing.estado === 'Inactivo') {
      return { allowed: false, status: 'Inactivo', reason: 'inactive' };
    }
    await directus.updateItem<UsuarioRow>('usuarios', existing.id, {
      nombre: params.name,
      rol: params.role,
      ultimo_login: nowIso,
    });
    return { allowed: true, status: 'Activo' };
  }

  await directus.createItem<UsuarioRow>('usuarios', {
    id: params.id,
    nombre: params.name,
    email: normalizedEmail,
    rol: params.role,
    estado: 'Activo',
    dependencia: 'Comunidad PLAi',
    ultimo_login: nowIso,
  });

  return { allowed: true, status: 'Activo' };
}

/**
 * Verifica si un usuario autenticado sigue habilitado (`Activo`) en el directorio local.
 * Si un administrador lo marcó como `Inactivo`, revoca inmediatamente el acceso a las APIs.
 */
export async function isUsuarioActiveInDB(email: string, id?: string): Promise<boolean> {
  const normalizedEmail = email.trim().toLowerCase();
  if (id) {
    const byId = await directus.getItemById<UsuarioRow>('usuarios', id);
    if (byId) return byId.estado !== 'Inactivo';
  }
  const byEmail = await directus.getItems<UsuarioRow>('usuarios', {
    'filter[email][_eq]': normalizedEmail,
    limit: 1,
  });
  if (byEmail[0]) {
    return byEmail[0].estado !== 'Inactivo';
  }
  return true;
}

/**
 * Resuelve el `usuarioId` (`sub` de Keycloak) que debe guardarse en una reservación:
 * - Si el correo del solicitante coincide con el usuario en sesión, usa `sessionUser.id`.
 * - Si un administrador o colaborador registra la reservación a nombre de otra persona,
 *   busca el correo en `<prefix>usuarios`; si no tiene un `sub` de Keycloak registrado,
 *   devuelve `undefined` para no guardar el `usuarioId` del administrador con el correo de otro usuario.
 */
export async function resolveTitularUsuarioIdInDB(
  titularEmail: string,
  sessionUser: { id?: string; email: string }
): Promise<string | undefined> {
  const cleanTitular = (titularEmail || '').trim().toLowerCase();
  const cleanSession = (sessionUser.email || '').trim().toLowerCase();
  if (!cleanTitular) return undefined;
  if (cleanTitular === cleanSession) {
    return sessionUser.id || undefined;
  }
  try {
    const matches = await directus.getItems<UsuarioRow>('usuarios', {
      'filter[email][_eq]': cleanTitular,
      limit: 1,
    });
    const found = matches[0];
    if (found?.id && !found.id.startsWith('usr-')) {
      return found.id;
    }
  } catch {
    // Si la colección usuarios no está disponible en pruebas parciales, dejar vacío
  }
  return undefined;
}

// ====================================================================
// 7. CURSOS Y AGENDA (colección: <prefix>cursos_agenda)
// ====================================================================
export interface CursoAgendaItem {
  id: string;
  titulo: string;
  tipo: string;
  fecha: string;
  hora: string;
  lugar: string;
  asistentes: number;
  estado: 'Confirmado' | 'En revisión' | 'Finalizado' | 'Cancelado';
  icon: string;
  instructor: string;
  descripcion: string;
  solicitanteNombre?: string;
  solicitanteEmail?: string;
  institucion?: string;
}

export function mapReservacionEstadoToCursoEstado(
  estado: ReservacionItem['estado']
): CursoAgendaItem['estado'] {
  switch (estado) {
    case 'Aprobada':
    case 'En uso':
      return 'Confirmado';
    case 'Completada':
      return 'Finalizado';
    case 'Rechazada':
    case 'Vencida':
      return 'Cancelado';
    case 'Pendiente':
    default:
      return 'En revisión';
  }
}

interface CursoRow {
  id: string;
  titulo: string;
  tipo: string;
  fecha: string;
  hora: string;
  lugar: string;
  asistentes: number;
  estado: CursoAgendaItem['estado'];
  icon?: string | null;
  instructor: string;
  descripcion: string;
  solicitante_nombre?: string | null;
  solicitante_email?: string | null;
  institucion?: string | null;
}

export async function getCursosFromDB(): Promise<CursoAgendaItem[]> {
  const rows = await directus.getItems<CursoRow>('cursos_agenda', { sort: 'fecha' });
  return rows.map((r) => ({
    id: r.id,
    titulo: r.titulo,
    tipo: r.tipo,
    fecha: String(r.fecha).split('T')[0],
    hora: r.hora,
    lugar: r.lugar,
    asistentes: Number(r.asistentes || 1),
    estado: r.estado,
    icon: r.icon || '🎓',
    instructor: r.instructor,
    descripcion: r.descripcion,
    solicitanteNombre: r.solicitante_nombre || undefined,
    solicitanteEmail: r.solicitante_email || undefined,
    institucion: r.institucion || undefined,
  }));
}

export function parseCourseTimeRange(rawHora?: string): { horaInicio: string; horaFin: string } {
  const matches = (rawHora || '').match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g);
  if (matches && matches.length >= 2) {
    const [startRaw, endRaw] = matches;
    const padTime = (t: string) => {
      const [h, m] = t.split(':');
      return `${h.padStart(2, '0')}:${m}`;
    };
    const start = padTime(startRaw);
    const end = padTime(endRaw);
    if (end > start) {
      return { horaInicio: start, horaFin: end };
    }
  }
  if (matches && matches.length === 1) {
    const [hStr, mStr] = matches[0].split(':');
    const h = Number(hStr);
    const m = Number(mStr);
    const start = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    const endTotal = Math.min(h * 60 + m + 120, LAB_CLOSING_MINUTES);
    const end = `${String(Math.floor(endTotal / 60)).padStart(2, '0')}:${String(endTotal % 60).padStart(2, '0')}`;
    if (end > start) {
      return { horaInicio: start, horaFin: end };
    }
  }
  return { horaInicio: '10:00', horaFin: '12:00' };
}

export async function insertCursoInDB(
  curso: CursoAgendaItem,
  usuarioId?: string,
  espacioId?: string
): Promise<CursoAgendaItem> {
  await directus.createItem<CursoRow>('cursos_agenda', {
    id: curso.id,
    titulo: curso.titulo,
    tipo: curso.tipo,
    fecha: curso.fecha,
    hora: curso.hora,
    lugar: curso.lugar,
    asistentes: curso.asistentes,
    estado: curso.estado,
    icon: curso.icon || '🎓',
    instructor: curso.instructor,
    descripcion: curso.descripcion,
    solicitante_nombre: curso.solicitanteNombre || null,
    solicitante_email: curso.solicitanteEmail || null,
    institucion: curso.institucion || null,
  });

  const { horaInicio, horaFin } = parseCourseTimeRange(curso.hora);
  const cleanEspacioId = espacioId?.trim();
  const spaceKey = cleanEspacioId ? `ESPACIO-${cleanEspacioId.toUpperCase()}` : undefined;

  try {
    await insertReservacionInDB({
      id: generateEntityId('res'),
      folio: curso.id,
      tipo: 'curso',
      categoriaId: curso.titulo.toLowerCase().includes('rob')
        ? 'robotica'
        : curso.titulo.toLowerCase().includes('impres')
        ? 'fabricacion-digital'
        : 'realidad-virtual',
      ...(spaceKey ? { codigoPlaiAsignado: spaceKey } : {}),
      usuarioId,
      usuarioNombre: curso.solicitanteNombre || 'Solicitante Institucional',
      usuarioEmail: curso.solicitanteEmail || '',
      usuarioInstitucion: curso.institucion || curso.tipo,
      fechaUso: curso.fecha,
      horaInicio,
      horaFin,
      actividad: `[CURSO / VISITA] ${curso.titulo} (${curso.asistentes} asistentes) — ${curso.descripcion}`,
      estado: 'Pendiente',
      observacionesAdmin: `Solicitud de curso/visita para ${curso.institucion || 'institución'} (${curso.asistentes} participantes).`,
    });
  } catch (reservaError) {
    // Compensación: si falla crear la reservación vinculada, no dejar el curso huérfano en "En revisión"
    try {
      await directus.deleteItem('cursos_agenda', curso.id);
    } catch {
      await directus
        .updateItem<CursoRow>('cursos_agenda', curso.id, { estado: 'Cancelado' })
        .catch(() => {});
    }
    throw reservaError;
  }

  return curso;
}

// ====================================================================
// 8. ESPACIOS FÍSICOS (colección: <prefix>espacios)
// ====================================================================
export interface EspacioItem {
  id: string;
  nombre: string;
  tipo: string;
  capacidad: number;
  ubicacion: string;
  descripcion: string;
  caracteristicas: string[];
  color: string;
  estado: 'Disponible' | 'Ocupado' | 'Mantenimiento';
}

interface EspacioRow {
  id: string;
  nombre: string;
  tipo?: string | null;
  capacidad?: number | null;
  ubicacion?: string | null;
  descripcion?: string | null;
  caracteristicas?: string[] | string | null;
  color?: string | null;
  estado?: EspacioItem['estado'] | null;
}

function mapEspacioRow(row: EspacioRow): EspacioItem {
  return {
    id: row.id,
    nombre: row.nombre,
    tipo: row.tipo || 'Espacio Institucional',
    capacidad: Number(row.capacidad ?? 20),
    ubicacion: row.ubicacion || 'Torre C, Ciudad Creativa Digital, Guadalajara',
    descripcion: row.descripcion || '',
    caracteristicas: parseStringArray(row.caracteristicas, []),
    color: row.color || '#0086ff',
    estado:
      row.estado === 'Ocupado' || row.estado === 'Mantenimiento'
        ? row.estado
        : 'Disponible',
  };
}

export async function getEspaciosFromDB(): Promise<EspacioItem[]> {
  const rows = await directus.getItems<EspacioRow>('espacios', { sort: 'nombre' });
  return rows.map(mapEspacioRow);
}

export async function getEspacioByIdFromDB(id: string): Promise<EspacioItem | null> {
  const row = await directus.getItemById<EspacioRow>('espacios', id);
  return row ? mapEspacioRow(row) : null;
}

// ====================================================================
// 9. CONFIGURACIÓN GENERAL DEL SISTEMA (colección: <prefix>configuracion)
// ====================================================================
export interface SystemConfig {
  labName: string;
  labLocation: string;
  adminEmail: string;
  maintenanceAlertDays: number;
  allowPublicView: boolean;
  requireApproval: boolean;
  maxReservationHours: number;
  maxAdvanceDays: number;
  categorias: string[];
}

const initialSystemConfig: SystemConfig = {
  labName: 'PLAi — Laboratorio de Innovación, Robótica y Tecnologías Inmersivas',
  labLocation: 'Torre C, Ciudad Creativa Digital, Guadalajara, Jalisco',
  adminEmail: 'plai.ayuda@plai.mx',
  maintenanceAlertDays: 30,
  allowPublicView: true,
  requireApproval: true,
  maxReservationHours: 2,
  maxAdvanceDays: 14,
  categorias: [
    'Realidad Virtual',
    'Robótica',
    'Fabricación digital',
    'Drones',
    'Cómputo',
  ],
};

interface ConfigRow {
  id: string;
  valor: SystemConfig;
}

export async function getSystemConfigFromDB(): Promise<SystemConfig> {
  const row = await directus.getItemById<ConfigRow>('configuracion', 'general');
  if (row?.valor) {
    return { ...initialSystemConfig, ...row.valor };
  }
  return { ...initialSystemConfig };
}

export async function saveSystemConfigInDB(cfg: SystemConfig): Promise<SystemConfig> {
  await directus.upsertItem<ConfigRow>('configuracion', 'general', {
    id: 'general',
    valor: cfg,
  });
  return cfg;
}
