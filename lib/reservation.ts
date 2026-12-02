import { isMexicoWeekendYmd } from './dateMexico';

export const MAX_LOAN_MINUTES = 120;
export const ABSOLUTE_MAX_LOAN_MINUTES = 8 * 60; // Tope técnico máximo configurable (8 horas)

export const COURSE_MIN_DURATION_MINUTES = 30;
export const COURSE_MAX_DURATION_MINUTES = 4 * 60; // 4 horas máximo por curso/visita

export const LAB_OPENING_TIME = '09:00';
export const LAB_CLOSING_TIME = '19:00';
export const LAB_OPENING_MINUTES = 9 * 60; // 09:00
export const LAB_CLOSING_MINUTES = 19 * 60; // 19:00

export type TimeRangeResult =
  | { valid: true }
  | { valid: false; reason: 'too-long' | 'non-positive' };

export type CourseDurationValidation =
  | { valid: true }
  | { valid: false; reason: 'non-positive' | 'too-short' | 'too-long'; message: string };

export type LabScheduleValidation =
  | { valid: true }
  | { valid: false; reason: 'weekend' | 'outside-hours' | 'non-positive'; message: string };

/** Convierte "HH:MM" a minutos desde medianoche. */
export function toMinutes(time: string): number {
  const [h, m] = time.slice(0, 5).split(':').map(Number);
  return h * 60 + m;
}

/**
 * Valida el rango de un préstamo: fin > inicio y duración <= `maxMinutes`
 * (por defecto `MAX_LOAN_MINUTES = 120`, o el valor configurado en `maxReservationHours * 60`).
 */
export function validateTimeRange(
  start: string,
  end: string,
  maxMinutes: number = MAX_LOAN_MINUTES
): TimeRangeResult {
  const diff = toMinutes(end) - toMinutes(start);
  if (diff > maxMinutes) return { valid: false, reason: 'too-long' };
  if (diff <= 0) return { valid: false, reason: 'non-positive' };
  return { valid: true };
}

/**
 * Regla de negocio de duración para cursos y visitas institucionales:
 * - Duración mínima: 30 minutos (`COURSE_MIN_DURATION_MINUTES`).
 * - Duración máxima: 4 horas (`COURSE_MAX_DURATION_MINUTES`).
 */
export function validateCourseDuration(
  startTime: string,
  endTime: string
): CourseDurationValidation {
  const diff = toMinutes(endTime) - toMinutes(startTime);
  if (diff <= 0) {
    return {
      valid: false,
      reason: 'non-positive',
      message: 'La hora de fin debe ser posterior a la hora de inicio.',
    };
  }
  if (diff < COURSE_MIN_DURATION_MINUTES) {
    return {
      valid: false,
      reason: 'too-short',
      message: `La duración mínima de un curso o visita es de ${COURSE_MIN_DURATION_MINUTES} minutos.`,
    };
  }
  if (diff > COURSE_MAX_DURATION_MINUTES) {
    return {
      valid: false,
      reason: 'too-long',
      message: `La duración máxima de un curso o visita es de ${COURSE_MAX_DURATION_MINUTES / 60} horas.`,
    };
  }
  return { valid: true };
}

/**
 * Regla compartida de operación del laboratorio PLAi:
 * - Días hábiles: lunes a viernes (rechaza sábado y domingo).
 * - Horario de atención: 09:00 a 19:00 hrs (`America/Mexico_City`).
 */
export function validateLabSchedule(params: {
  date?: string;
  startTime?: string;
  endTime?: string;
}): LabScheduleValidation {
  if (params.date && isMexicoWeekendYmd(params.date)) {
    return {
      valid: false,
      reason: 'weekend',
      message: 'El laboratorio atiende de lunes a viernes. Selecciona un día hábil.',
    };
  }

  if (params.startTime && params.endTime) {
    const startMin = toMinutes(params.startTime);
    const endMin = toMinutes(params.endTime);
    if (endMin <= startMin) {
      return {
        valid: false,
        reason: 'non-positive',
        message: 'La hora de fin debe ser posterior a la hora de inicio.',
      };
    }
    if (startMin < LAB_OPENING_MINUTES || endMin > LAB_CLOSING_MINUTES) {
      return {
        valid: false,
        reason: 'outside-hours',
        message:
          'El horario de atención del laboratorio es de lunes a viernes de 09:00 a 19:00 hrs.',
      };
    }
  } else if (params.startTime) {
    const startMin = toMinutes(params.startTime);
    if (startMin < LAB_OPENING_MINUTES || startMin >= LAB_CLOSING_MINUTES) {
      return {
        valid: false,
        reason: 'outside-hours',
        message:
          'El horario de atención del laboratorio es de lunes a viernes de 09:00 a 19:00 hrs.',
      };
    }
  }

  return { valid: true };
}
