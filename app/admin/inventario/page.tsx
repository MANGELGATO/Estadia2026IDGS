"use client";

import React, { useState, useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import DataTable, { Column } from '../../components/admin/DataTable';
import StatCard from '../../components/admin/StatCard';
import ConfirmDialog from '../../components/admin/ConfirmDialog';
import type { DeviceItem } from '../../../lib/mockData';
import type { BitacoraItem } from '../../../lib/db';
import { 
  RiArchiveLine, 
  RiCheckLine, 
  RiTimeLine, 
  RiToolsLine, 
  RiSearchLine, 
  RiFilter3Line,
  RiCloseLine,
  RiHardDriveLine,
  RiBarcodeLine,
  RiHistoryLine,
  RiCheckboxCircleLine,
  RiFileList3Line,
  RiUploadCloud2Line,
  RiExternalLinkLine
} from 'react-icons/ri';

function useIsMounted() {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );
}

const CATEGORIES = [
  'Todas las categorías',
  'Realidad Virtual',
  'Robótica',
  'Fabricación digital',
  'Drones',
  'Cómputo',
];

const STATUSES = [
  'Todos los estados',
  'Disponible',
  'En uso',
  'En mantenimiento',
  'Reservado',
  'Fuera de servicio',
  'No disponible',
];

const EMOJI_OPTIONS = ['🥽', '🦾', '🤖', '🖨️', '🚁', '💻', '⚙️', '📡', '🔩', '🔧', '⚡', '🔋', '🔌', '🏠', '🖥️', '📦'];

const DEVICE_TYPE_OPTIONS = [
  'Estándar',
  'Impresora 3D',
  'Escáner 3D',
  'CNC / Maquinado',
  'Láser',
  'Visor VR',
  'Robótica',
  'Dron',
  'Cómputo',
];

export default function InventarioPage() {
  const mounted = useIsMounted();
  const { data: session } = useSession();
  const isAdmin = session?.user?.role === 'admin';
  const [data, setData] = useState<DeviceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Todas las categorías');
  const [selectedStatus, setSelectedStatus] = useState('Todos los estados');
  
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<DeviceItem | null>(null);
  const [deletingEquipment, setDeletingEquipment] = useState<DeviceItem | null>(null);
  const [imagePreview, setImagePreview] = useState<string>('');
  const [pendingUploadedUrls, setPendingUploadedUrls] = useState<string[]>([]);

  const cleanupTempUploads = (urls: string[]) => {
    for (const url of urls) {
      if (url.startsWith('/api/media/')) {
        fetch(url, { method: 'DELETE' }).catch(() => {});
      }
    }
  };

  const handleCloseModal = () => {
    if (pendingUploadedUrls.length > 0) {
      cleanupTempUploads(pendingUploadedUrls);
      setPendingUploadedUrls([]);
    }
    setIsModalOpen(false);
  };

  // Historial real de uso obtenido desde /api/bitacora (Directus)
  const [bitacoraList, setBitacoraList] = useState<BitacoraItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [selectedHistoryEquipment, setSelectedHistoryEquipment] = useState<DeviceItem | null>(null);
  const [isGlobalHistoryOpen, setIsGlobalHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState('');

  // Cargar datos reales desde Directus (/api/equipos) sin fallback ficticio
  useEffect(() => {
    let active = true;
    fetch('/api/equipos')
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success || !Array.isArray(json.data)) {
          throw new Error(json?.message || 'No se pudo cargar el inventario desde Directus.');
        }
        return json.data as DeviceItem[];
      })
      .then((rows) => {
        if (active) {
          setData(rows);
          setLoadError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setData([]);
          setLoadError(
            err instanceof Error ? err.message : 'Error de conexión al consultar el inventario.'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Cargar bitácora real al abrir el modal de Historial de Uso
  useEffect(() => {
    if (!selectedHistoryEquipment && !isGlobalHistoryOpen) return;
    let active = true;
    setHistoryLoading(true);
    setHistoryError(null);
    fetch('/api/bitacora')
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success || !Array.isArray(json.data)) {
          throw new Error(json?.message || 'No se pudo cargar la bitácora de uso.');
        }
        return json.data as BitacoraItem[];
      })
      .then((rows) => {
        if (active) {
          setBitacoraList(rows);
          setHistoryError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setBitacoraList([]);
          setHistoryError(
            err instanceof Error ? err.message : 'Error de conexión al consultar bitácora.'
          );
        }
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedHistoryEquipment, isGlobalHistoryOpen]);

  // Filtrado de equipos
  const filteredData = data.filter((item) => {
    const matchCat = selectedCategory === 'Todas las categorías' || item.category === selectedCategory;
    const matchStatus = selectedStatus === 'Todos los estados' || item.status === selectedStatus;
    const q = search.toLowerCase().trim();
    const matchQuery = !q || 
      item.name.toLowerCase().includes(q) ||
      item.brand.toLowerCase().includes(q) ||
      item.model.toLowerCase().includes(q) ||
      item.inventoryNumber.toLowerCase().includes(q) ||
      (item.serialNumber && item.serialNumber.toLowerCase().includes(q)) ||
      (item.storage && item.storage.toLowerCase().includes(q));
    
    return matchCat && matchStatus && matchQuery;
  });

  // Estadísticas rápidas
  const totalEquipos = data.length;
  const disponibles = data.filter(d => d.status === 'Disponible').length;
  const enUso = data.filter(d => d.status === 'En uso' || d.status === 'Reservado').length;
  const mantenimiento = data.filter(d => d.status === 'En mantenimiento' || d.status === 'Fuera de servicio').length;

  const columns: Column<DeviceItem>[] = [
    {
      key: 'inventoryNumber',
      label: 'Cód. PLAi',
      render: (val: string) => (
        <span className="inline-flex items-center gap-1 rounded bg-plai/10 px-2 py-0.5 font-mono text-xs font-bold text-plai">
          <RiBarcodeLine size={13} />
          {val}
        </span>
      ),
    },
    {
      key: 'name',
      label: 'Equipo / Modelo',
      render: (_: unknown, item: DeviceItem) => (
        <div className="flex items-center gap-2.5">
          {item.imageUrl ? (
            <img
              src={item.imageUrl}
              alt={item.name}
              className="size-10 rounded-lg border border-black/[0.08] bg-slate-50 object-contain p-1 shrink-0 shadow-2xs"
            />
          ) : (
            <span className="text-xl shrink-0">{item.imageEmoji || '📦'}</span>
          )}
          <div>
            <span className="block font-heading font-semibold text-navy leading-tight">{item.name}</span>
            <span className="text-xs text-plai-muted">{item.brand} · {item.model}</span>
          </div>
        </div>
      ),
    },
    {
      key: 'serialNumber',
      label: 'No. Serie',
      render: (val?: string) => (
        <span className="font-mono text-xs text-gray-600">
          {val || 'N/A'}
        </span>
      ),
    },
    {
      key: 'category',
      label: 'Categoría',
      render: (val: string) => (
        <span className="inline-block rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
          {val}
        </span>
      ),
    },
    {
      key: 'storage',
      label: 'Almacenamiento',
      render: (val?: string) => (
        <span className="inline-flex items-center gap-1 text-xs text-slate-600">
          <RiHardDriveLine className="text-sky-600" />
          {val && val !== 'N/A' ? val : '—'}
        </span>
      ),
    },
    {
      key: 'location',
      label: 'Ubicación',
      render: (val: string) => (
        <span className="text-xs text-plai-gray truncate max-w-[160px] inline-block" title={val}>
          {val}
        </span>
      ),
    },
    { 
      key: 'status', 
      label: 'Estado',
      render: (value: string) => {
        let bg = 'rgba(16, 185, 129, 0.12)';
        let color = '#10B981';
        
        if (value === 'En mantenimiento') {
          bg = 'rgba(245, 158, 11, 0.12)';
          color = '#F59E0B';
        } else if (value === 'En uso' || value === 'Reservado') {
          bg = 'rgba(249, 115, 22, 0.12)';
          color = '#EA580C';
        } else if (value === 'Fuera de servicio' || value === 'No disponible') {
          bg = 'rgba(239, 68, 68, 0.12)';
          color = '#EF4444';
        }

  return (
          <span style={{
            display: 'inline-block',
            padding: '0.2rem 0.65rem',
            borderRadius: '9999px',
            fontSize: '0.72rem',
            fontWeight: 700,
            textTransform: 'uppercase',
            backgroundColor: bg,
            color: color
          }}>
            {value}
          </span>
        );
      }
    }
  ];

  const handleAdd = () => {
    setEditingItem(null);
    setImagePreview('');
    setPendingUploadedUrls([]);
    setIsModalOpen(true);
  };

  const handleEdit = (item: DeviceItem) => {
    setEditingItem(item);
    setImagePreview(item.imageUrl || '');
    setPendingUploadedUrls([]);
    setIsModalOpen(true);
  };

  const handleDelete = (item: DeviceItem) => {
    setDeletingEquipment(item);
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('file', file);
    try {
      const res = await fetch('/api/media', {
        method: 'POST',
        body: formData,
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success && json.data?.url) {
        const uploadedUrl = String(json.data.url);
        setPendingUploadedUrls((prev) => [...prev, uploadedUrl]);
        setImagePreview(uploadedUrl);
      } else {
        alert(json.message || 'No fue posible subir la imagen al servidor.');
      }
    } catch {
      alert('Error de conexión al subir la imagen.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    
    // Parse specs y accessories ingresados como saltos de línea
    const rawSpecs = (formData.get('specs') as string) || '';
    const specsArray = rawSpecs
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean);

    const rawAccessories = (formData.get('accessories') as string) || '';
    const accessoriesArray = rawAccessories
      .split('\n')
      .map(a => a.trim())
      .filter(Boolean);

    const payload: Partial<DeviceItem> = {
      ...(editingItem ? { id: editingItem.id } : {}),
      name: (formData.get('name') as string).trim(),
      category: formData.get('category') as DeviceItem['category'],
      deviceType: ((formData.get('deviceType') as string) || '').trim() || undefined,
      brand: (formData.get('brand') as string).trim(),
      model: (formData.get('model') as string).trim(),
      inventoryNumber: (formData.get('inventoryNumber') as string).trim(),
      serialNumber: (formData.get('serialNumber') as string).trim() || undefined,
      storage: (formData.get('storage') as string).trim() || 'N/A',
      location: (formData.get('location') as string).trim() || 'Laboratorio de Innovación PLAi',
      responsible: (formData.get('responsible') as string).trim() || 'Coordinación de Tecnologías PLAi',
      status: formData.get('status') as DeviceItem['status'],
      imageEmoji: (formData.get('imageEmoji') as string) || '📦',
      imageUrl: imagePreview.trim() || (formData.get('imageUrl') as string)?.trim() || editingItem?.imageUrl || undefined,
      specs: specsArray.length > 0 ? specsArray : ['Equipo registrado en inventario PLAi'],
      accessories: accessoriesArray.length > 0 ? accessoriesArray : ['Equipo estándar'],
      observations: (formData.get('observations') as string).trim() || undefined,
      dateAdded: editingItem?.dateAdded || new Date().toISOString().split('T')[0],
      apps: editingItem?.apps,
    };

    try {
      const res = await fetch('/api/equipos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success || !json.data) {
        const firstErr = json.errors ? Object.values(json.errors).flat()[0] : null;
        alert((firstErr as string) || json.message || 'No fue posible guardar el equipo.');
        return;
      }

      const savedItem: DeviceItem = json.data;
      if (pendingUploadedUrls.length > 0) {
        cleanupTempUploads(pendingUploadedUrls.filter((u) => u !== savedItem.imageUrl));
        setPendingUploadedUrls([]);
      }
      if (editingItem) {
        setData(data.map(d => d.id === editingItem.id ? savedItem : d));
      } else {
        setData([savedItem, ...data]);
      }
      setIsModalOpen(false);
    } catch (err) {
      console.error('Error al persistir equipo en Directus:', err);
      alert('Error de conexión al guardar el equipo.');
    }
  };

  const modalElement = isModalOpen && mounted ? (
    <div 
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-3 sm:p-5 backdrop-blur-sm"
      onClick={handleCloseModal}
      role="dialog"
      aria-modal="true"
    >
      <div 
        className="relative flex max-h-[92vh] w-full max-w-[720px] animate-pop-in flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* Cabecera del modal */}
        <div className="flex shrink-0 items-center justify-between border-b border-black/[0.08] bg-[#F8FAFC] px-6 py-4">
          <div>
            <h2 className="font-heading text-lg sm:text-xl font-bold text-navy">
              {editingItem ? 'Modificar Recurso del Inventario' : 'Registrar Nuevo Recurso Tecnológico'}
            </h2>
            <p className="text-xs text-plai-muted">
              Captura todos los atributos patrimoniales, almacenamiento y características
            </p>
          </div>
          <button 
            type="button" 
            className="rounded-full p-1.5 text-gray-500 hover:bg-gray-200 hover:text-navy"
            onClick={handleCloseModal}
            aria-label="Cerrar modal"
          >
            <RiCloseLine size={22} />
          </button>
        </div>

        {/* Formulario scrolleable sin desbordamiento horizontal */}
        <form onSubmit={handleSubmit} className="flex flex-1 flex-col overflow-y-auto overflow-x-hidden p-6 gap-5">
          {/* SECCIÓN 1: Identificación Patrimonial */}
          <div>
            <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-plai">
              1. Control Patrimonial y Serie
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-navy">
                  Código PLAi / Resguardo *
                </label>
                <input 
                  type="text" 
                  name="inventoryNumber" 
                  required
                  placeholder="Ej. 5151000013-1 o PLAI-VR-015"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-xs sm:text-sm font-mono text-gray-800 focus:border-plai focus:outline-none focus:ring-1 focus:ring-plai" 
                  defaultValue={editingItem?.inventoryNumber} 
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-navy">
                  Número de Serie (Fábrica) *
                </label>
                <input 
                  type="text" 
                  name="serialNumber" 
                  required
                  placeholder="Ej. 1WMHH8100A05"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-xs sm:text-sm font-mono text-gray-800 focus:border-plai focus:outline-none focus:ring-1 focus:ring-plai" 
                  defaultValue={editingItem?.serialNumber} 
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-navy">
                  Icono / Emoji
                </label>
                <select 
                  name="imageEmoji" 
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800 focus:border-plai focus:outline-none"
                  defaultValue={editingItem?.imageEmoji || '📦'}
                >
                  {EMOJI_OPTIONS.map(em => (
                    <option key={em} value={em}>{em}</option>
                  ))}
                </select>
              </div>

              {/* Imagen oficial del equipo */}
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-navy">
                  Fotografía / Imagen Oficial del Equipo
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    name="imageUrl"
                    placeholder="URL o ruta de imagen (ej. /images/equipos/meta-quest-3.png)"
                    value={imagePreview}
                    onChange={e => setImagePreview(e.target.value)}
                    className="w-full flex-1 rounded-lg border border-gray-300 px-3 py-2 text-xs sm:text-sm text-gray-800 focus:border-plai focus:outline-none focus:ring-1 focus:ring-plai"
                  />
                  <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-plai/30 bg-plai/10 px-3 py-2 text-xs font-bold text-plai hover:bg-plai hover:text-white transition-all whitespace-nowrap">
                    <RiUploadCloud2Line className="text-sm" /> Subir archivo
                    <input type="file" accept="image/*" onChange={handleImageFileChange} className="hidden" />
                  </label>
                </div>
                {imagePreview && (
                  <div className="mt-2 flex items-center gap-3 rounded-lg border border-black/[0.06] bg-gray-50 p-2">
                    <img src={imagePreview} alt="Preview" className="size-12 rounded-lg object-contain bg-white border border-gray-200 p-1" />
                    <span className="text-xs text-plai-muted">Vista previa de imagen asignada</span>
                    <button 
                      type="button" 
                      onClick={() => setImagePreview('')} 
                      className="ml-auto text-xs text-rose-500 hover:underline"
                    >
                      Quitar imagen
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* SECCIÓN 2: Descripción y Fabricante */}
          <div>
            <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-plai">
              2. Datos del Equipo y Categoría
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-navy">
                  Nombre Completo del Equipo *
                </label>
                <input 
                  type="text" 
                  name="name" 
                  required
                  placeholder="Ej. Meta Quest 3 (512 GB) - Lote #5"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-800 focus:border-plai focus:outline-none focus:ring-1 focus:ring-plai" 
                  defaultValue={editingItem?.name} 
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-navy">
                  Categoría Tecnológica *
                </label>
                <select 
                  name="category" 
                  required
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800 focus:border-plai focus:outline-none"
                  defaultValue={editingItem?.category || 'Realidad Virtual'}
                >
                  <option value="Realidad Virtual">Realidad Virtual</option>
                  <option value="Robótica">Robótica</option>
                  <option value="Fabricación digital">Fabricación digital</option>
                  <option value="Drones">Drones</option>
                  <option value="Cómputo">Cómputo</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-navy">
                  Tipo de Equipo
                </label>
                <select
                  name="deviceType"
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800 focus:border-plai focus:outline-none"
                  defaultValue={editingItem?.deviceType || 'Estándar'}
                >
                  {DEVICE_TYPE_OPTIONS.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-navy">
                  Marca *
                </label>
                <input 
                  type="text" 
                  name="brand" 
                  required
                  placeholder="Ej. Meta, DJI, Bambu Lab, Apple"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-800 focus:border-plai focus:outline-none focus:ring-1 focus:ring-plai" 
                  defaultValue={editingItem?.brand} 
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-navy">
                  Modelo *
                </label>
                <input 
                  type="text" 
                  name="model" 
                  required
                  placeholder="Ej. Quest 3 512 GB, X1 Carbon AMS"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-800 focus:border-plai focus:outline-none focus:ring-1 focus:ring-plai" 
                  defaultValue={editingItem?.model} 
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-navy">
                  Almacenamiento / Capacidad
                </label>
                <input 
                  type="text" 
                  name="storage" 
                  placeholder="Ej. 512 GB, 128 GB, 1 TB SSD, N/A"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-800 focus:border-plai focus:outline-none focus:ring-1 focus:ring-plai" 
                  defaultValue={editingItem?.storage || 'N/A'} 
                />
              </div>
            </div>
          </div>

          {/* SECCIÓN 3: Ubicación y Resguardo */}
          <div>
            <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-plai">
              3. Ubicación y Estado de Disponibilidad
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-navy">
                  Estado *
                </label>
                {editingItem && (editingItem.status === 'En uso' || editingItem.status === 'Reservado') ? (
                  <>
                    <input type="hidden" name="status" value={editingItem.status} />
                    <input
                      type="text"
                      value={`${editingItem.status} (gestionado desde Reservaciones / Bitácora)`}
                      readOnly
                      className="w-full cursor-not-allowed rounded-lg border border-gray-200 bg-gray-100 px-3 py-2 text-sm text-gray-600"
                    />
                  </>
                ) : (
                  <select
                    name="status"
                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800 focus:border-plai focus:outline-none"
                    defaultValue={editingItem?.status || 'Disponible'}
                  >
                    <option value="Disponible">Disponible</option>
                    <option value="En mantenimiento">En mantenimiento</option>
                    <option value="Fuera de servicio">Fuera de servicio</option>
                    <option value="No disponible">No disponible</option>
                  </select>
                )}
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-navy">
                  Ubicación Física
                </label>
                <input 
                  type="text" 
                  name="location" 
                  placeholder="Ej. Área de Realidad Virtual"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-800 focus:border-plai focus:outline-none focus:ring-1 focus:ring-plai" 
                  defaultValue={editingItem?.location || 'Laboratorio de Innovación PLAi'} 
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-navy">
                  Responsable
                </label>
                <input 
                  type="text" 
                  name="responsible" 
                  placeholder="Ej. Lab. Tecnologías Inmersivas"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-800 focus:border-plai focus:outline-none focus:ring-1 focus:ring-plai" 
                  defaultValue={editingItem?.responsible || 'Laboratorio de Innovación PLAi'} 
                />
              </div>
            </div>
          </div>

          {/* SECCIÓN 4: Características Técnicas y Accesorios */}
          <div>
            <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-plai">
              4. Ficha Técnica y Accesorios (1 por línea)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-navy">
                  Características Técnicas / Specs (1 por renglón)
                </label>
                <textarea 
                  name="specs" 
                  rows={4}
                  placeholder={"Almacenamiento 512 GB\nChip Snapdragon XR2 Gen 2\nHand Tracking con IA"}
                  className="w-full rounded-lg border border-gray-300 p-2.5 text-xs font-mono text-gray-800 focus:border-plai focus:outline-none focus:ring-1 focus:ring-plai"
                  defaultValue={editingItem?.specs ? editingItem.specs.join('\n') : ''}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-navy">
                  Accesorios Incluidos (1 por renglón)
                </label>
                <textarea 
                  name="accessories" 
                  rows={4}
                  placeholder={"2 Controladores Touch Plus\nCable USB-C de carga\nCargador oficial"}
                  className="w-full rounded-lg border border-gray-300 p-2.5 text-xs font-mono text-gray-800 focus:border-plai focus:outline-none focus:ring-1 focus:ring-plai"
                  defaultValue={editingItem?.accessories ? editingItem.accessories.join('\n') : ''}
                />
              </div>
            </div>
          </div>

          {/* SECCIÓN 5: Observaciones */}
          <div>
            <label className="mb-1 block text-xs font-bold text-navy">
              Observaciones o Notas de Mantenimiento
            </label>
            <input 
              type="text" 
              name="observations" 
              placeholder="Ej. En diagnóstico de pantalla, lote prioritario, etc."
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-800 focus:border-plai focus:outline-none focus:ring-1 focus:ring-plai" 
              defaultValue={editingItem?.observations || ''} 
            />
          </div>

          {/* Botones de acción del modal */}
          <div className="mt-4 flex shrink-0 justify-end gap-3 border-t border-black/[0.08] pt-4">
            <button 
              type="button" 
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100" 
              onClick={handleCloseModal}
            >
              Cancelar
            </button>
            <button 
              type="submit" 
              className="rounded-lg bg-plai px-5 py-2 text-sm font-semibold text-white shadow-md transition-all hover:bg-navy"
            >
              {editingItem ? 'Guardar Cambios' : 'Registrar Equipo'}
            </button>
          </div>
        </form>
      </div>
    </div>
  ) : null;

  // Filtrado y cálculo real desde /api/bitacora para el modal de Historial de Uso
  const computeLoanHours = (log: BitacoraItem): number => {
    const startMs = new Date(log.fechaEntrega).getTime();
    const endRaw = log.fechaDevolucionReal || log.fechaDevolucionEstimada;
    const endMs = endRaw ? new Date(endRaw).getTime() : NaN;
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return 0;
    return Math.round(((endMs - startMs) / 3_600_000) * 10) / 10;
  };

  const formatLocalDateTime = (iso?: string): string => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('es-MX', {
      timeZone: 'America/Mexico_City',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  };

  const activeHistoryLogs = bitacoraList
    .filter((log) => {
      if (selectedHistoryEquipment) {
        return (
          log.equipoId === selectedHistoryEquipment.id ||
          log.codigoPlai.trim().toLowerCase() ===
            selectedHistoryEquipment.inventoryNumber.trim().toLowerCase()
        );
      }
      return true;
    })
    .filter((log) => {
      if (!historySearch.trim()) return true;
      const q = historySearch.toLowerCase();
      return (
        log.equipoNombre.toLowerCase().includes(q) ||
        log.codigoPlai.toLowerCase().includes(q) ||
        log.usuarioNombre.toLowerCase().includes(q) ||
        log.usuarioEmail.toLowerCase().includes(q) ||
        (!!log.usuarioDependencia && log.usuarioDependencia.toLowerCase().includes(q)) ||
        (!!log.observacionesEntrega && log.observacionesEntrega.toLowerCase().includes(q)) ||
        (!!log.observacionesDevolucion && log.observacionesDevolucion.toLowerCase().includes(q))
      );
    });

  const totalHistoryHours = activeHistoryLogs.reduce((acc, curr) => acc + computeLoanHours(curr), 0);

  const historyModalElement = (selectedHistoryEquipment !== null || isGlobalHistoryOpen) && mounted ? (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-3 sm:p-5 backdrop-blur-sm animate-fade-in"
      onClick={() => {
        setSelectedHistoryEquipment(null);
        setIsGlobalHistoryOpen(false);
      }}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="relative flex max-h-[92vh] w-full max-w-[880px] animate-pop-in flex-col overflow-hidden rounded-2xl bg-white shadow-2xl border border-black/[0.08]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera del modal */}
        <div className="flex shrink-0 items-center justify-between border-b border-black/[0.08] bg-[#F8FAFC] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600 border border-sky-100">
              <RiHistoryLine size={24} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-heading text-lg sm:text-xl font-bold text-navy">
                  {selectedHistoryEquipment
                    ? `Historial de Uso: ${selectedHistoryEquipment.name}`
                    : 'Bitácora Centralizada de Uso y Préstamos'}
                </h2>
                {selectedHistoryEquipment && (
                  <span className="rounded bg-plai/10 px-2 py-0.5 font-mono text-xs font-bold text-plai">
                    {selectedHistoryEquipment.inventoryNumber}
                  </span>
                )}
              </div>
              <p className="text-xs text-plai-muted">
                {selectedHistoryEquipment
                  ? `Serie: ${selectedHistoryEquipment.serialNumber || 'N/A'} · Ubicación: ${selectedHistoryEquipment.location} · Estado: ${selectedHistoryEquipment.status}`
                  : 'Registros oficiales de entregas y devoluciones sincronizados con Bitácora de Uso (Directus)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="rounded-full p-1.5 text-gray-500 hover:bg-gray-200 hover:text-navy transition-colors"
            onClick={() => {
              setSelectedHistoryEquipment(null);
              setIsGlobalHistoryOpen(false);
            }}
            aria-label="Cerrar historial"
          >
            <RiCloseLine size={22} />
          </button>
        </div>

        {/* Resumen de Métricas de Uso */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-b border-black/[0.08] bg-[#FAFBFD] p-4 text-xs">
          <div className="rounded-xl border border-black/[0.05] bg-white p-3 shadow-2xs">
            <span className="block text-plai-muted text-[0.7rem] uppercase font-bold tracking-wider">Préstamos Registrados</span>
            <strong className="font-heading text-lg font-extrabold text-navy">{activeHistoryLogs.length}</strong>
          </div>
          <div className="rounded-xl border border-black/[0.05] bg-white p-3 shadow-2xs">
            <span className="block text-plai-muted text-[0.7rem] uppercase font-bold tracking-wider">Horas Acumuladas</span>
            <strong className="font-heading text-lg font-extrabold text-sky-600">{totalHistoryHours.toFixed(1)} hrs</strong>
          </div>
          <div className="rounded-xl border border-black/[0.05] bg-white p-3 shadow-2xs">
            <span className="block text-plai-muted text-[0.7rem] uppercase font-bold tracking-wider">Estado Operativo</span>
            <strong className="font-heading text-sm font-bold text-emerald-600">
              {selectedHistoryEquipment ? selectedHistoryEquipment.status : 'Sincronizado'}
            </strong>
          </div>
          <div className="flex items-center justify-center">
            <Link
              href="/admin/bitacora"
              className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-plai px-3 py-2.5 font-heading text-xs font-bold text-white shadow-plai-sm hover:bg-navy transition-all active:scale-95"
            >
              <RiExternalLinkLine size={15} />
              Ir a Bitácora de Uso
            </Link>
          </div>
        </div>

        {/* Barra de búsqueda interna */}
        <div className="flex items-center gap-3 border-b border-black/[0.06] bg-white px-6 py-3">
          <div className="relative flex-1">
            <RiSearchLine className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder="Filtrar por usuario, correo, dependencia u observaciones..."
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              className="w-full rounded-lg border border-gray-200 py-1.5 pl-8 pr-3 text-xs text-navy placeholder:text-gray-400 focus:border-plai focus:outline-none"
            />
          </div>
          <span className="text-xs text-plai-muted font-mono">
            {activeHistoryLogs.length} registro{activeHistoryLogs.length === 1 ? '' : 's'}
          </span>
        </div>

        {/* Listado desplazable de registros reales de /api/bitacora */}
        <div className="flex-1 overflow-y-auto p-6">
          {historyLoading ? (
            <div className="py-12 text-center text-xs text-plai-muted">
              Cargando historial real desde la bitácora...
            </div>
          ) : historyError ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-center text-xs font-semibold text-rose-800"
            >
              {historyError}
            </div>
          ) : activeHistoryLogs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center text-plai-muted">
              <RiFileList3Line size={40} className="mb-3 text-gray-300" />
              <p className="font-heading text-sm font-semibold text-navy">No hay préstamos registrados para este equipo</p>
              <p className="mt-1 text-xs max-w-sm">
                Las entregas y devoluciones registradas en Bitácora de Uso aparecerán aquí automáticamente.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {activeHistoryLogs.map((log) => {
                const condition = log.condicionDevolucion || log.condicionEntrega;
                const hours = computeLoanHours(log);
                let badgeColor = 'bg-emerald-50 text-emerald-700 border-emerald-200';
                if (condition === 'Bueno') badgeColor = 'bg-sky-50 text-sky-700 border-sky-200';
                if (condition === 'Observación' || condition === 'Regular') badgeColor = 'bg-amber-50 text-amber-700 border-amber-200';
                if (condition === 'En revisión' || condition === 'Dañado') badgeColor = 'bg-rose-50 text-rose-700 border-rose-200';

                return (
                  <div
                    key={log.id}
                    className="flex flex-col gap-2 rounded-xl border border-black/[0.08] bg-[#FDFDFE] p-4 text-xs transition-shadow hover:shadow-plai-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.04] pb-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-navy">
                          {formatLocalDateTime(log.fechaEntrega)}
                        </span>
                        <span className="text-plai-muted">&rarr;</span>
                        <span className="font-mono text-plai-gray">
                          {log.fechaDevolucionReal
                            ? formatLocalDateTime(log.fechaDevolucionReal)
                            : `Est. ${formatLocalDateTime(log.fechaDevolucionEstimada)}`}
                          {hours > 0 ? ` (${hours} hrs)` : ''}
                        </span>
                        {isGlobalHistoryOpen && (
                          <span className="rounded bg-slate-100 px-2 py-0.5 font-heading font-semibold text-slate-700">
                            {log.equipoNombre} ({log.codigoPlai})
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.7rem] font-bold ${badgeColor}`}>
                          <RiCheckboxCircleLine size={12} /> Condición: {condition}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[0.7rem] font-semibold text-slate-600 uppercase">
                          {log.estadoPrestamo}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <span className="block text-[0.7rem] uppercase font-bold text-plai-muted">Usuario / Solicitante</span>
                        <strong className="text-navy">{log.usuarioNombre}</strong>
                        <span className="block text-plai-muted text-[0.72rem]">{log.usuarioEmail}</span>
                        {log.usuarioDependencia && (
                          <span className="block text-plai-muted text-[0.75rem]">{log.usuarioDependencia}</span>
                        )}
                      </div>
                      <div className="sm:col-span-2">
                        <span className="block text-[0.7rem] uppercase font-bold text-plai-muted">Entrega y Accesorios</span>
                        <p className="text-plai-gray font-medium">
                          {log.observacionesEntrega || `Entregado por ${log.adminEntrega}`}
                        </p>
                        <p className="mt-0.5 text-[0.74rem] text-plai-muted">
                          Accesorios: {log.accesoriosEntregados}
                        </p>
                      </div>
                    </div>

                    {log.observacionesDevolucion && (
                      <div className="mt-1 rounded-lg bg-[#F4F6F9] px-3 py-2 text-[0.78rem] text-plai-gray">
                        <strong className="text-navy">Observaciones de devolución:</strong> {log.observacionesDevolucion}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Pie del modal */}
        <div className="flex items-center justify-between border-t border-black/[0.08] bg-[#F8FAFC] px-6 py-3 text-xs">
          <span className="text-plai-muted">
            Historial real obtenido desde Bitácora de Uso (Directus)
          </span>
          <button
            type="button"
            onClick={() => {
              setSelectedHistoryEquipment(null);
              setIsGlobalHistoryOpen(false);
            }}
            className="rounded-lg border border-gray-300 bg-white px-4 py-2 font-heading font-semibold text-navy hover:bg-gray-50 shadow-2xs"
          >
            Cerrar Bitácora
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <div className="flex animate-pop-in flex-col gap-6">
      {/* Título y descripción */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="mb-1 flex flex-wrap items-center gap-3">
            <h1 className="font-heading text-3xl font-extrabold text-navy">Control de Inventario Tecnológico</h1>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                loadError
                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-700'
              }`}
            >
              <span
                className={`size-2 rounded-full ${
                  loadError ? 'bg-rose-500' : 'bg-emerald-500 animate-pulse'
                }`}
              ></span>
              {loading ? 'Sincronizando con Directus...' : loadError ? 'Error de conexión Directus' : 'Directus Conectado'}
            </span>
          </div>
          <p className="text-sm text-plai-muted md:text-base">
            Catálogo patrimonial, especificaciones, almacenamiento y asignación de equipos de PLAi
          </p>
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800"
        >
          {loadError}
        </div>
      )}

      {/* Tarjetas de estadísticas */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Total Equipos" value={totalEquipos} icon={<RiArchiveLine />} variant="primary" />
        <StatCard title="Disponibles" value={disponibles} icon={<RiCheckLine />} variant="success" />
        <StatCard title="En uso / Reserva" value={enUso} icon={<RiTimeLine />} variant="warning" />
        <StatCard title="Mantenimiento" value={mantenimiento} icon={<RiToolsLine />} variant="danger" />
      </div>

      {/* Barra de Búsqueda y Filtros */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-black/[0.08] bg-white p-4 shadow-plai-sm">
        {/* Input de Búsqueda */}
        <div className="relative min-w-[240px] flex-1">
          <RiSearchLine className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            placeholder="Buscar por código PLAi, serie, nombre o marca..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm text-navy placeholder:text-gray-400 focus:border-plai focus:outline-none focus:ring-1 focus:ring-plai"
          />
        </div>

        {/* Filtro por Categoría */}
        <div className="flex items-center gap-2">
          <RiFilter3Line className="text-gray-400" />
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-navy focus:border-plai focus:outline-none"
          >
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>{cat}</option>
            ))}
          </select>
        </div>

        {/* Filtro por Estado */}
        <div>
          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-navy focus:border-plai focus:outline-none"
          >
            {STATUSES.map((st) => (
              <option key={st} value={st}>{st}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Tabla de Equipos con DataTable */}
      <DataTable 
        title={
          loading
            ? 'Cargando catálogo de equipos...'
            : `Catálogo de Equipos (${filteredData.length} registros)`
        }
        columns={columns}
        data={filteredData}
        onAdd={isAdmin ? handleAdd : undefined}
        onEdit={isAdmin ? handleEdit : undefined}
        onDelete={isAdmin ? handleDelete : undefined}
        customActions={(item: DeviceItem) => (
          <button
            type="button"
            className="cursor-pointer rounded p-1 text-xl text-plai-muted transition-colors duration-[250ms] hover:bg-sky-500/10 hover:text-sky-600"
            onClick={() => {
              setSelectedHistoryEquipment(item);
              setIsGlobalHistoryOpen(false);
              setHistorySearch('');
            }}
            title="Ver historial de uso"
            aria-label={`Ver historial de uso de ${item.name}`}
          >
            <RiHistoryLine />
          </button>
        )}
        addActionLabel="Registrar Recurso"
      />

      {/* Modal montado vía portal */}
      {modalElement ? createPortal(modalElement, document.body) : null}
      {historyModalElement ? createPortal(historyModalElement, document.body) : null}

      {/* Diálogo de confirmación para baja */}
      <ConfirmDialog
        isOpen={!!deletingEquipment}
        title="¿Dar de baja equipo del inventario?"
        description={`El equipo "${deletingEquipment?.name}" (${deletingEquipment?.inventoryNumber}) será retirado del catálogo activo de PLAi.`}
        confirmText="Dar de baja"
        onConfirm={async () => {
          if (deletingEquipment) {
            try {
              const res = await fetch(`/api/equipos?id=${encodeURIComponent(deletingEquipment.id)}`, {
                method: 'DELETE',
              });
              const json = await res.json().catch(() => ({}));
              if (!res.ok) {
                alert(json.message || 'No fue posible eliminar el equipo.');
                return;
              }
              setData(data.filter(d => d.id !== deletingEquipment.id));
            } catch (err) {
              console.error('Error al eliminar equipo:', err);
              alert('Error de conexión al eliminar el equipo.');
            }
          }
        }}
        onClose={() => setDeletingEquipment(null)}
      />
    </div>
  );
}
