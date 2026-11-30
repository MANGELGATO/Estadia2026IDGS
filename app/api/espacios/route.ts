import { NextResponse } from 'next/server';
import { getEspaciosFromDB } from '../../../lib/db';
import { DirectusError } from '../../../lib/directus';
import { logger } from '../../../lib/logger';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const espacios = await getEspaciosFromDB();
    return NextResponse.json({
      success: true,
      data: espacios,
      total: espacios.length,
    });
  } catch (error) {
    if (error instanceof DirectusError && error.status === 503) {
      return NextResponse.json(
        {
          success: false,
          message: 'El servicio de espacios no está disponible temporalmente.',
        },
        { status: 503 }
      );
    }
    logger.error('Error al obtener espacios desde Directus', { path: '/api/espacios' }, error);
    return NextResponse.json(
      { success: false, message: 'Error interno al consultar espacios' },
      { status: 500 }
    );
  }
}
