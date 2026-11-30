import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST, PUT } from './route';
import * as nextAuth from 'next-auth';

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

interface MockIncidencia {
  id: string;
  folio: string;
  equipo_id: string;
  codigo_plai: string;
  equipo_nombre: string;
  estado: string;
  fecha_resolucion?: string | null;
  acciones_realizadas?: string | null;
}

const state = {
  equipos: [] as MockEquipo[],
  incidencias: [] as MockIncidencia[],
  bitacora_uso: [] as { id: string; equipo_id: string; estado_prestamo: string }[],
  reservaciones: [] as {
    id: string;
    equipo_id: string;
    estado: string;
    fecha_uso?: string;
    hora_fin?: string;
  }[],
};

vi.mock('../../../lib/directus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/directus')>();
  return {
    ...actual,
    directus: {
      getItemById: vi.fn(async (collection: string, id: string) => {
        if (collection === 'equipos') return state.equipos.find((e) => e.id === id) ?? null;
        if (collection === 'incidencias') return state.incidencias.find((i) => i.id === id) ?? null;
        return null;
      }),
      getItems: vi.fn(async (collection: string, params?: Record<string, string | number>) => {
        if (collection === 'equipos') {
          const code = String(params?.['filter[codigo_plai][_icontains]'] || '').toLowerCase();
          return code
            ? state.equipos.filter((e) => e.codigo_plai.toLowerCase().includes(code))
            : [...state.equipos];
        }
        if (collection === 'incidencias') {
          return state.incidencias.filter(
            (i) => !params?.['filter[equipo_id][_eq]'] || i.equipo_id === params['filter[equipo_id][_eq]']
          );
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
        return [];
      }),
      createItem: vi.fn(async (collection: string, data: Record<string, unknown>) => {
        if (collection === 'incidencias') {
          state.incidencias.push({
            id: String(data.id),
            folio: String(data.folio),
            equipo_id: String(data.equipo_id),
            codigo_plai: String(data.codigo_plai),
            equipo_nombre: String(data.equipo_nombre),
            estado: String(data.estado || 'Reportada'),
          });
        }
        return data;
      }),
      updateItem: vi.fn(async (collection: string, id: string, patch: Record<string, unknown>) => {
        if (collection === 'equipos') {
          const eq = state.equipos.find((e) => e.id === id);
          if (!eq) throw new Error('Not found');
          Object.assign(eq, patch);
          return { ...eq };
        }
        if (collection === 'incidencias') {
          const inc = state.incidencias.find((i) => i.id === id);
          if (!inc) throw new Error('Not found');
          Object.assign(inc, patch);
          return { ...inc };
        }
        return patch;
      }),
    },
  };
});

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(),
}));

describe('/api/mantenimiento — Máquina de estados de incidencias y equipos', () => {
  const getServerSessionMock = vi.mocked(nextAuth.getServerSession);

  beforeEach(() => {
    vi.clearAllMocks();
    getServerSessionMock.mockResolvedValue({
      user: { id: 'kc-tech-1', name: 'Técnico PLAi', email: 'tecnico@plai.mx', role: 'admin' },
    });

    state.equipos = [
      {
        id: 'eq-1',
        categoria_id: 'realidad-virtual',
        nombre: 'Meta Quest 3 #1',
        marca: 'Meta',
        modelo: 'Quest 3',
        codigo_plai: 'PLAI-01',
        estado: 'Disponible',
        ubicacion: 'Laboratorio VR',
        especificaciones: ['512 GB'],
        accesorios: ['2 Controles'],
      },
    ];
    state.incidencias = [];
    state.bitacora_uso = [];
    state.reservaciones = [];
  });

  it('responde 404 en PUT cuando la incidencia no existe', async () => {
    const res = await PUT(
      new NextRequest('http://localhost:3000/api/mantenimiento', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'inc-fantasma', estado: 'Resuelta' }),
      })
    );
    expect(res.status).toBe(404);
  });

  it('no corrompe un equipo prestado ("En uso") al reportar y resolver una incidencia mientras el préstamo sigue activo', async () => {
    state.equipos[0].estado = 'En uso';
    state.bitacora_uso.push({ id: 'bit-1', equipo_id: 'eq-1', estado_prestamo: 'Activo' });

    const createRes = await POST(
      new NextRequest('http://localhost:3000/api/mantenimiento', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          codigoPlai: 'PLAI-01',
          tipoFalla: 'Software',
          descripcion: 'App cerrada inesperadamente durante sesión.',
        }),
      })
    );
    expect(createRes.status).toBe(201);
    expect(state.equipos[0].estado).toBe('En uso');

    const createdId = state.incidencias[0].id;
    const resolveRes = await PUT(
      new NextRequest('http://localhost:3000/api/mantenimiento', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: createdId, estado: 'Resuelta' }),
      })
    );
    expect(resolveRes.status).toBe(200);
    // El préstamo sigue activo: el equipo NO debe marcarse como Disponible
    expect(state.equipos[0].estado).toBe('En uso');
  });

  it('con dos incidencias abiertas, solo libera el equipo a "Disponible" cuando se resuelve la última', async () => {
    // 1a incidencia -> Disponible -> En mantenimiento
    await POST(
      new NextRequest('http://localhost:3000/api/mantenimiento', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          codigoPlai: 'PLAI-01',
          tipoFalla: 'Hardware',
          descripcion: 'Batería descargada rápido.',
        }),
      })
    );
    // 2a incidencia sobre el mismo equipo
    await POST(
      new NextRequest('http://localhost:3000/api/mantenimiento', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          codigoPlai: 'PLAI-01',
          tipoFalla: 'Limpieza y Óptica',
          descripcion: 'Limpieza de lentes.',
        }),
      })
    );
    expect(state.equipos[0].estado).toBe('En mantenimiento');
    expect(state.incidencias).toHaveLength(2);

    // Resolver solo la primera: todavía queda la segunda abierta -> sigue En mantenimiento
    await PUT(
      new NextRequest('http://localhost:3000/api/mantenimiento', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: state.incidencias[0].id, estado: 'Resuelta' }),
      })
    );
    expect(state.equipos[0].estado).toBe('En mantenimiento');

    // Resolver la segunda: ya no quedan incidencias abiertas -> pasa a Disponible
    await PUT(
      new NextRequest('http://localhost:3000/api/mantenimiento', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: state.incidencias[1].id, estado: 'Resuelta' }),
      })
    );
    expect(state.equipos[0].estado).toBe('Disponible');
  });

  it('rechaza con 409 reabrir una incidencia resuelta cuando el equipo ya está Reservado o En uso', async () => {
    state.equipos[0].estado = 'Reservado';
    state.reservaciones.push({ id: 'res-1', equipo_id: 'eq-1', estado: 'Aprobada' });
    state.incidencias.push({
      id: 'inc-resuelta',
      folio: 'INC-001',
      equipo_id: 'eq-1',
      codigo_plai: 'PLAI-01',
      equipo_nombre: 'Meta Quest 3 #1',
      estado: 'Resuelta',
    });

    const reopenRes = await PUT(
      new NextRequest('http://localhost:3000/api/mantenimiento', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'inc-resuelta', estado: 'En diagnóstico' }),
      })
    );
    expect(reopenRes.status).toBe(409);
    expect(state.equipos[0].estado).toBe('Reservado');
    expect(state.incidencias[0].estado).toBe('Resuelta');
  });

  it('al resolver la última incidencia de un equipo "En mantenimiento" con una reservación futura aprobada, lo pasa a "Reservado" en vez de dejarlo atorado', async () => {
    state.equipos[0].estado = 'En mantenimiento';
    state.reservaciones.push({
      id: 'res-futura',
      equipo_id: 'eq-1',
      estado: 'Aprobada',
      fecha_uso: '2099-05-10',
      hora_fin: '14:00',
    });
    state.incidencias.push({
      id: 'inc-open',
      folio: 'INC-002',
      equipo_id: 'eq-1',
      codigo_plai: 'PLAI-01',
      equipo_nombre: 'Meta Quest 3 #1',
      estado: 'En reparación',
    });

    const resolveRes = await PUT(
      new NextRequest('http://localhost:3000/api/mantenimiento', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'inc-open', estado: 'Resuelta' }),
      })
    );
    expect(resolveRes.status).toBe(200);
    expect(state.equipos[0].estado).toBe('Reservado');
  });

  it('permite pasar un equipo "Reservado" con reservación ya vencida a "En mantenimiento" al registrar una incidencia', async () => {
    state.equipos[0].estado = 'Reservado';
    state.reservaciones.push({
      id: 'res-expirada',
      equipo_id: 'eq-1',
      estado: 'Aprobada',
      fecha_uso: '2020-01-10',
      hora_fin: '12:00',
    });

    const createRes = await POST(
      new NextRequest('http://localhost:3000/api/mantenimiento', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          codigoPlai: 'PLAI-01',
          tipoFalla: 'Hardware',
          descripcion: 'Conector USB dañado tras revisión.',
        }),
      })
    );
    expect(createRes.status).toBe(201);
    expect(state.equipos[0].estado).toBe('En mantenimiento');
  });
});
