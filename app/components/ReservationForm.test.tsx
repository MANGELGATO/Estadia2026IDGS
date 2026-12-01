import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ReservationForm from './ReservationForm';
import { mockDevices } from '../../lib/mockData';
import { invalidatePublicSystemConfigCache } from '../../lib/publicConfigClient';

let mockSessionStatus: 'authenticated' | 'unauthenticated' | 'loading' = 'authenticated';
const mockSession = {
  user: {
    name: 'Investigador / Alumno PLAi',
    email: 'user@plai.edu.mx',
    role: 'user',
  },
};

vi.mock('next-auth/react', () => ({
  useSession: () => ({
    data: mockSessionStatus === 'authenticated' ? mockSession : null,
    status: mockSessionStatus,
  }),
  signIn: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => '/equipos',
}));

describe('ReservationForm', () => {
  const device = mockDevices[0];

  beforeEach(() => {
    mockSessionStatus = 'authenticated';
    invalidatePublicSystemConfigCache();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('deshabilita la hora de fin hasta elegir la de inicio', () => {
    render(<ReservationForm device={device} onClose={() => {}} />);
    expect(document.getElementById('res-end')).toBeDisabled();
    fireEvent.change(document.getElementById('res-start')!, { target: { value: '10:00' } });
    expect(document.getElementById('res-end')).toBeEnabled();
  });

  it('rechaza un préstamo mayor a 2 horas, muestra alerta accesible y limpia la hora de fin', () => {
    render(<ReservationForm device={device} onClose={() => {}} />);
    fireEvent.change(document.getElementById('res-start')!, { target: { value: '10:00' } });
    fireEvent.change(document.getElementById('res-end')!, { target: { value: '13:00' } });
    
    const alertBanner = screen.getByRole('alert');
    expect(alertBanner).toBeInTheDocument();
    expect(alertBanner).toHaveTextContent(/2 horas/i);
    expect(document.getElementById('res-end')).toHaveValue('');
  });

  it('acepta un rango válido sin mostrar alerta', () => {
    render(<ReservationForm device={device} onClose={() => {}} />);
    fireEvent.change(document.getElementById('res-start')!, { target: { value: '10:00' } });
    fireEvent.change(document.getElementById('res-end')!, { target: { value: '11:30' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(document.getElementById('res-end')).toHaveValue('11:30');
  });

  it('muestra el nombre del equipo y llama onClose al cancelar', () => {
    const onClose = vi.fn();
    render(<ReservationForm device={device} onClose={onClose} />);
    expect(screen.getByRole('heading', { name: device.name })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('solicita inicio de sesión institucional si el usuario no está autenticado', () => {
    mockSessionStatus = 'unauthenticated';
    const onClose = vi.fn();
    render(<ReservationForm device={device} onClose={onClose} />);
    expect(screen.getByText(/Acceso Institucional Requerido/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Iniciar Sesión/i })).toBeInTheDocument();
  });

  it('no incluye inputs de subida de INE y muestra el aviso LFPDPPP de presentación física', () => {
    const { container } = render(<ReservationForm device={device} onClose={() => {}} />);
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(0);
    expect(screen.getByText(/LFPDPPP/i)).toBeInTheDocument();
    expect(screen.getByText(/Identificación oficial vigente/i)).toBeInTheDocument();
  });

  it('muestra error y nunca inventa un folio falso si el servidor responde sin folio', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/configuracion')) {
        return new Response(
          JSON.stringify({ success: true, data: { maxReservationHours: 2, maxAdvanceDays: 14 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ success: true, data: {} }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    });

    render(<ReservationForm device={device} onClose={() => {}} />);
    fireEvent.change(document.getElementById('res-date')!, { target: { value: '2026-12-07' } });
    fireEvent.change(document.getElementById('res-start')!, { target: { value: '10:00' } });
    fireEvent.change(document.getElementById('res-end')!, { target: { value: '11:30' } });
    fireEvent.change(document.getElementById('res-activity')!, { target: { value: 'Práctica VR' } });
    fireEvent.click(document.getElementById('res-privacy')!);
    fireEvent.submit(document.getElementById('res-submit')!.closest('form')!);

    const alertBanner = await screen.findByRole('alert');
    expect(alertBanner).toHaveTextContent(/folio oficial/i);
    expect(screen.queryByText(/Folio Oficial:/i)).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalled();
  });

  it('rechaza fechas en fin de semana y horarios fuera de 09:00 a 19:00 hrs', () => {
    render(<ReservationForm device={device} onClose={() => {}} />);
    // 2026-12-05 es sábado
    fireEvent.change(document.getElementById('res-date')!, { target: { value: '2026-12-05' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/lunes a viernes/i);

    // 2026-12-07 es lunes; probar horario fuera de 09:00-19:00
    fireEvent.change(document.getElementById('res-date')!, { target: { value: '2026-12-07' } });
    fireEvent.change(document.getElementById('res-start')!, { target: { value: '08:00' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/09:00 a 19:00/i);
  });
});
