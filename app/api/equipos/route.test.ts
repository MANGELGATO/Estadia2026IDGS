import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST, DELETE } from './route';
import * as nextAuth from 'next-auth';
import { directus } from '../../../lib/directus';
import { getEquipoByCodigoPLAi } from '../../../lib/db';
import { getMexicoTodayYmd } from '../../../lib/dateMexico';

interface MockEquipo {
  id: string;
  categoria_id: string;
  nombre: string;
  marca: string;
  modelo: string;
  numero_serie: string;
  codigo_plai: string;
  estado: string;
  ubicacion: string;
  especificaciones: string[];
  accesorios: string[];
  responsable: string;
  observaciones: string;
}

const state = {
  equipos: [] as MockEquipo[],
  bitacora_uso: [] as { id: string; equipo_id: string; estado_prestamo: string }[],
  reservaciones: [] as {
    id: string;
    equipo_id: string;
    estado: string;
    fecha_uso?: string;
    hora_fin?: string;
  }[],
  incidencias: [] as { id: string; equipo_id: string; estado: string }[],
};

vi.mock('../../../lib/directus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/directus')>();
  return {
    ...actual,
    directus: {
      getItemById: vi.fn(async (collection: string, id: string) => {
        if (collection === 'equipos') return state.equipos.find((e) => e.id === id) ?? null;
        return null;
      }),
      getItems: vi.fn(async (collection: string, params?: Record<string, string | number>) => {
        if (collection === 'equipos') {
          let rows = [...state.equipos];
          if (params?.['filter[codigo_plai][_eq]']) {
            rows = rows.filter((e) => e.codigo_plai === String(params['filter[codigo_plai][_eq]']));
          }
          if (params?.['filter[codigo_plai][_icontains]']) {
            const needle = String(params['filter[codigo_plai][_icontains]']).toLowerCase();
            rows = rows.filter((e) => e.codigo_plai.toLowerCase().includes(needle));
          }
          if (typeof params?.limit === 'number' && params.limit > 0) {
            rows = rows.slice(0, params.limit);
          }
          return rows;
        }
        if (collection === 'bitacora_uso') {
          return state.bitacora_uso.filter((b) => {
            if (params?.['filter[equipo_id][_eq]'] && b.equipo_id !== params['filter[equipo_id][_eq]']) return false;
            if (params?.['filter[estado_prestamo][_eq]'] && b.estado_prestamo !== params['filter[estado_prestamo][_eq]']) return false;
            return true;
          });
        }
        if (collection === 'reservaciones') {
          return state.reservaciones.filter(
            (r) => !params?.['filter[equipo_id][_eq]'] || r.equipo_id === params['filter[equipo_id][_eq]']
          );
        }
        if (collection === 'incidencias') {
          return state.incidencias.filter(
            (i) => !params?.['filter[equipo_id][_eq]'] || i.equipo_id === params['filter[equipo_id][_eq]']
          );
        }
        return [];
      }),
      upsertItem: vi.fn(async (_col: string, id: string, data: Record<string, unknown>) => {
        const existing = state.equipos.find((e) => e.id === id);
        if (existing) {
          Object.assign(existing, data);
          return existing;
        }
        state.equipos.push(data as unknown as MockEquipo);
        return data;
      }),
      updateItem: vi.fn(async (_col: string, id: string, patch: Record<string, unknown>) => {
        const eq = state.equipos.find((e) => e.id === id);
        if (!eq) throw new Error('Not found');
        Object.assign(eq, patch);
        return eq;
      }),
      deleteItem: vi.fn(async (_col: string, id: string) => {
        state.equipos = state.equipos.filter((e) => e.id !== id);
      }),
    },
  };
});

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(),
}));

describe('/api/equipos — Protección de estado en edición/baja y vista pública reducida', () => {
  const getServerSessionMock = vi.mocked(nextAuth.getServerSession);

  beforeEach(() => {
    vi.clearAllMocks();
    getServerSessionMock.mockResolvedValue({
      user: { id: 'kc-admin-1', name: 'Admin PLAi', email: 'admin@plai.mx', role: 'admin' },
    });

    state.equipos = [
      {
        id: 'eq-1',
        categoria_id: 'realidad-virtual',
        nombre: 'Meta Quest 3 #1',
        marca: 'Meta',
        modelo: 'Quest 3',
        numero_serie: 'SN-CONFIDENCIAL-999',
        codigo_plai: 'PLAI-01',
        estado: 'En uso',
        ubicacion: 'Laboratorio VR',
        especificaciones: ['512 GB'],
        accesorios: ['2 Controles'],
        responsable: 'Coordinación Interna',
        observaciones: 'Nota interna de inventario',
      },
    ];
    state.bitacora_uso = [{ id: 'bit-1', equipo_id: 'eq-1', estado_prestamo: 'Activo' }];
    state.reservaciones = [];
    state.incidencias = [];
  });

  it('impide con 409 sobrescribir un equipo "En uso" a "Disponible" desde el formulario de inventario', async () => {
    const res = await POST(
      new NextRequest('http://localhost:3000/api/equipos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'eq-1',
          name: 'Meta Quest 3 #1 Renombrado',
          category: 'Realidad Virtual',
          brand: 'Meta',
          model: 'Quest 3',
          inventoryNumber: 'PLAI-01',
          status: 'Disponible',
          location: 'Laboratorio VR',
        }),
      })
    );
    expect(res.status).toBe(409);
    const conflictJson = await res.json();
    expect(conflictJson.message).toMatch(/recarga la página/i);
    expect(state.equipos[0].estado).toBe('En uso');

    // Editar metadatos conservando status: 'En uso' sí debe permitirse
    const renameOk = await POST(
      new NextRequest('http://localhost:3000/api/equipos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'eq-1',
          name: 'Meta Quest 3 #1 Renombrado',
          category: 'Realidad Virtual',
          brand: 'Meta',
          model: 'Quest 3',
          inventoryNumber: 'PLAI-01',
          status: 'En uso',
          location: 'Laboratorio VR',
        }),
      })
    );
    expect(renameOk.status).toBe(201);
    expect(state.equipos[0].nombre).toBe('Meta Quest 3 #1 Renombrado');
    expect(state.equipos[0].estado).toBe('En uso');
  });

  it('rechaza con 409 borrar un equipo prestado o con reservación aprobada', async () => {
    const delLoaned = await DELETE(
      new NextRequest('http://localhost:3000/api/equipos?id=eq-1', { method: 'DELETE' })
    );
    expect(delLoaned.status).toBe(409);
    expect(state.equipos).toHaveLength(1);

    // También bloquea si está Reservado
    state.equipos[0].estado = 'Reservado';
    state.bitacora_uso = [];
    state.reservaciones = [{ id: 'res-1', equipo_id: 'eq-1', estado: 'Aprobada' }];
    const delReserved = await DELETE(
      new NextRequest('http://localhost:3000/api/equipos?id=eq-1', { method: 'DELETE' })
    );
    expect(delReserved.status).toBe(409);
    expect(state.equipos).toHaveLength(1);
  });

  it('oculta serialNumber, observations y responsible en GET /api/equipos para visitantes sin sesión', async () => {
    getServerSessionMock.mockResolvedValueOnce(null);
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data[0].serialNumber).toBeUndefined();
    expect(json.data[0].observations).toBeUndefined();
    expect(json.data[0].responsible).toBeUndefined();
  });

  it('persiste el cambio de estado en una sola llamada a upsertItem sin mutar el estado si upsertItem falla', async () => {
    state.equipos[0].estado = 'Disponible';
    state.bitacora_uso = [];

    const toMaintenance = await POST(
      new NextRequest('http://localhost:3000/api/equipos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'eq-1',
          name: 'Meta Quest 3 #1',
          category: 'Realidad Virtual',
          brand: 'Meta',
          model: 'Quest 3',
          inventoryNumber: 'PLAI-01',
          status: 'En mantenimiento',
          location: 'Taller Técnico',
        }),
      })
    );
    expect(toMaintenance.status).toBe(201);
    expect(directus.updateItem).not.toHaveBeenCalled();
    expect(directus.upsertItem).toHaveBeenCalledTimes(1);
    expect(state.equipos[0].estado).toBe('En mantenimiento');

    // Si upsertItem falla, el estado previo ("En mantenimiento") no queda mutado prematuramente
    vi.mocked(directus.upsertItem).mockRejectedValueOnce(new Error('Simulated Directus write error'));

    const failedSave = await POST(
      new NextRequest('http://localhost:3000/api/equipos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'eq-1',
          name: 'Meta Quest 3 #1',
          category: 'Realidad Virtual',
          brand: 'Meta',
          model: 'Quest 3',
          inventoryNumber: 'PLAI-01',
          status: 'Disponible',
          location: 'Laboratorio VR',
        }),
      })
    );
    expect(failedSave.status).toBe(500);
    expect(state.equipos[0].estado).toBe('En mantenimiento');
  });

  it('devuelve 409 con mensaje claro al intentar registrar un código PLAi duplicado y GET /api/equipos nunca escribe en Directus', async () => {
    // 1. Código PLAi duplicado al crear nuevo equipo -> 409
    const duplicateRes = await POST(
      new NextRequest('http://localhost:3000/api/equipos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Otro Meta Quest 3',
          category: 'Realidad Virtual',
          brand: 'Meta',
          model: 'Quest 3',
          inventoryNumber: 'PLAI-01',
          status: 'Disponible',
          location: 'Laboratorio VR',
        }),
      })
    );
    expect(duplicateRes.status).toBe(409);
    const dupJson = await duplicateRes.json();
    expect(dupJson.message).toMatch(/código PLAi/i);

    // 2. GET público /api/equipos nunca dispara escrituras ni consultas a reservaciones
    state.equipos[0].estado = 'Reservado';
    vi.clearAllMocks();
    getServerSessionMock.mockResolvedValueOnce(null);
    const getRes = await GET();
    expect(getRes.status).toBe(200);
    expect(directus.updateItem).not.toHaveBeenCalled();
    expect(directus.upsertItem).not.toHaveBeenCalled();

    // 3. getEquipoByCodigoPLAi encuentra coincidencia exacta por _eq aunque existan >5 códigos con el mismo prefijo
    state.equipos = [
      ...Array.from({ length: 10 }, (_, idx) => ({
        id: `vr-1${idx}`,
        categoria_id: 'realidad-virtual',
        nombre: `Meta Quest #1${idx}`,
        marca: 'Meta',
        modelo: 'Quest 3',
        numero_serie: `SN-1${idx}`,
        codigo_plai: `5151000013-1${idx}`,
        estado: 'Disponible',
        ubicacion: 'Lab VR',
        especificaciones: [],
        accesorios: [],
        responsable: 'PLAi',
        observaciones: '',
      })),
      {
        id: 'vr-1',
        categoria_id: 'realidad-virtual',
        nombre: 'Meta Quest #1 Exacto',
        marca: 'Meta',
        modelo: 'Quest 3',
        numero_serie: 'SN-1',
        codigo_plai: '5151000013-1',
        estado: 'Disponible',
        ubicacion: 'Lab VR',
        especificaciones: [],
        accesorios: [],
        responsable: 'PLAi',
        observaciones: '',
      },
    ];
    const found = await getEquipoByCodigoPLAi('5151000013-1');
    expect(found?.id).toBe('vr-1');
    expect(found?.inventoryNumber).toBe('5151000013-1');
  });

  it('proyecta como Disponible en solo lectura un equipo Reservado cuya aprobación ya venció y permite editarlo en inventario', async () => {
    state.equipos[0].estado = 'Reservado';
    state.bitacora_uso = [];
    state.reservaciones = [
      {
        id: 'res-expirada',
        equipo_id: 'eq-1',
        estado: 'Aprobada',
        fecha_uso: '2020-01-10',
        hora_fin: '12:00',
      },
    ];

    vi.clearAllMocks();
    const getRes = await GET();
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();
    expect(getJson.data[0].status).toBe('Disponible');
    expect(directus.updateItem).not.toHaveBeenCalled();
    expect(directus.upsertItem).not.toHaveBeenCalled();

    // Además permite editar manualmente su estado a En mantenimiento aunque nadie haya abierto Reservaciones
    const editStale = await POST(
      new NextRequest('http://localhost:3000/api/equipos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'eq-1',
          name: 'Meta Quest 3 #1',
          category: 'Realidad Virtual',
          brand: 'Meta',
          model: 'Quest 3',
          inventoryNumber: 'PLAI-01',
          status: 'En mantenimiento',
          location: 'Laboratorio VR',
        }),
      })
    );
    expect(editStale.status).toBe(201);
    expect(state.equipos[0].estado).toBe('En mantenimiento');
  });

  it('respeta la tolerancia de 15 minutos en catálogo y bloqueo de edición mientras la reservación sigue entregable', async () => {
    const fiveMinAgo = new Date(Date.now() - 5 * 60_000);
    const endHm = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'America/Mexico_City',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(fiveMinAgo);
    const todayForFiveMinAgo = getMexicoTodayYmd(fiveMinAgo);

    state.equipos[0].estado = 'Reservado';
    state.bitacora_uso = [];
    state.reservaciones = [
      {
        id: 'res-en-tolerancia',
        equipo_id: 'eq-1',
        estado: 'Aprobada',
        fecha_uso: todayForFiveMinAgo,
        hora_fin: endHm,
      },
    ];

    const getRes = await GET();
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();
    // Dentro de los 15 min de tolerancia sigue Reservado (no Disponible)
    expect(getJson.data[0].status).toBe('Reservado');

    // Tampoco permite cambiar manualmente su estado desde inventario durante la tolerancia
    const editDuringGrace = await POST(
      new NextRequest('http://localhost:3000/api/equipos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'eq-1',
          name: 'Meta Quest 3 #1',
          category: 'Realidad Virtual',
          brand: 'Meta',
          model: 'Quest 3',
          inventoryNumber: 'PLAI-01',
          status: 'En mantenimiento',
          location: 'Laboratorio VR',
        }),
      })
    );
    expect(editDuringGrace.status).toBe(409);
  });
});
