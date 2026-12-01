import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from './route';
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

const createdRows: Record<string, unknown>[] = [];
const mockEspacios: Record<string, Record<string, unknown>> = {
  auditorio: {
    id: 'auditorio',
    nombre: 'Auditorio Principal',
    tipo: 'Auditorio',
    capacidad: 150,
    estado: 'Disponible',
  },
  'taller-maker': {
    id: 'taller-maker',
    nombre: 'Taller de Fabricación Digital (FabLab)',
    tipo: 'Taller Maker',
    capacidad: 25,
    estado: 'Mantenimiento',
  },
};

vi.mock('../../../lib/directus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/directus')>();
  return {
    ...actual,
    directus: {
      getItemById: vi.fn(async (collection: string, id: string) => {
        if (collection === 'configuracion') {
          return { id: 'general', valor: { maxReservationHours: 2, maxAdvanceDays: 14 } };
        }
        if (collection === 'espacios') {
          return mockEspacios[id] ?? null;
        }
        return null;
      }),
      getItems: vi.fn(async (collection: string) => {
        if (collection === 'reservaciones') return [...createdRows];
        return [];
      }),
      createItem: vi.fn(async (_col: string, data: Record<string, unknown>) => {
        createdRows.push(data);
        return data;
      }),
    },
  };
});

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(),
}));

describe('POST /api/solicitudes-espacios — Validación de horario y tipo explícito', () => {
  const getServerSessionMock = vi.mocked(nextAuth.getServerSession);

  beforeEach(() => {
    vi.clearAllMocks();
    createdRows.length = 0;
    rateLimiter.reset();
    getServerSessionMock.mockResolvedValue({
      user: {
        id: 'kc-usr-esp-1',
        name: 'Mariana Gómez',
        email: 'mariana@plai.mx',
        role: 'usuario',
      },
    });
  });

  it('rechaza con 400 fines de semana y horas fuera del horario operativo (09:00 a 18:30, cierre 19:00)', async () => {
    const validDate = getFutureBusinessDay(2);
    const weekendDate = getNextWeekendDay();

    const weekendRes = await POST(
      new NextRequest('http://localhost:3000/api/solicitudes-espacios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          espacioId: 'auditorio',
          nombreSolicitante: 'Mariana Gómez',
          email: 'mariana@plai.mx',
          fecha: weekendDate,
          hora: '10:00',
          proposito: 'Presentación de resultados en fin de semana',
          acceptPrivacy: true,
        }),
      })
    );
    expect(weekendRes.status).toBe(400);

    for (const invalidHour of ['08:30', '18:45', '19:00', '20:00']) {
      const res = await POST(
        new NextRequest('http://localhost:3000/api/solicitudes-espacios', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            espacioId: 'auditorio',
            nombreSolicitante: 'Mariana Gómez',
            email: 'mariana@plai.mx',
            fecha: validDate,
            hora: invalidHour,
            proposito: 'Presentación de resultados de innovación',
            acceptPrivacy: true,
          }),
        })
      );
      expect(res.status).toBe(400);
    }
    expect(createdRows).toHaveLength(0);
  });

  it('calcula horaFin positiva acotada al cierre (19:00) y persiste tipo="espacio"', async () => {
    const validDate = getFutureBusinessDay(2);

    const res = await POST(
      new NextRequest('http://localhost:3000/api/solicitudes-espacios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          espacioId: 'auditorio',
          nombreSolicitante: 'Mariana Gómez',
          email: 'mariana@plai.mx',
          fecha: validDate,
          hora: '18:30',
          proposito: 'Cierre de hackathon universitario',
          acceptPrivacy: true,
        }),
      })
    );

    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.data.reserva.tipo).toBe('espacio');
    expect(json.data.reserva.horaInicio).toBe('18:30');
    expect(json.data.reserva.horaFin).toBe('19:00');
    expect(createdRows[0].tipo).toBe('espacio');
  });

  it('valida el espacio contra Directus (400 si no existe, 409 si está en mantenimiento) y bloquea traslape con cursos confirmados', async () => {
    const validDate = getFutureBusinessDay(3);

    const unknownSpace = await POST(
      new NextRequest('http://localhost:3000/api/solicitudes-espacios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          espacioId: 'espacio-inexistente',
          nombreSolicitante: 'Mariana Gómez',
          email: 'mariana@plai.mx',
          fecha: validDate,
          hora: '10:00',
          proposito: 'Reunión institucional de prueba',
          acceptPrivacy: true,
        }),
      })
    );
    expect(unknownSpace.status).toBe(400);

    const maintenanceSpace = await POST(
      new NextRequest('http://localhost:3000/api/solicitudes-espacios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          espacioId: 'taller-maker',
          nombreSolicitante: 'Mariana Gómez',
          email: 'mariana@plai.mx',
          fecha: validDate,
          hora: '10:00',
          proposito: 'Taller práctico de impresión 3D',
          acceptPrivacy: true,
        }),
      })
    );
    expect(maintenanceSpace.status).toBe(409);

    // Un curso aprobado en la misma fecha y horario debe bloquear la solicitud de espacio (409)
    createdRows.push({
      id: 'res-curso-1',
      folio: 'CUR-20261203-11111111',
      tipo: 'curso',
      fecha_uso: validDate,
      hora_inicio: '10:00',
      hora_fin: '13:00',
      estado: 'Aprobada',
    });

    const blockedByCourse = await POST(
      new NextRequest('http://localhost:3000/api/solicitudes-espacios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          espacioId: 'auditorio',
          nombreSolicitante: 'Mariana Gómez',
          email: 'mariana@plai.mx',
          fecha: validDate,
          hora: '11:00',
          proposito: 'Conferencia simultánea con visita de 100 personas',
          acceptPrivacy: true,
        }),
      })
    );
    expect(blockedByCourse.status).toBe(409);
  });
});
