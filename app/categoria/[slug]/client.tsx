'use client';
import { useState, useEffect, use } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { DeviceItem } from '../../../lib/mockData';
import { toYouTubeEmbedUrl } from '../../../lib/videoUrl';
import {
  addDaysToYmd,
  getMexicoTodayYmd,
  getNextMexicoBusinessDayYmd,
  isMexicoWeekendYmd,
} from '../../../lib/dateMexico';
import { fetchPublicSystemConfig } from '../../../lib/publicConfigClient';
import { validateTimeRange } from '../../../lib/reservation';
import { ArrowLeft, Lightbulb, Target, CheckCircle2, Box, Layers, Printer, Sparkles, AlertCircle } from 'lucide-react';
import EquipmentCard from '../../components/EquipmentCard';
import EquipmentDetailModal from '../../components/EquipmentDetailModal';
import ReservationForm from '../../components/ReservationForm';

const categoryMeta: Record<string, { name: string; description: string; plaiUsage: string; color: string; benefits: string[]; successCases: {title: string; desc: string}[] }> = {
  'realidad-virtual': {
    name: 'Realidad Virtual',
    description: 'Explora nuestra colección de dispositivos de realidad virtual. Visores, controles y accesorios de última generación para experiencias inmersivas.',
    plaiUsage: 'En PLAi utilizamos los visores de Realidad Virtual para simular entornos de alto riesgo, recorridos inmersivos de arquitectura y diseño, y desarrollar competencias en metaverso e interacción 3D para instituciones educativas y empresas.',
    color: '#1e5ca7',
    benefits: ['Simulación de entornos seguros', 'Aprendizaje inmersivo 3D', 'Reducción de costos en prototipos'],
    successCases: [
      { title: 'Recorrido Arquitectónico', desc: 'Visualización de un complejo habitacional antes de su construcción.' },
      { title: 'Simulador Médico', desc: 'Prácticas de cirugía para estudiantes de medicina sin riesgo.' }
    ]
  },
  'robotica': {
    name: 'Robótica',
    description: 'Kits, brazos robóticos y componentes de automatización para aprender construyendo.',
    plaiUsage: 'Los laboratorios de robótica de PLAi permiten a los estudiantes y profesionales realizar prototipados rápidos, entender la automatización industrial (Industria 4.0) y programar desde cero algoritmos de inteligencia artificial aplicada al hardware.',
    color: '#0ea5e9',
    benefits: ['Prototipado rápido', 'Automatización Industrial', 'Programación de hardware aplicado'],
    successCases: [
      { title: 'Brazo Clasificador', desc: 'Sistema robótico capaz de clasificar piezas por color mediante visión por computadora.' },
      { title: 'Vehículo Autónomo', desc: 'Prototipo a escala para navegación en almacenes logísticos.' }
    ]
  },
  'fabricacion-digital': {
    name: 'Fabricación Digital',
    description: 'Impresoras 3D, escáneres y materiales para transformar diseños en objetos reales.',
    plaiUsage: 'Promovemos la cultura Maker en Jalisco permitiendo que emprendedores y estudiantes validen sus diseños físicos rápidamente antes de pasar a producción masiva, sin costo de maquinaria ni licencias.',
    color: '#ed8d1b',
    benefits: ['Validación de diseños', 'Cultura Maker', 'Sin costo de maquinaria'],
    successCases: [
      { title: 'Prótesis 3D', desc: 'Desarrollo e impresión de prótesis de bajo costo para niños.' },
      { title: 'Moldes Industriales', desc: 'Creación de moldes rápidos para inyección de plásticos.' }
    ]
  },
  'drones': {
    name: 'Drones',
    description: 'Drones profesionales y educativos para captura aérea, mapeo y entrenamiento de vuelo.',
    plaiUsage: 'Con nuestra flota de Drones, apoyamos capacitaciones en fotogrametría, agricultura de precisión, seguridad y producciones audiovisuales, preparando a los asistentes para certificaciones de vuelo.',
    color: '#10b981',
    benefits: ['Fotogrametría avanzada', 'Agricultura de precisión', 'Capacitación para certificaciones'],
    successCases: [
      { title: 'Mapeo Agrícola', desc: 'Análisis de cultivos mediante cámaras multiespectrales para optimizar riego.' },
      { title: 'Inspección de Estructuras', desc: 'Revisión segura de puentes y torres de telecomunicaciones.' }
    ]
  },
  'computo-multimedia': {
    name: 'Cómputo / Multimedia',
    description: 'Equipos de alto rendimiento para diseño, edición, gaming y desarrollo.',
    plaiUsage: 'Estaciones de trabajo de grado profesional disponibles para compilar código complejo, realizar renders arquitectónicos o desarrollar videojuegos pesados sin depender de infraestructura costosa propia.',
    color: '#0086ff',
    benefits: ['Renders ultrarrápidos', 'Desarrollo sin límites', 'Edición de video 8K'],
    successCases: [
      { title: 'Desarrollo de Videojuego', desc: 'Creación de assets y compilación de un título indie en Unreal Engine 5.' },
      { title: 'Postproducción de Cortometraje', desc: 'Edición, colorización y renderizado de un proyecto cinematográfico local.' }
    ]
  },
};

const categoryToDeviceCategory: Record<string, string> = {
  'realidad-virtual': 'Realidad Virtual',
  'robotica': 'Robótica',
  'fabricacion-digital': 'Fabricación digital',
  'drones': 'Drones',
  'computo-multimedia': 'Cómputo',
};

export default function CategoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { data: session, status } = useSession();
  const router = useRouter();
  const resolvedParams = use(params);
  const fallbackMeta = categoryMeta[resolvedParams.slug];
  const deviceCategory = categoryToDeviceCategory[resolvedParams.slug];
  const [currentMeta, setCurrentMeta] = useState(fallbackMeta);
  const meta = currentMeta;
  const [allDevices, setAllDevices] = useState<DeviceItem[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(true);
  const [devicesError, setDevicesError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/equipos')
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success || !Array.isArray(json.data)) {
          throw new Error(json?.message || 'No se pudo cargar el inventario de equipos.');
        }
        return json.data as DeviceItem[];
      })
      .then((rows) => {
        if (active) {
          setAllDevices(rows);
          setDevicesError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setAllDevices([]);
          setDevicesError(
            err instanceof Error ? err.message : 'Error de conexión al consultar equipos.'
          );
        }
      })
      .finally(() => {
        if (active) setDevicesLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const devices = allDevices.filter(d => d.category === deviceCategory);

  // Identificar explícitamente impresoras 3D (por `deviceType === 'Impresora 3D'`, o por nombre/modelo
  // cuando `deviceType` esté vacío o siga en el valor por defecto "Estándar" en bases con datos previos;
  // excluye escáneres, fresadoras, tornos o módulos láser de Fabricación digital).
  const is3DPrinterDevice = (d: DeviceItem): boolean => {
    const normalizedType = (d.deviceType || '').trim();
    if (normalizedType && normalizedType !== 'Estándar') {
      return normalizedType === 'Impresora 3D';
    }
    const text = `${d.name} ${d.model}`.toLowerCase();
    return (
      text.includes('impresora') ||
      text.includes('3d printer') ||
      text.includes('bambu') ||
      text.includes('prusa')
    );
  };

  const operativePrinters = devices.filter(
    (d) =>
      is3DPrinterDevice(d) &&
      (d.status === 'Disponible' || d.status === 'Reservado' || d.status === 'En uso')
  );

  const [selectedDetailsId, setSelectedDetailsId] = useState<string | null>(null);
  const [selectedReserveId, setSelectedReserveId]  = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string>('');
  const [isLoaded, setIsLoaded] = useState(false);
  const [quoteSubmitted, setQuoteSubmitted] = useState(false);
  const [printFolio, setPrintFolio] = useState('');
  const [printError, setPrintError] = useState<string | null>(null);
  const [isSubmittingPrint, setIsSubmittingPrint] = useState(false);
  const [maxAdvanceDays, setMaxAdvanceDays] = useState(14);
  const [maxReservationHours, setMaxReservationHours] = useState(2);

  useEffect(() => {
    let active = true;
    fetchPublicSystemConfig().then((cfg) => {
      if (!active) return;
      setMaxAdvanceDays(cfg.maxAdvanceDays);
      setMaxReservationHours(cfg.maxReservationHours);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let isMounted = true;
    const frame = requestAnimationFrame(() => {
      setIsLoaded(true);
      // 1. Cargar desde la API centralizada del servidor
      fetch(`/api/categorias?slug=${resolvedParams.slug}`)
        .then(res => res.json())
        .then(data => {
          if (isMounted && data.success && data.category) {
            const cat = data.category;
            setCurrentMeta(prev => ({
              ...prev,
              name: cat.name || prev.name,
              description: cat.description || prev.description,
              plaiUsage: cat.plaiUsage || prev.plaiUsage,
              benefits: Array.isArray(cat.benefits) && cat.benefits.length > 0 ? cat.benefits : prev.benefits,
              successCases: Array.isArray(cat.successCases) && cat.successCases.length > 0 ? cat.successCases : prev.successCases,
            }));
            if (cat.videoUrl) {
              setVideoUrl(cat.videoUrl);
            }
          }
        })
        .catch(() => {});
    });

    return () => {
      isMounted = false;
      cancelAnimationFrame(frame);
    };
  }, [resolvedParams.slug]);

  const deviceForDetails = allDevices.find(d => d.id === selectedDetailsId);
  const deviceForReserve = allDevices.find(d => d.id === selectedReserveId);

  if (!meta) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4">
        <p className="text-xl font-bold text-navy">Categoría no encontrada.</p>
        <Link href="/" className="inline-flex items-center gap-2 font-heading font-semibold text-plai hover:underline">
          <ArrowLeft size={16} /> Volver al inicio
        </Link>
      </div>
    );
  }

  return (
    <div className={isLoaded ? 'opacity-100 transition-opacity duration-500 ease-out' : 'opacity-0'}>
      {/* Dynamic Hero Section */}
      <div
        className="relative overflow-hidden py-16 text-white after:absolute after:-bottom-px after:inset-x-0 after:h-16 after:bg-[#F4F6F9] after:[clip-path:polygon(0_100%,100%_100%,100%_40%,0%_100%)] bg-[linear-gradient(135deg,var(--primary)_0%,color-mix(in_srgb,var(--cat-color)_60%,var(--primary))_100%)]"
        style={{ '--cat-color': meta.color } as React.CSSProperties}
      >
        <div className="pointer-events-none absolute -left-[20%] -top-[50%] h-[200%] w-[140%] rotate-[15deg] bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.1)_0%,transparent_60%)]" />
        <div className="relative z-10 mx-auto max-w-[1440px] px-6">
          <Link href="/categorias" className="mb-8 inline-flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-semibold text-white/80 transition-all hover:-translate-x-1 hover:text-white">
            <ArrowLeft size={18} /> Volver a Categorías
          </Link>
          <div className="max-w-[800px]">
            <div className="mb-6 flex items-center gap-3">
              <div className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-white/20 p-2.5 backdrop-blur-md shadow-md border border-white/30">
                <img
                  src={`/images/categorias/${resolvedParams.slug === 'computo-multimedia' ? 'computo' : resolvedParams.slug}.png`}
                  alt={meta.name}
                  className="size-9 object-contain"
                  onError={(e) => { (e.target as HTMLElement).style.display = 'none'; }}
                />
              </div>
              <div className="inline-block rounded-full border border-white/30 bg-white/20 px-4 py-[0.4rem] font-heading text-[0.85rem] font-bold uppercase tracking-[0.05em] backdrop-blur-md">
                Categoría Oficial PLAi
              </div>
            </div>
            <h1 className="mb-4 font-heading text-4xl font-black leading-[1.1] tracking-[-0.03em] drop-shadow-[0_4px_20px_rgba(0,0,0,0.15)] sm:text-[3.5rem]">{meta.name}</h1>
            <p className="mb-8 max-w-[650px] text-lg leading-[1.6] opacity-95 sm:text-[1.25rem]">{meta.description}</p>
            <div className="mt-10 flex flex-wrap gap-12">
              <div className="flex flex-col">
                <span className="mb-1 font-heading text-4xl font-extrabold leading-none">{devices.length}</span>
                <span className="font-heading text-[0.9rem] font-medium uppercase tracking-[0.05em] opacity-80">Equipos Disponibles</span>
              </div>
              <div className="flex flex-col">
                <span className="mb-1 font-heading text-4xl font-extrabold leading-none">{meta.successCases.length}+</span>
                <span className="font-heading text-[0.9rem] font-medium uppercase tracking-[0.05em] opacity-80">Casos de Éxito</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="bg-[#F4F6F9] pb-24 pt-12">
        <div className="mx-auto max-w-[1440px] px-6">
          
          <div className="mb-16 grid grid-cols-1 gap-10 lg:grid-cols-[2fr_1fr]">
            {/* Información general de uso en PLAi */}
            <div className="h-full">
              <div className="h-full rounded-2xl border border-black/[0.08] bg-white p-8 shadow-[0_10px_40px_rgba(0,0,0,0.04)] md:p-12">
                <div className="mb-6 flex items-center gap-4">
                  <Lightbulb className="size-8 shrink-0" style={{ color: meta.color }} />
                  <h2 className="font-heading text-2xl font-extrabold tracking-[-0.02em] text-navy sm:text-[1.8rem]">Aplicación en PLAi</h2>
                </div>
                <p className="mb-10 text-lg leading-[1.8] text-plai-gray">{meta.plaiUsage}</p>
                
                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {meta.benefits.map((benefit, idx) => (
                    <div key={idx} className="flex items-center gap-3 rounded-xl bg-[#F4F6F9] px-5 py-4 font-heading text-[1.05rem] font-semibold text-navy transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_6px_15px_rgba(0,0,0,0.05)]">
                      <CheckCircle2 size={18} className="shrink-0" style={{ color: meta.color }} />
                      <span>{benefit}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Video Configurable desde Dashboard */}
            <div>
              <div className="rounded-2xl border border-black/[0.08] bg-white p-8 shadow-[0_10px_40px_rgba(0,0,0,0.04)]">
                <h3 className="mb-6 font-heading text-[1.2rem] font-extrabold text-navy">Casos de Éxito Destacados</h3>
                <div className="flex items-center justify-center overflow-hidden rounded-2xl border border-black/[0.08] bg-white p-4 shadow-[0_4px_15px_rgba(0,0,0,0.03)]">
                  {isLoaded && toYouTubeEmbedUrl(videoUrl) && (
                    <iframe
                      width="100%"
                      height="315"
                      src={toYouTubeEmbedUrl(videoUrl) ?? undefined}
                      title="Video de categoría"
                      frameBorder="0"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                      className="rounded-xl"
                    ></iframe>
                  )}
                </div>

                {/* Casos de éxito editables */}
                {meta.successCases && meta.successCases.length > 0 && (
                  <div className="mt-5 flex flex-col gap-3">
                    {meta.successCases.map((c, i) => (
                      <div key={i} className="rounded-xl border border-gray-100 bg-[#F4F6F9] p-3.5 transition-all hover:bg-white hover:shadow-sm">
                        <h4 className="font-heading text-sm font-bold text-navy">{c.title}</h4>
                        <p className="mt-1 text-xs text-plai-gray leading-relaxed">{c.desc}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Catálogo de Equipos de la categoría */}
          <div className="mt-8">
            <div className="mb-6 flex items-center gap-4">
              <Target className="size-8 shrink-0" style={{ color: meta.color }} />
              <h2 className="font-heading text-2xl font-extrabold tracking-[-0.02em] text-navy sm:text-[1.8rem]">Equipos Disponibles para Solicitar</h2>
            </div>
            
            {devicesLoading ? (
              <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {[1, 2, 3, 4].map((idx) => (
                  <div
                    key={idx}
                    className="h-[320px] animate-pulse rounded-2xl border border-black/[0.06] bg-white p-5"
                  >
                    <div className="mb-4 h-32 rounded-xl bg-slate-100" />
                    <div className="mb-2 h-4 w-3/4 rounded bg-slate-100" />
                    <div className="h-3 w-1/2 rounded bg-slate-100" />
                  </div>
                ))}
              </div>
            ) : devicesError ? (
              <div
                role="alert"
                className="rounded-2xl border border-rose-200 bg-rose-50 p-10 text-center text-sm font-medium text-rose-800"
              >
                {devicesError}
              </div>
            ) : devices.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-black/[0.12] bg-white p-16 text-center text-base text-plai-muted">
                No hay equipos registrados en esta categoría todavía.
              </div>
            ) : (
              <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {devices.map(device => (
                  <EquipmentCard
                    key={device.id}
                    device={device}
                    onViewDetails={setSelectedDetailsId}
                    onReserve={setSelectedReserveId}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Secciones específicas para Fabricación Digital */}
          {resolvedParams.slug === 'fabricacion-digital' && (
            <div className="mt-16 flex flex-col gap-10">
              
              <div className="grid grid-cols-1 gap-10 lg:grid-cols-2">
                <div className="rounded-2xl border border-black/[0.08] bg-white p-8 shadow-[0_8px_30px_rgba(0,0,0,0.03)] md:p-10">
                  <div className="mb-4 flex items-center gap-4">
                    <Box className="size-8 shrink-0" style={{ color: meta.color }} />
                    <h2 className="font-heading text-2xl font-extrabold tracking-[-0.02em] text-navy sm:text-[1.8rem]">Materiales Compatibles</h2>
                  </div>
                  <p className="mb-6 text-sm text-plai-gray leading-relaxed">
                    <strong>Modalidad &quot;Trae tu Filamento&quot;:</strong> PLAi pone a disposición la maquinaria de grado industrial y formativo (Bambu Lab X1-Carbon, Prusa i3 MK3S+), el software de laminado y la asesoría técnica sin costo. Para tus prototipos o impresiones, únicamente debes traer tu propia bobina de filamento de <strong>1.75 mm</strong> compatible.
                  </p>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="flex items-center gap-4 rounded-xl bg-[#F4F6F9] p-4 transition-transform hover:-translate-y-0.5 border border-black/[0.04]">
                      <div className="size-10 shrink-0 rounded-full shadow-[inset_0_2px_4px_rgba(0,0,0,0.1)] flex items-center justify-center font-bold text-xs text-white" style={{ backgroundColor: '#0086ff' }}>
                        PLA
                      </div>
                      <div>
                        <strong className="block font-heading text-[0.95rem] text-navy">PLA Estándar / PLA+</strong>
                        <p className="m-0 text-[0.8rem] text-plai-gray">1.75 mm &bull; Boquilla 200-220°C. Ideal maquetas y prototipos rápidos.</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-4 rounded-xl bg-[#F4F6F9] p-4 transition-transform hover:-translate-y-0.5 border border-black/[0.04]">
                      <div className="size-10 shrink-0 rounded-full shadow-[inset_0_2px_4px_rgba(0,0,0,0.1)] flex items-center justify-center font-bold text-xs text-white" style={{ backgroundColor: '#1e5ca7' }}>
                        PETG
                      </div>
                      <div>
                        <strong className="block font-heading text-[0.95rem] text-navy">PETG Funcional</strong>
                        <p className="m-0 text-[0.8rem] text-plai-gray">1.75 mm &bull; Boquilla 230-250°C. Alta resistencia mecánica y térmica.</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-4 rounded-xl bg-[#F4F6F9] p-4 transition-transform hover:-translate-y-0.5 border border-black/[0.04]">
                      <div className="size-10 shrink-0 rounded-full shadow-[inset_0_2px_4px_rgba(0,0,0,0.1)] flex items-center justify-center font-bold text-xs text-white" style={{ backgroundColor: '#ed8d1b' }}>
                        TPU
                      </div>
                      <div>
                        <strong className="block font-heading text-[0.95rem] text-navy">TPU Flexible (95A)</strong>
                        <p className="m-0 text-[0.8rem] text-plai-gray">1.75 mm &bull; Piezas elásticas, fundas y empaques industriales.</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-4 rounded-xl bg-[#F4F6F9] p-4 transition-transform hover:-translate-y-0.5 border border-black/[0.04]">
                      <div className="size-10 shrink-0 rounded-full shadow-[inset_0_2px_4px_rgba(0,0,0,0.1)] flex items-center justify-center font-bold text-xs text-white" style={{ backgroundColor: '#475569' }}>
                        ABS
                      </div>
                      <div>
                        <strong className="block font-heading text-[0.95rem] text-navy">ABS / ASA</strong>
                        <p className="m-0 text-[0.8rem] text-plai-gray">1.75 mm &bull; Cabina cerrada Bambu Lab con filtro de carbón activo.</p>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-black/[0.08] bg-white p-8 shadow-[0_8px_30px_rgba(0,0,0,0.03)] md:p-10">
                  <div className="mb-6 flex items-center gap-4">
                    <Layers className="size-8 shrink-0" style={{ color: meta.color }} />
                    <h2 className="font-heading text-2xl font-extrabold tracking-[-0.02em] text-navy sm:text-[1.8rem]">Recomendaciones de Impresión</h2>
                  </div>
                  <ul className="mt-4 flex list-none flex-col gap-5 p-0">
                    <li className="relative pl-6 text-[0.95rem] leading-[1.6] text-plai-gray before:absolute before:left-0 before:top-0 before:font-bold before:text-plai before:content-['✓']"><strong className="text-navy">Formatos admitidos:</strong> Exporta tu modelo en formato .STL, .OBJ o .3MF listo para laminar.</li>
                    <li className="relative pl-6 text-[0.95rem] leading-[1.6] text-plai-gray before:absolute before:left-0 before:top-0 before:font-bold before:text-plai before:content-['✓']"><strong className="text-navy">Verifica las normales:</strong> Asegúrate de que tu malla sea &quot;manifold&quot; (cerrada herméticamente) y sin caras invertidas.</li>
                    <li className="relative pl-6 text-[0.95rem] leading-[1.6] text-plai-gray before:absolute before:left-0 before:top-0 before:font-bold before:text-plai before:content-['✓']"><strong className="text-navy">Soportes y orientación:</strong> Orienta la pieza para reducir voladizos y ahorrar tiempo y filamento.</li>
                    <li className="relative pl-6 text-[0.95rem] leading-[1.6] text-plai-gray before:absolute before:left-0 before:top-0 before:font-bold before:text-plai before:content-['✓']"><strong className="text-navy">Tolerancias de ensamble:</strong> Deja al menos 0.2 mm a 0.3 mm de separación para piezas que deban embonar.</li>
                  </ul>
                </div>
              </div>

              <div className="rounded-2xl border border-black/[0.08] bg-white p-8 shadow-[0_8px_30px_rgba(0,0,0,0.03)] md:p-10">
                <div className="mb-6 flex items-center gap-4">
                  <Printer className="size-8 shrink-0" style={{ color: meta.color }} />
                  <div>
                    <h2 className="font-heading text-2xl font-extrabold tracking-[-0.02em] text-navy sm:text-[1.8rem]">Solicitud de Impresión 3D</h2>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700">
                      <Sparkles size={13} /> Servicio Gratuito &bull; Trae tu Filamento
                    </span>
                  </div>
                </div>
                <div className="mt-4 flex flex-col gap-6">
                  <p className="text-base text-plai-gray">
                    ¿Tienes un archivo 3D listo pero necesitas que el equipo técnico valide el laminado y prepare la impresora? Registra tu solicitud. El servicio y el uso de las máquinas son totalmente gratuitos para la comunidad.
                  </p>

                  <div className="flex items-start gap-3 rounded-xl border border-sky-100 bg-sky-50/70 p-4 text-xs text-sky-900">
                    <AlertCircle className="size-5 shrink-0 text-sky-600 mt-0.5" />
                    <div>
                      <strong>Compromiso del Usuario:</strong> No se realizan cobros por horas de máquina ni por servicio. El solicitante debe presentarse en el laboratorio con su bobina de filamento compatible de 1.75 mm en buenas condiciones de conservación.
                    </div>
                  </div>

                  {quoteSubmitted ? (
                    <div role="alert" className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-emerald-800 animate-pop-in">
                      <div className="flex items-start gap-4">
                        <CheckCircle2 size={32} className="shrink-0 text-emerald-600" />
                        <div>
                          <h3 className="font-heading font-bold text-emerald-900">
                            ¡Solicitud de impresión registrada con éxito! {printFolio ? `(${printFolio})` : ''}
                          </h3>
                          <p className="mt-1 text-sm text-emerald-700">
                            Tu solicitud quedó vinculada al panel administrativo y a tu cuenta institucional. El equipo técnico de manufactura aditiva de PLAi revisará la geometría de tu archivo y confirmará tu horario.
                          </p>
                        </div>
                      </div>
                      <Link
                        href="/usuario/prestamos"
                        className="shrink-0 rounded-full bg-[#ed8d1b] px-5 py-2.5 font-heading text-xs font-bold text-white shadow-sm hover:bg-[#d67a10]"
                      >
                        Ver en Mis Solicitudes
                      </Link>
                    </div>
                  ) : (
                    <form
                      className="flex flex-col gap-5 rounded-xl bg-[#F4F6F9] p-6"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (status === 'unauthenticated') {
                          router.push('/login?callbackUrl=/categoria/fabricacion-digital');
                          return;
                        }
                        setPrintError(null);
                        const fd = new FormData(e.currentTarget);
                        const selectedPrinterId = String(fd.get('printerId') || '').trim();
                        const fecha = String(fd.get('fecha') || '').trim();
                        const horaInicio = String(fd.get('horaInicio') || '').trim();
                        const horaFin = String(fd.get('horaFin') || '').trim();
                        const filamento = String(fd.get('filamento') || '');
                        const marcaColor = String(fd.get('marcaColor') || '').trim();
                        const nombreArchivo = String(fd.get('nombreArchivo') || '').trim();
                        const notas = String(fd.get('notas') || '').trim();
                        const acceptPrivacy = fd.get('acceptPrivacy') === 'on';

                        const printerDevice =
                          operativePrinters.find((d) => d.id === selectedPrinterId) ||
                          operativePrinters.find((d) => d.status === 'Disponible') ||
                          operativePrinters[0];

                        if (!printerDevice) {
                          setPrintError(
                            'Actualmente no hay impresoras 3D operativas registradas en el inventario para recibir solicitudes.'
                          );
                          return;
                        }

                        if (!fecha || isMexicoWeekendYmd(fecha)) {
                          setPrintError(
                            'El taller de impresión 3D atiende de lunes a viernes. Selecciona un día hábil.'
                          );
                          return;
                        }

                        const rangeCheck = validateTimeRange(
                          horaInicio,
                          horaFin,
                          maxReservationHours * 60
                        );
                        if (!rangeCheck.valid) {
                          setPrintError(
                            rangeCheck.reason === 'too-long'
                              ? `La duración máxima por sesión es de ${maxReservationHours} hora(s).`
                              : 'La hora de fin debe ser posterior a la hora de inicio.'
                          );
                          return;
                        }

                        setIsSubmittingPrint(true);
                        const fileRefNote = nombreArchivo
                          ? `Archivo de referencia (entrega presencial en USB): ${nombreArchivo}. `
                          : '';

                        try {
                          const res = await fetch('/api/reservas', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              deviceId: printerDevice.id,
                              userName: session?.user?.name || 'Investigador / Alumno PLAi',
                              userEmail: session?.user?.email || undefined,
                              userInstitution: 'Comunidad Maker PLAi',
                              date: fecha,
                              startTime: horaInicio,
                              endTime: horaFin,
                              activity: `[IMPRESIÓN 3D - TRAE TU FILAMENTO] Material: ${filamento} (${marcaColor})`,
                              notes:
                                `${fileRefNote}${notas || `Impresión 3D con filamento ${filamento} (${marcaColor})`}`.trim(),
                              acceptPrivacy,
                            }),
                          });
                          const json = await res.json().catch(() => null);
                          if (!res.ok || !json?.success) {
                            const firstErr = json?.errors
                              ? Object.values(json.errors).flat()[0]
                              : null;
                            setPrintError(
                              (firstErr as string) ||
                                json?.message ||
                                'No fue posible registrar la solicitud de impresión 3D.'
                            );
                            setIsSubmittingPrint(false);
                            return;
                          }
                          const serverFolio = json.data?.reserva?.folio || json.data?.id;
                          if (!serverFolio) {
                            setPrintError(
                              'El servidor no devolvió un folio oficial. Verifica en Mis Solicitudes antes de reintentar.'
                            );
                            setIsSubmittingPrint(false);
                            return;
                          }
                          setPrintFolio(serverFolio);
                          setQuoteSubmitted(true);
                        } catch {
                          setPrintError(
                            'No se pudo establecer conexión con el servidor. Intenta nuevamente.'
                          );
                        } finally {
                          setIsSubmittingPrint(false);
                        }
                      }}
                    >
                      {printError && (
                        <div
                          role="alert"
                          className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs font-semibold text-rose-800"
                        >
                          <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-600" />
                          <span>{printError}</span>
                        </div>
                      )}

                      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900">
                        <strong>Entrega del modelo 3D:</strong> Por seguridad y validación de laminado en vivo, tu archivo <code>.stl</code>, <code>.obj</code> o <code>.3mf</code> no se sube al servidor web; deberás traerlo en memoria USB (junto con tu bobina de filamento) el día de tu cita en el FabLab.
                      </div>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="flex flex-col gap-2">
                          <label className="font-heading text-[0.9rem] font-bold text-navy">Impresora 3D *</label>
                          <select
                            name="printerId"
                            required
                            className="w-full cursor-pointer rounded-xl border border-black/[0.08] bg-white px-4 py-3 font-body text-[0.9rem] text-navy outline-none focus:border-plai"
                          >
                            {operativePrinters.length > 0 ? (
                              operativePrinters.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name} ({p.inventoryNumber}) — {p.status}
                                </option>
                              ))
                            ) : (
                              <option value="">No hay impresoras 3D operativas disponibles</option>
                            )}
                          </select>
                        </div>
                        <div className="flex flex-col gap-2">
                          <label className="font-heading text-[0.9rem] font-bold text-navy">Nombre del archivo 3D (referencia)</label>
                          <input
                            name="nombreArchivo"
                            type="text"
                            placeholder="Ej. carcasa_sensor_v2.stl (traer en USB)"
                            className="w-full rounded-xl border border-black/[0.08] bg-white px-4 py-3 font-body text-[0.9rem] text-navy outline-none focus:border-plai"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <div className="flex flex-col gap-2">
                          <label className="font-heading text-[0.9rem] font-bold text-navy">Fecha deseada (Lun–Vie) *</label>
                          <input
                            name="fecha"
                            type="date"
                            required
                            defaultValue={getNextMexicoBusinessDayYmd()}
                            min={getMexicoTodayYmd()}
                            max={addDaysToYmd(getMexicoTodayYmd(), maxAdvanceDays)}
                            className="w-full rounded-xl border border-black/[0.08] bg-white px-4 py-3 font-body text-[0.9rem] text-navy outline-none focus:border-plai"
                          />
                        </div>
                        <div className="flex flex-col gap-2">
                          <label className="font-heading text-[0.9rem] font-bold text-navy">Hora inicio *</label>
                          <input
                            name="horaInicio"
                            type="time"
                            required
                            defaultValue="10:00"
                            min="09:00"
                            max="18:00"
                            className="w-full rounded-xl border border-black/[0.08] bg-white px-4 py-3 font-body text-[0.9rem] text-navy outline-none focus:border-plai"
                          />
                        </div>
                        <div className="flex flex-col gap-2">
                          <label className="font-heading text-[0.9rem] font-bold text-navy">Hora fin (máx. {maxReservationHours} h) *</label>
                          <input
                            name="horaFin"
                            type="time"
                            required
                            defaultValue="12:00"
                            min="09:30"
                            max="19:00"
                            className="w-full rounded-xl border border-black/[0.08] bg-white px-4 py-3 font-body text-[0.9rem] text-navy outline-none focus:border-plai"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="flex flex-col gap-2">
                          <label className="font-heading text-[0.9rem] font-bold text-navy">Filamento que traerás *</label>
                          <select name="filamento" className="w-full cursor-pointer rounded-xl border border-black/[0.08] bg-white px-4 py-3 font-body text-[0.9rem] text-navy outline-none focus:border-plai">
                            <option>PLA (1.75 mm)</option>
                            <option>PLA+ (1.75 mm)</option>
                            <option>PETG (1.75 mm)</option>
                            <option>TPU Flexible 95A (1.75 mm)</option>
                            <option>ABS / ASA (1.75 mm)</option>
                          </select>
                        </div>
                        <div className="flex flex-col gap-2">
                          <label className="font-heading text-[0.9rem] font-bold text-navy">Marca y Color del filamento *</label>
                          <input name="marcaColor" type="text" placeholder="Ej. eSUN PLA+ Blanco, Polymaker PETG Gris..." className="w-full rounded-xl border border-black/[0.08] bg-white px-4 py-3 font-body text-[0.9rem] text-navy outline-none focus:border-plai" required />
                        </div>
                      </div>
                      <div className="flex flex-col gap-2">
                        <label className="font-heading text-[0.9rem] font-bold text-navy">Parámetros de impresión sugeridos o notas</label>
                        <textarea name="notas" className="w-full rounded-xl border border-black/[0.08] bg-white px-4 py-3 font-body text-[0.9rem] outline-none focus:border-plai" placeholder="Ej. Relleno al 20% giroidal, 4 paredes para resistencia, orientación vertical..." rows={3}></textarea>
                      </div>
                      <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-black/[0.06] bg-white px-4 py-3 text-xs font-medium text-navy">
                        <input
                          type="checkbox"
                          name="acceptPrivacy"
                          required
                          defaultChecked={false}
                          className="size-4 cursor-pointer accent-[#ed8d1b]"
                        />
                        <span>Acepto el Aviso de Privacidad institucional y el compromiso de llevar mi archivo 3D en USB y mi propia bobina de filamento.</span>
                      </label>
                      <button type="submit" disabled={isSubmittingPrint || operativePrinters.length === 0} className="mt-2 cursor-pointer self-start rounded-xl bg-[#ed8d1b] px-6 py-3 font-heading text-base font-bold text-white transition-all hover:-translate-y-0.5 hover:bg-[#d67a10] shadow-md disabled:opacity-60">
                        {isSubmittingPrint ? 'Registrando solicitud...' : 'Enviar Solicitud de Impresión (Trae tu Filamento)'}
                      </button>
                    </form>
                  )}
                </div>
              </div>

            </div>
          )}
        </div>
      </div>

      {/* Modal de ficha de equipo (con botón de reserva interno) */}
      {deviceForDetails && (
        <EquipmentDetailModal
          device={deviceForDetails}
          onClose={() => setSelectedDetailsId(null)}
          onReserve={(id) => { setSelectedDetailsId(null); setSelectedReserveId(id); }}
        />
      )}

      {/* Formulario de reserva */}
      {deviceForReserve && (
        <ReservationForm
          device={deviceForReserve}
          onClose={() => setSelectedReserveId(null)}
        />
      )}
    </div>
  );
}
