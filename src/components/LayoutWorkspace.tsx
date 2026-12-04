import React, { useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckSquare,
  ClipboardList,
  Download,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  Plus,
  PlusCircle,
  Receipt,
  Sun,
  Trash2,
  Truck,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { HistorialClienteModal } from './HistorialClienteModal';
import { ModalConfirmacion } from './ModalConfirmacion';
import { ModalVistaPreviaTicket } from './ModalVistaPreviaTicket';
import { Toasts } from './Toasts';
import { useAuth } from '../context/AuthContext';
import { usePedidos } from '../context/PedidosContext';
import { VistaActiva } from '../types/pedido';

interface LayoutWorkspaceProps {
  children: React.ReactNode;
}

const TITULOS_VISTA: Record<VistaActiva, { seccion: string; subseccion?: string }> = {
  dashboard: { seccion: 'Dashboard' },
  envios: { seccion: 'Envíos' },
  pedidos: { seccion: 'Listado de pedidos' },
  detalle: { seccion: 'Pedidos', subseccion: 'Detalle y edición' },
  nuevo: { seccion: 'Pedidos', subseccion: 'Nuevo pedido' },
  importar: { seccion: 'Importar Excel / CSV' },
  exportar: { seccion: 'Exportar y Hoja de ruta' },
  usuarios: { seccion: 'Usuarios y permisos' },
  config_ticket: { seccion: 'Configuración del ticket' },
  nacex: { seccion: 'Vista Nacex' },
  persona_envio: { seccion: 'Persona de envío', subseccion: 'Por entregar a Nacex' },
  persona_entregados: { seccion: 'Persona de envío', subseccion: 'Entregados a Nacex' },
};

export const LayoutWorkspace: React.FC<LayoutWorkspaceProps> = ({ children }) => {
  const { userProfile, cerrarSesion } = useAuth();
  const {
    vista,
    setVista,
    pedidos,
    envios,
    avisos,
    pedidoSeleccionadoId,
    envioSeleccionadoId,
    setEnvioSeleccionadoId,
    abrirNuevoPedido,
    tema,
    alternarTema,
    setFiltros,
    vaciarTodosLosPedidos,
  } = usePedidos();

  const [menuMovilAbierto, setMenuMovilAbierto] = useState(false);
  const [confirmarReset, setConfirmarReset] = useState(false);
  const esAdmin = userProfile?.rol === 'admin';

  const navItems: Array<{
    id: VistaActiva;
    label: string;
    icono: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'dashboard', label: 'Dashboard', icono: LayoutDashboard },
    { id: 'envios', label: 'Envíos', icono: Truck, badge: envios.length },
    { id: 'pedidos', label: 'Pedidos', icono: Package, badge: pedidos.length },
    { id: 'nuevo', label: 'Nuevo pedido', icono: PlusCircle },
    { id: 'importar', label: 'Importar Excel/CSV', icono: Upload },
    { id: 'exportar', label: 'Exportar / Hoja ruta', icono: Download },
  ];

  const navAdminItems: Array<{
    id: VistaActiva;
    label: string;
    icono: React.ComponentType<{ className?: string }>;
  }> = esAdmin
    ? [
        { id: 'nacex', label: 'Vista Nacex', icono: Truck },
        { id: 'config_ticket', label: 'Config. Ticket', icono: Receipt },
        { id: 'usuarios', label: 'Usuarios', icono: Users },
      ]
    : [];

  const navegarA = (id: VistaActiva) => {
    if (id === 'nuevo') {
      abrirNuevoPedido();
    } else {
      if (id === 'envios') {
        setEnvioSeleccionadoId(null);
      }
      setVista(id);
    }
    setMenuMovilAbierto(false);
  };

  const breadcrumb = TITULOS_VISTA[vista];
  const subtituloBreadcrumb =
    vista === 'detalle' && pedidoSeleccionadoId
      ? `#${pedidoSeleccionadoId}`
      : vista === 'envios' && envioSeleccionadoId
        ? `#${envioSeleccionadoId}`
        : breadcrumb.subseccion;

  const contenidoSidebar = (
    <div className="flex h-full flex-col justify-between bg-white px-3 py-4 dark:bg-slate-900">
      <div>
        {/* Marca */}
        <div className="flex items-center justify-between px-3 py-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-blue-600">
              <Camera className="h-4 w-4" aria-hidden="true" />
            </div>
            <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap dark:text-slate-100">
              FotoCine Envíos
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMenuMovilAbierto(false)}
            aria-label="Cerrar menú"
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Navegación principal */}
        <nav aria-label="Navegación principal" className="mt-6 space-y-1">
          {navItems.map((item) => {
            const Icono = item.icono;
            const activo =
              vista === item.id || (vista === 'detalle' && item.id === 'pedidos');

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navegarA(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                  activo
                    ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icono className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}

          {/* Grupo Persona de envío (admin y operador) */}
          <div className="pt-3">
            <div className="flex items-center gap-1.5 px-3 pb-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase dark:text-slate-500">
              <UserCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Persona de envío</span>
            </div>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => navegarA('persona_envio')}
                className={`flex w-full items-center gap-2.5 rounded-lg py-2 pr-3 pl-5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                  vista === 'persona_envio'
                    ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200'
                }`}
              >
                <CheckSquare className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Por entregar a Nacex</span>
              </button>
              <button
                type="button"
                onClick={() => navegarA('persona_entregados')}
                className={`flex w-full items-center gap-2.5 rounded-lg py-2 pr-3 pl-5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                  vista === 'persona_entregados'
                    ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200'
                }`}
              >
                <ClipboardList className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Entregados a Nacex</span>
              </button>
            </div>
          </div>

          {navAdminItems.length > 0 && (
            <div className="space-y-1 pt-3">
              {navAdminItems.map((item) => {
                const Icono = item.icono;
                const activo = vista === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navegarA(item.id)}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                      activo
                        ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icono className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </nav>
      </div>

      {/* Utilidades inferiores y sesión */}
      <div className="space-y-2 border-t border-slate-200 pt-4 dark:border-slate-800">
        {avisos.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setFiltros((prev) => ({ ...prev, soloConAvisos: true }));
              navegarA('pedidos');
            }}
            className="flex w-full items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-950"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Calidad de datos</span>
            </span>
            <span className="font-mono font-semibold tabular-nums">{avisos.length}</span>
          </button>
        )}

        {esAdmin && (
          <button
            type="button"
            disabled={pedidos.length === 0}
            onClick={() => setConfirmarReset(true)}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-slate-600 hover:bg-red-50 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
          >
            <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Borrar todos los pedidos</span>
          </button>
        )}

        {userProfile && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-800/50">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {userProfile.nombre}
                </p>
                <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  @{userProfile.usuario}
                </p>
              </div>
              <span
                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                  esAdmin
                    ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                    : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                }`}
              >
                {esAdmin ? 'Admin' : 'Operador'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void cerrarSesion()}
              className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cerrar sesión</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="flex min-h-screen">
        {/* Sidebar escritorio (240px) */}
        <aside className="no-print hidden w-60 shrink-0 border-r border-slate-200 lg:block dark:border-slate-800">
          <div className="sticky top-0 h-screen">{contenidoSidebar}</div>
        </aside>

        {/* Drawer móvil */}
        {menuMovilAbierto && (
          <div className="no-print fixed inset-0 z-40 flex lg:hidden" role="dialog" aria-modal="true">
            <div
              className="fixed inset-0 bg-slate-950/50"
              onClick={() => setMenuMovilAbierto(false)}
              aria-hidden="true"
            />
            <div className="relative z-10 w-64 max-w-[80vw] border-r border-slate-200 dark:border-slate-800">
              {contenidoSidebar}
            </div>
          </div>
        )}

        {/* Área principal */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top Bar */}
          <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur-xs sm:px-6 dark:border-slate-800 dark:bg-slate-900/95">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMenuMovilAbierto(true)}
                aria-label="Abrir menú de navegación"
                className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Menu className="h-5 w-5" />
              </button>

              <nav aria-label="Ruta de navegación" className="flex items-center gap-2 text-sm">
                <span className="font-semibold text-slate-900 whitespace-nowrap dark:text-slate-100">
                  {breadcrumb.seccion}
                </span>
                {subtituloBreadcrumb && (
                  <>
                    <span className="text-slate-400" aria-hidden="true">
                      /
                    </span>
                    <span className="truncate font-mono text-xs font-medium text-slate-500 dark:text-slate-400">
                      {subtituloBreadcrumb}
                    </span>
                  </>
                )}
              </nav>
            </div>

            <div className="flex shrink-0 items-center gap-2.5">
              <button
                type="button"
                onClick={alternarTema}
                aria-label={tema === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
                title={tema === 'dark' ? 'Modo claro' : 'Modo oscuro'}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
              >
                {tema === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>

              {vista !== 'nuevo' && (
                <button
                  type="button"
                  onClick={abrirNuevoPedido}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Nuevo pedido</span>
                </button>
              )}
            </div>
          </header>

          {/* Contenido de la vista activa */}
          <main className="mx-auto w-full max-w-[1400px] flex-1 p-4 sm:p-6">{children}</main>
        </div>
      </div>

      <HistorialClienteModal />
      <ModalVistaPreviaTicket />
      <Toasts />

      <ModalConfirmacion
        abierto={confirmarReset}
        titulo="¿Borrar todos los pedidos?"
        mensaje="Se eliminarán todos los pedidos guardados en Firestore. Esta acción no se puede deshacer."
        textoConfirmar="Borrar todo"
        variante="peligro"
        onConfirmar={() => {
          setConfirmarReset(false);
          void vaciarTodosLosPedidos();
        }}
        onCancelar={() => setConfirmarReset(false)}
      />
    </div>
  );
};
