import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Package,
  ShieldAlert,
  Truck,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { COLORES_ESTADO_HEX } from '../components/EstadoBadge';
import { EstadoVacio } from '../components/EstadoVacio';
import { usePedidos } from '../context/PedidosContext';
import { ESTADOS_PEDIDO, EstadoPedido } from '../types/pedido';
import { obtenerNombrePais, obtenerProvinciaDesdeCP } from '../utils/provincias';

export const DashboardView: React.FC = () => {
  const {
    pedidos,
    envios,
    entregasNacex,
    cargandoPedidos,
    avisos,
    clientesPorEmail,
    abrirDetallePedido,
    abrirNuevoPedido,
    abrirHistorialCliente,
    setFiltros,
    setFiltroPendientesANacex,
    setVista,
    tema,
  } = usePedidos();

  const [modoGeo, setModoGeo] = useState<'provincia' | 'pais'>('provincia');

  const kpis = useMemo(() => {
    const total = pedidos.length;
    const pendientes = pedidos.filter((p) => p.estado === 'Pendiente').length;
    const preparados = pedidos.filter((p) => p.estado === 'Preparado').length;
    const enviados = pedidos.filter((p) => p.estado === 'Enviado').length;
    const entregados = pedidos.filter((p) => p.estado === 'Entregado').length;
    const incidencias = pedidos.filter((p) => p.estado === 'Incidencia').length;
    const unidadesTotales = pedidos.reduce(
      (acc, p) => acc + p.lineas.reduce((s, l) => s + l.cantidad, 0),
      0
    );
    const facturacionTotal = pedidos.reduce((acc, p) => acc + (p.importeTotal || 0), 0);
    const enviosActivosIds = new Set(
      envios.filter((e) => e.estado === 'Enviado').map((e) => e.id)
    );
    const pendientesANacex = new Set(
      entregasNacex
        .filter((ent) => ent.estado === 'Pendiente' && enviosActivosIds.has(ent.envioId))
        .map((ent) => ent.pedidoId)
    ).size;

    return {
      total,
      pendientes,
      preparados,
      enviados,
      entregados,
      incidencias,
      unidadesTotales,
      facturacionTotal,
      pendientesANacex,
    };
  }, [pedidos, envios, entregasNacex]);

  const datosPorEstado = useMemo(() => {
    return ESTADOS_PEDIDO.map((estado: EstadoPedido) => ({
      estado,
      cantidad: pedidos.filter((p) => p.estado === estado).length,
      color: COLORES_ESTADO_HEX[estado],
    }));
  }, [pedidos]);

  const rankingProductos = useMemo(() => {
    const mapa = new Map<string, { producto: string; unidades: number; pedidos: number }>();
    for (const p of pedidos) {
      const vistosEnPedido = new Set<string>();
      for (const l of p.lineas) {
        const nombre = l.producto.trim();
        if (!nombre) continue;
        const actual = mapa.get(nombre) || { producto: nombre, unidades: 0, pedidos: 0 };
        actual.unidades += l.cantidad;
        if (!vistosEnPedido.has(nombre)) {
          actual.pedidos += 1;
          vistosEnPedido.add(nombre);
        }
        mapa.set(nombre, actual);
      }
    }
    return Array.from(mapa.values())
      .sort((a, b) => b.unidades - a.unidades)
      .slice(0, 7)
      .map((item) => ({
        ...item,
        nombreCorto:
          item.producto.length > 28 ? item.producto.slice(0, 26).trim() + '…' : item.producto,
      }));
  }, [pedidos]);

  const datosGeograficos = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const p of pedidos) {
      const clave =
        modoGeo === 'provincia'
          ? obtenerProvinciaDesdeCP(p.destinatario.codigoPostal, p.destinatario.pais)
          : `${obtenerNombrePais(p.destinatario.pais)} (${p.destinatario.pais})`;
      mapa.set(clave, (mapa.get(clave) || 0) + 1);
    }
    return Array.from(mapa.entries())
      .map(([nombre, total]) => ({ nombre, total }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 8);
  }, [pedidos, modoGeo]);

  const clientesRepetidos = useMemo(() => {
    return Array.from(clientesPorEmail.entries())
      .filter(([, lista]) => lista.length > 1)
      .map(([email, lista]) => ({
        email,
        nombre: `${lista[0].destinatario.nombre} ${lista[0].destinatario.apellidos}`.trim(),
        cantidadPedidos: lista.length,
        importeTotal: lista.reduce((acc, p) => acc + (p.importeTotal || 0), 0),
      }))
      .sort((a, b) => b.cantidadPedidos - a.cantidadPedidos);
  }, [clientesPorEmail]);

  const colorEjes = tema === 'dark' ? '#94A3B8' : '#64748B';
  const colorGrid = tema === 'dark' ? '#1E293B' : '#E2E8F0';
  const tooltipStyle = {
    backgroundColor: tema === 'dark' ? '#0F172A' : '#FFFFFF',
    borderColor: tema === 'dark' ? '#334155' : '#E2E8F0',
    borderRadius: '8px',
    color: tema === 'dark' ? '#F8FAFC' : '#0F172A',
    fontSize: '12px',
  };

  if (cargandoPedidos) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        Cargando pedidos desde Firestore...
      </div>
    );
  }

  if (pedidos.length === 0) {
    return (
      <EstadoVacio
        titulo="Todavía no hay pedidos registrados"
        descripcion="Crea tu primer pedido manualmente o importa un archivo Excel/CSV exportado desde SQL."
        textoAccion="Crear primer pedido"
        onAccion={abrirNuevoPedido}
        textoSecundario="Importar Excel/CSV"
        onSecundario={() => setVista('importar')}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Tarjetas KPI */}
      <section aria-label="Indicadores principales" className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Pedidos totales</p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
            {kpis.total}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {kpis.facturacionTotal.toLocaleString('es-ES', {
              style: 'currency',
              currency: 'EUR',
              maximumFractionDigits: 0,
            })}{' '}
            acumulado
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Pendientes</p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
            {kpis.pendientes}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {kpis.preparados} preparados para salida
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Enviados</p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-violet-700 tabular-nums dark:text-violet-400">
            {kpis.enviados}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {kpis.entregados} ya entregados
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setFiltroPendientesANacex(true);
            setVista('envios');
          }}
          className="group rounded-xl border border-amber-200 bg-amber-50/60 p-4 text-left transition-colors hover:border-amber-300 hover:bg-amber-50 focus-visible:outline-2 focus-visible:outline-amber-600 dark:border-amber-900/60 dark:bg-amber-950/30 dark:hover:border-amber-800 dark:hover:bg-amber-950/50"
        >
          <div className="flex items-center justify-between gap-1">
            <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
              Pendientes de entregar a Nacex
            </p>
            <ArrowRight
              className="h-3.5 w-3.5 shrink-0 text-amber-700 transition-transform group-hover:translate-x-0.5 dark:text-amber-400"
              aria-hidden="true"
            />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-amber-700 tabular-nums dark:text-amber-300">
            {kpis.pendientesANacex}
          </p>
          <p className="mt-1 text-xs text-amber-700/80 dark:text-amber-400/80">
            Ver en Envíos
          </p>
        </button>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Con incidencia</p>
          <p
            className={`mt-2 text-2xl font-bold tracking-tight tabular-nums ${
              kpis.incidencias > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {kpis.incidencias}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {kpis.incidencias > 0 ? 'Requieren revisión' : 'Sin incidencias activas'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Unidades totales</p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
            {kpis.unidadesTotales}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            Media {(kpis.unidadesTotales / Math.max(1, kpis.total)).toFixed(1)} uds./pedido
          </p>
        </div>
      </section>

      {/* Panel de Calidad de Datos */}
      <section
        aria-labelledby="titulo-calidad-datos"
        className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {avisos.length > 0 ? (
              <ShieldAlert className="h-5 w-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            )}
            <div>
              <h2
                id="titulo-calidad-datos"
                className="text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                Calidad de datos
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {avisos.length > 0
                  ? `${avisos.length} aviso${avisos.length === 1 ? '' : 's'} de validación detectado${
                      avisos.length === 1 ? '' : 's'
                    } en los envíos actuales`
                  : 'Todos los pedidos cumplen las validaciones de teléfono, email, CP y referencia'}
              </p>
            </div>
          </div>

          {avisos.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setFiltros((prev) => ({ ...prev, soloConAvisos: true }));
                setVista('pedidos');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-amber-600 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300 dark:hover:bg-amber-950"
            >
              <span>Ver todos en listado</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {avisos.length > 0 && (
          <div className="mt-4 divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
            {avisos.slice(0, 6).map((aviso, idx) => (
              <div
                key={`${aviso.pedidoId}-${aviso.tipo}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <AlertTriangle
                    className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                        #{aviso.pedidoId}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{aviso.referencia}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {aviso.destinatarioNombre}
                      </span>
                    </div>
                    <p className="text-xs text-amber-800 dark:text-amber-300">{aviso.mensaje}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => abrirDetallePedido(aviso.pedidoId)}
                  className="shrink-0 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Corregir
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Gráficos principales */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Gráfico 1: Pedidos por estado */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Pedidos por estado
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Distribución actual de la cola de preparación y envío
              </p>
            </div>
            <Truck className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={datosPorEstado} margin={{ top: 8, right: 12, left: -18, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={colorGrid} vertical={false} />
                <XAxis
                  dataKey="estado"
                  tick={{ fill: colorEjes, fontSize: 12 }}
                  axisLine={{ stroke: colorGrid }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: colorEjes, fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(value) => [`${value} pedidos`, 'Cantidad']}
                />
                <Bar dataKey="cantidad" radius={[6, 6, 0, 0]} maxBarSize={48}>
                  {datosPorEstado.map((entry) => (
                    <Cell key={entry.estado} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Gráfico 2: Distribución geográfica por provincia / país */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Envíos por destino
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {modoGeo === 'provincia'
                  ? 'Provincia deducida de los 2 primeros dígitos del CP'
                  : 'Agrupación por código ISO de país'}
              </p>
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setModoGeo('provincia')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  modoGeo === 'provincia'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Por provincia
              </button>
              <button
                type="button"
                onClick={() => setModoGeo('pais')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  modoGeo === 'pais'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Por país
              </button>
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={datosGeograficos}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 10, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={colorGrid} horizontal={false} />
                <XAxis
                  type="number"
                  allowDecimals={false}
                  tick={{ fill: colorEjes, fontSize: 12 }}
                  axisLine={{ stroke: colorGrid }}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="nombre"
                  width={130}
                  tick={{ fill: colorEjes, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(value) => [`${value} pedidos`, 'Envíos']}
                />
                <Bar dataKey="total" fill="#2563EB" radius={[0, 6, 6, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Ranking de productos más vendidos + Clientes frecuentes */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Productos más vendidos
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ranking por unidades totales enviadas y solicitadas
              </p>
            </div>
            <Package className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={rankingProductos}
                layout="vertical"
                margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={colorGrid} horizontal={false} />
                <XAxis
                  type="number"
                  allowDecimals={false}
                  tick={{ fill: colorEjes, fontSize: 12 }}
                  axisLine={{ stroke: colorGrid }}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="nombreCorto"
                  width={185}
                  tick={{ fill: colorEjes, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(value, _name, item) => [
                    `${value} uds. (${item?.payload?.pedidos ?? 0} pedidos)`,
                    item?.payload?.producto || 'Producto',
                  ]}
                />
                <Bar dataKey="unidades" fill="#0EA5E9" radius={[0, 6, 6, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Clientes con varios pedidos
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Detectados automáticamente por email
              </p>
            </div>
            <Users className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>

          {clientesRepetidos.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No hay emails repetidos en el conjunto actual.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {clientesRepetidos.map((c) => (
                <div key={c.email} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                      {c.nombre}
                    </p>
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {c.email} · <span className="tabular-nums">{c.cantidadPedidos}</span> pedidos
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => abrirHistorialCliente(c.email)}
                    className="shrink-0 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    Historial
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
