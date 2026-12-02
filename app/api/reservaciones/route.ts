import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  computeDeliveryEstimatedReturnMs,
  findOverlappingActiveBitacoraLoanInDB,
  getReservacionByIdFromDB,
  getReservacionesByDateFromDB,
  getReservacionesFromDB,
  getSystemConfigFromDB,
  isReservacionExpired,
  updateReservacionInDB,
  getEquiposFromDB,
  insertBitacoraEntregaInDB,
  EquipoStateConflictError,
  ReservacionItem,
  BitacoraItem,
} from '../../../lib/db';
import { directus, DirectusError } from '../../../lib/directus';
import { requireSession, isStaffRole } from '../../../lib/authGuard';
import { logger } from '../../../lib/logger';
import {
  addDaysToYmd,
  getMexicoNowHm,
  getMexicoTodayYmd,
} from '../../../lib/dateMexico';
import { validateCourseDuration, validateLabSchedule } from '../../../lib/reservation';
import { reservationRequiresEquipment } from '../../../lib/reservationState';
import { reservacionUpdateSchema } from '../../../lib/validations/schemas';

export const dynamic = 'force-dynamic';

function normalizeStr(s?: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/-/g, ' ')
    .trim();
}

function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.slice(0, 5).split(':').map(Number);
  return h * 60 + m;
}

export async function GET() {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    // El personal (admin / colaborador) consulta todas (con barrido de vencimiento);
    // un usuario final solo lee sus propias reservaciones filtradas en Directus sin barrido global.
    const staff = isStaffRole(auth.user.role);
    const reservaciones = await getReservacionesFromDB(
      staff ? undefined : auth.user.email,
      staff ? undefined : auth.user.id,
      { expireOverdue: staff }
    );
    return NextResponse.json({
      success: true,
      data: reservaciones,
      total: reservaciones.length,
    });
  } catch (error) {
    if (error instanceof DirectusError && error.status === 503) {
      return NextResponse.json(
        { success: false, message: 'El servicio de reservaciones no está disponible temporalmente.' },
        { status: 503 }
      );
    }
    logger.error('Error al obtener reservaciones', { path: '/api/reservaciones' }, error);
    return NextResponse.json(
      { success: false, message: 'Error interno al consultar reservaciones' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  const auth = await requireSession(['admin', 'colaborador']);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = reservacionUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          message: 'Datos inválidos para actualizar la reservación',
          errors: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const {
      id,
      estado,
      equipoId,
      codigoPlaiAsignado,
      accesoriosIncluidos,
      condicionSalida,
      observacionesAdmin,
      usuarioNombre,
      fechaUso,
      horaInicio,
      horaFin,
      actividad,
      registrarEntregaEnBitacora,
    } = parsed.data;

    // Leer únicamente la reservación objetivo por ID (sin escanear toda la tabla ni vencerla
    // antes de procesar la acción del administrador, permitiendo entregas/reprogramaciones tardías).
    const reserva = await getReservacionByIdFromDB(id);
    if (!reserva) {
      return NextResponse.json(
        { success: false, message: `No se encontró la reservación con ID "${id}".` },
        { status: 404 }
      );
    }

    // Decisión basada exclusivamente en el campo inmutable `tipo` fijado por el servidor
    const requiresEquipment = reservationRequiresEquipment({ tipo: reserva.tipo });
    const effectiveEstado =
      estado ?? (registrarEntregaEnBitacora && reserva.estado !== 'En uso' ? 'En uso' : undefined);
    const isClosingStatus = effectiveEstado === 'Rechazada' || effectiveEstado === 'Completada';
    const todayMexico = getMexicoTodayYmd();

    // Validar que el admin no reprograme reservaciones hacia fechas u horas pasadas,
    // pero permitir editar otros campos (notas, estado, etc.) en reservaciones cuya fecha ya pasó.
    if (fechaUso !== undefined) {
      if (fechaUso < todayMexico && fechaUso !== reserva.fechaUso) {
        return NextResponse.json(
          {
            success: false,
            message: 'No es posible asignar una fecha de uso en el pasado.',
            errors: {
              fechaUso: ['La fecha de uso no puede ser anterior al día de hoy.'],
            },
          },
          { status: 400 }
        );
      }
      if (fechaUso !== reserva.fechaUso) {
        if (!isClosingStatus) {
          const daySchedule = validateLabSchedule({ date: fechaUso });
          if (!daySchedule.valid) {
            return NextResponse.json(
              {
                success: false,
                message: daySchedule.message,
                errors: {
                  fechaUso: [daySchedule.message],
                },
              },
              { status: 400 }
            );
          }
        }
        const sysConfig = await getSystemConfigFromDB();
        const maxAdvanceDays = Math.max(1, Number(sysConfig.maxAdvanceDays || 14));
        const maxAllowedDate = addDaysToYmd(todayMexico, maxAdvanceDays);
        if (fechaUso > maxAllowedDate) {
          return NextResponse.json(
            {
              success: false,
              message: `La fecha excede el límite máximo de ${maxAdvanceDays} días de anticipación.`,
              errors: {
                fechaUso: [`La fecha no puede exceder ${maxAdvanceDays} días de anticipación.`],
              },
            },
            { status: 400 }
          );
        }
      }
    }

    const effectiveFechaForTimeCheck = fechaUso ?? reserva.fechaUso;
    const startChanged =
      horaInicio !== undefined && horaInicio.slice(0, 5) !== reserva.horaInicio.slice(0, 5);
    const endChanged =
      horaFin !== undefined && horaFin.slice(0, 5) !== reserva.horaFin.slice(0, 5);

    if (
      effectiveFechaForTimeCheck === todayMexico &&
      startChanged &&
      !isClosingStatus &&
      horaInicio.slice(0, 5) < getMexicoNowHm()
    ) {
      return NextResponse.json(
        {
          success: false,
          message: 'La hora de inicio no puede ser una hora que ya transcurrió hoy.',
          errors: {
            horaInicio: ['Selecciona una hora de inicio igual o posterior a la hora actual.'],
          },
        },
        { status: 400 }
      );
    }

    // Validar horario resultante cuando el admin edita horaInicio o horaFin
    if (horaInicio !== undefined || horaFin !== undefined) {
      const effectiveStart = (horaInicio ?? reserva.horaInicio).slice(0, 5);
      const effectiveEnd = (horaFin ?? reserva.horaFin).slice(0, 5);
      const durationMinutes = timeToMinutes(effectiveEnd) - timeToMinutes(effectiveStart);

      if (durationMinutes <= 0) {
        return NextResponse.json(
          {
            success: false,
            message: 'La hora de fin debe ser posterior a la hora de inicio.',
            errors: {
              horaFin: ['La hora de fin debe ser posterior a la hora de inicio.'],
            },
          },
          { status: 400 }
        );
      }

      if ((startChanged || endChanged) && !isClosingStatus) {
        const timeSchedule = validateLabSchedule({
          startTime: effectiveStart,
          endTime: effectiveEnd,
        });
        if (!timeSchedule.valid) {
          return NextResponse.json(
            {
              success: false,
              message: timeSchedule.message,
              errors: {
                horaInicio: [timeSchedule.message],
                horaFin: [timeSchedule.message],
              },
            },
            { status: 400 }
          );
        }
      }

      // El límite de horas por préstamo (`maxReservationHours`) aplica a reservaciones de equipo,
      // mientras que los cursos/visitas se rigen por su rango de 30 min a 4 horas.
      if (requiresEquipment) {
        const sysConfig = await getSystemConfigFromDB();
        const maxReservationHours = Math.max(1, Number(sysConfig.maxReservationHours || 2));
        if (durationMinutes > maxReservationHours * 60) {
          return NextResponse.json(
            {
              success: false,
              message: `La duración máxima permitida por reservación es de ${maxReservationHours} hora(s).`,
              errors: {
                horaFin: [
                  `La duración máxima configurada para reservaciones es de ${maxReservationHours} hora(s).`,
                ],
              },
            },
            { status: 400 }
          );
        }
      } else if (reserva.tipo === 'curso' && !isClosingStatus) {
        const courseDuration = validateCourseDuration(effectiveStart, effectiveEnd);
        if (!courseDuration.valid) {
          return NextResponse.json(
            {
              success: false,
              message: courseDuration.message,
              errors: { horaFin: [courseDuration.message] },
            },
            { status: 400 }
          );
        }
      }
    }

    const isTransitioningToEnUso =
      reserva.estado !== 'En uso' &&
      (effectiveEstado === 'En uso' || Boolean(registrarEntregaEnBitacora));
    const isTransitioningToAprobada =
      reserva.estado !== 'Aprobada' && effectiveEstado === 'Aprobada';

    // Antes de aprobar o entregar (e incluso antes de auto-asignar equipo), verificar
    // que el horario efectivo + tolerancia no haya vencido.
    const effectiveEndForExpiry = (horaFin ?? reserva.horaFin).slice(0, 5);
    const effectiveStartForExpiry = (horaInicio ?? reserva.horaInicio).slice(0, 5);
    if (
      (isTransitioningToAprobada || isTransitioningToEnUso) &&
      isReservacionExpired(effectiveFechaForTimeCheck, effectiveEndForExpiry)
    ) {
      return NextResponse.json(
        {
          success: false,
          message: `La reservación ${reserva.folio} ya venció (${effectiveFechaForTimeCheck} ${effectiveStartForExpiry}–${effectiveEndForExpiry}); reprográmala a una fecha y horario vigentes antes de ${isTransitioningToEnUso ? 'entregarla' : 'aprobarla'}.`,
        },
        { status: 409 }
      );
    }

    const allEquipos = await getEquiposFromDB();

    let resolvedEquipoId: string | undefined = reserva.equipoId;
    let resolvedCodigo: string | undefined = reserva.codigoPlaiAsignado;

    if (requiresEquipment) {
      const providedCode = codigoPlaiAsignado?.trim() || undefined;
      const providedId = equipoId?.trim() || undefined;

      if (providedCode && providedId) {
        const eqById = allEquipos.find((e) => e.id === providedId);
        const eqByCode = allEquipos.find(
          (e) => e.inventoryNumber.toLowerCase() === providedCode.toLowerCase()
        );
        if (!eqById || !eqByCode) {
          return NextResponse.json(
            {
              success: false,
              message: `El equipo o código PLAi "${providedCode}" no existe en el inventario.`,
            },
            { status: 400 }
          );
        }
        if (eqById.id !== eqByCode.id) {
          return NextResponse.json(
            {
              success: false,
              message: `El código PLAi "${providedCode}" no coincide con el equipo seleccionado (${providedId}).`,
            },
            { status: 400 }
          );
        }
        resolvedEquipoId = eqById.id;
        resolvedCodigo = eqById.inventoryNumber;
      } else if (providedCode) {
        const eqByCode = allEquipos.find(
          (e) => e.inventoryNumber.toLowerCase() === providedCode.toLowerCase()
        );
        if (!eqByCode) {
          return NextResponse.json(
            {
              success: false,
              message: `El código PLAi "${providedCode}" no corresponde a ningún equipo del inventario.`,
            },
            { status: 400 }
          );
        }
        resolvedEquipoId = eqByCode.id;
        resolvedCodigo = eqByCode.inventoryNumber;
      } else if (providedId) {
        const eqById = allEquipos.find((e) => e.id === providedId);
        if (!eqById) {
          return NextResponse.json(
            {
              success: false,
              message: `El equipo "${providedId}" no existe en el inventario.`,
            },
            { status: 400 }
          );
        }
        resolvedEquipoId = eqById.id;
        resolvedCodigo = eqById.inventoryNumber;
      }

      // Si se aprueba una reservación de equipo aún sin asignar, buscar un equipo operativo de la categoría
      // priorizando "Disponible" y permitiendo "Reservado"/"En uso" si no hay conflicto de horario
      if (effectiveEstado === 'Aprobada' && !resolvedEquipoId) {
        const catNorm = normalizeStr(reserva.categoriaId);
        const targetFecha = fechaUso ?? reserva.fechaUso;
        const targetStart = (horaInicio ?? reserva.horaInicio).slice(0, 5);
        const targetEnd = (horaFin ?? reserva.horaFin).slice(0, 5);
        const targetStartMin = timeToMinutes(targetStart);
        const targetEndMin = timeToMinutes(targetEnd);
        const sameDayReservas = await getReservacionesByDateFromDB(targetFecha);
        const now = new Date();

        const isCategoryMatch = (eqCat: string) => {
          const eqCatNorm = normalizeStr(eqCat);
          return eqCatNorm.includes(catNorm) || (catNorm !== '' && catNorm.includes(eqCatNorm));
        };
        const hasConflictInMemory = (eqId: string) =>
          sameDayReservas.some((r) => {
            if (r.id === id) return false;
            if (r.equipoId !== eqId) return false;
            if (r.estado !== 'Aprobada' && r.estado !== 'En uso') return false;
            if (r.fechaUso !== targetFecha) return false;
            if (
              r.estado === 'Aprobada' &&
              isReservacionExpired(r.fechaUso, r.horaFin, now)
            ) {
              return false;
            }
            return (
              targetStartMin < timeToMinutes(r.horaFin) &&
              timeToMinutes(r.horaInicio) < targetEndMin
            );
          });

        const candidates = [
          ...allEquipos.filter(
            (e) =>
              e.status === 'Disponible' &&
              isCategoryMatch(e.category) &&
              !hasConflictInMemory(e.id)
          ),
          ...allEquipos.filter(
            (e) =>
              e.status === 'Reservado' &&
              isCategoryMatch(e.category) &&
              !hasConflictInMemory(e.id)
          ),
          ...allEquipos.filter(
            (e) =>
              e.status === 'En uso' &&
              isCategoryMatch(e.category) &&
              !hasConflictInMemory(e.id)
          ),
        ];

        for (const candidate of candidates) {
          if (candidate.status === 'En uso') {
            const loanConflict = await findOverlappingActiveBitacoraLoanInDB({
              equipoId: candidate.id,
              fechaUso: targetFecha,
              horaInicio: targetStart,
              horaFin: targetEnd,
            });
            if (loanConflict) continue;
          }
          resolvedEquipoId = candidate.id;
          resolvedCodigo = candidate.inventoryNumber;
          break;
        }
      }
    }

    const updatePayload: Partial<ReservacionItem> = {
      ...(effectiveEstado ? { estado: effectiveEstado } : {}),
      ...(requiresEquipment && resolvedEquipoId ? { equipoId: resolvedEquipoId } : {}),
      ...(requiresEquipment && resolvedCodigo ? { codigoPlaiAsignado: resolvedCodigo } : {}),
      ...(accesoriosIncluidos !== undefined ? { accesoriosIncluidos } : {}),
      ...(condicionSalida ? { condicionSalida } : {}),
      ...(observacionesAdmin !== undefined ? { observacionesAdmin } : {}),
      ...(isTransitioningToAprobada ? { aprobadoPor: auth.user.name } : {}),
      ...(usuarioNombre ? { usuarioNombre } : {}),
      ...(fechaUso ? { fechaUso } : {}),
      ...(horaInicio ? { horaInicio } : {}),
      ...(horaFin ? { horaFin } : {}),
      ...(actividad ? { actividad } : {}),
    };

    const updatedOk = await updateReservacionInDB(id, updatePayload);
    if (!updatedOk) {
      return NextResponse.json(
        { success: false, message: `No se encontró la reservación con ID "${id}".` },
        { status: 404 }
      );
    }

    // Registrar entrega en bitácora SOLO cuando una reservación DE EQUIPO cambia hacia "En uso",
    // nunca en ediciones posteriores ni en solicitudes de espacio/curso sin equipo físico.
    if (isTransitioningToEnUso && requiresEquipment) {
      const assignedDevice = allEquipos.find((e) => e.id === resolvedEquipoId);
      if (assignedDevice) {
        const previousDeviceStatus = assignedDevice.status;
        const deliveryNow = new Date();
        const nowUtcIso = deliveryNow.toISOString();
        const estDate = fechaUso || reserva.fechaUso;
        const estStartTime = (horaInicio || reserva.horaInicio || '09:00').slice(0, 5);
        const estEndTime = (horaFin || reserva.horaFin || '11:00').slice(0, 5);
        const estReturnUtcIso = new Date(
          computeDeliveryEstimatedReturnMs(
            estDate,
            estStartTime,
            estEndTime,
            deliveryNow.getTime()
          )
        ).toISOString();

        const bitItem: BitacoraItem = {
          id: `bit-${crypto.randomUUID()}`,
          reservacionId: id,
          equipoId: assignedDevice.id,
          codigoPlai: assignedDevice.inventoryNumber,
          equipoNombre: assignedDevice.name,
          usuarioNombre: usuarioNombre || reserva.usuarioNombre,
          usuarioEmail: reserva.usuarioEmail,
          usuarioDependencia: reserva.usuarioInstitucion || 'Comunidad PLAi',
          fechaEntrega: nowUtcIso,
          fechaDevolucionEstimada: estReturnUtcIso,
          estadoPrestamo: 'Activo',
          condicionEntrega: (condicionSalida ||
            reserva.condicionSalida ||
            'Excelente') as BitacoraItem['condicionEntrega'],
          accesoriosEntregados:
            accesoriosIncluidos ||
            reserva.accesoriosIncluidos ||
            assignedDevice.accessories?.join(', ') ||
            'Equipo completo',
          observacionesEntrega: `Entrega vinculada a reservación ${reserva.folio}: ${actividad || reserva.actividad}`,
          adminEntrega: auth.user.name,
        };
        try {
          // updateReservacionInDB ya validó y transicionó el equipo a 'En uso'
          await insertBitacoraEntregaInDB(bitItem, id, {
            skipEquipoTransition: effectiveEstado === 'En uso',
          });
        } catch (bitError) {
          // Compensación: si falló crear el registro en bitácora, revertir la reservación
          // y el estado del equipo para no dejar ambos atorados en "En uso" sin préstamo.
          await directus
            .updateItem('reservaciones', id, {
              estado: reserva.estado,
              equipo_id: reserva.equipoId ?? null,
              codigo_plai_asignado: reserva.codigoPlaiAsignado ?? null,
            })
            .catch(() => {});
          await directus
            .updateItem('equipos', assignedDevice.id, { estado: previousDeviceStatus })
            .catch(() => {});
          throw bitError;
        }
      }
    }

    logger.info('Reservación actualizada', {
      id,
      estado,
      codigoAsignado: resolvedCodigo,
      actor: auth.user.email,
    });

    return NextResponse.json({
      success: true,
      message: `Reservación actualizada exitosamente${estado ? ` a ${estado}` : ''}`,
      data: { id, ...updatePayload },
    });
  } catch (error) {
    if (error instanceof EquipoStateConflictError) {
      return NextResponse.json(
        { success: false, message: error.message },
        { status: 409 }
      );
    }
    if (error instanceof DirectusError && error.status === 503) {
      return NextResponse.json(
        { success: false, message: 'El servicio de datos no está disponible temporalmente.' },
        { status: 503 }
      );
    }
    logger.error('Error al actualizar reservación', { path: '/api/reservaciones' }, error);
    return NextResponse.json(
      { success: false, message: 'Error interno al actualizar la reservación' },
      { status: 500 }
    );
  }
}
