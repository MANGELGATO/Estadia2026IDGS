export interface DeviceItem {
  id: string;
  name: string;
  category: 'Realidad Virtual' | 'Robótica' | 'Cómputo' | 'Drones' | 'Fabricación digital';
  deviceType?: string;     // Tipo operativo explícito (ej. 'Impresora 3D', 'Escáner 3D', 'CNC / Maquinado', 'Láser', 'Estándar')
  brand: string;
  model: string;
  inventoryNumber: string; // Código de resguardo patrimonial PLAi (ej. 5151000013-1, PLAI-VR-001)
  serialNumber?: string;   // Número de serie de fábrica (ej. 1WMHH8100A01)
  storage?: string;        // Almacenamiento (ej. 512 GB, 128 GB, 1 TB SSD, N/A)
  status: 'Disponible' | 'Reservado' | 'En uso' | 'En mantenimiento' | 'Fuera de servicio' | 'No disponible';
  location: string;
  specs: string[];
  apps?: string[];
  accessories: string[];
  imageEmoji: string; // visual placeholder
  imageUrl?: string;  // imagen oficial del activo
  responsible?: string;
  observations?: string;
  dateAdded?: string;
}

export interface UsageHistoryItem {
  id: string;
  deviceId: string;
  deviceName?: string;
  user: string;
  institution?: string;
  activity: string;
  date: string;
  startTime: string;
  endTime: string;
  hoursUsed: number;
  status: 'Completado' | 'En curso' | 'Cancelado';
  conditionReturned: 'Excelente' | 'Bueno' | 'Observación' | 'En revisión';
  notes?: string;
}

export const mockDevices: DeviceItem[] = [
  {
    "id": "vr-01",
    "name": "Meta Quest 3 (512 GB)",
    "category": "Realidad Virtual",
    "brand": "Meta",
    "model": "Quest 3 512 GB",
    "inventoryNumber": "5151000013-1",
    "serialNumber": "1WMHH8100A01",
    "storage": "512 GB",
    "status": "Disponible",
    "location": "Área de Realidad Virtual (Laboratorio)",
    "responsible": "Laboratorio de Tecnologías Inmersivas",
    "dateAdded": "2023-11-15",
    "specs": [
      "Almacenamiento 512 GB",
      "Chip Snapdragon XR2 Gen 2",
      "Passthrough a color alta resolución (MR)",
      "Seguimiento de manos (Hand Tracking) con IA",
      "Lentes Fresnel de alto rendimiento"
    ],
    "apps": [
      "Beat Saber",
      "Job Simulator",
      "Ocean Rift",
      "Spatial",
      "Tilt Brush"
    ],
    "accessories": [
      "2 Controladores Touch Plus",
      "Correa estándar",
      "Cable USB-C y adaptador de corriente"
    ],
    "imageEmoji": "🥽",
    "imageUrl": "/images/equipos/meta-quest-3.png"
  },
  {
    "id": "vr-02",
    "name": "Meta Quest 3 (512 GB) - Lote #4",
    "category": "Realidad Virtual",
    "brand": "Meta",
    "model": "Quest 3 512 GB",
    "inventoryNumber": "5151000013-4",
    "serialNumber": "1WMHH8100A04",
    "storage": "512 GB",
    "status": "En uso",
    "location": "Área de Realidad Virtual",
    "responsible": "Laboratorio de Tecnologías Inmersivas",
    "dateAdded": "2023-11-15",
    "specs": [
      "Almacenamiento 512 GB",
      "Chip Snapdragon XR2 Gen 2",
      "Conectividad inalámbrica PC-VR Wi-Fi 6E",
      "Autonomía 2.2 hrs"
    ],
    "apps": [
      "Rec Room",
      "Superhot VR",
      "The Room VR"
    ],
    "accessories": [
      "2 Controladores Touch Plus",
      "Cable de carga"
    ],
    "imageEmoji": "🥽",
    "imageUrl": "/images/equipos/meta-quest-3.png"
  },
  {
    "id": "vr-03",
    "name": "Oculus Quest VR (128 GB)",
    "category": "Realidad Virtual",
    "brand": "Oculus",
    "model": "Quest VR 128 GB",
    "inventoryNumber": "5151000077-1",
    "serialNumber": "1WMHH8007701",
    "storage": "128 GB",
    "status": "Disponible",
    "location": "Área de Realidad Virtual",
    "responsible": "Laboratorio de Tecnologías Inmersivas",
    "dateAdded": "2022-06-10",
    "specs": [
      "Almacenamiento 128 GB",
      "Pantalla dual OLED 1440×1600 por ojo",
      "Sistema de tracking Oculus Insight 6DoF",
      "Audio espacial integrado"
    ],
    "apps": [
      "Ocean Rift",
      "Tilt Brush",
      "National Geographic Explore VR"
    ],
    "accessories": [
      "2 Controladores Oculus Touch",
      "Espaciador para lentes",
      "Cargador oficial"
    ],
    "imageEmoji": "🥽",
    "imageUrl": "/images/equipos/meta-quest-2.png"
  },
  {
    "id": "vr-04",
    "name": "Oculus Quest VR (128 GB) - Incidencia",
    "category": "Realidad Virtual",
    "brand": "Oculus",
    "model": "Quest VR 128 GB",
    "inventoryNumber": "5151000077-12",
    "serialNumber": "1WMHH8007712",
    "storage": "128 GB",
    "status": "En mantenimiento",
    "location": "Taller de Soporte / Mantenimiento",
    "responsible": "Laboratorio de Tecnologías Inmersivas",
    "dateAdded": "2022-06-10",
    "observations": "Display dañado en proceso de diagnóstico técnico",
    "specs": [
      "128 GB",
      "Falla reportada en inventario: Display dañado",
      "En diagnóstico técnico"
    ],
    "accessories": [
      "2 Controladores Oculus Touch"
    ],
    "imageEmoji": "🥽",
    "imageUrl": "/images/equipos/meta-quest-2.png"
  },
  {
    "id": "vr-05",
    "name": "HTC Vive Pro 2 Kit Completo",
    "category": "Realidad Virtual",
    "brand": "HTC",
    "model": "Vive Pro 2",
    "inventoryNumber": "5151000015-1",
    "serialNumber": "HTC-VP2-2023-001",
    "storage": "N/A (PC-VR)",
    "status": "Disponible",
    "location": "Área de Realidad Virtual (Laboratorio)",
    "responsible": "Laboratorio de Tecnologías Inmersivas",
    "dateAdded": "2023-08-20",
    "specs": [
      "Resolución 5K (4896×2448)",
      "Frecuencia de actualización hasta 120 Hz",
      "Campo de visión de 120 grados (FOV)",
      "Tracking SteamVR 2.0 con estaciones base"
    ],
    "apps": [
      "Tilt Brush",
      "Superhot VR",
      "The Room VR"
    ],
    "accessories": [
      "2 Estaciones base SteamVR 2.0",
      "2 Controladores HTC Vive Wand",
      "Cables de enlace y Link Box"
    ],
    "imageEmoji": "🥽",
    "imageUrl": "/images/equipos/htc-vive-pro-2.png"
  },
  {
    "id": "rob-01",
    "name": "Brazo Robótico DOBOT Magician",
    "category": "Robótica",
    "brand": "DOBOT",
    "model": "Magician Lite",
    "inventoryNumber": "PLAI-ROB-011",
    "serialNumber": "DB-MAG-2024-011",
    "storage": "N/A",
    "status": "Disponible",
    "location": "Laboratorio de Robótica",
    "responsible": "Área de Automatización",
    "dateAdded": "2024-01-20",
    "specs": [
      "Payload 250g",
      "Alcance 320 mm",
      "Repetibilidad ±0.2 mm",
      "4 ejes articulados"
    ],
    "accessories": [
      "Cabezal de pluma",
      "Succionador de vacío",
      "Pinza de agarre",
      "Cable USB"
    ],
    "imageEmoji": "🦾",
    "imageUrl": "/images/equipos/dobot-magician.png"
  },
  {
    "id": "rob-02",
    "name": "Kit Lego Education SPIKE (5 piezas)",
    "category": "Robótica",
    "brand": "Lego Education",
    "model": "SPIKE Prime",
    "inventoryNumber": "5151000085",
    "serialNumber": "LEGO-SPIKE-5151",
    "storage": "N/A",
    "status": "Disponible",
    "location": "Laboratorio de Robótica y Aulas STEAM",
    "responsible": "Área de Automatización",
    "dateAdded": "2023-03-12",
    "specs": [
      "Robots didácticos programables",
      "Compatibilidad oficial \"Made for iPad\" y PC",
      "Sensores de color, distancia y fuerza",
      "Hub inteligente con matriz LED 5×5"
    ],
    "accessories": [
      "Contenedor amarillo de plástico rígido y apilable",
      "Batería recargable",
      "Cables y conectores"
    ],
    "imageEmoji": "🤖",
    "imageUrl": "/images/equipos/arduino-mega.png"
  },
  {
    "id": "rob-03",
    "name": "OHBOT Cabeza Robótica Expresiva",
    "category": "Robótica",
    "brand": "OHBOT",
    "model": "Humanoid Head V2",
    "inventoryNumber": "PLAI-ROB-052",
    "serialNumber": "OHBOT-V2-052",
    "storage": "N/A",
    "status": "Disponible",
    "location": "Laboratorio de Robótica",
    "responsible": "Área de Automatización",
    "dateAdded": "2023-08-25",
    "specs": [
      "Servomotores acoplados laterales",
      "Generación de expresiones faciales y giros de cabeza",
      "Ojos esféricos con diseño realista",
      "Boca curva en forma de sonrisa",
      "Programable en Python y Scratch"
    ],
    "accessories": [
      "Base de soporte",
      "Cable de conexión USB"
    ],
    "imageEmoji": "🗣️",
    "imageUrl": "/images/equipos/dobot-magician.png"
  },
  {
    "id": "rob-04",
    "name": "Mano Robótica con Tendones",
    "category": "Robótica",
    "brand": "PLAi Lab / Open Hardware",
    "model": "Bionic Hand Pro",
    "inventoryNumber": "PLAI-ROB-063",
    "serialNumber": "PLAI-BIONIC-063",
    "storage": "N/A",
    "status": "Disponible",
    "location": "Laboratorio de Robótica",
    "responsible": "Área de Automatización",
    "dateAdded": "2023-09-14",
    "specs": [
      "Sistema de tendones con hilos tensores en falanges",
      "Operado mediante microcontrolador Arduino",
      "Control de apertura y agarre articulado"
    ],
    "accessories": [
      "Protoboard de pruebas",
      "Cables de conexión tipo jumper",
      "Placa Arduino"
    ],
    "imageEmoji": "🖐️",
    "imageUrl": "/images/equipos/arduino-mega.png"
  },
  {
    "id": "rob-05",
    "name": "Robot Cuadrúpedo Tipo Araña",
    "category": "Robótica",
    "brand": "PLAi Lab",
    "model": "Spider Bot Nano",
    "inventoryNumber": "PLAI-ROB-074",
    "serialNumber": "PLAI-SPIDER-074",
    "storage": "N/A",
    "status": "Disponible",
    "location": "Laboratorio de Robótica",
    "responsible": "Área de Automatización",
    "dateAdded": "2023-10-05",
    "specs": [
      "Chasis y patas de plástico/acrílico negro",
      "4 patas articuladas con múltiples grados de libertad",
      "Micro servomotores en cada articulación",
      "Arduino Nano con shield de expansión azul"
    ],
    "accessories": [
      "Batería LiPo",
      "Shield de conexiones"
    ],
    "imageEmoji": "🕷️",
    "imageUrl": "/images/equipos/arduino-mega.png"
  },
  {
    "id": "rob-06",
    "name": "Robot Cuadrúpedo 3D",
    "category": "Robótica",
    "brand": "PLAi Lab",
    "model": "Quadruped SG90",
    "inventoryNumber": "PLAI-ROB-075",
    "serialNumber": "PLAI-QUAD-075",
    "storage": "N/A",
    "status": "Disponible",
    "location": "Laboratorio de Robótica",
    "responsible": "Área de Automatización",
    "dateAdded": "2023-10-18",
    "specs": [
      "Estructura impresa en 3D en PLA",
      "Múltiples servomotores SG-90",
      "Marcha omnidireccional"
    ],
    "accessories": [
      "Controlador de servomotores",
      "Portapilas"
    ],
    "imageEmoji": "🐾",
    "imageUrl": "/images/equipos/arduino-mega.png"
  },
  {
    "id": "rob-07",
    "name": "Robot Humanoide Abilix H1 Standard",
    "category": "Robótica",
    "brand": "Abilix",
    "model": "Humanoid Robot H1 Standard Set",
    "inventoryNumber": "PLAI-ROB-041",
    "serialNumber": "ABX-H1-2023-041",
    "storage": "N/A",
    "status": "Disponible",
    "location": "Laboratorio de Robótica",
    "responsible": "Área de Automatización",
    "dateAdded": "2023-05-10",
    "specs": [
      "Robot bípedo programable",
      "Múltiples servomotores de precisión",
      "Control de equilibrio dinámico y coreografías"
    ],
    "accessories": [
      "Caja original de empaque",
      "Batería y cargador",
      "Manual de programación"
    ],
    "imageEmoji": "🤖",
    "imageUrl": "/images/equipos/dobot-magician.png"
  },
  {
    "id": "rob-08",
    "name": "Creative Brick C1-S Abilix",
    "category": "Robótica",
    "brand": "Abilix",
    "model": "Creative Brick C1-S",
    "inventoryNumber": "PLAI-ROB-042",
    "serialNumber": "ABX-C1S-2023-042",
    "storage": "N/A",
    "status": "Disponible",
    "location": "Laboratorio de Robótica",
    "responsible": "Área de Automatización",
    "dateAdded": "2023-05-10",
    "specs": [
      "Módulo cerebral de control robótico",
      "Engranes y transmisión mecánica",
      "Programación por bloques"
    ],
    "accessories": [
      "Caja de almacenamiento",
      "Sensores y motores modulares"
    ],
    "imageEmoji": "⚙️",
    "imageUrl": "/images/equipos/arduino-mega.png"
  },
  {
    "id": "fab-01",
    "name": "Impresora 3D Bambu Lab X1-Carbon",
    "category": "Fabricación digital",
    "brand": "Bambu Lab",
    "model": "X1 Carbon AMS",
    "inventoryNumber": "PLAI-FAB-009",
    "serialNumber": "BAMBU-X1C-9912",
    "storage": "4 GB + MicroSD",
    "status": "En uso",
    "location": "Taller de Fabricación Digital",
    "responsible": "Taller de Fabricación Digital",
    "dateAdded": "2024-02-01",
    "specs": [
      "Sistema AMS multi-material (4 filamentos)",
      "Cinemática Core XY de alta velocidad (500 mm/s)",
      "Sensor Micro Lidar y cámara asistida por IA",
      "Cámara cerrada con aislamiento térmico",
      "Soporta Nylon, Fibra de carbono, ABS, TPU, PLA"
    ],
    "accessories": [
      "Módulo AMS superior",
      "Placa de construcción texturizada",
      "Juego de boquillas de repuesto"
    ],
    "imageEmoji": "🖨️",
    "imageUrl": "/images/equipos/bambu-lab-x1c.png"
  },
  {
    "id": "fab-02",
    "name": "Escáner 3D Miraco Plus",
    "category": "Fabricación digital",
    "brand": "Revopoint 3D Technologies",
    "model": "Miraco Plus Standalone",
    "inventoryNumber": "PLAI-FAB-014",
    "serialNumber": "MIRACO-PLUS-008",
    "storage": "256 GB eMMC",
    "status": "Disponible",
    "location": "Taller de Fabricación Digital",
    "responsible": "Taller de Fabricación Digital",
    "dateAdded": "2024-03-15",
    "specs": [
      "Escáner 3D volumétrico autónomo",
      "Proyección de luz infrarroja y láser estructurada",
      "Cálculo de distancia y nube de millones de puntos",
      "Pantalla táctil abatible",
      "Captura fotorealista en color"
    ],
    "accessories": [
      "Kit de calibración con placas cuadrícula",
      "Tripié articulado",
      "Cable USB-C de transferencia"
    ],
    "imageEmoji": "📡",
    "imageUrl": "/images/equipos/revopoint-3d.png"
  },
  {
    "id": "fab-03",
    "name": "Mini Fresadora CNC de Escritorio",
    "category": "Fabricación digital",
    "brand": "CNC Desktop Pro",
    "model": "3-Axis Micro CNC",
    "inventoryNumber": "PLAI-FAB-021",
    "serialNumber": "CNC-3018-091",
    "storage": "N/A",
    "status": "Disponible",
    "location": "Taller de Fabricación Digital",
    "responsible": "Taller de Fabricación Digital",
    "dateAdded": "2023-07-20",
    "specs": [
      "Mecanizado sustractivo en 3 ejes simultáneos (X, Y, Z)",
      "Husillo giratorio de altas revoluciones",
      "Control Numérico por Computadora (Código G)",
      "Tallado de madera, plásticos y prototipos PCB"
    ],
    "accessories": [
      "Juego de fresas y brocas",
      "Llaves de apriete",
      "Cable de control PC"
    ],
    "imageEmoji": "⚙️",
    "imageUrl": "/images/equipos/prusa-i3.png"
  },
  {
    "id": "fab-04",
    "name": "Mini Torno de Escritorio Manual",
    "category": "Fabricación digital",
    "brand": "Precision Mini Lathe",
    "model": "Benchtop Lathe 100",
    "inventoryNumber": "PLAI-FAB-022",
    "serialNumber": "LATHE-100-019",
    "storage": "N/A",
    "status": "Disponible",
    "location": "Taller de Fabricación Digital",
    "responsible": "Taller de Fabricación Digital",
    "dateAdded": "2023-07-22",
    "specs": [
      "Fabricación de piezas cilíndricas y roscas",
      "Mandril (Chuck) con mordazas ajustables",
      "Carro transversal y bancada rectificada",
      "Diales de precisión milimétricos en cobre",
      "Control manual con volantes frontales"
    ],
    "accessories": [
      "Llave de mandril",
      "Juego de buriles de corte",
      "Centro giratorio"
    ],
    "imageEmoji": "🔩",
    "imageUrl": "/images/equipos/prusa-i3.png"
  },
  {
    "id": "fab-05",
    "name": "Mini Fresadora / Taladro Vertical Manual",
    "category": "Fabricación digital",
    "brand": "Modular Drill Pro",
    "model": "Vertical Mill 200",
    "inventoryNumber": "PLAI-FAB-023",
    "serialNumber": "MILL-200-043",
    "storage": "N/A",
    "status": "Disponible",
    "location": "Taller de Fabricación Digital",
    "responsible": "Taller de Fabricación Digital",
    "dateAdded": "2023-08-01",
    "specs": [
      "Perforado, tallado y desbastado de precisión",
      "Mesa cruzada con manivelas en ejes X e Y",
      "Prensa tornillo de banco para sujeción",
      "Estructura modular en aluminio interconectable"
    ],
    "accessories": [
      "Prensa de sujeción",
      "Juego de brocas milimétricas"
    ],
    "imageEmoji": "🔧",
    "imageUrl": "/images/equipos/prusa-i3.png"
  },
  {
    "id": "fab-06",
    "name": "Módulo de Grabado Láser Snapmaker",
    "category": "Fabricación digital",
    "brand": "Snapmaker",
    "model": "Laser Module 200mW",
    "inventoryNumber": "PLAI-FAB-024",
    "serialNumber": "SNAP-200-881",
    "storage": "N/A",
    "status": "Disponible",
    "location": "Taller de Fabricación Digital",
    "responsible": "Taller de Fabricación Digital",
    "dateAdded": "2023-08-15",
    "specs": [
      "Cabezal intercambiable para quemado y marcado",
      "Láser de diodo 200mW a 405nm (Clase 3B)",
      "Grabado en madera, cartón y cuero",
      "Carcasa metálica con conectores rápidos"
    ],
    "accessories": [
      "Gafas de seguridad certificadas para láser",
      "Materiales de muestra"
    ],
    "imageEmoji": "⚡",
    "imageUrl": "/images/equipos/bambu-lab-x1c.png"
  },
  {
    "id": "dr-01",
    "name": "Dron DJI Mavic 4 Pro",
    "category": "Drones",
    "brand": "DJI",
    "model": "Mavic 4 Pro",
    "inventoryNumber": "PLAI-DR-001",
    "serialNumber": "DJI-MAV4-7711",
    "storage": "64 GB + MicroSD",
    "status": "Disponible",
    "location": "Gabinete de Drones y Filmación",
    "responsible": "Coordinación de Infraestructura y Vuelo",
    "dateAdded": "2024-04-10",
    "specs": [
      "Cámara Hasselblad profesional",
      "Cuadricóptero para foto y video aéreo de alta resolución",
      "Transmisión de video HD de largo alcance",
      "Compatible con apps iOS y Android"
    ],
    "accessories": [
      "Control remoto inteligente",
      "2 Baterías de vuelo",
      "Cargador múltiple",
      "Estuche rígido"
    ],
    "imageEmoji": "🚁",
    "imageUrl": "/images/equipos/dji-mini-3-pro.png"
  },
  {
    "id": "dr-02",
    "name": "Dron DJI Mini 5 Pro (4 piezas)",
    "category": "Drones",
    "brand": "DJI",
    "model": "Mini 5 Pro",
    "inventoryNumber": "PLAI-DR-002",
    "serialNumber": "DJI-MINI5-2234",
    "storage": "MicroSD hasta 512 GB",
    "status": "Reservado",
    "location": "Gabinete de Drones",
    "responsible": "Coordinación de Infraestructura y Vuelo",
    "dateAdded": "2024-04-12",
    "specs": [
      "Peso sub-249g (Ultraligero)",
      "Evasión de obstáculos omnidireccional 360°",
      "Gimbal mecánico de 3 ejes estabilizado",
      "Vuelo autónomo y seguimiento ActiveTrack con IA"
    ],
    "accessories": [
      "Control remoto con pantalla",
      "Baterías inteligentes",
      "Protectores de hélices"
    ],
    "imageEmoji": "🚁",
    "imageUrl": "/images/equipos/dji-mini-3-pro.png"
  },
  {
    "id": "dr-03",
    "name": "Dron DJI FLIP Fly More Combo",
    "category": "Drones",
    "brand": "DJI",
    "model": "DJI FLIP Fly More",
    "inventoryNumber": "PLAI-DR-003",
    "serialNumber": "DJI-FLIP-9011",
    "storage": "MicroSD hasta 256 GB",
    "status": "Disponible",
    "location": "Gabinete de Drones",
    "responsible": "Coordinación de Infraestructura y Vuelo",
    "dateAdded": "2024-05-01",
    "specs": [
      "Categoría ultraligera 249g",
      "Estructura con protectores de hélices circulares completas",
      "Cámara frontal montada en estabilizador",
      "Control remoto DJI RC 2 integrado"
    ],
    "accessories": [
      "Control DJI RC 2 con pantalla",
      "Baterías adicionales de reemplazo",
      "Cargador de baterías"
    ],
    "imageEmoji": "🚁",
    "imageUrl": "/images/equipos/dji-mini-3-pro.png"
  },
  {
    "id": "dr-04",
    "name": "Centro de Carga Inteligente DJI",
    "category": "Drones",
    "brand": "DJI",
    "model": "Battery Charging Hub",
    "inventoryNumber": "PLAI-DR-004",
    "serialNumber": "DJI-HUB-4001",
    "storage": "N/A",
    "status": "Disponible",
    "location": "Gabinete de Drones",
    "responsible": "Coordinación de Infraestructura y Vuelo",
    "dateAdded": "2024-05-01",
    "specs": [
      "Gestor inteligente para múltiples baterías de dron",
      "Carga secuencial priorizando la batería con más carga",
      "Modo almacenamiento al 60% para preservación de celdas",
      "Modo Power Bank para recarga de controles y celulares",
      "Protección térmica y bloqueo por sobrecarga"
    ],
    "accessories": [
      "Cables de alimentación",
      "Adaptador AC de alta potencia"
    ],
    "imageEmoji": "🔋",
    "imageUrl": "/images/equipos/dji-mini-3-pro.png"
  },
  {
    "id": "comp-01",
    "name": "Fuente de Alimentación Baku BK-1502D+",
    "category": "Cómputo",
    "brand": "Baku",
    "model": "BK-1502D+ Regulable",
    "inventoryNumber": "PLAI-COMP-001",
    "serialNumber": "BAKU-1502D-882",
    "storage": "N/A",
    "status": "Disponible",
    "location": "Área de Microelectrónica y Diagnóstico",
    "responsible": "Laboratorio de Microelectrónica y Diagnóstico",
    "dateAdded": "2023-09-10",
    "specs": [
      "Voltaje regulable de 0 a 15 Voltios",
      "Corriente continua de hasta 2 Amperios",
      "Pantalla digital para monitoreo de consumo en tiempo real",
      "Alarma acústica y corte automático anti-cortocircuitos",
      "Inyección de energía manual para revivir baterías"
    ],
    "accessories": [
      "Cables con terminales banana y pinzas caimán",
      "Cable de corriente AC"
    ],
    "imageEmoji": "🔌",
    "imageUrl": "/images/equipos/raspberry-pi-4.png"
  },
  {
    "id": "comp-02",
    "name": "Kit Domótico micro:bit Smart Home",
    "category": "Cómputo",
    "brand": "BBC micro:bit",
    "model": "Smart Home Kit IoT",
    "inventoryNumber": "PLAI-COMP-002",
    "serialNumber": "MBIT-IOT-3321",
    "storage": "N/A",
    "status": "Disponible",
    "location": "Laboratorio de Microelectrónica y STEAM",
    "responsible": "Laboratorio de Microelectrónica y Diagnóstico",
    "dateAdded": "2023-10-15",
    "specs": [
      "Placa micro:bit programable + placa de expansión",
      "Sensores: temperatura, luz (LDR), sonido/ruido, humedad/nivel de agua",
      "Actuadores: mini ventilador, lámpara LED, pantalla OLED",
      "Educación STEAM y proyectos de Internet de las Cosas (IoT)"
    ],
    "accessories": [
      "Estructura de maqueta modular de habitación",
      "Cables dupont",
      "Sensor kit completo"
    ],
    "imageEmoji": "🏠",
    "imageUrl": "/images/equipos/raspberry-pi-4.png"
  },
  {
    "id": "comp-03",
    "name": "MacBook Pro 16\" M3 Max",
    "category": "Cómputo",
    "brand": "Apple",
    "model": "MacBook Pro M3 Max",
    "inventoryNumber": "PLAI-COMP-005",
    "serialNumber": "APPL-MBP16-M3M",
    "storage": "1 TB SSD",
    "status": "Disponible",
    "location": "Sala de Cómputo Principal",
    "responsible": "Laboratorio de Innovación PLAi",
    "dateAdded": "2024-01-20",
    "specs": [
      "Chip M3 Max 14-core",
      "36 GB RAM unificada",
      "1 TB SSD",
      "Pantalla Liquid Retina XDR"
    ],
    "apps": [
      "Final Cut Pro",
      "Xcode",
      "Adobe Creative Suite",
      "Logic Pro"
    ],
    "accessories": [
      "Cargador MagSafe 140W",
      "USB-C Hub"
    ],
    "imageEmoji": "💻",
    "imageUrl": "/images/equipos/macbook-pro.png"
  },
  {
    "id": "comp-04",
    "name": "Oculus Link PC Alienware Aurora",
    "category": "Cómputo",
    "brand": "Alienware",
    "model": "Aurora R15",
    "inventoryNumber": "PLAI-COMP-012",
    "serialNumber": "ALW-AUR15-4090",
    "storage": "2 TB NVMe SSD",
    "status": "No disponible",
    "location": "Sala de Cómputo Principal",
    "responsible": "Laboratorio de Innovación PLAi",
    "dateAdded": "2024-02-10",
    "specs": [
      "Intel Core i9-13900KF",
      "NVIDIA RTX 4090 24GB",
      "64 GB DDR5",
      "2 TB NVMe SSD"
    ],
    "apps": [
      "Unity",
      "Unreal Engine 5",
      "Blender",
      "MATLAB"
    ],
    "accessories": [
      "Monitor 4K 144Hz",
      "Teclado mecánico",
      "Mouse gaming"
    ],
    "imageEmoji": "🖥️",
    "imageUrl": "/images/equipos/oculus-link-pc.png"
  }
];

export interface AppItem {
  id: string;
  name: string;
  developer: string;
  category: string;
  platform: 'Meta Quest' | 'PC' | 'Meta Quest + PC';
  ageRating: string;
  iconUrl?: string; // Emoji or visual placeholder
  imageUrl?: string;
  version?: string;
  devicesInstalled?: number;
  status?: string;
  description: string;
}

export const mockApps: AppItem[] = [
  {
    "id": "app-1",
    "name": "Tilt Brush",
    "developer": "Google",
    "category": "Arte y Creatividad",
    "platform": "Meta Quest",
    "ageRating": "Todas las edades",
    "iconUrl": "/images/apps/tilt-brush.png",
    "description": "Pinta en realidad virtual en 3D con pinceles y materiales mágicos. Ideal para talleres de arte inmersivo con niños.",
    "imageUrl": "/images/apps/tilt-brush.png",
    "status": "Activa"
  },
  {
    "id": "app-2",
    "name": "Rec Room",
    "developer": "Against Gravity",
    "category": "Juego Interactivo",
    "platform": "Meta Quest + PC",
    "ageRating": "Todas las edades",
    "iconUrl": "/images/apps/rec-room.png",
    "description": "Mundo social con minijuegos cooperativos: paintball, dodgeball, escape rooms. Excelente para grupos de niños.",
    "imageUrl": "/images/apps/rec-room.png",
    "status": "Activa"
  },
  {
    "id": "app-3",
    "name": "Ocean Rift",
    "developer": "Llyr ap Cenydd",
    "category": "Ciencia y Naturaleza",
    "platform": "Meta Quest",
    "ageRating": "Todas las edades",
    "iconUrl": "/images/apps/ocean-rift.png",
    "description": "Parque acuático virtual con tiburones, ballenas, delfines y tortugas. Experiencia educativa sobre el océano.",
    "imageUrl": "/images/apps/ocean-rift.png",
    "status": "Activa"
  },
  {
    "id": "app-4",
    "name": "Beat Saber",
    "developer": "Beat Games",
    "category": "Juego Interactivo",
    "platform": "Meta Quest",
    "ageRating": "6+",
    "iconUrl": "/images/apps/beat-saber.png",
    "description": "Juego rítmico con sables de luz. Coordina movimientos con la música. Muy popular en demostraciones para niños.",
    "imageUrl": "/images/apps/beat-saber.png",
    "status": "Activa"
  },
  {
    "id": "app-5",
    "name": "Job Simulator",
    "developer": "Owlchemy Labs",
    "category": "Simulación",
    "platform": "Meta Quest",
    "ageRating": "Todas las edades",
    "iconUrl": "/images/apps/job-simulator.png",
    "description": "Simula trabajos cotidianos en un mundo futurista donde los robots hacen todo. Divertido y educativo.",
    "imageUrl": "/images/apps/job-simulator.png",
    "status": "Activa"
  },
  {
    "id": "app-6",
    "name": "Vacation Simulator",
    "developer": "Owlchemy Labs",
    "category": "Simulación",
    "platform": "Meta Quest",
    "ageRating": "Todas las edades",
    "iconUrl": "/images/apps/vacation-simulator.png",
    "description": "Experiencia de vacaciones virtuales en playa, montaña y ciudad. Ideal para primeras experiencias VR con niños pequeños.",
    "imageUrl": "/images/apps/vacation-simulator.png",
    "status": "Activa"
  },
  {
    "id": "app-7",
    "name": "National Geographic Explore VR",
    "developer": "National Geographic",
    "category": "Ciencia y Naturaleza",
    "platform": "Meta Quest",
    "ageRating": "Todas las edades",
    "iconUrl": "/images/apps/national-geographic.png",
    "description": "Explora la Antártida y Machu Picchu en VR. Kayak entre icebergs y aprende sobre ecosistemas.",
    "imageUrl": "/images/apps/national-geographic.png",
    "status": "Activa"
  },
  {
    "id": "app-8",
    "name": "Spatial",
    "developer": "Spatial Systems",
    "category": "Experiencia VR",
    "platform": "Meta Quest + PC",
    "ageRating": "Todas las edades",
    "iconUrl": "/images/apps/spatial.png",
    "description": "Plataforma de colaboración y exhibiciones en VR. Usada para presentaciones de proyectos y galerías virtuales en PLAi.",
    "imageUrl": "/images/apps/spatial.png",
    "status": "Activa"
  },
  {
    "id": "app-9",
    "name": "Richie's Plank Experience",
    "developer": "Toast VR",
    "category": "Experiencia VR",
    "platform": "Meta Quest",
    "ageRating": "10+",
    "iconUrl": "/images/apps/richies-plank.png",
    "description": "Experiencia de altura extrema en VR. Ideal para demostraciones del efecto de presencia en realidad virtual.",
    "imageUrl": "/images/apps/richies-plank.png",
    "status": "Activa"
  },
  {
    "id": "app-10",
    "name": "Pistol Whip",
    "developer": "Cloudhead Games",
    "category": "Juego Interactivo",
    "platform": "Meta Quest",
    "ageRating": "12+",
    "iconUrl": "/images/apps/pistol-whip.png",
    "description": "Juego de acción rítmica al estilo John Wick. Muévete y dispara al ritmo de la música.",
    "imageUrl": "/images/apps/pistol-whip.png",
    "status": "Activa"
  },
  {
    "id": "app-11",
    "name": "The Room VR",
    "developer": "Fireproof Games",
    "category": "Juego Educativo",
    "platform": "Meta Quest",
    "ageRating": "10+",
    "iconUrl": "/images/apps/the-room-vr.png",
    "description": "Juego de escape room con acertijos y puzzles en VR. Desarrolla pensamiento lógico y resolución de problemas.",
    "imageUrl": "/images/apps/the-room-vr.png",
    "status": "Activa"
  },
  {
    "id": "app-12",
    "name": "Minecraft Education Edition",
    "developer": "Microsoft",
    "category": "Juego Educativo",
    "platform": "PC",
    "ageRating": "6+",
    "iconUrl": "/images/apps/minecraft-education.png",
    "description": "Versión educativa de Minecraft con lecciones de matemáticas, ciencias, historia y código.",
    "imageUrl": "/images/apps/minecraft-education.png",
    "status": "Activa"
  },
  {
    "id": "app-13",
    "name": "Star Chart",
    "developer": "Escape Velocity Limited",
    "category": "Ciencia y Naturaleza",
    "platform": "Meta Quest",
    "ageRating": "Todas las edades",
    "iconUrl": "/images/apps/star-chart.png",
    "description": "Planetario virtual interactivo. Explora constelaciones, planetas y galaxias. Perfecto para talleres de astronomía.",
    "imageUrl": "/images/apps/star-chart.png",
    "status": "Activa"
  },
  {
    "id": "app-14",
    "name": "Fruit Ninja VR 2",
    "developer": "Halfbrick Studios",
    "category": "Juego Interactivo",
    "platform": "Meta Quest",
    "ageRating": "Todas las edades",
    "iconUrl": "/images/apps/fruit-ninja-2.png",
    "description": "Corta frutas volando con katanas en realidad virtual. Primera experiencia VR perfecta para niños pequeños.",
    "imageUrl": "/images/apps/fruit-ninja-2.png",
    "status": "Activa"
  },
  {
    "id": "app-15",
    "name": "Superhot VR",
    "developer": "Superhot Team",
    "category": "Juego Interactivo",
    "platform": "Meta Quest",
    "ageRating": "12+",
    "iconUrl": "/images/apps/superhot.png",
    "description": "El tiempo solo avanza cuando te mueves. Juego de acción innovador que demuestra las capacidades únicas del VR.",
    "imageUrl": "/images/apps/superhot.png",
    "status": "Activa"
  }
];

export const mockUsageHistory: UsageHistoryItem[] = [
  {
    id: 'hist-1',
    deviceId: 'vr-01',
    deviceName: 'Meta Quest 3 (512 GB)',
    user: 'Mtro. Fernando Robles',
    institution: 'Universidad de Guadalajara (CUCEI)',
    activity: 'Taller de Desarrollo Inmersivo y Computación Espacial',
    date: '2026-11-12',
    startTime: '10:00',
    endTime: '12:00',
    hoursUsed: 2.0,
    status: 'Completado',
    conditionReturned: 'Excelente',
    notes: 'Lentes y controladores devueltos con batería al 85%, limpios.',
  },
  {
    id: 'hist-2',
    deviceId: 'vr-01',
    deviceName: 'Meta Quest 3 (512 GB)',
    user: 'Dra. Gabriela Castañeda',
    institution: 'Tecnológico de Monterrey',
    activity: 'Evaluación de interfaces hápticas en entorno médico',
    date: '2026-11-08',
    startTime: '14:00',
    endTime: '16:00',
    hoursUsed: 2.0,
    status: 'Completado',
    conditionReturned: 'Excelente',
    notes: 'Prueba completada satisfactoriamente con software Spatial.',
  },
  {
    id: 'hist-3',
    deviceId: 'vr-02',
    deviceName: 'Meta Quest 3 (512 GB) - Lote #4',
    user: 'Ing. Salvador Mendoza',
    institution: 'Startup Ecosistema Jalisco',
    activity: 'Pruebas de concepto de gemelo digital arquitectónico',
    date: '2026-11-16',
    startTime: '11:00',
    endTime: '13:00',
    hoursUsed: 2.0,
    status: 'En curso',
    conditionReturned: 'En revisión',
    notes: 'Equipo activo en Aula Maker B.',
  },
  {
    id: 'hist-4',
    deviceId: 'fab-01',
    deviceName: 'Impresora 3D Bambu Lab X1-Carbon',
    user: 'Carolina Valdivia',
    institution: 'ITESO',
    activity: 'Impresión de carcasa para prótesis robótica infantil',
    date: '2026-11-14',
    startTime: '09:00',
    endTime: '13:30',
    hoursUsed: 4.5,
    status: 'Completado',
    conditionReturned: 'Excelente',
    notes: 'Usuario aportó su filamento PETG blanco. Placa y boquilla desinfectadas tras término.',
  },
  {
    id: 'hist-5',
    deviceId: 'fab-01',
    deviceName: 'Impresora 3D Bambu Lab X1-Carbon',
    user: 'Alejandro Ramos',
    institution: 'Laboratorio de Innovación PLAi',
    activity: 'Fabricación de soportes para sensores IoT',
    date: '2026-11-10',
    startTime: '13:00',
    endTime: '15:00',
    hoursUsed: 2.0,
    status: 'Completado',
    conditionReturned: 'Excelente',
    notes: 'Filamento PLA aportado por el investigador. Sin incidencias mecánicas.',
  },
  {
    id: 'hist-6',
    deviceId: 'rob-01',
    deviceName: 'Brazo Robótico DOBOT Magician',
    user: 'Prof. Héctor Villalobos',
    institution: 'UTJ (Universidad Tecnológica de Jalisco)',
    activity: 'Práctica curricular de cinemática inversa y pick & place',
    date: '2026-11-11',
    startTime: '11:00',
    endTime: '13:00',
    hoursUsed: 2.0,
    status: 'Completado',
    conditionReturned: 'Bueno',
    notes: 'Se revisó la bomba de vacío y cabezal de pinzas.',
  },
  {
    id: 'hist-7',
    deviceId: 'dr-01',
    deviceName: 'Dron DJI Mavic 4 Pro',
    user: 'Lic. Miguel Ángel Torres',
    institution: 'SICyT Jalisco',
    activity: 'Inspección de techumbres en Ciudad Creativa Digital',
    date: '2026-11-09',
    startTime: '08:30',
    endTime: '10:00',
    hoursUsed: 1.5,
    status: 'Completado',
    conditionReturned: 'Excelente',
    notes: 'Baterías cargadas en Hub inteligente, hélices sin fisuras.',
  },
  {
    id: 'hist-8',
    deviceId: 'comp-03',
    deviceName: 'MacBook Pro 16" M3 Max',
    user: 'Estudiante Valeria Gómez',
    institution: 'UDG Virtual',
    activity: 'Edición y renderizado de video 8K para documental cultural',
    date: '2026-11-15',
    startTime: '15:00',
    endTime: '18:00',
    hoursUsed: 3.0,
    status: 'Completado',
    conditionReturned: 'Excelente',
    notes: 'Uso de Final Cut Pro. Equipo entregado con batería al 90%.',
  },
];

