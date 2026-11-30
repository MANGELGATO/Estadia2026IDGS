export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogContext {
  reqId?: string;
  path?: string;
  method?: string;
  status?: number;
  userId?: string;
  [key: string]: unknown;
}

export interface StructuredLog {
  timestamp: string;
  level: LogLevel;
  service: string;
  message: string;
  reqId?: string;
  path?: string;
  method?: string;
  status?: number;
  data?: Record<string, unknown>;
  error?: {
    name?: string;
    message?: string;
    stack?: string;
  };
}

const SUBSTRING_SENSITIVE_KEYS = [
  'password',
  'contrasena',
  'token',
  'secret',
  'authorization',
  'cookie',
  'jwt',
  'credential',
  'directus_token',
];

const TOKEN_SENSITIVE_KEYS = new Set(['ine']);

const EMAIL_IN_STRING_REGEX = /\b([a-zA-Z0-9._%+-]+)@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g;

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (SUBSTRING_SENSITIVE_KEYS.some((s) => lower.includes(s))) {
    return true;
  }
  const tokens = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return tokens.some((t) => TOKEN_SENSITIVE_KEYS.has(t));
}

/**
 * Enmascara direcciones de correo electrónico en logs conforme a la LFPDPPP
 * (ej. `laura.martinez@plai.mx` -> `la***@plai.mx`).
 */
export function maskEmail(value: string): string {
  return value.replace(EMAIL_IN_STRING_REGEX, (_full, local: string, domain: string) => {
    if (local.length <= 2) {
      return `${local[0] ?? '*'}***@${domain}`;
    }
    return `${local.slice(0, 2)}***@${domain}`;
  });
}

/**
 * Sanitiza recursivamente objetos para no filtrar datos sensibles ni correos en claro a Loki/Promtail
 * conforme a la Sección 8 y LFPDPPP del Estándar Tecnológico PLAi.
 */
export function sanitizeLogData(input: unknown): unknown {
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') return maskEmail(input);
  if (typeof input !== 'object') return input;

  if (Array.isArray(input)) {
    return input.map((item) => sanitizeLogData(item));
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (isSensitiveKey(key)) {
      sanitized[key] = '[REDACTED]';
    } else if (typeof value === 'string') {
      sanitized[key] = maskEmail(value);
    } else if (typeof value === 'object' && value !== null) {
      sanitized[key] = sanitizeLogData(value);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

function writeLog(
  level: LogLevel,
  message: string,
  context?: LogContext,
  err?: Error | unknown
): StructuredLog {
  const { reqId, path, method, status, ...restData } = context || {};

  const logEntry: StructuredLog = {
    timestamp: new Date().toISOString(),
    level,
    service: 'plai-recursos-espacios',
    message,
    ...(reqId ? { reqId } : {}),
    ...(path ? { path } : {}),
    ...(method ? { method } : {}),
    ...(status ? { status } : {}),
  };

  if (Object.keys(restData).length > 0) {
    logEntry.data = sanitizeLogData(restData) as Record<string, unknown>;
  }

  if (err instanceof Error) {
    logEntry.error = {
      name: err.name,
      message: err.message,
      ...(process.env.NODE_ENV !== 'production' ? { stack: err.stack } : {}),
    };
  } else if (err) {
    logEntry.error = {
      message: String(err),
    };
  }

  const jsonLine = JSON.stringify(logEntry);

  // En producción y Node.js, emitir a stdout/stderr sin escribir en disco
  if (level === 'error') {
    if (typeof process !== 'undefined' && process.stderr && process.stderr.write) {
      process.stderr.write(jsonLine + '\n');
    } else {
      console.error(jsonLine);
    }
  } else {
    if (typeof process !== 'undefined' && process.stdout && process.stdout.write) {
      process.stdout.write(jsonLine + '\n');
    } else {
      console.log(jsonLine);
    }
  }

  return logEntry;
}

export const logger = {
  debug: (message: string, context?: LogContext) => writeLog('debug', message, context),
  info: (message: string, context?: LogContext) => writeLog('info', message, context),
  warn: (message: string, context?: LogContext, err?: Error | unknown) =>
    writeLog('warn', message, context, err),
  error: (message: string, context?: LogContext, err?: Error | unknown) =>
    writeLog('error', message, context, err),
};
