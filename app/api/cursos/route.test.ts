import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST } from './route';
import { rateLimiter } from '../../../lib/rateLimit';
import { addDaysToYmd, getMexicoTodayYmd, isMexicoWeekendYmd } from '../../../lib/dateMexico';
import * as nextAuth from 'next-auth';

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

const mockCursos = [
  {
    id: 'CUR-20261125-AAAAAAAA',
    titulo: 'Taller de Robótica Industrial',
    tipo: 'Visita Académica',
    fecha: '2026-12-01',
    hora: '10:00 - 13:00',
    lugar: 'Laboratorio PLAi',
    asistentes: 20,
    estado: 'Confirmado',
    icon: '🎓',
    instructor: 'Equipo Académico PLAi',
    descripcion: 'Recorrido de robótica.',
    solicitante_nombre: 'Persona Tercera',
    solicitante_email: 'tercero@institucion.mx',
    institucion: 'Universidad Externa',
  },
  {
    id: 'CUR-20261125-BBBBBBBB',
    titulo: 'Mi Solicitud Pendiente',
    tipo: 'Sesión Formativa',
    fecha: '2026-12-02',
    hora: '11:00 - 13:00',
    lugar: 'Laboratorio PLAi',
    asistentes: 10,
    estado: 'En revisión',
    icon: '🎓',
    instructor: 'Equipo Académico PLAi',
    descripcion: 'Mi propia solicitud.',
    solicitante_nombre: 'Usuario Actual',
    solicitante_email: 'usuario@plai.mx',
    institucion: 'Mi Facultad',
  },
];

let mockReservas: Array<Record<string, unknown>> = [];
let failNextReservaCreate = false;
const deletedCursoIds: string[] = [];

vi.mock('../../../lib/directus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/directus')>();
  return {
    ...actual,
    directus: {
      getItemById: vi.fn(async (collection: string, id?: string) => {
        if (collection === 'configuracion') {
          return { id: 'general', valor: { maxReservationHours: 2, maxAdvanceDays: 14 } };
        }
        if (collection === 'espacios') {
          if (id === 'lab-vr') {
            return {
              id: 'lab-vr',
              nombre: 'Laboratorio VR',
              tipo: 'Laboratorio VR',
              capacidad: 20,
              estado: 'Disponible',
            };
          }
          if (id === 'taller-maker') {
            return {
              id: 'taller-maker',
              nombre: 'Taller Maker',
              tipo: 'Taller Maker',
              capacidad: 25,
              estado: 'Mantenimiento',
            };
          }
          return null;
        }
        return null;
      }),
      getItems: vi.fn(async (collection: string) => {
        if (collection === 'cursos_agenda') return mockCursos;
        if (collection === 'reservaciones') return [...mockReservas];
        return [];
      }),
      createItem: vi.fn(async (col: string, data: Record<string, unknown>) => {
        if (col === 'reservaciones' && failNextReservaCreate) {
          failNextReservaCreate = false;
          throw new Error('Simulated reservation write failure');
        }
        return data;
      }),
      deleteItem: vi.fn(async (col: string, id: string) => {
        if (col === 'cursos_agenda') deletedCursoIds.push(id);
      }),
      updateItem: vi.fn(async (_col: string, _id: string, patch: Record<string, unknown>) => patch),
    },
  };
});

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(),
}));

describe('/api/cursos API Endpoint (privacidad PII y validación Zod)', () => {
  const getServerSessionMock = vi.mocked(nextAuth.getServerSession);

  beforeEach(() => {
    vi.clearAllMocks();
    mockReservas = [];
    failNextReservaCreate = false;
    deletedCursoIds.length = 0;
    rateLimiter.reset();
    getServerSessionMock.mockResolvedValue({
      user: {
        id: 'kc-usr-1',
        name: 'Usuario Actual',
        email: 'usuario@plai.mx',
        role: 'usuario',
      },
    });
  });

  it('oculta nombre, correo e institución de terceros en cursos Confirmados para usuarios normales', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.data).toHaveLength(2);
    const ajeno = json.data.find((c: { id: string }) => c.id === 'CUR-20261125-AAAAAAAA');
    expect(ajeno.solicitanteNombre).toBeUndefined();
    expect(ajeno.solicitanteEmail).toBeUndefined();
    expect(ajeno.institucion).toBeUndefined();

    const propio = json.data.find((c: { id: string }) => c.id === 'CUR-20261125-BBBBBBBB');
    expect(propio.solicitanteNombre).toBe('Usuario Actual');
    expect(propio.solicitanteEmail).toBe('usuario@plai.mx');
    expect(propio.institucion).toBe('Mi Facultad');
  });

  it('rechaza POST con fecha inválida mediante validación Zod (400)', async () => {
    const req = new NextRequest('http://localhost:3000/api/cursos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        solicitanteNombre: 'Usuario Actual',
        fecha: 'no-es-fecha',
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.errors?.fecha).toBeDefined();
  });

  it('crea curso válido con folio criptográfico único (201) y exige acceptPrivacy, día hábil y horario operativo', async () => {
    const futureDate = getFutureBusinessDay(3);
    const weekendDate = getNextWeekendDay();

    const weekendRes = await POST(
      new NextRequest('http://localhost:3000/api/cursos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          solicitanteNombre: 'Usuario Actual',
          fecha: weekendDate,
          titulo: 'Taller en fin de semana',
          asistentes: 12,
          acceptPrivacy: true,
        }),
      })
    );
    expect(weekendRes.status).toBe(400);

    const outOfHoursRes = await POST(
      new NextRequest('http://localhost:3000/api/cursos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          solicitanteNombre: 'Usuario Actual',
          fecha: futureDate,
          hora: '18:00 - 21:00',
          titulo: 'Taller nocturno',
          asistentes: 12,
          acceptPrivacy: true,
        }),
      })
    );
    expect(outOfHoursRes.status).toBe(400);

    const noPrivacyRes = await POST(
      new NextRequest('http://localhost:3000/api/cursos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          solicitanteNombre: 'Usuario Actual',
          fecha: futureDate,
          titulo: 'Taller de VR',
          asistentes: 12,
          acceptPrivacy: false,
        }),
      })
    );
    expect(noPrivacyRes.status).toBe(400);

    const req = new NextRequest('http://localhost:3000/api/cursos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        solicitanteNombre: 'Usuario Actual',
        fecha: futureDate,
        titulo: 'Taller de VR',
        asistentes: 12,
        acceptPrivacy: true,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.data.id).toMatch(/^CUR-\d{8}-[0-9A-F]{8}$/);

    // Exceder maxAdvanceDays (14 días) -> 400
    const tooFarDate = addDaysToYmd(getMexicoTodayYmd(), 30);
    const tooFarRes = await POST(
      new NextRequest('http://localhost:3000/api/cursos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          solicitanteNombre: 'Usuario Actual',
          fecha: tooFarDate,
          titulo: 'Taller de VR lejano',
          asistentes: 12,
          acceptPrivacy: true,
        }),
      })
    );
    expect(tooFarRes.status).toBe(400);
  });

  it('rechaza con 409 un curso que se traslapa con un espacio aprobado y compensa (borra) el curso si falla crear su reservación', async () => {
    const futureDate = getFutureBusinessDay(3);
    mockReservas = [
      {
        id: 'esp-confirmado-1',
        folio: 'ESP-CONF-1',
        tipo: 'espacio',
        codigo_plai_asignado: 'ESPACIO-AUDITORIO',
        fecha_uso: futureDate,
        hora_inicio: '10:00',
        hora_fin: '12:00',
        estado: 'Aprobada',
      },
    ];

    const conflictRes = await POST(
      new NextRequest('http://localhost:3000/api/cursos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          solicitanteNombre: 'Usuario Actual',
          fecha: futureDate,
          hora: '10:00 - 13:00',
          titulo: 'Visita masiva en conflicto',
          asistentes: 80,
          acceptPrivacy: true,
        }),
      })
    );
    expect(conflictRes.status).toBe(409);

    // Si falla crear la reservación vinculada, compensa eliminando el curso huérfano y devuelve 500
    mockReservas = [];
    failNextReservaCreate = true;
    const orphanPreventedRes = await POST(
      new NextRequest('http://localhost:3000/api/cursos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          solicitanteNombre: 'Usuario Actual',
          fecha: futureDate,
          hora: '14:00 - 16:00',
          titulo: 'Curso con fallo de reservación',
          asistentes: 20,
          acceptPrivacy: true,
        }),
      })
    );
    expect(orphanPreventedRes.status).toBe(500);
    expect(deletedCursoIds).toHaveLength(1);
    expect(deletedCursoIds[0]).toMatch(/^CUR-/);
  });

  it('valida espacioId en /api/cursos: inexistente (400), en Mantenimiento (409), exceso de capacidad (400) y válido (201)', async () => {
    const futureDate = getFutureBusinessDay(3);

    const nonexistentSpaceRes = await POST(
      new NextRequest('http://localhost:3000/api/cursos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          solicitanteNombre: 'Usuario Actual',
          fecha: futureDate,
          titulo: 'Taller en sala fantasma',
          espacioId: 'sala-inexistente',
          asistentes: 10,
          acceptPrivacy: true,
        }),
      })
    );
    expect(nonexistentSpaceRes.status).toBe(400);

    const maintenanceSpaceRes = await POST(
      new NextRequest('http://localhost:3000/api/cursos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          solicitanteNombre: 'Usuario Actual',
          fecha: futureDate,
          titulo: 'Taller en espacio en mantenimiento',
          espacioId: 'taller-maker',
          asistentes: 10,
          acceptPrivacy: true,
        }),
      })
    );
    expect(maintenanceSpaceRes.status).toBe(409);

    const overCapacityRes = await POST(
      new NextRequest('http://localhost:3000/api/cursos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          solicitanteNombre: 'Usuario Actual',
          fecha: futureDate,
          titulo: 'Visita masiva en sala pequeña',
          espacioId: 'lab-vr',
          asistentes: 100,
          acceptPrivacy: true,
        }),
      })
    );
    expect(overCapacityRes.status).toBe(400);

    const validSpaceRes = await POST(
      new NextRequest('http://localhost:3000/api/cursos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          solicitanteNombre: 'Usuario Actual',
          fecha: futureDate,
          titulo: 'Taller VR dentro de cupo',
          espacioId: 'lab-vr',
          asistentes: 15,
          acceptPrivacy: true,
        }),
      })
    );
    expect(validSpaceRes.status).toBe(201);

    // Una sola hora ("18:00") debe acotarse al cierre operativo 19:00 (18:00-19:00) y aceptarse con 201
    const singleHourAt18 = await POST(
      new NextRequest('http://localhost:3000/api/cursos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          solicitanteNombre: 'Usuario Actual',
          fecha: futureDate,
          hora: '18:00',
          titulo: 'Sesión vespertina acotada al cierre',
          asistentes: 12,
          acceptPrivacy: true,
        }),
      })
    );
    expect(singleHourAt18.status).toBe(201);

    // Duración menor a 30 minutos (10:00 - 10:05) -> 400
    const tooShortCourse = await POST(
      new NextRequest('http://localhost:3000/api/cursos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          solicitanteNombre: 'Usuario Actual',
          fecha: futureDate,
          hora: '10:00 - 10:05',
          titulo: 'Curso demasiado corto',
          asistentes: 10,
          acceptPrivacy: true,
        }),
      })
    );
    expect(tooShortCourse.status).toBe(400);

    // Duración mayor a 4 horas (09:00 - 15:00) -> 400
    const tooLongCourse = await POST(
      new NextRequest('http://localhost:3000/api/cursos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          solicitanteNombre: 'Usuario Actual',
          fecha: futureDate,
          hora: '09:00 - 15:00',
          titulo: 'Curso demasiado largo',
          asistentes: 10,
          acceptPrivacy: true,
        }),
      })
    );
    expect(tooLongCourse.status).toBe(400);
  });
});
