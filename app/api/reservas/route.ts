import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { reservationSchema } from '../../../lib/validations/schemas';
import { logger } from '../../../lib/logger';
import {
  findOverlappingEquipmentReservationInDB,
  getEquiposFromDB,
  getSystemConfigFromDB,
  insertReservacionInDB,
  resolveTitularUsuarioIdInDB,
  ReservacionItem,
} from '../../../lib/db';
import { DirectusError } from '../../../lib/directus';
import { requireSession, isStaffRole } from '../../../lib/authGuard';
import { generateEntityId, generateFolio } from '../../../lib/folio';
import {
  addDaysToYmd,
  getMexicoNowHm,
  getMexicoTodayYmd,
  isMexicoWeekendYmd,
} from '../../../lib/dateMexico';
import {
  checkRateLimit,
  getClientIp,
  createRateLimitResponse,
  RATE_LIMIT_MUTATION,
} from '../../../lib/rateLimit';

export const dynamic = 'force-dynamic';

function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export async function POST(req: NextRequest) {
  const reqId = req.headers.get('x-request-id') || `req-${crypto.randomUUID()}`;
  const ip = getClientIp(req);

  const rate = checkRateLimit(`reserva_route:${ip}`, RATE_LIMIT_MUTATION);
  if (!rate.success) {
    logger.warn('Rate limit excedido en POST /api/reservas', {
      reqId,
      path: '/api/reservas',
      ip,
      status: 429,
    });
    return createRateLimitResponse(rate);
  }

  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = reservationSchema.safeParse(body);

    if (!parsed.success) {
      logger.warn('Validación de reservación fallida en servidor', {
        reqId,
        path: '/api/reservas',
        status: 400,
        errors: parsed.error.flatten().fieldErrors,
      });

      return NextResponse.json(
        {
          success: false,
          message: 'Los datos enviados no cumplen con las reglas normativas de reservación.',
          errors: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    // Aplicar configuración real del sistema en servidor: fechas pasadas, maxAdvanceDays y maxReservationHours
    const sysConfig = await getSystemConfigFromDB();
    const todayMexico = getMexicoTodayYmd();

    if (parsed.data.date < todayMexico) {
      return NextResponse.json(
        {
          success: false,
          message: 'No es posible registrar reservaciones en fechas pasadas.',
          errors: { date: ['La fecha de reservación no puede ser anterior a hoy.'] },
        },
        { status: 400 }
      );
    }

    if (isMexicoWeekendYmd(parsed.data.date)) {
      return NextResponse.json(
        {
          success: false,
          message: 'El laboratorio atiende de lunes a viernes. Selecciona un día hábil.',
          errors: { date: ['Las reservaciones solo están disponibles de lunes a viernes.'] },
        },
        { status: 400 }
      );
    }

    if (parsed.data.date === todayMexico && parsed.data.startTime < getMexicoNowHm()) {
      return NextResponse.json(
        {
          success: false,
          message: 'No es posible registrar reservaciones en una hora que ya transcurrió el día de hoy.',
          errors: {
            startTime: ['Selecciona una hora de inicio igual o posterior a la hora actual.'],
          },
        },
        { status: 400 }
      );
    }

    const maxAdvanceDays = Math.max(1, Number(sysConfig.maxAdvanceDays || 14));
    const maxAllowedDate = addDaysToYmd(todayMexico, maxAdvanceDays);
    if (parsed.data.date > maxAllowedDate) {
      return NextResponse.json(
        {
          success: false,
          message: `Las reservaciones solo pueden realizarse con hasta ${maxAdvanceDays} días de anticipación.`,
          errors: {
            date: [`La fecha excede el límite máximo de ${maxAdvanceDays} días de anticipación.`],
          },
        },
        { status: 400 }
      );
    }

    const LAB_OPENING_MINUTES = 9 * 60; // 09:00
    const LAB_CLOSING_MINUTES = 19 * 60; // 19:00
    const startMinutes = timeToMinutes(parsed.data.startTime);
    const endMinutes = timeToMinutes(parsed.data.endTime);

    if (startMinutes < LAB_OPENING_MINUTES || endMinutes > LAB_CLOSING_MINUTES) {
      return NextResponse.json(
        {
          success: false,
          message: 'El horario de atención del laboratorio es de lunes a viernes de 09:00 a 19:00 hrs.',
          errors: {
            startTime: ['El horario de atención para préstamos es de 09:00 a 19:00 hrs.'],
            endTime: ['La hora de fin no puede exceder las 19:00 hrs.'],
          },
        },
        { status: 400 }
      );
    }

    const maxReservationHours = Math.max(1, Number(sysConfig.maxReservationHours || 2));
    const durationMinutes = endMinutes - startMinutes;
    if (durationMinutes <= 0 || durationMinutes > maxReservationHours * 60) {
      return NextResponse.json(
        {
          success: false,
          message: `La duración máxima permitida por reservación es de ${maxReservationHours} hora(s).`,
          errors: {
            endTime: [
              `La duración máxima configurada para préstamos es de ${maxReservationHours} hora(s).`,
            ],
          },
        },
        { status: 400 }
      );
    }

    const allEquipos = await getEquiposFromDB();
    const device = allEquipos.find((e) => e.id === String(parsed.data.deviceId));

    if (!device) {
      return NextResponse.json(
        {
          success: false,
          message: 'El equipo solicitado no existe en el inventario.',
          errors: {
            deviceId: ['El equipo solicitado no existe en el inventario.'],
          },
        },
        { status: 400 }
      );
    }

    if (
      device.status === 'Fuera de servicio' ||
      device.status === 'No disponible' ||
      device.status === 'En mantenimiento'
    ) {
      return NextResponse.json(
        {
          success: false,
          message: `El equipo "${device.name}" se encuentra actualmente "${device.status}" y no está disponible para reservaciones.`,
          errors: {
            deviceId: [`El equipo se encuentra "${device.status}" y no admite reservaciones.`],
          },
        },
        { status: 400 }
      );
    }

    // Vincular correo del titular antes de validar traslapes: las solicitudes Pendientes
    // de otros usuarios NO bloquean el horario; solo bloquean Aprobadas/En uso o duplicados propios.
    const authoritativeEmail = isStaffRole(auth.user.role)
      ? parsed.data.userEmail || auth.user.email
      : auth.user.email;

    const overlapping = await findOverlappingEquipmentReservationInDB({
      equipoId: device.id,
      fechaUso: parsed.data.date,
      horaInicio: parsed.data.startTime,
      horaFin: parsed.data.endTime,
      includePending: false,
      sameUserEmail: authoritativeEmail,
    });

    if (overlapping) {
      const isOwnPending = overlapping.estado === 'Pendiente';
      return NextResponse.json(
        {
          success: false,
          message: isOwnPending
            ? `Ya tienes una solicitud pendiente para "${device.name}" en ese horario (${String(overlapping.hora_inicio).slice(0, 5)} a ${String(overlapping.hora_fin).slice(0, 5)}).`
            : `El equipo "${device.name}" ya cuenta con una reservación confirmada en esa fecha y horario (${String(overlapping.hora_inicio).slice(0, 5)} a ${String(overlapping.hora_fin).slice(0, 5)}).`,
          errors: {
            startTime: [
              isOwnPending
                ? 'Ya registraste una solicitud pendiente para este equipo en ese horario.'
                : 'Ya existe una reservación confirmada para este equipo en el horario seleccionado.',
            ],
          },
        },
        { status: 409 }
      );
    }

    const categorySlugMap: Record<string, string> = {
      'Realidad Virtual': 'realidad-virtual',
      Robótica: 'robotica',
      Cómputo: 'computo-multimedia',
      Drones: 'drones',
      'Fabricación digital': 'fabricacion-digital',
      'Fabricación Digital': 'fabricacion-digital',
    };
    const catSlug = categorySlugMap[device.category] || 'realidad-virtual';

    const id = generateEntityId('res');
    const folio = generateFolio('RES');

    // Vincular ID del titular real (si un admin reserva por otro usuario, no hereda el sub del admin)
    const titularUsuarioId = await resolveTitularUsuarioIdInDB(authoritativeEmail, auth.user);

    const newReserva: ReservacionItem = {
      id,
      folio,
      tipo: 'equipo',
      categoriaId: catSlug,
      equipoId: device.id,
      codigoPlaiAsignado: device.inventoryNumber,
      usuarioId: titularUsuarioId,
      usuarioNombre: parsed.data.userName || auth.user.name,
      usuarioEmail: authoritativeEmail,
      usuarioInstitucion: parsed.data.userInstitution || 'Comunidad PLAi',
      fechaUso: parsed.data.date,
      horaInicio: parsed.data.startTime,
      horaFin: parsed.data.endTime,
      actividad: parsed.data.activity,
      estado: 'Pendiente',
      accesoriosIncluidos:
        parsed.data.accessories && parsed.data.accessories.length > 0
          ? parsed.data.accessories.join(', ')
          : device.accessories
          ? device.accessories.join(', ')
          : 'Equipo base con accesorios originales',
      condicionSalida: 'Excelente',
      observacionesAdmin:
        parsed.data.notes ||
        `Solicitud para ${device.name} (${device.inventoryNumber}) enviada desde el portal institucional.`,
    };

    await insertReservacionInDB(newReserva);

    logger.info('Solicitud de reservación validada y persistida en base de datos', {
      reqId,
      path: '/api/reservas',
      status: 201,
      folio: newReserva.folio,
      deviceId: String(parsed.data.deviceId),
      userEmail: newReserva.usuarioEmail,
      date: parsed.data.date,
    });

    return NextResponse.json(
      {
        success: true,
        message: 'Solicitud de reservación registrada correctamente.',
        data: {
          id: newReserva.folio,
          ...parsed.data,
          status: 'Pendiente',
          reserva: newReserva,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof DirectusError && error.status === 503) {
      return NextResponse.json(
        { success: false, message: 'El servicio de reservaciones no está disponible temporalmente.' },
        { status: 503 }
      );
    }
    logger.error('Error al procesar la reservación', { reqId, path: '/api/reservas' }, error);
    return NextResponse.json(
      { success: false, message: 'Error interno al procesar la solicitud de reservación.' },
      { status: 500 }
    );
  }
}
