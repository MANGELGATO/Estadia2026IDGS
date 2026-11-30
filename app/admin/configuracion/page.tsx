"use client";

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { RiSaveLine, RiExternalLinkLine } from 'react-icons/ri';
import { invalidatePublicSystemConfigCache } from '../../../lib/publicConfigClient';

type Config = {
  labName: string;
  labLocation: string;
  adminEmail: string;
  maintenanceAlertDays: number;
  maxReservationHours: number;
  maxAdvanceDays: number;
};

type LiveCategory = {
  id: string;
  name: string;
  color?: string;
};

const defaultEstados = [
  { nombre: 'Disponible',       color: '#059669' },
  { nombre: 'Reservado',        color: '#4F46E5' },
  { nombre: 'En uso',           color: '#3B82F6' },
  { nombre: 'En mantenimiento', color: '#D97706' },
  { nombre: 'Fuera de servicio', color: '#DC2626' },
  { nombre: 'No disponible',    color: '#6B7280' },
];

export default function ConfiguracionPage() {
  const [config, setConfig] = useState<Config>({
    labName: 'PLAi — Laboratorio de Innovación, Robótica y Tecnologías Inmersivas',
    labLocation: 'Torre C, Ciudad Creativa Digital, Guadalajara, Jalisco',
    adminEmail: 'plai.ayuda@plai.mx',
    maintenanceAlertDays: 30,
    maxReservationHours: 2,
    maxAdvanceDays: 14,
  });
  const [liveCategorias, setLiveCategorias] = useState<LiveCategory[]>([]);
  const [savedMsg, setSavedMsg] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([fetch('/api/configuracion'), fetch('/api/categorias')])
      .then(async ([cfgRes, catRes]) => {
        if (!active) return;
        if (cfgRes.ok) {
          const json = await cfgRes.json().catch(() => null);
          if (json?.success && json.data) {
            const { categorias: _ignored, ...rest } = json.data;
            void _ignored;
            setConfig((prev) => ({ ...prev, ...rest }));
          }
        }
        if (catRes.ok) {
          const catJson = await catRes.json().catch(() => null);
          if (catJson?.success && Array.isArray(catJson.categories)) {
            setLiveCategorias(catJson.categories);
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/configuracion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      if (res.ok) {
        invalidatePublicSystemConfigCache();
        setSavedMsg('✅ Configuración guardada y sincronizada en el servidor');
        setTimeout(() => setSavedMsg(''), 3500);
      } else {
        const json = await res.json().catch(() => null);
        setSavedMsg(`❌ ${json?.message || 'Error al guardar configuración'}`);
      }
    } catch {
      setSavedMsg('❌ Error al guardar configuración');
    }
  };

  return (
    <div className="flex animate-pop-in flex-col">
      <div className="mb-8">
        <h1 className="mb-1 font-heading text-3xl font-extrabold text-navy">Configuración</h1>
        <p className="text-sm text-plai-muted md:text-base">Ajusta los parámetros generales del sistema PLAi</p>
      </div>

      <form onSubmit={handleSave}>
        {/* General */}
        <div className="mb-6 rounded-2xl border border-black/[0.06] bg-white p-6 shadow-plai-sm md:p-7">
          <h2 className="mb-5 border-b border-gray-100 pb-3 font-heading text-base font-bold text-navy">🏢 Información General</h2>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div className="flex flex-col gap-1.5 md:col-span-2">
              <label className="text-xs font-bold uppercase tracking-wider text-navy">Nombre del Laboratorio</label>
              <input
                type="text"
                className="w-full rounded-lg border border-gray-300 bg-gray-50/50 px-3.5 py-2.5 text-sm text-gray-800 transition-all focus:border-plai focus:bg-white focus:outline-none focus:ring-2 focus:ring-plai/20"
                value={config.labName}
                onChange={e => setConfig({ ...config, labName: e.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-navy">Ubicación</label>
              <input
                type="text"
                className="w-full rounded-lg border border-gray-300 bg-gray-50/50 px-3.5 py-2.5 text-sm text-gray-800 transition-all focus:border-plai focus:bg-white focus:outline-none focus:ring-2 focus:ring-plai/20"
                value={config.labLocation}
                onChange={e => setConfig({ ...config, labLocation: e.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-navy">Correo Administrativo</label>
              <input
                type="email"
                className="w-full rounded-lg border border-gray-300 bg-gray-50/50 px-3.5 py-2.5 text-sm text-gray-800 transition-all focus:border-plai focus:bg-white focus:outline-none focus:ring-2 focus:ring-plai/20"
                value={config.adminEmail}
                onChange={e => setConfig({ ...config, adminEmail: e.target.value })}
              />
            </div>
          </div>
        </div>

        {/* Reservations */}
        <div className="mb-6 rounded-2xl border border-black/[0.06] bg-white p-6 shadow-plai-sm md:p-7">
          <h2 className="mb-5 border-b border-gray-100 pb-3 font-heading text-base font-bold text-navy">📅 Configuración de Reservaciones</h2>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-navy">Máx. horas por reservación</label>
              <input
                type="number"
                className="w-full rounded-lg border border-gray-300 bg-gray-50/50 px-3.5 py-2.5 text-sm text-gray-800 transition-all focus:border-plai focus:bg-white focus:outline-none focus:ring-2 focus:ring-plai/20"
                min={1} max={24}
                value={config.maxReservationHours}
                onChange={e => setConfig({ ...config, maxReservationHours: Number(e.target.value) })}
              />
              <span className="text-xs text-plai-muted">Límite en horas para una sola reservación</span>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-navy">Máx. días de anticipación</label>
              <input
                type="number"
                className="w-full rounded-lg border border-gray-300 bg-gray-50/50 px-3.5 py-2.5 text-sm text-gray-800 transition-all focus:border-plai focus:bg-white focus:outline-none focus:ring-2 focus:ring-plai/20"
                min={1} max={90}
                value={config.maxAdvanceDays}
                onChange={e => setConfig({ ...config, maxAdvanceDays: Number(e.target.value) })}
              />
              <span className="text-xs text-plai-muted">¿Con cuántos días de anticipación se puede reservar?</span>
            </div>
          </div>
          <p className="mt-4 rounded-lg border border-blue-100 bg-blue-50/50 px-3.5 py-2.5 text-xs text-plai-gray">
            Política institucional fija: todas las solicitudes de préstamo requieren validación y aprobación manual por parte del equipo de PLAi, y el catálogo de equipamiento permanece visible públicamente.
          </p>
        </div>

        {/* Maintenance */}
        <div className="mb-6 rounded-2xl border border-black/[0.06] bg-white p-6 shadow-plai-sm md:p-7">
          <h2 className="mb-5 border-b border-gray-100 pb-3 font-heading text-base font-bold text-navy">🔧 Alertas de Mantenimiento</h2>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-navy">Alerta preventiva (días)</label>
              <input
                type="number"
                className="w-full rounded-lg border border-gray-300 bg-gray-50/50 px-3.5 py-2.5 text-sm text-gray-800 transition-all focus:border-plai focus:bg-white focus:outline-none focus:ring-2 focus:ring-plai/20"
                min={7} max={365}
                value={config.maintenanceAlertDays}
                onChange={e => setConfig({ ...config, maintenanceAlertDays: Number(e.target.value) })}
              />
              <span className="text-xs text-plai-muted">Número de días antes del vencimiento para generar una alerta de mantenimiento</span>
            </div>
          </div>
        </div>

        {/* Categories (sincronizadas desde la colección real de Directus) */}
        <div className="mb-6 rounded-2xl border border-black/[0.06] bg-white p-6 shadow-plai-sm md:p-7">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
            <div>
              <h2 className="font-heading text-base font-bold text-navy">🏷️ Categorías de Recursos</h2>
              <p className="text-xs text-plai-muted">
                Las categorías activas se administran desde el módulo dedicado de Categorías en Directus.
              </p>
            </div>
            <Link
              href="/admin/categorias"
              className="inline-flex items-center gap-1.5 rounded-lg border border-plai/30 bg-plai/10 px-3.5 py-2 font-heading text-xs font-bold text-plai transition-colors hover:bg-plai hover:text-white"
            >
              Administrar categorías <RiExternalLinkLine />
            </Link>
          </div>
          <div className="flex flex-wrap gap-2">
            {liveCategorias.length > 0 ? (
              liveCategorias.map((cat) => (
                <span
                  key={cat.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-plai/20 bg-plai/10 px-3 py-1 text-xs font-semibold text-plai"
                >
                  {cat.name}
                </span>
              ))
            ) : (
              <span className="text-xs text-plai-muted">
                No se pudieron cargar las categorías desde el servidor.
              </span>
            )}
          </div>
        </div>

        {/* Equipment States */}
        <div className="mb-6 rounded-2xl border border-black/[0.06] bg-white p-6 shadow-plai-sm md:p-7">
          <h2 className="mb-2 font-heading text-base font-bold text-navy">🚦 Estados de Equipos</h2>
          <p className="mb-4 text-xs text-plai-muted">Estados predefinidos del sistema para clasificar el inventario</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
            {defaultEstados.map(e => (
              <div key={e.nombre} className="flex items-center gap-2.5 rounded-lg border border-black/[0.04] bg-gray-50 p-2.5 text-xs text-navy">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: e.color }} />
                <span className="font-medium">{e.nombre}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Save */}
        <div className="sticky bottom-4 z-20 mt-2 flex items-center justify-end gap-4 rounded-2xl border border-black/[0.08] bg-white/95 p-4 shadow-xl backdrop-blur-md md:p-5">
          {savedMsg && <span className="animate-pop-in text-sm font-semibold text-emerald-600">{savedMsg}</span>}
          <button type="submit" className="flex cursor-pointer items-center gap-2 rounded-xl bg-[#ed8d1b] px-6 py-2.5 font-heading text-sm font-bold text-white shadow-[0_4px_12px_rgba(237,141,27,0.35)] transition-all hover:-translate-y-0.5 hover:bg-[#d67a10]">
            <RiSaveLine /> Guardar Configuración
          </button>
        </div>
      </form>
    </div>
  );
}
