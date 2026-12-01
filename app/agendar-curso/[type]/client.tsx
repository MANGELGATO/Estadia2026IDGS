'use client';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  ArrowLeft,
  CheckCircle2,
  User,
  Building,
  Mail,
  BookOpen,
  Calendar,
  Clock,
  Users,
  Briefcase,
  GraduationCap,
  FileText,
  Target,
  ShieldCheck,
  AlertCircle,
  Lock,
} from 'lucide-react';
import { useState, useEffect, use } from 'react';
import PrivacyPolicyModal from '../../components/PrivacyPolicyModal';
import {
  addDaysToYmd,
  getMexicoNowHm,
  getMexicoTodayYmd,
  getNextMexicoBusinessDayYmd,
  isMexicoWeekendYmd,
} from '../../../lib/dateMexico';
import { fetchPublicSystemConfig } from '../../../lib/publicConfigClient';
import { LAB_CLOSING_TIME, LAB_OPENING_TIME, validateLabSchedule } from '../../../lib/reservation';

interface EspacioOption {
  id: string;
  nombre: string;
  capacidad?: number;
  estado?: 'Disponible' | 'Ocupado' | 'Mantenimiento';
}

export default function AgendarCursoPage({ params }: { params: Promise<{ type: string }> }) {
  const { data: session, status } = useSession();
  const [submitted, setSubmitted] = useState(false);
  const [folio, setFolio] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [acceptPrivacy, setAcceptPrivacy] = useState(false);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const [espacios, setEspacios] = useState<EspacioOption[]>([]);
  const [maxAdvanceDays, setMaxAdvanceDays] = useState<number>(14);
  const [fecha, setFecha] = useState<string>(() => getNextMexicoBusinessDayYmd());
  const [horaInicio, setHoraInicio] = useState<string>('10:00');
  const [horaFin, setHoraFin] = useState<string>('12:00');
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/espacios')
      .then((res) => res.json())
      .then((json) => {
        if (active && json?.success && Array.isArray(json.data)) {
          setEspacios(
            (json.data as EspacioOption[]).filter((sp) => sp.estado === 'Disponible')
          );
        }
      })
      .catch(() => {});
    fetchPublicSystemConfig().then((cfg) => {
      if (active) setMaxAdvanceDays(cfg.maxAdvanceDays);
    });
    return () => {
      active = false;
    };
  }, []);

  const resolvedParams = use(params);
  const isInstitucion = resolvedParams.type === 'academica' || resolvedParams.type === 'institucion';
  const isStaff = session?.user?.role === 'admin' || session?.user?.role === 'colaborador';
  const todayMexico = getMexicoTodayYmd();
  const maxAllowedDate = addDaysToYmd(todayMexico, maxAdvanceDays);

  const validateClientSchedule = (nextFecha: string, nextStart: string, nextEnd: string): string | null => {
    if (!nextFecha) return 'Selecciona una fecha hábil (lunes a viernes).';
    if (nextFecha < todayMexico) return 'La fecha no puede ser anterior al día de hoy.';
    if (isMexicoWeekendYmd(nextFecha)) {
      return 'El laboratorio atiende de lunes a viernes. Selecciona un día hábil.';
    }
    if (nextFecha > maxAllowedDate) {
      return `Los cursos o visitas solo pueden solicitarse con hasta ${maxAdvanceDays} días de anticipación.`;
    }
    const schedule = validateLabSchedule({
      date: nextFecha,
      startTime: nextStart,
      endTime: nextEnd,
    });
    if (!schedule.valid) {
      return schedule.message;
    }
    if (nextFecha === todayMexico && nextStart < getMexicoNowHm()) {
      return 'La hora de inicio ya transcurrió el día de hoy. Selecciona un horario posterior o un día hábil futuro.';
    }
    return null;
  };

  const typeLabel = isInstitucion ? 'Institución Académica' : 'Empresa / Privado';
  const description = isInstitucion
    ? 'Agenda un curso o recorrido para tus estudiantes. Diseñaremos una experiencia alineada a sus planes de estudio.'
    : 'Solicita capacitaciones especializadas o uso de laboratorio para tu equipo de trabajo.';

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!session?.user) {
      setErrorMsg('Debes iniciar sesión con tu cuenta institucional PLAi para registrar una solicitud.');
      return;
    }

    if (!acceptPrivacy) {
      setErrorMsg('Es obligatorio aceptar el Aviso de Privacidad institucional antes de enviar tu solicitud.');
      return;
    }

    const scheduleErr = validateClientSchedule(fecha, horaInicio, horaFin);
    if (scheduleErr) {
      setScheduleError(scheduleErr);
      setErrorMsg(scheduleErr);
      return;
    }

    setIsSubmitting(true);
    const fd = new FormData(e.currentTarget);
    const solicitanteNombre = (fd.get('solicitanteNombre') as string)?.trim() || session.user.name || '';
    const solicitanteEmail = isStaff
      ? (fd.get('solicitanteEmail') as string)?.trim() || session.user.email || ''
      : session.user.email || '';
    const institucion = (fd.get('institucion') as string)?.trim() || typeLabel;
    const asistentes = Number(fd.get('asistentes')) || 15;
    const objetivo = (fd.get('objetivo') as string) || 'Taller Tecnológico';
    const materia = (fd.get('materia') as string) || (fd.get('sector') as string) || 'Innovación';
    const comentarios = (fd.get('comentarios') as string) || '';
    const espacioId = ((fd.get('espacioId') as string) || '').trim();
    const selectedSpace = espacioId ? espacios.find((sp) => sp.id === espacioId) : undefined;

    if (selectedSpace?.capacidad && asistentes > selectedSpace.capacidad) {
      setErrorMsg(
        `El espacio "${selectedSpace.nombre}" tiene capacidad máxima para ${selectedSpace.capacidad} personas y solicitaste ${asistentes}.`
      );
      setIsSubmitting(false);
      return;
    }

    try {
      const res = await fetch('/api/cursos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          titulo: `${objetivo.replace(/_/g, ' ').toUpperCase()} — ${materia}`,
          tipo: `${typeLabel} · ${institucion}`,
          fecha,
          hora: `${horaInicio} - ${horaFin}`,
          lugar: selectedSpace
            ? `${selectedSpace.nombre} · PLAi Ciudad Creativa Digital`
            : 'Laboratorios de Innovación PLAi · Ciudad Creativa Digital',
          ...(espacioId ? { espacioId } : {}),
          asistentes,
          solicitanteNombre,
          solicitanteEmail,
          institucion,
          icon: isInstitucion ? '🎓' : '💼',
          descripcion: comentarios || `Sesión formativa de ${materia} para ${institucion} (${asistentes} participantes).`,
          acceptPrivacy,
        }),
      });
      const json = await res.json().catch(() => ({}));

      if (!res.ok || !json.success) {
        const firstErr = json.errors ? Object.values(json.errors).flat()[0] : null;
        setErrorMsg(
          (firstErr as string) ||
            json.message ||
            (res.status === 401
              ? 'Tu sesión expiró o no has iniciado sesión. Inicia sesión para continuar.'
              : 'No fue posible registrar la solicitud. Verifica los datos e intenta nuevamente.')
        );
        return;
      }

      if (json.data?.id) {
        setFolio(json.data.id);
      }
      setSubmitted(true);
    } catch {
      setErrorMsg('Error de conexión con el servidor. Intenta nuevamente en unos momentos.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="flex min-h-[80vh] items-center justify-center bg-[#F4F6F9] p-8">
        <div className="flex max-w-[520px] animate-pop-in flex-col items-center rounded-2xl border border-black/[0.08] bg-white px-8 py-14 text-center shadow-[0_16px_40px_rgba(27,54,93,0.06)] md:px-12">
          <CheckCircle2 size={64} className="mb-5 text-[#15803d]" />
          <h2 className="mb-2 font-heading text-[1.8rem] font-extrabold text-navy">¡Solicitud registrada!</h2>
          {folio && (
            <span className="mb-4 rounded-full bg-blue-50 px-4 py-1 font-mono text-xs font-bold text-plai">
              Folio de Seguimiento: {folio}
            </span>
          )}
          <p className="mb-8 text-[1rem] leading-[1.6] text-plai-gray">
            Hemos registrado tu solicitud como <strong>{typeLabel}</strong> en el sistema de agenda y reservaciones de PLAi.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link href="/usuario/agenda" className="rounded-full bg-[#ed8d1b] px-7 py-[0.8rem] font-heading text-[0.9rem] font-bold text-white transition-colors hover:bg-[#d67a10]">
              Ver en Mi Agenda
            </Link>
            <Link href="/" className="rounded-full border border-gray-300 bg-white px-7 py-[0.8rem] font-heading text-[0.9rem] font-bold text-navy transition-colors hover:bg-gray-50">
              Volver al inicio
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const loginCallbackUrl = encodeURIComponent(`/agendar-curso/${resolvedParams.type}`);

  return (
    <div>
      <div className="relative bg-gradient-to-br from-navy to-[#7d205b] pb-20 pt-16 text-white after:absolute after:-bottom-px after:inset-x-0 after:h-10 after:bg-[#F4F6F9] after:[clip-path:ellipse(55%_100%_at_50%_100%)]">
        <div className="mx-auto max-w-[800px] px-6 text-center">
          <Link href="/" className="mb-8 inline-flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-semibold text-white/80 transition-colors hover:text-white">
            <ArrowLeft size={18} /> Volver
          </Link>
          <p className="mb-2 font-heading text-base font-bold uppercase tracking-[0.08em] text-white/70">Agendar curso para</p>
          <h1 className="mb-4 font-heading text-4xl font-black leading-[1.1] tracking-[-0.04em] sm:text-5xl">{typeLabel}</h1>
          <p className="mx-auto max-w-[600px] text-[1.1rem] leading-[1.6] opacity-90">{description}</p>
        </div>
      </div>

      <div className="bg-[#F4F6F9] pb-20 pt-0">
        <div className="relative z-10 mx-auto -mt-12 max-w-[760px] px-6">
          <div className="rounded-2xl border border-black/[0.08] bg-white p-6 shadow-[0_16px_40px_rgba(27,54,93,0.06)] md:p-12">
            <h2 className="mb-6 text-center font-heading text-2xl font-extrabold text-navy">Completa tu solicitud</h2>

            {status === 'unauthenticated' ? (
              <div className="flex flex-col items-center gap-4 rounded-2xl border border-amber-200 bg-amber-50 p-8 text-center">
                <Lock size={40} className="text-[#ed8d1b]" />
                <div>
                  <h3 className="font-heading text-lg font-extrabold text-navy">
                    Inicia sesión para agendar un curso o visita
                  </h3>
                  <p className="mt-1 text-sm text-plai-gray">
                    Para registrar una solicitud y darle seguimiento desde tu agenda necesitas autenticarte con tu cuenta institucional PLAi.
                  </p>
                </div>
                <Link
                  href={`/login?callbackUrl=${loginCallbackUrl}`}
                  className="inline-flex items-center gap-2 rounded-full bg-[#ed8d1b] px-7 py-3 font-heading text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#d67a10]"
                >
                  Iniciar sesión con cuenta PLAi
                </Link>
              </div>
            ) : (
              <form className="flex flex-col gap-6" onSubmit={handleSubmit}>
                {errorMsg && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-700"
                  >
                    <AlertCircle size={18} className="mt-0.5 shrink-0 text-red-600" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* Campos comunes base */}
                <div className="flex flex-col gap-2">
                  <label className="flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-bold text-navy [&>svg]:text-plai">
                    <User size={15} /> Nombre del solicitante
                  </label>
                  <input
                    name="solicitanteNombre"
                    type="text"
                    defaultValue={session?.user?.name || ''}
                    className="rounded-xl border-[1.5px] border-black/[0.08] bg-white px-4 py-[0.8rem] font-body text-[0.95rem] text-navy outline-none transition-all placeholder:text-plai-muted focus:border-plai focus:ring-2 focus:ring-plai/10"
                    placeholder={isInstitucion ? 'Nombre del docente o coordinador' : 'Nombre del solicitante'}
                    required
                  />
                </div>

                <div className="grid grid-cols-1 gap-6 min-[600px]:grid-cols-2">
                  <div className="flex flex-col gap-2">
                    <label className="flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-bold text-navy [&>svg]:text-plai">
                      <Building size={15} /> Nombre de la {isInstitucion ? 'Institución' : 'Empresa'}
                    </label>
                    <input
                      name="institucion"
                      type="text"
                      className="rounded-xl border-[1.5px] border-black/[0.08] bg-white px-4 py-[0.8rem] font-body text-[0.95rem] text-navy outline-none transition-all placeholder:text-plai-muted focus:border-plai focus:ring-2 focus:ring-plai/10"
                      placeholder={`Ej. ${isInstitucion ? 'Universidad de Guadalajara' : 'Empresa Tech SA'}`}
                      required
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <label className="flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-bold text-navy [&>svg]:text-plai">
                      <Mail size={15} /> Correo electrónico {!isStaff && '(sesión verificada)'}
                    </label>
                    <input
                      name="solicitanteEmail"
                      type="email"
                      value={isStaff ? undefined : session?.user?.email || ''}
                      defaultValue={isStaff ? session?.user?.email || '' : undefined}
                      readOnly={!isStaff}
                      className={`rounded-xl border-[1.5px] border-black/[0.08] px-4 py-[0.8rem] font-body text-[0.95rem] text-navy outline-none transition-all placeholder:text-plai-muted ${
                        isStaff
                          ? 'bg-white focus:border-plai focus:ring-2 focus:ring-plai/10'
                          : 'cursor-not-allowed bg-gray-100 text-gray-600'
                      }`}
                      placeholder="contacto@ejemplo.com"
                      required
                    />
                  </div>
                </div>

                {/* CAMPOS ESPECÍFICOS: INSTITUCIÓN EDUCATIVA */}
                {isInstitucion && (
                  <>
                    <div className="flex flex-col gap-2">
                      <label className="flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-bold text-navy [&>svg]:text-plai">
                        <FileText size={15} /> Clave de Escuela (CCT)
                      </label>
                      <input name="cct" type="text" className="rounded-xl border-[1.5px] border-black/[0.08] bg-white px-4 py-[0.8rem] font-body text-[0.95rem] text-navy outline-none transition-all placeholder:text-plai-muted focus:border-plai focus:ring-2 focus:ring-plai/10" placeholder="Clave del Centro de Trabajo (10 caracteres)" required minLength={5} maxLength={15} />
                    </div>
                    <div className="grid grid-cols-1 gap-6 min-[600px]:grid-cols-2">
                      <div className="flex flex-col gap-2">
                        <label className="flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-bold text-navy [&>svg]:text-plai">
                          <GraduationCap size={15} /> Nivel Educativo
                        </label>
                        <select name="nivel" className="cursor-pointer rounded-xl border-[1.5px] border-black/[0.08] bg-white px-4 py-[0.8rem] font-body text-[0.95rem] text-navy outline-none transition-all focus:border-plai focus:ring-2 focus:ring-plai/10" required defaultValue="">
                          <option value="" disabled>Selecciona un nivel...</option>
                          <option value="primaria">Primaria</option>
                          <option value="secundaria">Secundaria</option>
                          <option value="preparatoria">Preparatoria / Bachillerato</option>
                          <option value="universidad">Universidad / Superior</option>
                          <option value="posgrado">Posgrado</option>
                        </select>
                      </div>
                      <div className="flex flex-col gap-2">
                        <label className="flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-bold text-navy [&>svg]:text-plai">
                          <BookOpen size={15} /> Materia o Asignatura
                        </label>
                        <input name="materia" type="text" className="rounded-xl border-[1.5px] border-black/[0.08] bg-white px-4 py-[0.8rem] font-body text-[0.95rem] text-navy outline-none transition-all placeholder:text-plai-muted focus:border-plai focus:ring-2 focus:ring-plai/10" placeholder="Ej. Robótica, Realidad Virtual, Diseño 3D" required />
                      </div>
                    </div>
                    <div className="flex flex-col gap-2">
                      <label className="flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-bold text-navy [&>svg]:text-plai">
                        <Target size={15} /> Objetivo de la visita
                      </label>
                      <select name="objetivo" className="cursor-pointer rounded-xl border-[1.5px] border-black/[0.08] bg-white px-4 py-[0.8rem] font-body text-[0.95rem] text-navy outline-none transition-all focus:border-plai focus:ring-2 focus:ring-plai/10" required defaultValue="">
                        <option value="" disabled>¿Qué buscas lograr con los estudiantes?</option>
                        <option value="Recorrido Guiado">Recorrido introductorio al laboratorio</option>
                        <option value="Taller Práctico VR">Taller básico / Demostración VR</option>
                        <option value="Proyecto Escolar Maker">Desarrollo de un proyecto escolar</option>
                      </select>
                    </div>
                  </>
                )}

                {/* CAMPOS ESPECÍFICOS: EMPRESA */}
                {!isInstitucion && (
                  <div className="grid grid-cols-1 gap-6 min-[600px]:grid-cols-2">
                    <div className="flex flex-col gap-2">
                      <label className="flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-bold text-navy [&>svg]:text-plai">
                        <Briefcase size={15} /> Sector o Giro
                      </label>
                      <input name="sector" type="text" className="rounded-xl border-[1.5px] border-black/[0.08] bg-white px-4 py-[0.8rem] font-body text-[0.95rem] text-navy outline-none transition-all placeholder:text-plai-muted focus:border-plai focus:ring-2 focus:ring-plai/10" placeholder="Ej. Tecnología, Manufactura, Diseño" required />
                    </div>
                    <div className="flex flex-col gap-2">
                      <label className="flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-bold text-navy [&>svg]:text-plai">
                        <Target size={15} /> Objetivo de capacitación
                      </label>
                      <select name="objetivo" className="cursor-pointer rounded-xl border-[1.5px] border-black/[0.08] bg-white px-4 py-[0.8rem] font-body text-[0.95rem] text-navy outline-none transition-all focus:border-plai focus:ring-2 focus:ring-plai/10" required defaultValue="">
                        <option value="" disabled>Selecciona el objetivo...</option>
                        <option value="Team Building VR">Team Building / Integración con VR</option>
                        <option value="Capacitación Técnica">Capacitación técnica en software</option>
                        <option value="Prototipado Industrial">Uso de equipo para prototipado</option>
                        <option value="Sesión Corporativa">Sesión en espacio corporativo</option>
                      </select>
                    </div>
                  </div>
                )}

                {/* Campos comunes finales */}
                <div className="grid grid-cols-1 gap-6 min-[600px]:grid-cols-2">
                  <div className="flex flex-col gap-2">
                    <label className="flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-bold text-navy [&>svg]:text-plai">
                      <Users size={15} /> Número estimado de asistentes
                    </label>
                    <input name="asistentes" type="number" min="1" max="200" className="rounded-xl border-[1.5px] border-black/[0.08] bg-white px-4 py-[0.8rem] font-body text-[0.95rem] text-navy outline-none transition-all placeholder:text-plai-muted focus:border-plai focus:ring-2 focus:ring-plai/10" placeholder="Ej. 15" required />
                  </div>
                  <div className="flex flex-col gap-2">
                    <label className="flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-bold text-navy [&>svg]:text-plai">
                      <Calendar size={15} /> Fecha tentativa (lunes a viernes)
                    </label>
                    <input
                      name="fecha"
                      type="date"
                      min={todayMexico}
                      max={maxAllowedDate}
                      value={fecha}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val && isMexicoWeekendYmd(val)) {
                          setScheduleError('El laboratorio atiende de lunes a viernes. Selecciona un día hábil.');
                          setFecha('');
                          return;
                        }
                        setFecha(val);
                        setScheduleError(validateClientSchedule(val, horaInicio, horaFin));
                      }}
                      className="rounded-xl border-[1.5px] border-black/[0.08] bg-white px-4 py-[0.8rem] font-body text-[0.95rem] text-navy outline-none transition-all focus:border-plai focus:ring-2 focus:ring-plai/10"
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-6 min-[600px]:grid-cols-2">
                  <div className="flex flex-col gap-2">
                    <label className="flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-bold text-navy [&>svg]:text-plai">
                      <Clock size={15} /> Hora de inicio ({LAB_OPENING_TIME} – {LAB_CLOSING_TIME})
                    </label>
                    <input
                      name="horaInicio"
                      type="time"
                      min={LAB_OPENING_TIME}
                      max="18:30"
                      value={horaInicio}
                      onChange={(e) => {
                        const nextStart = e.target.value;
                        setHoraInicio(nextStart);
                        setScheduleError(validateClientSchedule(fecha, nextStart, horaFin));
                      }}
                      className="rounded-xl border-[1.5px] border-black/[0.08] bg-white px-4 py-[0.8rem] font-body text-[0.95rem] text-navy outline-none transition-all focus:border-plai focus:ring-2 focus:ring-plai/10"
                      required
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <label className="flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-bold text-navy [&>svg]:text-plai">
                      <Clock size={15} /> Hora de fin ({LAB_OPENING_TIME} – {LAB_CLOSING_TIME})
                    </label>
                    <input
                      name="horaFin"
                      type="time"
                      min="09:30"
                      max={LAB_CLOSING_TIME}
                      value={horaFin}
                      onChange={(e) => {
                        const nextEnd = e.target.value;
                        setHoraFin(nextEnd);
                        setScheduleError(validateClientSchedule(fecha, horaInicio, nextEnd));
                      }}
                      className="rounded-xl border-[1.5px] border-black/[0.08] bg-white px-4 py-[0.8rem] font-body text-[0.95rem] text-navy outline-none transition-all focus:border-plai focus:ring-2 focus:ring-plai/10"
                      required
                    />
                  </div>
                </div>

                {scheduleError && (
                  <p className="-mt-3 flex items-center gap-1.5 text-xs font-semibold text-red-600">
                    <AlertCircle size={14} className="shrink-0" />
                    {scheduleError}
                  </p>
                )}

                <div className="flex flex-col gap-2">
                  <label className="flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-bold text-navy [&>svg]:text-plai">
                    <Building size={15} /> Espacio preferido (opcional)
                  </label>
                  <select
                    name="espacioId"
                    defaultValue=""
                    className="cursor-pointer rounded-xl border-[1.5px] border-black/[0.08] bg-white px-4 py-[0.8rem] font-body text-[0.95rem] text-navy outline-none transition-all focus:border-plai focus:ring-2 focus:ring-plai/10"
                  >
                    <option value="">Instalaciones generales PLAi (todo el laboratorio)</option>
                    {espacios.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.nombre}{sp.capacidad ? ` (máx. ${sp.capacidad} personas)` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-2">
                  <label className="font-heading text-[0.9rem] font-bold text-navy">Comentarios adicionales</label>
                  <textarea name="comentarios" className="resize-y rounded-xl border-[1.5px] border-black/[0.08] bg-white px-4 py-[0.8rem] font-body text-[0.95rem] text-navy outline-none transition-all placeholder:text-plai-muted focus:border-plai focus:ring-2 focus:ring-plai/10" rows={4} placeholder={isInstitucion ? 'Detalles del grupo escolar, requerimientos especiales o dudas...' : 'Detalles específicos del proyecto o capacitación, áreas de interés de su equipo...'}></textarea>
                </div>

                {/* Aviso de Privacidad obligatorio */}
                <div className="rounded-xl border border-blue-100 bg-blue-50/50 p-4">
                  <label className="flex cursor-pointer items-start gap-3 text-xs text-navy">
                    <input
                      type="checkbox"
                      checked={acceptPrivacy}
                      onChange={(e) => setAcceptPrivacy(e.target.checked)}
                      className="mt-0.5 size-4 cursor-pointer accent-plai"
                      required
                    />
                    <span className="leading-relaxed">
                      He leído y acepto el{' '}
                      <button
                        type="button"
                        onClick={() => setIsPrivacyOpen(true)}
                        className="inline-flex items-center gap-1 font-bold text-plai underline hover:text-navy"
                      >
                        <ShieldCheck size={13} /> Aviso de Privacidad institucional de PLAi
                      </button>{' '}
                      para el tratamiento de mis datos de contacto y registro académico/empresarial.
                    </span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting || status === 'loading'}
                  className="mt-2 w-full cursor-pointer rounded-full bg-[#ed8d1b] py-4 font-heading text-[1.05rem] font-extrabold text-white transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#d67a10] disabled:opacity-60"
                >
                  {isSubmitting ? 'Registrando solicitud...' : 'Enviar solicitud'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>

      <PrivacyPolicyModal isOpen={isPrivacyOpen} onClose={() => setIsPrivacyOpen(false)} />
    </div>
  );
}
