'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { AppItem } from '../../lib/mockData';

const platformIcon: Record<string, string> = {
  'Meta Quest': '🥽',
  'PC': '💻',
  'Meta Quest + PC': '🎮',
};

const PREVIEW_COUNT = 8;

export default function AppCarousel() {
  const [apps, setApps] = useState<AppItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  const preview = apps.slice(0, PREVIEW_COUNT);

  return (
    <div className="border-t border-dashed border-black/[0.08] bg-[#F4F6F9] py-12">
      <div className="mx-auto max-w-[1200px] px-6">
        <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="mb-1 font-heading text-[1.4rem] font-extrabold text-navy">
              Catálogo de Software y Aplicaciones
            </h2>
            <p className="text-sm text-plai-muted">
              Juegos educativos e inmersivos para Meta Quest VR y PC disponibles en PLAi
            </p>
          </div>
          <Link
            href="/aplicaciones"
            className="mt-1 inline-flex shrink-0 items-center gap-[0.4rem] whitespace-nowrap font-heading text-[0.88rem] font-bold text-plai transition-all duration-[250ms] hover:gap-[0.6rem] hover:text-navy"
          >
            Ver catálogo completo <ArrowRight size={15} />
          </Link>
        </div>

        {loading ? (
          <div className="flex items-stretch gap-5 overflow-x-auto px-1 pb-5 pt-2">
            {[1, 2, 3, 4].map((idx) => (
              <div
                key={idx}
                className="h-[230px] w-[260px] shrink-0 animate-pulse rounded-2xl border border-black/[0.06] bg-white p-5"
              >
                <div className="mb-3 size-12 rounded-xl bg-slate-100" />
                <div className="mb-2 h-4 w-3/4 rounded bg-slate-100" />
                <div className="h-3 w-full rounded bg-slate-100" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-6 py-8 text-center text-sm font-medium text-rose-800"
          >
            {error}
          </div>
        ) : preview.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-black/[0.1] bg-white px-6 py-10 text-center text-sm text-plai-muted">
            Aún no hay aplicaciones registradas en el catálogo.
          </div>
        ) : (
        <div className="flex items-stretch gap-5 overflow-x-auto px-1 pb-5 pt-2 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {preview.map((app) => {
            const visual = app.imageUrl || app.iconUrl || '🎮';
            return (
              <div
                key={app.id}
                className="w-[260px] shrink-0 rounded-2xl border border-black/[0.08] bg-white transition-all duration-[250ms] hover:-translate-y-1 hover:border-plai/40 hover:shadow-[0_10px_30px_rgba(27,54,93,0.08)]"
              >
                <div className="flex h-full flex-col gap-[0.9rem] p-5">
                  <div className="flex size-[48px] items-center justify-center rounded-[12px] bg-[#F4F6F9] overflow-hidden p-1 border border-black/[0.04]">
                    {visual.startsWith('/') || visual.startsWith('http') || visual.startsWith('data:image') ? (
                      <img src={visual} alt={app.name} className="size-full object-cover rounded-lg" />
                    ) : (
                      <span className="text-[1.6rem] leading-none">{visual}</span>
                    )}
                  </div>
                  <div className="flex flex-1 flex-col gap-[0.3rem]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-heading text-[0.65rem] font-extrabold uppercase tracking-[0.06em] text-plai">
                        {app.category}
                      </span>
                      <span className="font-heading text-[0.65rem] font-semibold text-plai-muted">
                        {platformIcon[app.platform] || '🎮'} {app.platform}
                      </span>
                    </div>
                    <h3 className="font-heading text-base font-extrabold leading-[1.2] text-navy">
                      {app.name}
                    </h3>
                    <p className="m-0 text-[0.75rem] text-plai-muted">{app.developer}</p>
                    <p className="flex-1 text-[0.8rem] leading-[1.5] text-plai-gray line-clamp-3">{app.description}</p>
                    <span className="mt-auto inline-block w-fit rounded-full border border-black/[0.08] bg-[#F4F6F9] px-[0.6rem] py-[0.15rem] text-[0.7rem] font-semibold text-plai-muted">
                      👤 {app.ageRating}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        )}

        <div className="mt-6 flex justify-center">
          <Link
            href="/aplicaciones"
            className="inline-flex items-center gap-2 rounded-full bg-[#ed8d1b] px-8 py-3 font-heading text-[0.9rem] font-bold text-white shadow-sm transition-all duration-[250ms] hover:gap-3 hover:bg-[#d67a10]"
          >
            Ver las {apps.length} aplicaciones disponibles <ArrowRight size={15} />
          </Link>
        </div>
      </div>
    </div>
  );
}
