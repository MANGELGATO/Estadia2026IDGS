import { NextRequest, NextResponse } from 'next/server';
import {
  findOverlappingCourseReservationInDB,
  getCursosFromDB,
  getEspacioByIdFromDB,
  getSystemConfigFromDB,
  insertCursoInDB,
  parseCourseTimeRange,
  resolveTitularUsuarioIdInDB,
  CursoAgendaItem,
} from '../../../lib/db';
import { DirectusError } from '../../../lib/directus';
import { requireSession, isStaffRole } from '../../../lib/authGuard';
import { logger } from '../../../lib/logger';
import { generateFolio } from '../../../lib/folio';
import { addDaysToYmd, getMexicoNowHm, getMexicoTodayYmd } from '../../../lib/dateMexico';
import { validateCourseDuration, validateLabSchedule } from '../../../lib/reservation';
import { courseRequestSchema, cursoPayloadSchema } from '../../../lib/validations/schemas';
import {
  checkRateLimit,
  getClientIp,
  createRateLimitResponse,
  RATE_LIMIT_MUTATION,
} from '../../../lib/rateLimit';

export const dynamic = 'force-dynamic';

/**
 * Elimina PII de terceros (solicitanteNombre, solicitanteEmail, institucion)
 * cuando un usuario estándar consulta cursos confirmados que no le pertenecen.
 */
function sanitizeCursoForUser(
  curso: CursoAgendaItem,
  viewerEmail: string,
  viewerIsStaff: boolean
): CursoAgendaItem {
  if (viewerIsStaff) return curso;
  const isOwner = curso.solicitanteEmail?.toLowerCase() === viewerEmail.toLowerCase();
  if (isOwner) return curso;

  const {
    solicitanteNombre: _n,
    solicitanteEmail: _e,
    institucion: _i,
    ...publicFields
  } = curso;
  void _n;
  void _e;
  void _i;
  return publicFields;
}

export async function GET() {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const cursos = await getCursosFromDB();
    const staff = isStaffRole(auth.user.role);
    const filtered = (
      staff
        ? cursos
        : cursos.filter(
            (c) =>
              c.estado === 'Confirmado' ||
              c.solicitanteEmail?.toLowerCase() === auth.user.email.toLowerCase()
          )
    ).map((c) => sanitizeCursoForUser(c, auth.user.email, staff));

    return NextResponse.json({
      success: true,
      data: filtered,
      total: filtered.length,
    });
  } catch (error) {
    if (error instanceof DirectusError && error.status === 503) {
      return NextResponse.json(
        { success: false, message: 'El servicio de agenda de cursos no está disponible temporalmente.' },
        { status: 503 }
      );
    }
    logger.error('Error al consultar agenda de cursos', { path: '/api/cursos' }, error);
    return NextResponse.json(
      { success: false, message: 'Error al consultar cursos agendados' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const rate = checkRateLimit(`cursos_route:${ip}`, RATE_LIMIT_MUTATION);
  if (!rate.success) {
    logger.warn('Rate limit excedido en POST /api/cursos', {
      path: '/api/cursos',
      ip,
      status: 429,
    });
    return createRateLimitResponse(rate);
  }

  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();

    // Acepta tanto el payload de `courseRequestSchema` como el payload de la vista de agenda
    let normalizedInput: {
      titulo: string;
      tipo: string;
      fecha: string;
      hora: string;
      lugar: string;
      espacioId?: string;
      asistentes: number;
      descripcion: string;
      solicitanteNombre: string;
      solicitanteEmail?: string;
      institucion: string;
      icon: string;
    };

    if ('courseType' in body || 'contactName' in body) {
      const parsedCourse = courseRequestSchema.safeParse(body);
      if (!parsedCourse.success) {
        return NextResponse.json(
          {
            success: false,
            message: 'Datos de solicitud de curso inválidos.',
            errors: parsedCourse.error.flatten().fieldErrors,
          },
          { status: 400 }
        );
      }
      const d = parsedCourse.data;
      normalizedInput = {
        titulo:
          d.courseType === 'academica'
            ? `Visita Académica — ${d.institution}`
            : `Sesión Empresarial — ${d.institution}`,
        tipo: d.courseType === 'academica' ? 'Visita Académica' : 'Capacitación Privada',
        fecha: d.preferredDate,
        hora: '10:00 - 13:00',
        lugar: 'Laboratorios PLAi · Ciudad Creativa Digital',
        espacioId: d.espacioId || undefined,
        asistentes: d.participantsCount,
        descripcion:
          d.notes || 'Solicitud de capacitación o visita guiada registrada desde el portal.',
        solicitanteNombre: d.contactName,
        solicitanteEmail: d.contactEmail,
        institucion: d.institution,
        icon: d.courseType === 'academica' ? '🎓' : '🏢',
      };
    } else {
      const parsed = cursoPayloadSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          {
            success: false,
            message: 'Los datos del curso o visita no son válidos.',
            errors: parsed.error.flatten().fieldErrors,
          },
          { status: 400 }
        );
      }
      const d = parsed.data;
      normalizedInput = {
        titulo: d.titulo || 'Taller / Recorrido Tecnológico PLAi',
        tipo: d.tipo || 'Sesión Formativa Presencial',
        fecha: d.fecha,
        hora: d.hora || '10:00 - 13:00',
        lugar: d.lugar || 'Laboratorios PLAi · Ciudad Creativa Digital',
        espacioId: d.espacioId || undefined,
        asistentes: d.asistentes ?? 15,
        descripcion:
          d.descripcion || 'Solicitud de capacitación o visita guiada registrada desde el portal.',
        solicitanteNombre: d.solicitanteNombre,
        solicitanteEmail: d.solicitanteEmail || undefined,
        institucion: d.institucion || 'Comunidad PLAi',
        icon: d.icon || '🎓',
      };
    }

    const todayMexico = getMexicoTodayYmd();
    if (normalizedInput.fecha < todayMexico) {
      return NextResponse.json(
        {
          success: false,
          message: 'La fecha tentativa no puede ser anterior al día de hoy.',
          errors: { fecha: ['La fecha no puede ser anterior al día de hoy.'] },
        },
        { status: 400 }
      );
    }

    const sysConfig = await getSystemConfigFromDB();
    const maxAdvanceDays = Math.max(1, Number(sysConfig.maxAdvanceDays || 14));
    const maxAllowedDate = addDaysToYmd(todayMexico, maxAdvanceDays);
    if (normalizedInput.fecha > maxAllowedDate) {
      return NextResponse.json(
        {
          success: false,
          message: `Los cursos o visitas solo pueden solicitarse con hasta ${maxAdvanceDays} días de anticipación.`,
          errors: {
            fecha: [`La fecha excede el límite máximo de ${maxAdvanceDays} días de anticipación.`],
          },
        },
        { status: 400 }
      );
    }

    const { horaInicio, horaFin } = parseCourseTimeRange(normalizedInput.hora);
    const scheduleCheck = validateLabSchedule({
      date: normalizedInput.fecha,
      startTime: horaInicio,
      endTime: horaFin,
    });
    if (!scheduleCheck.valid) {
      return NextResponse.json(
        {
          success: false,
          message: scheduleCheck.message,
          errors:
            scheduleCheck.reason === 'weekend'
              ? { fecha: [scheduleCheck.message] }
              : { hora: [scheduleCheck.message] },
        },
        { status: 400 }
      );
    }

    const courseDuration = validateCourseDuration(horaInicio, horaFin);
    if (!courseDuration.valid) {
      return NextResponse.json(
        {
          success: false,
          message: courseDuration.message,
          errors: { hora: [courseDuration.message] },
        },
        { status: 400 }
      );
    }

    if (normalizedInput.fecha === todayMexico && horaInicio < getMexicoNowHm()) {
      return NextResponse.json(
        {
          success: false,
          message: 'El horario del curso solicitado ya transcurrió el día de hoy.',
          errors: {
            hora: ['Selecciona una fecha futura o un horario igual o posterior a la hora actual.'],
          },
        },
        { status: 400 }
      );
    }

    // Si se eligió un espacio físico específico, validarlo contra la colección `espacios`:
    // que exista (400), esté Disponible (409) y tenga capacidad suficiente para los asistentes (400).
    let courseSpaceKey: string | undefined;
    if (normalizedInput.espacioId) {
      const espacio = await getEspacioByIdFromDB(normalizedInput.espacioId);
      if (!espacio) {
        return NextResponse.json(
          {
            success: false,
            message: `El espacio "${normalizedInput.espacioId}" no existe en el catálogo institucional de PLAi.`,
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

      if (normalizedInput.asistentes > espacio.capacidad) {
        return NextResponse.json(
          {
            success: false,
            message: `El espacio "${espacio.nombre}" tiene capacidad máxima para ${espacio.capacidad} personas y solicitaste ${normalizedInput.asistentes}.`,
            errors: {
              asistentes: [
                `El número de asistentes (${normalizedInput.asistentes}) excede la capacidad máxima de ${espacio.nombre} (${espacio.capacidad} personas).`,
              ],
              espacioId: [
                `Selecciona un espacio con capacidad para al menos ${normalizedInput.asistentes} personas.`,
              ],
            },
          },
          { status: 400 }
        );
      }

      courseSpaceKey = `ESPACIO-${espacio.id.toUpperCase()}`;
      if (normalizedInput.lugar === 'Laboratorios PLAi · Ciudad Creativa Digital') {
        normalizedInput.lugar = `${espacio.nombre} · PLAi Ciudad Creativa Digital`;
      }
    }

    // Impedir traslape con cursos/visitas o solicitudes de espacio ya aprobadas o en uso
    const overlappingEvent = await findOverlappingCourseReservationInDB({
      fechaUso: normalizedInput.fecha,
      horaInicio,
      horaFin,
      spaceKey: courseSpaceKey,
    });
    if (overlappingEvent) {
      return NextResponse.json(
        {
          success: false,
          message: `Ya existe un curso o espacio reservado en esa fecha y horario (${String(overlappingEvent.hora_inicio).slice(0, 5)} a ${String(overlappingEvent.hora_fin).slice(0, 5)}).`,
          errors: {
            hora: ['El laboratorio ya tiene un evento o espacio confirmado en ese horario.'],
          },
        },
        { status: 409 }
      );
    }

    const authoritativeEmail = isStaffRole(auth.user.role)
      ? String(normalizedInput.solicitanteEmail || auth.user.email).trim().toLowerCase()
      : auth.user.email;
    const titularUsuarioId = await resolveTitularUsuarioIdInDB(authoritativeEmail, auth.user);

    const folio = generateFolio('CUR');
    const nuevoCurso: CursoAgendaItem = {
      id: folio,
      titulo: normalizedInput.titulo,
      tipo: normalizedInput.tipo,
      fecha: normalizedInput.fecha,
      hora: normalizedInput.hora,
      lugar: normalizedInput.lugar,
      asistentes: normalizedInput.asistentes,
      estado: 'En revisión',
      icon: normalizedInput.icon,
      instructor: 'Equipo Académico PLAi Jalisco',
      descripcion: normalizedInput.descripcion,
      solicitanteNombre: normalizedInput.solicitanteNombre,
      solicitanteEmail: authoritativeEmail,
      institucion: normalizedInput.institucion,
    };

    const saved = await insertCursoInDB(nuevoCurso, titularUsuarioId, normalizedInput.espacioId);
    logger.info('Curso o visita agendada exitosamente', {
      folio: saved.id,
      email: saved.solicitanteEmail,
      actor: auth.user.email,
    });

    return NextResponse.json(
      {
        success: true,
        message: 'Solicitud de curso / visita registrada exitosamente',
        data: saved,
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof DirectusError && error.status === 503) {
      return NextResponse.json(
        { success: false, message: 'El servicio de agenda de cursos no está disponible temporalmente.' },
        { status: 503 }
      );
    }
    logger.error('Error al registrar curso', { path: '/api/cursos' }, error);
    return NextResponse.json(
      { success: false, message: 'Error interno al registrar solicitud de curso' },
      { status: 500 }
    );
  }
}
