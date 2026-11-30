import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { spaceRequestSchema } from '../../../lib/validations/schemas';
import { logger } from '../../../lib/logger';
import {
  findOverlappingSpaceReservationInDB,
  getEspacioByIdFromDB,
  getSystemConfigFromDB,
  insertReservacionInDB,
  resolveTitularUsuarioIdInDB,
  ReservacionItem,
} from '../../../lib/db';
import { DirectusError } from '../../../lib/directus';
import { requireSession, isStaffRole } from '../../../lib/authGuard';
import { generateEntityId, generateFolio } from '../../../lib/folio';
import { addDaysToYmd, getMexicoNowHm, getMexicoTodayYmd } from '../../../lib/dateMexico';
import { normalizeReservacionTipo } from '../../../lib/reservationState';
import {
  checkRateLimit,
  getClientIp,
  createRateLimitResponse,
  RATE_LIMIT_MUTATION,
} from '../../../lib/rateLimit';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const reqId = req.headers.get('x-request-id') || `req-${crypto.randomUUID()}`;
  const ip = getClientIp(req);

  const rate = checkRateLimit(`espacio_route:${ip}`, RATE_LIMIT_MUTATION);
  if (!rate.success) {
    logger.warn('Rate limit excedido en POST /api/solicitudes-espacios', {
      reqId,
      path: '/api/solicitudes-espacios',
      ip,
      status: 429,
    });
    return createRateLimitResponse(rate);
  }

  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = spaceRequestSchema.safeParse(body);

    if (!parsed.success) {
      logger.warn('Validación de solicitud de espacio fallida', {
        reqId,
        path: '/api/solicitudes-espacios',
        status: 400,
        errors: parsed.error.flatten().fieldErrors,
      });

      return NextResponse.json(
        {
          success: false,
          message: 'Datos de solicitud de espacio inválidos.',
          errors: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    // Validar fecha contra hoy (CDMX) y maxAdvanceDays de configuración
    const sysConfig = await getSystemConfigFromDB();
    const todayMexico = getMexicoTodayYmd();
    if (parsed.data.fecha < todayMexico) {
      return NextResponse.json(
        {
          success: false,
          message: 'No es posible solicitar espacios en fechas pasadas.',
          errors: { fecha: ['La fecha no puede ser anterior al día de hoy.'] },
        },
        { status: 400 }
      );
    }

    if (parsed.data.fecha === todayMexico && parsed.data.hora < getMexicoNowHm()) {
      return NextResponse.json(
        {
          success: false,
          message: 'No es posible solicitar un espacio en una hora que ya transcurrió el día de hoy.',
          errors: {
            hora: ['Selecciona una hora igual o posterior a la hora actual.'],
          },
        },
        { status: 400 }
      );
    }

    const maxAdvanceDays = Math.max(1, Number(sysConfig.maxAdvanceDays || 14));
    const maxAllowedDate = addDaysToYmd(todayMexico, maxAdvanceDays);
    if (parsed.data.fecha > maxAllowedDate) {
      return NextResponse.json(
        {
          success: false,
          message: `Las solicitudes de espacio pueden realizarse con hasta ${maxAdvanceDays} días de anticipación.`,
          errors: {
            fecha: [`La fecha excede el límite máximo de ${maxAdvanceDays} días de anticipación.`],
          },
        },
        { status: 400 }
      );
    }

    // Verificar contra la colección real `espacios` en Directus
    const espacio = await getEspacioByIdFromDB(parsed.data.espacioId);
    if (!espacio) {
      return NextResponse.json(
        {
          success: false,
          message: `El espacio "${parsed.data.espacioId}" no existe en el catálogo institucional de PLAi.`,
          errors: {
            espacioId: ['El espacio seleccionado no existe en el catálogo de PLAi.'],
          },
        },
        { status: 400 }
      );
    }

    if (espacio.estado !== 'Disponible') {
      return NextResponse.json(
        {
          success: false,
          message: `El espacio "${espacio.nombre}" se encuentra actualmente "${espacio.estado}" y no admite nuevas solicitudes.`,
          errors: {
            espacioId: [`El espacio se encuentra "${espacio.estado}".`],
          },
        },
        { status: 409 }
      );
    }

    const folio = generateFolio('ESP');
    const espacioNombre = espacio.nombre;
    const catSlug = parsed.data.espacioId.includes('robot')
      ? 'robotica'
      : parsed.data.espacioId.includes('vr')
      ? 'realidad-virtual'
      : parsed.data.espacioId.includes('maker') || parsed.data.espacioId.includes('fab')
      ? 'fabricacion-digital'
      : 'computo-multimedia';

    const maxReservationHours = Math.max(1, Math.min(8, Number(sysConfig.maxReservationHours || 2)));
    const [h, m] = parsed.data.hora.split(':').map(Number);
    const startMinutes = h * 60 + m;
    const OPENING_MINUTES = 8 * 60; // 08:00
    const MAX_START_MINUTES = 19 * 60 + 30; // 19:30 (alineado con max="19:30" del formulario)
    const CLOSING_MINUTES = 20 * 60; // 20:00

    if (startMinutes < OPENING_MINUTES || startMinutes > MAX_START_MINUTES) {
      return NextResponse.json(
        {
          success: false,
          message: 'El horario permitido para solicitudes de espacio es de 08:00 a 19:30 (cierre a las 20:00).',
          errors: {
            hora: ['Selecciona una hora de inicio entre 08:00 y 19:30 (el laboratorio cierra a las 20:00).'],
          },
        },
        { status: 400 }
      );
    }

    const endMinutes = Math.min(startMinutes + maxReservationHours * 60, CLOSING_MINUTES);
    const endH = Math.floor(endMinutes / 60);
    const endM = endMinutes % 60;
    const horaFin = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
    const spaceKey = `ESPACIO-${parsed.data.espacioId.toUpperCase()}`;

    const overlappingSpace = await findOverlappingSpaceReservationInDB({
      spaceKey,
      fechaUso: parsed.data.fecha,
      horaInicio: parsed.data.hora,
      horaFin,
    });

    if (overlappingSpace) {
      const isCourseConflict = normalizeReservacionTipo(overlappingSpace.tipo) === 'curso';
      return NextResponse.json(
        {
          success: false,
          message: isCourseConflict
            ? `Las instalaciones ya tienen un curso o visita institucional confirmada en esa fecha y horario (${String(overlappingSpace.hora_inicio).slice(0, 5)} a ${String(overlappingSpace.hora_fin).slice(0, 5)}).`
            : `El espacio "${espacioNombre}" ya se encuentra reservado en esa fecha y horario (${String(overlappingSpace.hora_inicio).slice(0, 5)} a ${String(overlappingSpace.hora_fin).slice(0, 5)}).`,
          errors: {
            hora: [
              isCourseConflict
                ? 'Existe un curso o visita confirmada en el laboratorio en ese horario.'
                : 'El espacio ya cuenta con una reservación aprobada en ese horario.',
            ],
          },
        },
        { status: 409 }
      );
    }

    const authoritativeEmail = isStaffRole(auth.user.role)
      ? parsed.data.email
      : auth.user.email;
    const titularUsuarioId = await resolveTitularUsuarioIdInDB(authoritativeEmail, auth.user);

    const nuevaReservaEspacio: ReservacionItem = {
      id: generateEntityId('esp'),
      folio,
      tipo: 'espacio',
      categoriaId: catSlug,
      codigoPlaiAsignado: spaceKey,
      usuarioId: titularUsuarioId,
      usuarioNombre: parsed.data.nombreSolicitante,
      usuarioEmail: authoritativeEmail,
      usuarioTelefono: parsed.data.telefono || undefined,
      usuarioInstitucion: parsed.data.institucion || parsed.data.nombreSolicitante,
      fechaUso: parsed.data.fecha,
      horaInicio: parsed.data.hora,
      horaFin,
      actividad: `[ESPACIO: ${espacioNombre}] ${parsed.data.proposito}`,
      estado: 'Pendiente',
      accesoriosIncluidos: 'Proyector 4K, Audio, Conectividad Wi-Fi Dedicada',
      condicionSalida: 'Excelente',
      observacionesAdmin: `Solicitud de espacio físico (${espacioNombre}). Contacto: ${parsed.data.telefono || authoritativeEmail}.`,
    };

    await insertReservacionInDB(nuevaReservaEspacio);

    logger.info('Solicitud de espacio validada y persistida en base de datos', {
      reqId,
      path: '/api/solicitudes-espacios',
      status: 201,
      folio,
      espacioId: parsed.data.espacioId,
      actor: auth.user.email,
    });

    return NextResponse.json(
      {
        success: true,
        message: 'Solicitud de espacio registrada exitosamente.',
        data: {
          id: folio,
          ...parsed.data,
          reserva: nuevaReservaEspacio,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof DirectusError && error.status === 503) {
      return NextResponse.json(
        { success: false, message: 'El servicio de solicitudes de espacio no está disponible temporalmente.' },
        { status: 503 }
      );
    }
    logger.error(
      'Error al procesar solicitud de espacio',
      { reqId, path: '/api/solicitudes-espacios' },
      error
    );
    return NextResponse.json(
      { success: false, message: 'Error interno del servidor.' },
      { status: 500 }
    );
  }
}
