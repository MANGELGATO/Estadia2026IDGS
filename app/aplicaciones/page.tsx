'use client';

import Link from 'next/link';
import { AppItem } from '../../lib/mockData';
import { ArrowLeft } from 'lucide-react';
import { useState, useEffect } from 'react';

const platformIcon: Record<string, string> = {
  'Meta Quest': '🥽',
  'PC': '💻',
  'Meta Quest + PC': '🎮',
};

const categoryColors: Record<string, { color: string; bg: string }> = {
  'Juego Educativo':     { color: '#059669', bg: 'rgba(16,185,129,0.1)' },
  'Experiencia VR':      { color: '#1e5ca7', bg: 'rgba(30,92,167,0.1)' },
  'Simulación':          { color: '#ed8d1b', bg: 'rgba(237,141,27,0.1)' },
  'Juego Interactivo':   { color: '#0086ff', bg: 'rgba(0,134,255,0.1)' },
  'Arte y Creatividad':  { color: '#0284c7', bg: 'rgba(2,132,199,0.1)' },
  'Ciencia y Naturaleza':{ color: '#0891B2', bg: 'rgba(6,182,212,0.1)'  },
  'Deportes VR':         { color: '#65A30D', bg: 'rgba(132,204,22,0.1)' },
};

const ALL_PLATFORMS = ['Todas', 'Meta Quest', 'PC', 'Meta Quest + PC'];

export default function AplicacionesPage() {
  const [apps, setApps] = useState<AppItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterPlatform, setFilterPlatform] = useState('Todas');

  useEffect(() => {
    let active = true;
    fetch('/api/aplicaciones')
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success || !Array.isArray(json.data)) {
          throw new Error(json?.message || 'No se pudo cargar el catálogo de aplicaciones.');
        }
        return json.data as AppItem[];
      })
      .then((rows) => {
        if (active) {
          setApps(rows.filter((a) => a.status !== 'Inactiva'));
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setApps([]);
          setError(err instanceof Error ? err.message : 'Error de conexión al consultar aplicaciones.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filtered = filterPlatform === 'Todas'
    ? apps
    : apps.filter(a => a.platform === filterPlatform || a.platform.includes(filterPlatform));

  return (
    <div>
      {/* Hero */}
      <div className="relative overflow-hidden bg-gradient-to-br from-navy via-[#162e50] to-[#0086ff] pb-[4.5rem] pt-16 text-white after:absolute after:-bottom-px after:inset-x-0 after:h-10 after:bg-[#F4F6F9] after:[clip-path:ellipse(55%_100%_at_50%_100%)]">
        <div className="mx-auto max-w-[1200px] px-6">
          <Link href="/" className="mb-6 inline-flex items-center gap-[0.4rem] font-heading text-[0.9rem] font-semibold text-white/80 transition-colors hover:text-white">
            <ArrowLeft size={18} /> Volver al inicio
          </Link>
          <h1 className="mb-3 font-heading text-4xl font-black leading-none tracking-[-0.04em] sm:text-5xl">Catálogo de Aplicaciones</h1>
          <p className="mb-8 max-w-[560px] text-[1.05rem] leading-[1.7] opacity-90">
            Juegos educativos e inmersivos para Meta Quest VR y PC disponibles en PLAi.
            Experiencias interactivas pensadas para niños y jóvenes.
          </p>
          <div className="flex flex-wrap gap-6">
            <span className="rounded-full border border-white/20 bg-white/[0.12] px-4 py-[0.4rem] font-heading text-[0.9rem] font-semibold">
              🥽 {apps.filter(a => a.platform.includes('Meta Quest')).length} apps para Meta Quest
            </span>
            <span className="rounded-full border border-white/20 bg-white/[0.12] px-4 py-[0.4rem] font-heading text-[0.9rem] font-semibold">
              💻 {apps.filter(a => a.platform.includes('PC')).length} apps para PC
            </span>
            <span className="rounded-full border border-white/20 bg-white/[0.12] px-4 py-[0.4rem] font-heading text-[0.9rem] font-semibold">
              🎓 {apps.filter(a => a.category === 'Juego Educativo' || a.category === 'Ciencia y Naturaleza').length} educativas
            </span>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="bg-[#F4F6F9] pb-20 pt-12">
        <div className="mx-auto max-w-[1200px] px-6">

          {/* Platform Filters */}
          <div className="mb-8 flex flex-wrap items-center gap-2">
            {ALL_PLATFORMS.map(p => (
              <button
                key={p}
                className={`whitespace-nowrap rounded-full border px-4 py-[0.45rem] font-heading text-[0.82rem] font-semibold transition-all duration-200 ${
                  filterPlatform === p
                    ? 'border-[#ed8d1b] bg-[#ed8d1b] text-white shadow-[0_2px_8px_rgba(237,141,27,0.25)]'
                    : 'border-black/[0.08] bg-white text-plai-gray hover:border-[#ed8d1b] hover:text-[#ed8d1b]'
                }`}
                onClick={() => setFilterPlatform(p)}
              >
                {p === 'Meta Quest' ? '🥽 ' : p === 'PC' ? '💻 ' : p === 'Meta Quest + PC' ? '🎮 ' : ''}
                {p}
              </button>
            ))}
            <span className="ml-auto font-heading text-[0.8rem] font-semibold text-plai-muted">{filtered.length} aplicaciones</span>
          </div>

          {/* Grid */}
          {loading ? (
            <div className="grid grid-cols-1 gap-5 min-[600px]:grid-cols-2 min-[900px]:grid-cols-3">
              {[1, 2, 3, 4, 5, 6].map((idx) => (
                <div
                  key={idx}
                  className="h-[180px] animate-pulse rounded-2xl border border-black/[0.06] bg-white p-5"
                >
                  <div className="mb-3 h-5 w-1/2 rounded bg-slate-100" />
                  <div className="mb-2 h-3 w-full rounded bg-slate-100" />
                  <div className="h-3 w-2/3 rounded bg-slate-100" />
                </div>
              ))}
            </div>
          ) : error ? (
            <div
              role="alert"
              className="rounded-2xl border border-rose-200 bg-rose-50 p-10 text-center text-sm font-medium text-rose-800"
            >
              {error}
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-black/[0.1] bg-white p-12 text-center text-sm text-plai-muted">
              No hay aplicaciones disponibles para el filtro seleccionado.
            </div>
          ) : (
          <div className="grid grid-cols-1 gap-5 min-[600px]:grid-cols-2 min-[900px]:grid-cols-3">
            {filtered.map(app => {
              const catStyle = categoryColors[app.category] || { color: '#6B7280', bg: 'rgba(107,114,128,0.1)' };
              const visual = app.imageUrl || app.iconUrl || '🎮';
              return (
                <div key={app.id} className="flex items-start gap-4 rounded-2xl border border-black/[0.08] bg-white p-5 transition-all duration-200 hover:-translate-y-1 hover:border-plai/40 hover:shadow-[0_12px_32px_rgba(27,54,93,0.07)]">
                  <div className="flex size-[50px] shrink-0 items-center justify-center rounded-xl bg-[#F4F6F9] text-[1.75rem] overflow-hidden p-1 border border-black/[0.04]">
                    {visual.startsWith('/') || visual.startsWith('http') || visual.startsWith('data:image') ? (
                      <img src={visual} alt={app.name} className="size-full object-cover rounded-lg" />
                    ) : (
                      visual
                    )}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-[0.3rem]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className="rounded-full px-[0.55rem] py-[0.15rem] font-heading text-[0.65rem] font-extrabold uppercase tracking-[0.06em]"
                        style={{ color: catStyle.color, background: catStyle.bg }}
                      >
                        {app.category}
                      </span>
                      <span className="whitespace-nowrap font-heading text-[0.65rem] font-semibold text-plai-muted">
                        {platformIcon[app.platform] || '🎮'} {app.platform}
                      </span>
                    </div>
                    <h3 className="font-heading text-base font-extrabold leading-[1.2] text-navy">{app.name}</h3>
                    <p className="m-0 text-[0.75rem] text-plai-muted">{app.developer}</p>
                    <p className="text-[0.82rem] leading-[1.5] text-plai-gray line-clamp-3">{app.description}</p>
                    <div className="mt-2">
                      <span className="inline-block rounded-full border border-black/[0.08] bg-[#F4F6F9] px-[0.65rem] py-[0.15rem] text-[0.7rem] font-semibold text-plai-muted">👤 {app.ageRating}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          )}
        </div>
      </div>
    </div>
  );
}
