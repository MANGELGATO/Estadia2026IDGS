import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST, PUT } from './route';
import * as nextAuth from 'next-auth';
import { addDaysToYmd, getMexicoTodayYmd } from '../../../lib/dateMexico';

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
  equipo_id: string | null;
  codigo_plai_asignado: string | null;
  usuario_email: string;
  fecha_uso?: string;
  hora_inicio?: string;
  hora_fin?: string;
  estado: string;
}

interface MockBitacora {
  id: string;
  reservacion_id: string | null;
  equipo_id: string;
  codigo_plai: string;
  equipo_nombre: string;
  usuario_nombre: string;
  usuario_email: string;
  fecha_entrega: string;
  fecha_devolucion_estimada: string;
  fecha_devolucion_real: string | null;
  estado_prestamo: 'Activo' | 'Devuelto' | 'Con Incidencia';
  condicion_entrega: 'Excelente' | 'Bueno' | 'Regular';
  condicion_devolucion: string | null;
  accesorios_entregados: string;
  accesorios_devueltos: string | null;
  admin_entrega: string;
  admin_recibe: string | null;
}

const state = {
  equipos: [] as MockEquipo[],
  reservaciones: [] as MockReserva[],
  bitacora_uso: [] as MockBitacora[],
  incidencias: [] as Record<string, unknown>[],
  failNextBitacoraCreate: false,
};

vi.mock('../../../lib/directus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/directus')>();
  return {
    ...actual,
    directus: {
      getItemById: vi.fn(async (collection: string, id: string) => {
        if (collection === 'bitacora_uso') return state.bitacora_uso.find((b) => b.id === id) ?? null;
        if (collection === 'equipos') return state.equipos.find((e) => e.id === id) ?? null;
        if (collection === 'reservaciones') return state.reservaciones.find((r) => r.id === id) ?? null;
        return null;
      }),
      getItems: vi.fn(async (collection: string, params?: Record<string, string | number>) => {
        if (collection === 'equipos') {
          return state.equipos.filter((e) => {
            if (params?.['filter[codigo_plai][_eq]'] && e.codigo_plai !== params['filter[codigo_plai][_eq]']) {
              return false;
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
        if (collection === 'reservaciones') {
          return state.reservaciones.filter((r) => {
            if (params?.['filter[equipo_id][_eq]'] && r.equipo_id !== params['filter[equipo_id][_eq]']) {
              return false;
            }
            if (params?.['filter[estado][_eq]'] && r.estado !== params['filter[estado][_eq]']) {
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
      updateItem: vi.fn(async (collection: string, id: string, patch: Record<string, unknown>) => {
        if (collection === 'bitacora_uso') {
          const row = state.bitacora_uso.find((b) => b.id === id);
          if (!row) throw new Error('Not found');
          Object.assign(row, patch);
          return { ...row };
        }
        if (collection === 'equipos') {
          const row = state.equipos.find((e) => e.id === id);
          if (!row) throw new Error('Not found');
          Object.assign(row, patch);
          return { ...row };
        }
        if (collection === 'reservaciones') {
          const row = state.reservaciones.find((r) => r.id === id);
          if (!row) throw new Error('Not found');
          Object.assign(row, patch);
          return { ...row };
        }
        if (collection === 'incidencias') {
          const row = state.incidencias.find((i) => i.id === id);
          if (!row) throw new Error('Not found');
          Object.assign(row, patch);
          return { ...row };
        }
        return patch;
      }),
      createItem: vi.fn(async (collection: string, data: Record<string, unknown>) => {
        if (collection === 'bitacora_uso') {
          if (state.failNextBitacoraCreate) {
            state.failNextBitacoraCreate = false;
            throw new Error('Simulated Directus FK failure');
          }
          state.bitacora_uso.push({
            id: String(data.id),
            reservacion_id: (data.reservacion_id as string | null) ?? null,
            equipo_id: String(data.equipo_id),
            codigo_plai: String(data.codigo_plai),
            equipo_nombre: String(data.equipo_nombre),
            usuario_nombre: String(data.usuario_nombre),
            usuario_email: String(data.usuario_email),
            fecha_entrega: String(data.fecha_entrega),
            fecha_devolucion_estimada: String(data.fecha_devolucion_estimada),
            fecha_devolucion_real: null,
            estado_prestamo: 'Activo',
            condicion_entrega: 'Excelente',
            condicion_devolucion: null,
            accesorios_entregados: String(data.accesorios_entregados || 'Equipo completo'),
            accesorios_devueltos: null,
            admin_entrega: String(data.admin_entrega || 'Admin PLAi'),
            admin_recibe: null,
          });
        }
        if (collection === 'incidencias') {
          state.incidencias.push(data);
        }
        return data;
      }),
    },
  };
});

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(),
}));

describe('/api/bitacora — Entregas y devoluciones seguras', () => {
  const getServerSessionMock = vi.mocked(nextAuth.getServerSession);

  beforeEach(() => {
    vi.clearAllMocks();
    state.failNextBitacoraCreate = false;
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
        estado: 'En uso',
        ubicacion: 'Laboratorio VR',
        especificaciones: ['512 GB'],
        accesorios: ['2 Controles'],
      },
    ];
    state.reservaciones = [
      {
        id: 'res-1',
        folio: 'RES-001',
        tipo: 'equipo',
        equipo_id: 'vr-01',
        codigo_plai_asignado: '5151000013-1',
        usuario_email: 'uno@plai.mx',
        estado: 'En uso',
      },
      {
        id: 'res-otra',
        folio: 'RES-002',
        tipo: 'equipo',
        equipo_id: 'vr-01',
        codigo_plai_asignado: '5151000013-1',
        usuario_email: 'otra@plai.mx',
        estado: 'En uso',
      },
    ];
    state.bitacora_uso = [
      {
        id: 'bit-1',
        reservacion_id: 'res-1',
        equipo_id: 'vr-01',
        codigo_plai: '5151000013-1',
        equipo_nombre: 'Meta Quest 3',
        usuario_nombre: 'Usuario Uno',
        usuario_email: 'uno@plai.mx',
        fecha_entrega: '2026-12-01T16:00:00.000Z',
        fecha_devolucion_estimada: '2026-12-01T18:00:00.000Z',
        fecha_devolucion_real: null,
        estado_prestamo: 'Activo',
        condicion_entrega: 'Excelente',
        condicion_devolucion: null,
        accesorios_entregados: '2 Controles',
        accesorios_devueltos: null,
        admin_entrega: 'Admin PLAi',
        admin_recibe: null,
      },
    ];
    state.incidencias = [];
  });

  describe('PUT /api/bitacora (Devolución)', () => {
    it('responde 404 cuando el ID de préstamo no existe', async () => {
      const res = await PUT(
        new NextRequest('http://localhost:3000/api/bitacora', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: 'bit-inexistente',
            fechaDevolucionReal: '2026-12-01T18:00',
            condicionDevolucion: 'Excelente',
          }),
        })
      );
      expect(res.status).toBe(404);
    });

    it('cierra solo la reservación vinculada y rechaza con 409 un doble clic sin duplicar incidencias', async () => {
      const payload = {
        id: 'bit-1',
        fechaDevolucionReal: '2026-12-01T18:00',
        condicionDevolucion: 'Dañado',
        accesoriosDevueltos: 'Falta cable USB-C',
        incidenciaGenerada: true,
        descripcionIncidencia: 'Lente rayado al retornar.',
      };

      const firstReturn = await PUT(
        new NextRequest('http://localhost:3000/api/bitacora', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
      );
      expect(firstReturn.status).toBe(200);
      expect(state.bitacora_uso[0].estado_prestamo).toBe('Con Incidencia');
      expect(state.equipos[0].estado).toBe('En mantenimiento');
      expect(state.incidencias).toHaveLength(1);
      expect(state.reservaciones.find((r) => r.id === 'res-1')?.estado).toBe('Completada');
      expect(state.reservaciones.find((r) => r.id === 'res-otra')?.estado).toBe('En uso');

      const doubleClick = await PUT(
        new NextRequest('http://localhost:3000/api/bitacora', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...payload,
            condicionDevolucion: 'Excelente',
          }),
        })
      );
      expect(doubleClick.status).toBe(409);
      expect(state.bitacora_uso[0].condicion_devolucion).toBe('Dañado');
      expect(state.incidencias).toHaveLength(1);
    });

    it('pasa el equipo a "En mantenimiento" al devolver sin marcar incidencia si ya tenía una incidencia abierta', async () => {
      state.incidencias = [
        {
          id: 'inc-previa-1',
          equipo_id: 'vr-01',
          estado: 'Reportada',
        },
      ];

      const ret = await PUT(
        new NextRequest('http://localhost:3000/api/bitacora', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: 'bit-1',
            fechaDevolucionReal: '2026-12-01T18:00',
            condicionDevolucion: 'Excelente',
            incidenciaGenerada: false,
          }),
        })
      );

      expect(ret.status).toBe(200);
      expect(state.bitacora_uso[0].estado_prestamo).toBe('Devuelto');
      expect(state.equipos[0].estado).toBe('En mantenimiento');
    });

    it('no duplica la incidencia al devolver con incidenciaGenerada=true si el equipo ya tenía una falla abierta, y anexa la descripción nueva', async () => {
      state.incidencias = [
        {
          id: 'inc-previa-1',
          equipo_id: 'vr-01',
          estado: 'Reportada',
          descripcion: 'Lente derecho rayado previamente',
        },
      ];

      const ret = await PUT(
        new NextRequest('http://localhost:3000/api/bitacora', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: 'bit-1',
            fechaDevolucionReal: '2026-12-01T18:00',
            condicionDevolucion: 'Dañado',
            incidenciaGenerada: true,
            descripcionIncidencia: 'Batería inflada detectada al retornar',
          }),
        })
      );

      expect(ret.status).toBe(200);
      const retJson = await ret.json();
      expect(retJson.equipoEstadoFinal).toBe('En mantenimiento');
      expect(retJson.incidenciaAnexada).toBe(true);
      expect(state.equipos[0].estado).toBe('En mantenimiento');
      expect(state.incidencias).toHaveLength(1);
      expect(String(state.incidencias[0].descripcion)).toContain(
        'Batería inflada detectada al retornar'
      );
    });
  });

  describe('POST /api/bitacora (Validación estricta de reservación vinculada)', () => {
    beforeEach(() => {
      state.bitacora_uso = [];
      state.equipos = [
        {
          id: 'eq-x',
          categoria_id: 'realidad-virtual',
          nombre: 'Meta Quest 3 X',
          marca: 'Meta',
          modelo: 'Quest 3',
          codigo_plai: 'PLAI-X',
          estado: 'Reservado',
          ubicacion: 'Laboratorio VR',
          especificaciones: ['512 GB'],
          accesorios: ['2 Controles'],
        },
        {
          id: 'eq-y',
          categoria_id: 'realidad-virtual',
          nombre: 'Meta Quest 3 Y',
          marca: 'Meta',
          modelo: 'Quest 3',
          codigo_plai: 'PLAI-Y',
          estado: 'Disponible',
          ubicacion: 'Laboratorio VR',
          especificaciones: ['512 GB'],
          accesorios: ['2 Controles'],
        },
      ];
      state.reservaciones = [
        {
          id: 'res-aprobada-x',
          folio: 'RES-APR-1',
          tipo: 'equipo',
          equipo_id: 'eq-x',
          codigo_plai_asignado: 'PLAI-X',
          usuario_email: 'user@plai.mx',
          estado: 'Aprobada',
        },
        {
          id: 'res-pendiente',
          folio: 'RES-PEN-1',
          tipo: 'equipo',
          equipo_id: 'eq-y',
          codigo_plai_asignado: 'PLAI-Y',
          usuario_email: 'user2@plai.mx',
          estado: 'Pendiente',
        },
        {
          id: 'esp-aprobado',
          folio: 'ESP-APR-1',
          tipo: 'espacio',
          equipo_id: null,
          codigo_plai_asignado: 'ESPACIO-AUDITORIO',
          usuario_email: 'user3@plai.mx',
          estado: 'Aprobada',
        },
      ];
    });

    it('rechaza con 409 vincular una reservación Pendiente sin tocar el equipo', async () => {
      const res = await POST(
        new NextRequest('http://localhost:3000/api/bitacora', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            codigoPlai: 'PLAI-Y',
            usuarioNombre: 'Usuario Dos',
            fechaEntrega: '2026-12-01T10:00',
            fechaDevolucionEstimada: '2026-12-01T12:00',
            reservaId: 'res-pendiente',
          }),
        })
      );
      expect(res.status).toBe(409);
      expect(state.equipos.find((e) => e.id === 'eq-y')?.estado).toBe('Disponible');
      expect(state.reservaciones.find((r) => r.id === 'res-pendiente')?.estado).toBe('Pendiente');
      expect(state.bitacora_uso).toHaveLength(0);
    });

    it('rechaza con 409 vincular una solicitud de espacio sin tocar el equipo', async () => {
      const res = await POST(
        new NextRequest('http://localhost:3000/api/bitacora', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            codigoPlai: 'PLAI-Y',
            usuarioNombre: 'Usuario Tres',
            fechaEntrega: '2026-12-01T10:00',
            fechaDevolucionEstimada: '2026-12-01T12:00',
            reservaId: 'esp-aprobado',
          }),
        })
      );
      expect(res.status).toBe(409);
      expect(state.equipos.find((e) => e.id === 'eq-y')?.estado).toBe('Disponible');
      expect(state.bitacora_uso).toHaveLength(0);
    });

    it('rechaza con 409 entregar equipo Y en una reservación Aprobada con equipo X (no deja X atorado)', async () => {
      const res = await POST(
        new NextRequest('http://localhost:3000/api/bitacora', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            codigoPlai: 'PLAI-Y',
            usuarioNombre: 'Usuario Uno',
            fechaEntrega: '2026-12-01T10:00',
            fechaDevolucionEstimada: '2026-12-01T12:00',
            reservaId: 'res-aprobada-x',
          }),
        })
      );
      expect(res.status).toBe(409);
      expect(state.equipos.find((e) => e.id === 'eq-x')?.estado).toBe('Reservado');
      expect(state.equipos.find((e) => e.id === 'eq-y')?.estado).toBe('Disponible');
      expect(state.reservaciones.find((r) => r.id === 'res-aprobada-x')?.estado).toBe('Aprobada');
      expect(state.bitacora_uso).toHaveLength(0);
    });

    it('rechaza con 404 un reservaId inexistente sin dejar el equipo en "En uso"', async () => {
      const res = await POST(
        new NextRequest('http://localhost:3000/api/bitacora', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            codigoPlai: 'PLAI-Y',
            usuarioNombre: 'Usuario Uno',
            fechaEntrega: '2026-12-01T10:00',
            fechaDevolucionEstimada: '2026-12-01T12:00',
            reservaId: 'res-fantasma-404',
          }),
        })
      );
      expect(res.status).toBe(404);
      expect(state.equipos.find((e) => e.id === 'eq-y')?.estado).toBe('Disponible');
      expect(state.bitacora_uso).toHaveLength(0);
    });

    it('revierte el estado del equipo si Directus falla al crear el registro de bitácora', async () => {
      state.failNextBitacoraCreate = true;
      const res = await POST(
        new NextRequest('http://localhost:3000/api/bitacora', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            codigoPlai: 'PLAI-X',
            usuarioNombre: 'Usuario Uno',
            fechaEntrega: '2026-12-01T10:00',
            fechaDevolucionEstimada: '2026-12-01T12:00',
            reservaId: 'res-aprobada-x',
          }),
        })
      );
      expect(res.status).toBe(500);
      expect(state.equipos.find((e) => e.id === 'eq-x')?.estado).toBe('Reservado');
    });

    it('permite entregar una reservación de equipo Aprobada cuando coincide el dispositivo asignado (201)', async () => {
      const res = await POST(
        new NextRequest('http://localhost:3000/api/bitacora', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            codigoPlai: 'PLAI-X',
            usuarioNombre: 'Usuario Uno',
            fechaEntrega: '2026-12-01T10:00',
            fechaDevolucionEstimada: '2026-12-01T12:00',
            reservaId: 'res-aprobada-x',
          }),
        })
      );
      expect(res.status).toBe(201);
      expect(state.equipos.find((e) => e.id === 'eq-x')?.estado).toBe('En uso');
      expect(state.reservaciones.find((r) => r.id === 'res-aprobada-x')?.estado).toBe('En uso');
      expect(state.bitacora_uso).toHaveLength(1);
    });

    it('rechaza con 409 la entrega manual desde Bitácora si la reservación vinculada está programada para otro día', async () => {
      const futureDate = addDaysToYmd(getMexicoTodayYmd(), 3);
      state.reservaciones.push({
        id: 'res-aprobada-futura',
        folio: 'RES-FUT-1',
        tipo: 'equipo',
        equipo_id: 'eq-x',
        codigo_plai_asignado: 'PLAI-X',
        usuario_email: 'user@plai.mx',
        fecha_uso: futureDate,
        estado: 'Aprobada',
      });

      const res = await POST(
        new NextRequest('http://localhost:3000/api/bitacora', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            codigoPlai: 'PLAI-X',
            usuarioNombre: 'Usuario Uno',
            fechaEntrega: `${getMexicoTodayYmd()}T10:00`,
            fechaDevolucionEstimada: `${getMexicoTodayYmd()}T12:00`,
            reservaId: 'res-aprobada-futura',
          }),
        })
      );
      expect(res.status).toBe(409);
      expect(state.equipos.find((e) => e.id === 'eq-x')?.estado).toBe('Reservado');
      expect(state.bitacora_uso).toHaveLength(0);
    });

    it('rechaza con 409 la entrega manual desde Bitácora si la reservación de hoy ya venció (hora_fin + 15 min)', async () => {
      // Construir una reservación que concluyó hace 45 minutos (fuera de los 15 min de tolerancia)
      const fortyFiveMinAgo = new Date(Date.now() - 45 * 60_000);
      const twoHoursAgo = new Date(Date.now() - 120 * 60_000);
      const fmtMx = (d: Date) =>
        new Intl.DateTimeFormat('en-GB', {
          timeZone: 'America/Mexico_City',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).format(d);
      const expiredDate = getMexicoTodayYmd(fortyFiveMinAgo);
      const expiredStart = fmtMx(twoHoursAgo);
      const expiredEnd = fmtMx(fortyFiveMinAgo);

      state.reservaciones.push({
        id: 'res-aprobada-vencida-hoy',
        folio: 'RES-VENC-HOY',
        tipo: 'equipo',
        equipo_id: 'eq-x',
        codigo_plai_asignado: 'PLAI-X',
        usuario_email: 'user@plai.mx',
        fecha_uso: expiredDate,
        hora_inicio: expiredStart < expiredEnd ? expiredStart : '00:00',
        hora_fin: expiredEnd,
        estado: 'Aprobada',
      });

      const res = await POST(
        new NextRequest('http://localhost:3000/api/bitacora', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            codigoPlai: 'PLAI-X',
            usuarioNombre: 'Usuario Uno',
            fechaEntrega: `${getMexicoTodayYmd()}T16:00`,
            fechaDevolucionEstimada: `${getMexicoTodayYmd()}T18:00`,
            reservaId: 'res-aprobada-vencida-hoy',
          }),
        })
      );
      expect(res.status).toBe(409);
      const json = await res.json();
      expect(json.message).toMatch(/venci/i);
      expect(state.equipos.find((e) => e.id === 'eq-x')?.estado).toBe('Reservado');
      expect(state.bitacora_uso).toHaveLength(0);
    });
  });
});
