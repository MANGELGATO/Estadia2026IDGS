import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from './route';
import * as nextAuth from 'next-auth';

interface MockUsuario {
  id: string;
  nombre: string;
  email: string;
  rol: 'Administrador' | 'Colaborador' | 'Usuario Final';
  estado: 'Activo' | 'Inactivo';
  dependencia?: string;
}

const state = {
  usuarios: [] as MockUsuario[],
};

vi.mock('../../../lib/directus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/directus')>();
  return {
    ...actual,
    directus: {
      getItems: vi.fn(async (collection: string) => {
        if (collection === 'usuarios') return [...state.usuarios];
        return [];
      }),
      upsertItem: vi.fn(async (_col: string, id: string, data: Record<string, unknown>) => {
        const existing = state.usuarios.find((u) => u.id === id);
        if (existing) {
          Object.assign(existing, data);
          return existing;
        }
        state.usuarios.push(data as unknown as MockUsuario);
        return data;
      }),
    },
  };
});

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(),
}));

describe('POST /api/usuarios — Validación de correo duplicado', () => {
  const getServerSessionMock = vi.mocked(nextAuth.getServerSession);

  beforeEach(() => {
    vi.clearAllMocks();
    getServerSessionMock.mockResolvedValue({
      user: { id: 'kc-admin-1', name: 'Admin PLAi', email: 'admin@plai.mx', role: 'admin' },
    });
    state.usuarios = [
      {
        id: 'usr-1',
        nombre: 'Ana García',
        email: 'ana@plai.mx',
        rol: 'Usuario Final',
        estado: 'Activo',
        dependencia: 'PLAi',
      },
      {
        id: 'usr-2',
        nombre: 'Luis Pérez',
        email: 'luis@plai.mx',
        rol: 'Usuario Final',
        estado: 'Activo',
        dependencia: 'PLAi',
      },
    ];
  });

  it('devuelve 409 con mensaje claro al crear un usuario con correo ya registrado', async () => {
    const res = await POST(
      new NextRequest('http://localhost:3000/api/usuarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Otra Ana',
          email: 'ANA@plai.mx',
          status: 'Activo',
          dependencia: 'UTJ',
        }),
      })
    );

    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.message).toMatch(/ya existe|correo/i);
  });

  it('devuelve 409 al editar un usuario intentando asignar el correo de otra cuenta', async () => {
    const res = await POST(
      new NextRequest('http://localhost:3000/api/usuarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'usr-2',
          name: 'Luis Pérez',
          email: 'ana@plai.mx',
          status: 'Activo',
          dependencia: 'PLAi',
        }),
      })
    );

    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.message).toMatch(/ya pertenece|correo/i);
  });

  it('permite editar un usuario conservando su propio correo', async () => {
    const res = await POST(
      new NextRequest('http://localhost:3000/api/usuarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'usr-2',
          name: 'Luis Pérez Actualizado',
          email: 'luis@plai.mx',
          status: 'Activo',
          dependencia: 'CUCEI',
        }),
      })
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.data.name).toBe('Luis Pérez Actualizado');
  });
});
