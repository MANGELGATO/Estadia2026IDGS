import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, PUT } from './route';
import * as nextAuth from 'next-auth';
import { addDaysToYmd, getMexicoTodayYmd, isMexicoWeekendYmd, mexicoLocalToUtcIso } from '../../../lib/dateMexico';
import { computeDeliveryEstimatedReturnMs, isReservacionExpired } from '../../../lib/db';

function getFutureBusinessDay(minDaysAhead = 1): string {
  let candidate = addDaysToYmd(getMexicoTodayYmd(), minDaysAhead);
  while (isMexicoWeekendYmd(candidate)) {
    candidate = addDaysToYmd(candidate, 1);
  }
  return candidate;
}

function getNextWeekendDay(): string {
  let candidate = addDaysToYmd(getMexicoTodayYmd(), 1);
  while (!isMexicoWeekendYmd(candidate)) {
    candidate = addDaysToYmd(candidate, 1);
  }
  return candidate;
}

interface MockEquipo {
  id: string;
  categoria_id: string;
  nombre: string;
  marca: string;
  modelo: string;
  codigo_plai: string;
  estado: string;
  ubicacion: string;
  especificaciones: string[];
  accesorios: string[];
}

interface MockReserva {
  id: string;
  folio: string;
  tipo: 'equipo' | 'espacio' | 'curso';
  categoria_id: string;
  equipo_id: string | null;
  codigo_plai_asignado: string | null;
  usuario_keycloak_id: string | null;
  usuario_nombre: string;
  usuario_email: string;
  fecha_uso: string;
  hora_inicio: string;
  hora_fin: string;
  actividad: string;
  estado: string;
  aprobado_por?: string | null;
}

interface MockBitacora {
  id: string;
  equipo_id: string;
  estado_prestamo: string;
  fecha_entrega?: string;
  fecha_devolucion_estimada?: string;
}

const state = {
  equipos: [] as MockEquipo[],
  reservaciones: [] as MockReserva[],
  bitacora_uso: [] as MockBitacora[],
  incidencias: [] as { id: string; equipo_id: string; estado: string }[],
  cursos_agenda: [] as { id: string; estado: string; fecha: string; hora: string }[],
  failNextBitacoraCreate: false,
};

vi.mock('../../../lib/directus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/directus')>();
  return {
    ...actual,
    directus: {
      getItems: vi.fn(async (collection: string, params?: Record<string, string | number>) => {
        if (collection === 'equipos') return [...state.equipos];
        if (collection === 'reservaciones') {
          return state.reservaciones.filter((r) => {
            if (params?.['filter[equipo_id][_eq]'] && r.equipo_id !== params['filter[equipo_id][_eq]']) {
              return false;
            }
            if (params?.['filter[fecha_uso][_eq]'] && r.fecha_uso !== params['filter[fecha_uso][_eq]']) {
              return false;
            }
            if (params?.['filter[estado][_eq]'] && r.estado !== params['filter[estado][_eq]']) {
              return false;
            }
            if (params?.['filter[estado][_in]']) {
              const allowed = String(params['filter[estado][_in]']).split(',');
              if (!allowed.includes(r.estado)) return false;
            }
            return true;
          });
        }
        if (collection === 'bitacora_uso') {
          return state.bitacora_uso.filter((b) => {
            if (params?.['filter[equipo_id][_eq]'] && b.equipo_id !== params['filter[equipo_id][_eq]']) {
              return false;
            }
            if (
              params?.['filter[estado_prestamo][_eq]'] &&
              b.estado_prestamo !== params['filter[estado_prestamo][_eq]']
            ) {
              return false;
            }
            return true;
          });
        }
        if (collection === 'incidencias') {
          return state.incidencias.filter(
            (i) => !params?.['filter[equipo_id][_eq]'] || i.equipo_id === params['filter[equipo_id][_eq]']
          );
        }
        return [];
      }),
      getItemById: vi.fn(async (collection: string, id: string) => {
        if (collection === 'configuracion') {
          return { id: 'general', valor: { maxReservationHours: 2, maxAdvanceDays: 14 } };
        }
        if (collection === 'equipos') return state.equipos.find((e) => e.id === id) ?? null;
        if (collection === 'reservaciones') return state.reservaciones.find((r) => r.id === id) ?? null;
        if (collection === 'bitacora_uso') return state.bitacora_uso.find((b) => b.id === id) ?? null;
        if (collection === 'cursos_agenda') return state.cursos_agenda.find((c) => c.id === id) ?? null;
        return null;
      }),
      updateItem: vi.fn(async (collection: string, id: string, patch: Record<string, unknown>) => {
        if (collection === 'equipos') {
          const eq = state.equipos.find((e) => e.id === id);
          if (!eq) throw new Error('Equipo not found');
          Object.assign(eq, patch);
          return { ...eq };
        }
        if (collection === 'reservaciones') {
          const res = state.reservaciones.find((r) => r.id === id);
          if (!res) throw new Error('Reserva not found');
          Object.assign(res, patch);
          return { ...res };
        }
        if (collection === 'cursos_agenda') {
          const cur = state.cursos_agenda.find((c) => c.id === id);
          if (!cur) throw new Error('Curso not found');
          Object.assign(cur, patch);
          return { ...cur };
        }
        return patch;
      }),
      createItem: vi.fn(async (collection: string, data: Record<string, unknown>) => {
        if (collection === 'bitacora_uso') {
          if (state.failNextBitacoraCreate) {
            state.failNextBitacoraCreate = false;
            throw new Error('Simulated bitacora creation failure');
          }
          state.bitacora_uso.push({
            id: String(data.id),
            equipo_id: String(data.equipo_id),
            estado_prestamo: String(data.estado_prestamo || 'Activo'),
            fecha_entrega: data.fecha_entrega ? String(data.fecha_entrega) : undefined,
            fecha_devolucion_estimada: data.fecha_devolucion_estimada
              ? String(data.fecha_devolucion_estimada)
              : undefined,
          });
        }
        return data;
      }),
    },
  };
});

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(),
}));

describe('PUT /api/reservaciones — Máquina de estados de equipos (integridad)', () => {
  const getServerSessionMock = vi.mocked(nextAuth.getServerSession);

  beforeEach(() => {
    vi.clearAllMocks();
    getServerSessionMock.mockResolvedValue({
      user: {
        id: 'kc-admin-1',
        name: 'Admin PLAi',
        email: 'admin@plai.mx',
        role: 'admin',
      },
    });

    state.equipos = [
      {
        id: 'vr-01',
        categoria_id: 'realidad-virtual',
        nombre: 'Meta Quest 3 #1',
        marca: 'Meta',
        modelo: 'Quest 3',
        codigo_plai: '5151000013-1',
        estado: 'Disponible',
        ubicacion: 'Laboratorio VR',
        especificaciones: ['512 GB'],
        accesorios: ['2 Controles'],
      },
    ];

    const todayMexico = getMexicoTodayYmd();

    state.reservaciones = [
      {
        id: 'res-1',
        folio: 'RES-001',
        tipo: 'equipo',
        categoria_id: 'realidad-virtual',
        equipo_id: 'vr-01',
        codigo_plai_asignado: '5151000013-1',
        usuario_keycloak_id: 'kc-usr-1',
        usuario_nombre: 'Usuario Uno',
        usuario_email: 'uno@plai.mx',
        fecha_uso: todayMexico,
        hora_inicio: '22:00',
        hora_fin: '23:55',
        actividad: 'Práctica VR 1',
        estado: 'Pendiente',
      },
      {
        id: 'res-2',
        folio: 'RES-002',
        tipo: 'equipo',
        categoria_id: 'realidad-virtual',
        equipo_id: 'vr-01',
        codigo_plai_asignado: '5151000013-1',
        usuario_keycloak_id: 'kc-usr-2',
        usuario_nombre: 'Usuario Dos',
        usuario_email: 'dos@plai.mx',
        fecha_uso: todayMexico,
        hora_inicio: '22:00',
        hora_fin: '23:55',
        actividad: 'Práctica VR 2',
        estado: 'Pendiente',
      },
    ];

    state.bitacora_uso = [];
    state.incidencias = [];
    state.cursos_agenda = [];
  });

  it('al aprobar y entregar la primera reserva y rechazar la segunda, el equipo sigue "En uso" y no se corrompe', async () => {
    // 1. Aprobar primera reserva: Disponible -> Reservado
    const approve1 = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          estado: 'Aprobada',
          equipoId: 'vr-01',
          codigoPlaiAsignado: '5151000013-1',
        }),
      })
    );
    expect(approve1.status).toBe(200);
    expect(state.equipos[0].estado).toBe('Reservado');

    // 2. Intentar aprobar la segunda reserva sobre el mismo visor ya Reservado -> 409 Conflict
    const approve2Conflict = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-2',
          estado: 'Aprobada',
          equipoId: 'vr-01',
          codigoPlaiAsignado: '5151000013-1',
        }),
      })
    );
    expect(approve2Conflict.status).toBe(409);
    expect(state.equipos[0].estado).toBe('Reservado');

    // 3. Entregar la primera reserva: Reservado -> En uso (crea registro Activo en bitácora)
    const deliver1 = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          estado: 'En uso',
          registrarEntregaEnBitacora: true,
        }),
      })
    );
    expect(deliver1.status).toBe(200);
    expect(state.equipos[0].estado).toBe('En uso');
    expect(state.bitacora_uso).toHaveLength(1);

    // 4. Rechazar la segunda reserva (que estaba Pendiente): el equipo DEBE seguir "En uso"
    const reject2 = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-2',
          estado: 'Rechazada',
          observacionesAdmin: 'Equipo ocupado en otra sesión.',
        }),
      })
    );
    expect(reject2.status).toBe(200);
    expect(state.reservaciones.find((r) => r.id === 'res-2')?.estado).toBe('Rechazada');
    expect(state.equipos[0].estado).toBe('En uso');
  });

  it('devuelve 404 si se intenta actualizar una reservación inexistente', async () => {
    const res = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-inexistente',
          estado: 'Rechazada',
        }),
      })
    );
    expect(res.status).toBe(404);
  });

  it('permite editar una reservación ya "En uso" sin dar 409 ni duplicar entrada de bitácora', async () => {
    // 1. Aprobar y entregar res-1
    await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          estado: 'Aprobada',
          equipoId: 'vr-01',
          codigoPlaiAsignado: '5151000013-1',
        }),
      })
    );
    await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          estado: 'En uso',
          registrarEntregaEnBitacora: true,
        }),
      })
    );
    expect(state.bitacora_uso).toHaveLength(1);

    // 2. Editar observaciones/horario mandando el formulario completo (que siempre envía estado: 'En uso')
    const editRes = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          estado: 'En uso',
          observacionesAdmin: 'Se agregó adaptador USB-C adicional',
        }),
      })
    );
    expect(editRes.status).toBe(200);
    // No se creó una segunda bitácora duplicada
    expect(state.bitacora_uso).toHaveLength(1);
    expect(state.equipos[0].estado).toBe('En uso');
  });

  it('valida la máquina de estados de la reservación y rechaza transiciones ilegales con 409', async () => {
    // Aprobar res-1 (Pendiente -> Aprobada)
    const approve = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          estado: 'Aprobada',
          equipoId: 'vr-01',
          codigoPlaiAsignado: '5151000013-1',
        }),
      })
    );
    expect(approve.status).toBe(200);

    // Intentar regresar Aprobada -> Pendiente -> 409 (evita dejar equipo atorado en Reservado)
    const backToPending = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', estado: 'Pendiente' }),
      })
    );
    expect(backToPending.status).toBe(409);
    expect(state.reservaciones[0].estado).toBe('Aprobada');

    // Pasar Aprobada -> En uso
    const toInUse = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', estado: 'En uso' }),
      })
    );
    expect(toInUse.status).toBe(200);

    // Intentar pasar En uso -> Completada manualmente (sin devolución en Bitácora) -> 409
    const manualComplete = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', estado: 'Completada' }),
      })
    );
    expect(manualComplete.status).toBe(409);
    expect(state.reservaciones[0].estado).toBe('En uso');
    expect(state.equipos[0].estado).toBe('En uso');

    // Rechazar res-2 (Pendiente -> Rechazada) y luego intentar reabrirla -> 409
    await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-2', estado: 'Rechazada' }),
      })
    );
    const reopen = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-2', estado: 'Aprobada' }),
      })
    );
    expect(reopen.status).toBe(409);
  });

  it('sincroniza equipoId al cambiar codigoPlaiAsignado y rechaza códigos inexistentes o contradictorios con 400', async () => {
    state.equipos.push({
      id: 'vr-02',
      categoria_id: 'realidad-virtual',
      nombre: 'Meta Quest 3 #2',
      marca: 'Meta',
      modelo: 'Quest 3',
      codigo_plai: '5151000013-2',
      estado: 'Disponible',
      ubicacion: 'Laboratorio VR',
      especificaciones: ['512 GB'],
      accesorios: ['2 Controles'],
    });

    // Aprobar res-1 con vr-01
    const approve1 = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', estado: 'Aprobada', equipoId: 'vr-01' }),
      })
    );
    expect(approve1.status).toBe(200);
    expect(state.equipos.find((e) => e.id === 'vr-01')?.estado).toBe('Reservado');

    // Cambiar solo codigoPlaiAsignado al de vr-02: debe sincronizar equipo_id a vr-02 y liberar vr-01
    const reassign = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          estado: 'Aprobada',
          codigoPlaiAsignado: '5151000013-2',
        }),
      })
    );
    expect(reassign.status).toBe(200);
    expect(state.reservaciones[0].equipo_id).toBe('vr-02');
    expect(state.reservaciones[0].codigo_plai_asignado).toBe('5151000013-2');
    expect(state.equipos.find((e) => e.id === 'vr-01')?.estado).toBe('Disponible');
    expect(state.equipos.find((e) => e.id === 'vr-02')?.estado).toBe('Reservado');

    // Código inexistente -> 400
    const unknownCode = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          estado: 'Aprobada',
          codigoPlaiAsignado: 'NO-EXISTE-999',
        }),
      })
    );
    expect(unknownCode.status).toBe(400);

    // Código que no coincide con equipoId -> 400
    const mismatch = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          estado: 'Aprobada',
          equipoId: 'vr-01',
          codigoPlaiAsignado: '5151000013-2',
        }),
      })
    );
    expect(mismatch.status).toBe(400);
  });

  it('rechaza con 409 aprobar una reservación de equipo sin dispositivo disponible y permite cerrar espacios desde "En uso"', async () => {
    const futureBusinessDate = getFutureBusinessDay(2);
    // Reservación de equipo sin equipo asignado y sin ningún equipo Disponible en su categoría
    state.equipos[0].estado = 'En mantenimiento';
    state.reservaciones.push({
      id: 'res-sin-equipo',
      folio: 'RES-20261126-ABCDEF12',
      tipo: 'equipo',
      categoria_id: 'realidad-virtual',
      equipo_id: null,
      codigo_plai_asignado: null,
      usuario_keycloak_id: 'kc-usr-3',
      usuario_nombre: 'Usuario Tres',
      usuario_email: 'tres@plai.mx',
      fecha_uso: futureBusinessDate,
      hora_inicio: '10:00',
      hora_fin: '12:00',
      actividad: 'Práctica VR sin equipo',
      estado: 'Pendiente',
    });

    const approveWithoutDevice = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-sin-equipo', estado: 'Aprobada' }),
      })
    );
    expect(approveWithoutDevice.status).toBe(409);

    // Reservación de espacio físico (sin equipo): Pendiente -> Aprobada -> En uso -> Completada
    state.reservaciones.push({
      id: 'esp-1',
      folio: 'ESP-20261126-11223344',
      tipo: 'espacio',
      categoria_id: 'computo-multimedia',
      equipo_id: null,
      codigo_plai_asignado: 'ESPACIO-AUDITORIO',
      usuario_keycloak_id: 'kc-usr-4',
      usuario_nombre: 'Usuario Cuatro',
      usuario_email: 'cuatro@plai.mx',
      fecha_uso: futureBusinessDate,
      hora_inicio: '10:00',
      hora_fin: '12:00',
      actividad: '[ESPACIO: Auditorio Principal] Conferencia',
      estado: 'Pendiente',
    });

    const espApprove = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'esp-1', estado: 'Aprobada' }),
      })
    );
    expect(espApprove.status).toBe(200);

    const espStart = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'esp-1', estado: 'En uso' }),
      })
    );
    expect(espStart.status).toBe(200);
    expect(state.bitacora_uso).toHaveLength(0);

    const espComplete = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'esp-1', estado: 'Completada' }),
      })
    );
    expect(espComplete.status).toBe(200);
    expect(state.reservaciones.find((r) => r.id === 'esp-1')?.estado).toBe('Completada');
  });

  it('no permite evadir el control de equipo escribiendo [ESPACIO: ...] en actividad ni editando la actividad', async () => {
    // Un usuario escribió "[ESPACIO: falso]" en su reservación de equipo (tipo: 'equipo')
    state.reservaciones[0].actividad = '[ESPACIO: Auditorio falso] intento de bypass';
    state.reservaciones[0].equipo_id = null;
    state.reservaciones[0].codigo_plai_asignado = null;
    state.equipos[0].estado = 'En mantenimiento';

    // Aunque actividad empieza con "[ESPACIO:", tipo es 'equipo', así que exige equipo disponible -> 409
    const bypassAttempt = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', estado: 'Aprobada' }),
      })
    );
    expect(bypassAttempt.status).toBe(409);

    // Si hay equipo disponible, se aprueba, luego se edita actividad a "[ESPACIO: ...]" y se rechaza -> DEBE liberar el equipo
    state.equipos[0].estado = 'Disponible';
    const approveOk = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', estado: 'Aprobada', equipoId: 'vr-01' }),
      })
    );
    expect(approveOk.status).toBe(200);
    expect(state.equipos[0].estado).toBe('Reservado');

    const rejectWithEditedActivity = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          estado: 'Rechazada',
          actividad: '[ESPACIO: editado por admin]',
        }),
      })
    );
    expect(rejectWithEditedActivity.status).toBe(200);
    expect(state.equipos[0].estado).toBe('Disponible');
  });

  it('rechaza con 400 ediciones de horario inválidas (fin <= inicio o duración mayor al máximo configurado)', async () => {
    const inverted = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', horaInicio: '14:00', horaFin: '12:00' }),
      })
    );
    expect(inverted.status).toBe(400);

    const tooLong = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', horaInicio: '10:00', horaFin: '13:30' }),
      })
    );
    expect(tooLong.status).toBe(400);

    // Editar solo horaFin de una reserva que inicia a las 10:00 a 09:00 -> 400
    const partialInverted = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', horaFin: '09:00' }),
      })
    );
    expect(partialInverted.status).toBe(400);
  });

  it('revierte reservación y equipo si falla crear el registro en bitácora durante la entrega', async () => {
    // Aprobar res-1 con vr-01
    await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', estado: 'Aprobada', equipoId: 'vr-01' }),
      })
    );
    expect(state.equipos[0].estado).toBe('Reservado');
    expect(state.reservaciones[0].estado).toBe('Aprobada');

    // Simular fallo al crear bitacora_uso -> debe compensar ambos estados
    state.failNextBitacoraCreate = true;
    const failedDelivery = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          estado: 'En uso',
          registrarEntregaEnBitacora: true,
        }),
      })
    );
    expect(failedDelivery.status).toBe(500);
    expect(state.reservaciones[0].estado).toBe('Aprobada');
    expect(state.equipos[0].estado).toBe('Reservado');
  });

  it('envía el equipo a "En mantenimiento" (no a "Disponible") al rechazar, completar o reasignar una reservación si tiene incidencias abiertas', async () => {
    state.equipos.push({
      id: 'vr-02',
      categoria_id: 'realidad-virtual',
      nombre: 'Meta Quest 3 #2',
      marca: 'Meta',
      modelo: 'Quest 3',
      codigo_plai: '5151000013-2',
      estado: 'Disponible',
      ubicacion: 'Laboratorio VR',
      especificaciones: ['512 GB'],
      accesorios: ['2 Controles'],
    });

    // 1. Aprobar res-1 con vr-01 y reportar incidencia abierta mientras está Reservado
    await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', estado: 'Aprobada', equipoId: 'vr-01' }),
      })
    );
    state.incidencias = [{ id: 'inc-open-1', equipo_id: 'vr-01', estado: 'Reportada' }];

    // Caso A: Reasignar res-1 de vr-01 a vr-02 -> vr-01 pasa a "En mantenimiento"
    const reassign = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', estado: 'Aprobada', equipoId: 'vr-02' }),
      })
    );
    expect(reassign.status).toBe(200);
    expect(state.equipos.find((e) => e.id === 'vr-01')?.estado).toBe('En mantenimiento');
    expect(state.equipos.find((e) => e.id === 'vr-02')?.estado).toBe('Reservado');

    // Caso B: Incidencia abierta en vr-02 y se rechaza res-1 -> vr-02 pasa a "En mantenimiento"
    state.incidencias.push({ id: 'inc-open-2', equipo_id: 'vr-02', estado: 'En diagnóstico' });
    const reject = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', estado: 'Rechazada' }),
      })
    );
    expect(reject.status).toBe(200);
    expect(state.equipos.find((e) => e.id === 'vr-02')?.estado).toBe('En mantenimiento');

    // Caso C: Completar una reservación Aprobada con incidencia abierta -> pasa a "En mantenimiento"
    state.equipos.push({
      id: 'vr-03',
      categoria_id: 'realidad-virtual',
      nombre: 'Meta Quest 3 #3',
      marca: 'Meta',
      modelo: 'Quest 3',
      codigo_plai: '5151000013-3',
      estado: 'Disponible',
      ubicacion: 'Laboratorio VR',
      especificaciones: ['512 GB'],
      accesorios: ['2 Controles'],
    });
    await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-2', estado: 'Aprobada', equipoId: 'vr-03' }),
      })
    );
    state.incidencias.push({ id: 'inc-open-3', equipo_id: 'vr-03', estado: 'Esperando piezas' });

    const complete = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-2', estado: 'Completada' }),
      })
    );
    expect(complete.status).toBe(200);
    expect(state.equipos.find((e) => e.id === 'vr-03')?.estado).toBe('En mantenimiento');
  });

  it('permite guardar ediciones en reservaciones de cursos de 3 horas sin aplicar maxReservationHours de equipos', async () => {
    state.reservaciones.push({
      id: 'cur-1',
      folio: 'CUR-20261205-AABB1122',
      tipo: 'curso',
      categoria_id: 'desarrollo-experiencias',
      equipo_id: null,
      codigo_plai_asignado: null,
      usuario_keycloak_id: null,
      usuario_nombre: 'Docente PLAi',
      usuario_email: 'docente@plai.mx',
      fecha_uso: '2026-12-05',
      hora_inicio: '10:00',
      hora_fin: '13:00',
      actividad: '[CURSO: Taller Inmersivo] Grupo Matutino',
      estado: 'Aprobada',
    });

    const editCourse = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'cur-1',
          estado: 'Aprobada',
          horaInicio: '10:00',
          horaFin: '13:00',
          observacionesAdmin: 'Confirmado proyector y audio del aula',
        }),
      })
    );
    expect(editCourse.status).toBe(200);

    // Horario invertido sigue rechazándose con 400 incluso en cursos
    const invalidCourseHours = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'cur-1',
          horaInicio: '14:00',
          horaFin: '13:00',
        }),
      })
    );
    expect(invalidCourseHours.status).toBe(400);

    // Curso editado a menos de 30 min (10:00-10:05) o más de 4 h (09:00-14:00) -> 400
    const tooShortCourseEdit = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'cur-1',
          horaInicio: '10:00',
          horaFin: '10:05',
        }),
      })
    );
    expect(tooShortCourseEdit.status).toBe(400);

    const tooLongCourseEdit = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'cur-1',
          horaInicio: '09:00',
          horaFin: '14:00',
        }),
      })
    );
    expect(tooLongCourseEdit.status).toBe(400);
  });

  it('permite aprobar múltiples reservaciones del mismo equipo en distintas fechas u horarios sin traslape', async () => {
    state.reservaciones.push({
      id: 'res-otro-dia',
      folio: 'RES-003',
      tipo: 'equipo',
      categoria_id: 'realidad-virtual',
      equipo_id: 'vr-01',
      codigo_plai_asignado: '5151000013-1',
      usuario_keycloak_id: 'kc-usr-3',
      usuario_nombre: 'Usuario Tres',
      usuario_email: 'tres@plai.mx',
      fecha_uso: '2026-12-03',
      hora_inicio: '10:00',
      hora_fin: '12:00',
      actividad: 'Práctica VR otro día',
      estado: 'Pendiente',
    });

    const approveDay1 = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', estado: 'Aprobada', equipoId: 'vr-01' }),
      })
    );
    expect(approveDay1.status).toBe(200);

    // Mismo equipo en fecha distinta (2026-12-03) sí puede aprobarse
    const approveDay3 = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-otro-dia', estado: 'Aprobada', equipoId: 'vr-01' }),
      })
    );
    expect(approveDay3.status).toBe(200);
    expect(state.reservaciones.find((r) => r.id === 'res-otro-dia')?.estado).toBe('Aprobada');
  });

  it('vence automáticamente reservaciones Aprobadas cuyo horario ya pasó al consultar y libera el equipo', async () => {
    state.equipos[0].estado = 'Reservado';
    state.reservaciones = [
      {
        id: 'res-vencida',
        folio: 'RES-OLD-1',
        tipo: 'equipo',
        categoria_id: 'realidad-virtual',
        equipo_id: 'vr-01',
        codigo_plai_asignado: '5151000013-1',
        usuario_keycloak_id: 'kc-usr-1',
        usuario_nombre: 'Usuario Uno',
        usuario_email: 'uno@plai.mx',
        fecha_uso: '2026-11-15',
        hora_inicio: '09:00',
        hora_fin: '11:00',
        actividad: 'No se presentó',
        estado: 'Aprobada',
      },
    ];

    const res = await GET();
    expect(res.status).toBe(200);
    expect(state.reservaciones[0].estado).toBe('Vencida');
    expect(state.equipos[0].estado).toBe('Disponible');
  });

  it('sincroniza el estado de cursos_agenda (Confirmado, Finalizado, Cancelado) al cambiar su reservación', async () => {
    state.cursos_agenda.push({
      id: 'CUR-20261205-SYNC01',
      estado: 'En revisión',
      fecha: '2026-12-05',
      hora: '10:00 - 13:00',
    });
    state.reservaciones.push({
      id: 'res-curso-sync',
      folio: 'CUR-20261205-SYNC01',
      tipo: 'curso',
      categoria_id: 'realidad-virtual',
      equipo_id: null,
      codigo_plai_asignado: null,
      usuario_keycloak_id: null,
      usuario_nombre: 'Docente PLAi',
      usuario_email: 'docente@plai.mx',
      fecha_uso: '2026-12-05',
      hora_inicio: '10:00',
      hora_fin: '13:00',
      actividad: '[CURSO / VISITA] Taller VR',
      estado: 'Pendiente',
    });

    const approveRes = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-curso-sync', estado: 'Aprobada' }),
      })
    );
    expect(approveRes.status).toBe(200);
    expect(state.cursos_agenda[0].estado).toBe('Confirmado');

    const completeRes = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-curso-sync', estado: 'Completada' }),
      })
    );
    expect(completeRes.status).toBe(200);
    expect(state.cursos_agenda[0].estado).toBe('Finalizado');

    // Segundo curso rechazado -> Cancelado
    state.cursos_agenda.push({
      id: 'CUR-20261206-SYNC02',
      estado: 'En revisión',
      fecha: '2026-12-06',
      hora: '10:00 - 13:00',
    });
    state.reservaciones.push({
      id: 'res-curso-reject',
      folio: 'CUR-20261206-SYNC02',
      tipo: 'curso',
      categoria_id: 'realidad-virtual',
      equipo_id: null,
      codigo_plai_asignado: null,
      usuario_keycloak_id: null,
      usuario_nombre: 'Docente Dos',
      usuario_email: 'docente2@plai.mx',
      fecha_uso: '2026-12-06',
      hora_inicio: '10:00',
      hora_fin: '13:00',
      actividad: '[CURSO / VISITA] Taller VR 2',
      estado: 'Pendiente',
    });

    const rejectRes = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-curso-reject', estado: 'Rechazada' }),
      })
    );
    expect(rejectRes.status).toBe(200);
    expect(state.cursos_agenda[1].estado).toBe('Cancelado');
  });

  it('impide con 409 aprobar dos solicitudes del mismo espacio físico en horarios que se traslapan', async () => {
    state.reservaciones.push(
      {
        id: 'esp-a',
        folio: 'ESP-A',
        tipo: 'espacio',
        categoria_id: 'computo-multimedia',
        equipo_id: null,
        codigo_plai_asignado: 'ESPACIO-AUDITORIO',
        usuario_keycloak_id: 'kc-1',
        usuario_nombre: 'Solicitante A',
        usuario_email: 'a@plai.mx',
        fecha_uso: '2026-12-04',
        hora_inicio: '10:00',
        hora_fin: '12:00',
        actividad: '[ESPACIO: Auditorio Principal] Evento A',
        estado: 'Pendiente',
      },
      {
        id: 'esp-b',
        folio: 'ESP-B',
        tipo: 'espacio',
        categoria_id: 'computo-multimedia',
        equipo_id: null,
        codigo_plai_asignado: 'ESPACIO-AUDITORIO',
        usuario_keycloak_id: 'kc-2',
        usuario_nombre: 'Solicitante B',
        usuario_email: 'b@plai.mx',
        fecha_uso: '2026-12-04',
        hora_inicio: '11:00',
        hora_fin: '13:00',
        actividad: '[ESPACIO: Auditorio Principal] Evento B',
        estado: 'Pendiente',
      }
    );

    const approveA = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'esp-a', estado: 'Aprobada' }),
      })
    );
    expect(approveA.status).toBe(200);

    const approveBConflict = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'esp-b', estado: 'Aprobada' }),
      })
    );
    expect(approveBConflict.status).toBe(409);
  });

  it('finaliza automáticamente cursos y espacios aprobados pasados (nunca Cancelado/Rechazada) y vence solicitudes Pendientes pasadas', async () => {
    state.cursos_agenda = [
      {
        id: 'CUR-PASADO-APR',
        estado: 'Confirmado',
        fecha: '2026-11-10',
        hora: '10:00 - 13:00',
      },
      {
        id: 'CUR-PASADO-PEND',
        estado: 'En revisión',
        fecha: '2026-11-10',
        hora: '14:00 - 16:00',
      },
    ];
    state.reservaciones = [
      {
        id: 'res-cur-pasado-apr',
        folio: 'CUR-PASADO-APR',
        tipo: 'curso',
        categoria_id: 'realidad-virtual',
        equipo_id: null,
        codigo_plai_asignado: null,
        usuario_keycloak_id: null,
        usuario_nombre: 'Docente',
        usuario_email: 'docente@plai.mx',
        fecha_uso: '2026-11-10',
        hora_inicio: '10:00',
        hora_fin: '13:00',
        actividad: '[CURSO] Visita realizada',
        estado: 'Aprobada',
      },
      {
        id: 'res-esp-pasado-apr',
        folio: 'ESP-PASADO-APR',
        tipo: 'espacio',
        categoria_id: 'computo-multimedia',
        equipo_id: null,
        codigo_plai_asignado: 'ESPACIO-AUDITORIO',
        usuario_keycloak_id: null,
        usuario_nombre: 'Ponente',
        usuario_email: 'ponente@plai.mx',
        fecha_uso: '2026-11-10',
        hora_inicio: '10:00',
        hora_fin: '12:00',
        actividad: '[ESPACIO: Auditorio Principal] Evento realizado',
        estado: 'Aprobada',
      },
      {
        id: 'res-cur-pasado-pend',
        folio: 'CUR-PASADO-PEND',
        tipo: 'curso',
        categoria_id: 'realidad-virtual',
        equipo_id: null,
        codigo_plai_asignado: null,
        usuario_keycloak_id: null,
        usuario_nombre: 'Solicitante',
        usuario_email: 'sol@plai.mx',
        fecha_uso: '2026-11-10',
        hora_inicio: '14:00',
        hora_fin: '16:00',
        actividad: '[CURSO] Nunca aprobado',
        estado: 'Pendiente',
      },
    ];

    const res = await GET();
    expect(res.status).toBe(200);
    expect(state.reservaciones.find((r) => r.id === 'res-cur-pasado-apr')?.estado).toBe('Completada');
    expect(state.cursos_agenda.find((c) => c.id === 'CUR-PASADO-APR')?.estado).toBe('Finalizado');
    expect(state.reservaciones.find((r) => r.id === 'res-esp-pasado-apr')?.estado).toBe('Completada');
    expect(state.reservaciones.find((r) => r.id === 'res-cur-pasado-pend')?.estado).toBe('Vencida');
    expect(state.cursos_agenda.find((c) => c.id === 'CUR-PASADO-PEND')?.estado).toBe('Cancelado');
  });

  it('permite aprobar una reservación futura de un equipo actualmente En uso y preserva aprobadoPor sin sobrescribir al editar o rechazar', async () => {
    const futureDate = addDaysToYmd(getMexicoTodayYmd(), 2);
    state.reservaciones[0].fecha_uso = futureDate;
    state.reservaciones[1].fecha_uso = futureDate;

    // Equipo prestado actualmente (ventana vigente: empezó hace 30 min y termina en 90 min)
    state.equipos[0].estado = 'En uso';
    state.bitacora_uso = [
      {
        id: 'bit-hoy',
        equipo_id: 'vr-01',
        estado_prestamo: 'Activo',
        fecha_entrega: new Date(Date.now() - 30 * 60_000).toISOString(),
        fecha_devolucion_estimada: new Date(Date.now() + 90 * 60_000).toISOString(),
      },
    ];

    // Aprobar res-1 (en 2 días) -> NO se traslapa con el préstamo activo vigente
    const futureApprove = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', estado: 'Aprobada', equipoId: 'vr-01' }),
      })
    );
    expect(futureApprove.status).toBe(200);
    expect(state.reservaciones[0].estado).toBe('Aprobada');
    expect(state.reservaciones[0].aprobado_por).toBe('Admin PLAi');
    // El equipo debe conservar "En uso" (no bajar a Reservado mientras está prestado)
    expect(state.equipos[0].estado).toBe('En uso');

    // Otro admin edita observaciones de res-1: aprobadoPor NO debe sobrescribirse
    getServerSessionMock.mockResolvedValueOnce({
      user: { id: 'kc-admin-2', name: 'Segundo Admin', email: 'admin2@plai.mx', role: 'admin' },
    });
    const editNotes = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          estado: 'Aprobada',
          observacionesAdmin: 'Nota adicional',
        }),
      })
    );
    expect(editNotes.status).toBe(200);
    expect(state.reservaciones[0].aprobado_por).toBe('Admin PLAi');

    // Rechazar res-2 NO debe registrar aprobado_por
    const rejectRes2 = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-2', estado: 'Rechazada' }),
      })
    );
    expect(rejectRes2.status).toBe(200);
    expect(state.reservaciones[1].aprobado_por).toBeUndefined();
  });

  it('bloquea con 409 aprobar sobre un préstamo vencido sin devolver, reprogramar una reserva Aprobada sobre un préstamo activo y entregar una reserva de fecha futura', async () => {
    const tomorrow = getFutureBusinessDay(1);
    const inThreeDays = getFutureBusinessDay(3);

    // 1. Préstamo vencido sin devolver (terminó hace 2 horas y sigue Activo) -> bloquea aprobaciones futuras
    state.equipos[0].estado = 'En uso';
    state.bitacora_uso = [
      {
        id: 'bit-vencido',
        equipo_id: 'vr-01',
        estado_prestamo: 'Activo',
        fecha_entrega: new Date(Date.now() - 4 * 3600_000).toISOString(),
        fecha_devolucion_estimada: new Date(Date.now() - 2 * 3600_000).toISOString(),
      },
    ];
    state.reservaciones[0].fecha_uso = inThreeDays;

    const blockedByOverdue = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', estado: 'Aprobada', equipoId: 'vr-01' }),
      })
    );
    expect(blockedByOverdue.status).toBe(409);

    // 2. Si el préstamo es vigente (termina en 2 horas) sí se aprueba para pasado mañana,
    // pero editar esa reserva ya Aprobada para moverla sobre el horario del préstamo activo -> 409
    state.bitacora_uso[0].fecha_entrega = new Date(Date.now() - 15 * 60_000).toISOString();
    state.bitacora_uso[0].fecha_devolucion_estimada = new Date(Date.now() + 120 * 60_000).toISOString();
    const okApproveFuture = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-1', estado: 'Aprobada', equipoId: 'vr-01' }),
      })
    );
    expect(okApproveFuture.status).toBe(200);

    // Mover res-1 (ya Aprobada) para que su horario choque con el préstamo activo de hoy
    // Creamos un préstamo activo cubriendo mañana 10:00-12:00 CDMX (16:00-18:00 UTC)
    state.bitacora_uso[0].fecha_entrega = `${tomorrow}T16:00:00.000Z`;
    state.bitacora_uso[0].fecha_devolucion_estimada = `${tomorrow}T18:00:00.000Z`;
    const moveOntoLoan = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          estado: 'Aprobada',
          fechaUso: tomorrow,
          horaInicio: '10:00',
          horaFin: '12:00',
        }),
      })
    );
    expect(moveOntoLoan.status).toBe(409);

    // 3. Intentar entregar ("En uso") una reservación programada para una fecha futura -> 409
    state.bitacora_uso = [];
    state.equipos[0].estado = 'Reservado';
    const deliverFuture = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          estado: 'En uso',
          registrarEntregaEnBitacora: true,
        }),
      })
    );
    expect(deliverFuture.status).toBe(409);
  });

  it('la asignación automática al aprobar omite un equipo En uso con préstamo traslapado y elige el siguiente libre, y un curso en un espacio específico no bloquea otro espacio', async () => {
    const tomorrow = addDaysToYmd(getMexicoTodayYmd(), 1);
    state.equipos = [
      {
        id: 'vr-busy',
        categoria_id: 'realidad-virtual',
        nombre: 'Meta Quest 3 #1 Ocupado',
        marca: 'Meta',
        modelo: 'Quest 3',
        codigo_plai: 'PLAI-VR-BUSY',
        estado: 'En uso',
        ubicacion: 'Laboratorio VR',
        especificaciones: [],
        accesorios: [],
      },
      {
        id: 'vr-free',
        categoria_id: 'realidad-virtual',
        nombre: 'Meta Quest 3 #2 Libre',
        marca: 'Meta',
        modelo: 'Quest 3',
        codigo_plai: 'PLAI-VR-FREE',
        estado: 'Disponible',
        ubicacion: 'Laboratorio VR',
        especificaciones: [],
        accesorios: [],
      },
    ];
    // vr-busy tiene préstamo vencido que bloquea su aprobación
    state.bitacora_uso = [
      {
        id: 'bit-busy',
        equipo_id: 'vr-busy',
        estado_prestamo: 'Activo',
        fecha_entrega: new Date(Date.now() - 3 * 3600_000).toISOString(),
        fecha_devolucion_estimada: new Date(Date.now() - 1 * 3600_000).toISOString(),
      },
    ];
    state.reservaciones = [
      {
        id: 'res-auto',
        folio: 'RES-AUTO-1',
        tipo: 'equipo',
        categoria_id: 'realidad-virtual',
        equipo_id: null,
        codigo_plai_asignado: null,
        usuario_keycloak_id: 'kc-u1',
        usuario_nombre: 'Usuario Auto',
        usuario_email: 'auto@plai.mx',
        fecha_uso: tomorrow,
        hora_inicio: '10:00',
        hora_fin: '12:00',
        actividad: 'Práctica VR automática',
        estado: 'Pendiente',
      },
      {
        id: 'cur-labvr',
        folio: 'CUR-LABVR-1',
        tipo: 'curso',
        categoria_id: 'realidad-virtual',
        equipo_id: null,
        codigo_plai_asignado: 'ESPACIO-LAB-VR',
        usuario_keycloak_id: null,
        usuario_nombre: 'Docente VR',
        usuario_email: 'vr@plai.mx',
        fecha_uso: tomorrow,
        hora_inicio: '10:00',
        hora_fin: '13:00',
        actividad: '[CURSO] Taller en Lab VR',
        estado: 'Aprobada',
      },
      {
        id: 'esp-aud',
        folio: 'ESP-AUD-1',
        tipo: 'espacio',
        categoria_id: 'computo-multimedia',
        equipo_id: null,
        codigo_plai_asignado: 'ESPACIO-AUDITORIO',
        usuario_keycloak_id: null,
        usuario_nombre: 'Conferencista',
        usuario_email: 'conf@plai.mx',
        fecha_uso: tomorrow,
        hora_inicio: '10:00',
        hora_fin: '12:00',
        actividad: '[ESPACIO: Auditorio Principal] Charla',
        estado: 'Pendiente',
      },
    ];

    const autoApprove = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-auto', estado: 'Aprobada' }),
      })
    );
    expect(autoApprove.status).toBe(200);
    expect(state.reservaciones[0].equipo_id).toBe('vr-free');
    expect(state.equipos.find((e) => e.id === 'vr-free')?.estado).toBe('Reservado');

    // Aprobar Auditorio a la misma hora que un curso restringido a ESPACIO-LAB-VR debe permitirse (200)
    const approveAuditorio = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'esp-aud', estado: 'Aprobada' }),
      })
    );
    expect(approveAuditorio.status).toBe(200);
  });

  it('permite editar reservaciones con fecha pasada sin 400 si no se cambia fechaUso, y bloquea cruce curso <-> espacio con 409', async () => {
    state.reservaciones.push(
      {
        id: 'res-pasada-edit',
        folio: 'RES-PAST-1',
        tipo: 'equipo',
        categoria_id: 'realidad-virtual',
        equipo_id: 'vr-01',
        codigo_plai_asignado: '5151000013-1',
        usuario_keycloak_id: 'kc-1',
        usuario_nombre: 'Histórico',
        usuario_email: 'hist@plai.mx',
        fecha_uso: '2026-10-15',
        hora_inicio: '10:00',
        hora_fin: '12:00',
        actividad: 'Práctica pasada',
        estado: 'Completada',
      },
      {
        id: 'cur-bloqueo',
        folio: 'CUR-BLQ-1',
        tipo: 'curso',
        categoria_id: 'realidad-virtual',
        equipo_id: null,
        codigo_plai_asignado: null,
        usuario_keycloak_id: null,
        usuario_nombre: 'Universidad',
        usuario_email: 'univ@plai.mx',
        fecha_uso: '2026-12-08',
        hora_inicio: '10:00',
        hora_fin: '13:00',
        actividad: '[CURSO] Visita de 100 estudiantes',
        estado: 'Aprobada',
      },
      {
        id: 'esp-bloqueado',
        folio: 'ESP-BLQ-1',
        tipo: 'espacio',
        categoria_id: 'computo-multimedia',
        equipo_id: null,
        codigo_plai_asignado: 'ESPACIO-AUDITORIO',
        usuario_keycloak_id: null,
        usuario_nombre: 'Empresa',
        usuario_email: 'emp@plai.mx',
        fecha_uso: '2026-12-08',
        hora_inicio: '11:00',
        hora_fin: '13:00',
        actividad: '[ESPACIO: Auditorio Principal] Reunión',
        estado: 'Pendiente',
      }
    );

    // Editar notas manteniendo la fecha pasada original -> 200
    const editPastOk = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-pasada-edit',
          fechaUso: '2026-10-15',
          observacionesAdmin: 'Cierre administrativo verificado',
        }),
      })
    );
    expect(editPastOk.status).toBe(200);

    // Intentar mover una reserva futura a una fecha pasada distinta -> 400
    const moveToPast = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          fechaUso: '2026-10-10',
        }),
      })
    );
    expect(moveToPast.status).toBe(400);

    // Aprobar espacio que se traslapa con curso confirmado -> 409
    const blockedSpaceApprove = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'esp-bloqueado', estado: 'Aprobada' }),
      })
    );
    expect(blockedSpaceApprove.status).toBe(409);
  });

  it('permite editar notas de una reservación Aprobada aunque el equipo tenga un préstamo vencido, y respeta el margen de tolerancia de 15 minutos sin vencer antes de PUT', async () => {
    const today = getMexicoTodayYmd();
    const inThreeDays = addDaysToYmd(today, 3);

    // 1. Reservación ya Aprobada para dentro de 3 días mientras el equipo tiene un préstamo vencido
    state.equipos[0].estado = 'En uso';
    state.reservaciones[0].estado = 'Aprobada';
    state.reservaciones[0].fecha_uso = inThreeDays;
    state.bitacora_uso = [
      {
        id: 'bit-vencido-notas',
        equipo_id: 'vr-01',
        estado_prestamo: 'Activo',
        fecha_entrega: new Date(Date.now() - 5 * 3600_000).toISOString(),
        fecha_devolucion_estimada: new Date(Date.now() - 2 * 3600_000).toISOString(),
      },
    ];

    // Editar SOLO observaciones (sin cambiar fecha/hora/equipo) -> 200 OK
    const editNotesOnly = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-1',
          estado: 'Aprobada',
          observacionesAdmin: 'Confirmar retorno del préstamo previo antes de entregar.',
        }),
      })
    );
    expect(editNotesOnly.status).toBe(200);

    // 2. Reservación de hoy cuya hora_fin pasó hace 5 minutos (dentro de los 15 min de tolerancia):
    // ni GET la vence ni PUT la vence antes de procesarla
    const fiveMinAgo = new Date(Date.now() - 5 * 60_000);
    const ninetyMinAgo = new Date(Date.now() - 90 * 60_000);
    const fmtMx = (d: Date) =>
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Mexico_City',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(d);
    const startHm = fmtMx(ninetyMinAgo);
    const endHm = fmtMx(fiveMinAgo);

    if (startHm < endHm) {
      state.bitacora_uso = [];
      state.equipos[0].estado = 'Reservado';
      state.reservaciones = [
        {
          id: 'res-tolerancia',
          folio: 'RES-TOL-1',
          tipo: 'equipo',
          categoria_id: 'realidad-virtual',
          equipo_id: 'vr-01',
          codigo_plai_asignado: '5151000013-1',
          usuario_keycloak_id: 'kc-usr-1',
          usuario_nombre: 'Usuario Puntualidad',
          usuario_email: 'uno@plai.mx',
          fecha_uso: today,
          hora_inicio: startHm,
          hora_fin: endHm,
          actividad: 'Llegada con 5 min de retraso',
          estado: 'Aprobada',
        },
      ];

      const getDuringGrace = await GET();
      expect(getDuringGrace.status).toBe(200);
      expect(state.reservaciones[0].estado).toBe('Aprobada');

      const deliverDuringGrace = await PUT(
        new NextRequest('http://localhost:3000/api/reservaciones', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: 'res-tolerancia',
            estado: 'En uso',
            registrarEntregaEnBitacora: true,
          }),
        })
      );
      expect(deliverDuringGrace.status).toBe(200);
      expect(state.reservaciones[0].estado).toBe('En uso');
      // Entrega tardía dentro de tolerancia: extensión corta (<= 15 min), nunca nace vencida ni premia con 2 horas
      expect(state.bitacora_uso).toHaveLength(1);
      const estReturnMs = new Date(state.bitacora_uso[0].fecha_devolucion_estimada!).getTime();
      expect(estReturnMs).toBeGreaterThan(Date.now() - 5_000);
      expect(estReturnMs).toBeLessThanOrEqual(Date.now() + 15 * 60_000 + 5_000);
    }

    // Verificar tope de extensión corta y cierre 19:00 en computeDeliveryEstimatedReturnMs
    const sampleDay = getFutureBusinessDay(2);
    const at1210 = new Date(mexicoLocalToUtcIso(sampleDay, '12:10')).getTime();
    const expected1225 = new Date(mexicoLocalToUtcIso(sampleDay, '12:25')).getTime();
    expect(computeDeliveryEstimatedReturnMs(sampleDay, '10:00', '12:00', at1210)).toBe(expected1225);

    const at1855 = new Date(mexicoLocalToUtcIso(sampleDay, '18:55')).getTime();
    const expected1900 = new Date(mexicoLocalToUtcIso(sampleDay, '19:00')).getTime();
    expect(computeDeliveryEstimatedReturnMs(sampleDay, '17:00', '18:50', at1855)).toBe(expected1900);

    const at1905 = new Date(mexicoLocalToUtcIso(sampleDay, '19:05')).getTime();
    // Después de las 19:00 (cierre del laboratorio), la reservación ya vence y no se extiende fuera de horario
    expect(isReservacionExpired(sampleDay, '19:00', new Date(at1905))).toBe(true);
    expect(isReservacionExpired(sampleDay, '18:50', new Date(at1905))).toBe(true);
    expect(isReservacionExpired(sampleDay, '12:00', new Date(at1210))).toBe(false);
    expect(computeDeliveryEstimatedReturnMs(sampleDay, '17:00', '19:00', at1905)).toBe(expected1900);

    // 3. Usuario estándar en GET /api/reservaciones:
    //    - no dispara vencimientos globales en Directus (la fila ajena no se muta)
    //    - sí ve sus propias reservaciones expiradas proyectadas como Vencida/Completada
    //    - coincide con correos legados con mayúsculas sin usuario_keycloak_id
    state.reservaciones = [
      {
        id: 'res-otro-vencida',
        folio: 'RES-OTRO-OLD',
        tipo: 'equipo',
        categoria_id: 'realidad-virtual',
        equipo_id: 'vr-01',
        codigo_plai_asignado: '5151000013-1',
        usuario_keycloak_id: 'kc-otro',
        usuario_nombre: 'Otro Usuario',
        usuario_email: 'otro@plai.mx',
        fecha_uso: '2026-11-10',
        hora_inicio: '09:00',
        hora_fin: '11:00',
        actividad: 'Otra reserva vieja',
        estado: 'Aprobada',
      },
      {
        id: 'res-mia-vencida',
        folio: 'RES-MIA-OLD',
        tipo: 'equipo',
        categoria_id: 'realidad-virtual',
        equipo_id: 'vr-01',
        codigo_plai_asignado: '5151000013-1',
        usuario_keycloak_id: null,
        usuario_nombre: 'Usuario Uno',
        usuario_email: 'Uno@PLAi.MX',
        fecha_uso: '2026-11-10',
        hora_inicio: '09:00',
        hora_fin: '11:00',
        actividad: 'Mi reserva vieja sin recoger',
        estado: 'Aprobada',
      },
      {
        id: 'res-espacio-mio-pasado',
        folio: 'ESP-MIO-OLD',
        tipo: 'espacio',
        categoria_id: 'computo-multimedia',
        equipo_id: null,
        codigo_plai_asignado: 'ESPACIO-AUDITORIO',
        usuario_keycloak_id: 'kc-usr-1',
        usuario_nombre: 'Usuario Uno',
        usuario_email: 'uno@plai.mx',
        fecha_uso: '2026-11-10',
        hora_inicio: '10:00',
        hora_fin: '12:00',
        actividad: '[ESPACIO: Auditorio] Evento pasado',
        estado: 'Aprobada',
      },
    ];
    getServerSessionMock.mockResolvedValueOnce({
      user: { id: 'kc-usr-1', name: 'Usuario Uno', email: 'uno@plai.mx', role: 'usuario' },
    });
    const userGet = await GET();
    expect(userGet.status).toBe(200);
    const userJson = await userGet.json();
    expect(state.reservaciones[0].estado).toBe('Aprobada'); // ajena intacta en Directus
    expect(state.reservaciones[1].estado).toBe('Aprobada'); // solo lectura, sin escritura en Directus
    expect(userJson.data).toHaveLength(2);
    expect(userJson.data.find((r: { id: string }) => r.id === 'res-mia-vencida')?.estado).toBe('Vencida');
    expect(userJson.data.find((r: { id: string }) => r.id === 'res-espacio-mio-pasado')?.estado).toBe('Completada');
  });

  it('rechaza con 409 aprobar o entregar reservaciones ya vencidas (fuera de tolerancia) y rechaza con 400 reprogramar a fin de semana u horario fuera de 09:00-19:00', async () => {
    const yesterday = addDaysToYmd(getMexicoTodayYmd(), -1);
    const weekend = getNextWeekendDay();
    const businessDay = getFutureBusinessDay(2);

    // 1. Aprobar solicitud de ayer (ya vencida) -> 409 sin tocar el equipo
    state.equipos[0].estado = 'Disponible';
    state.reservaciones = [
      {
        id: 'res-ayer-pend',
        folio: 'RES-AYER-1',
        tipo: 'equipo',
        categoria_id: 'realidad-virtual',
        equipo_id: 'vr-01',
        codigo_plai_asignado: '5151000013-1',
        usuario_keycloak_id: 'kc-usr-1',
        usuario_nombre: 'Usuario Ayer',
        usuario_email: 'ayer@plai.mx',
        fecha_uso: yesterday,
        hora_inicio: '10:00',
        hora_fin: '12:00',
        actividad: 'Práctica vencida ayer',
        estado: 'Pendiente',
      },
      {
        id: 'res-hoy-vencida-apr',
        folio: 'RES-HOY-OLD',
        tipo: 'equipo',
        categoria_id: 'realidad-virtual',
        equipo_id: 'vr-01',
        codigo_plai_asignado: '5151000013-1',
        usuario_keycloak_id: 'kc-usr-1',
        usuario_nombre: 'Usuario Tarde',
        usuario_email: 'tarde@plai.mx',
        fecha_uso: getMexicoTodayYmd(),
        hora_inicio: '09:00',
        hora_fin: '10:00',
        actividad: 'Práctica matutina ya vencida',
        estado: 'Aprobada',
      },
    ];

    const approveExpired = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'res-ayer-pend', estado: 'Aprobada', equipoId: 'vr-01' }),
      })
    );
    expect(approveExpired.status).toBe(409);
    const approveExpiredJson = await approveExpired.json();
    expect(approveExpiredJson.message).toMatch(/venci/i);
    expect(state.equipos[0].estado).toBe('Disponible');

    // 2. Entregar reserva aprobada cuyo horario + 15 min ya pasó (si ahora > 10:15 CDMX, o usando fecha de ayer) -> 409
    state.reservaciones[1].fecha_uso = yesterday;
    const deliverExpired = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-hoy-vencida-apr',
          estado: 'En uso',
          registrarEntregaEnBitacora: true,
        }),
      })
    );
    expect(deliverExpired.status).toBe(409);
    expect(state.bitacora_uso).toHaveLength(0);

    // 3. Reprogramar a fin de semana -> 400
    const rescheduleWeekend = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-ayer-pend',
          fechaUso: weekend,
        }),
      })
    );
    expect(rescheduleWeekend.status).toBe(400);

    // 4. Reprogramar a horario fuera de 09:00-19:00 -> 400
    const rescheduleAfterHours = await PUT(
      new NextRequest('http://localhost:3000/api/reservaciones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'res-ayer-pend',
          fechaUso: businessDay,
          horaInicio: '18:00',
          horaFin: '20:00',
        }),
      })
    );
    expect(rescheduleAfterHours.status).toBe(400);
  });
});
