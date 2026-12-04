import React from 'react';
import { ArrowUpRight, Mail, MapPin, Phone, User, X } from 'lucide-react';
import { usePedidos } from '../context/PedidosContext';
import { EstadoBadge } from './EstadoBadge';

/**
 * Modal de historial de cliente agrupado por correo electrónico.
 * Permite consultar pedidos repetidos del mismo cliente y navegar directamente a cualquiera.
 */
export const HistorialClienteModal: React.FC = () => {
  const {
    historialClienteEmail,
    cerrarHistorialCliente,
    clientesPorEmail,
    abrirDetallePedido,
  } = usePedidos();

  if (!historialClienteEmail) return null;

  const pedidosCliente = (clientesPorEmail.get(historialClienteEmail) || []).slice().sort((a, b) => b.id - a.id);
  const primero = pedidosCliente[0];

  const totalImporte = pedidosCliente.reduce((acc, p) => acc + (p.importeTotal || 0), 0);
  const totalUnidades = pedidosCliente.reduce(
    (acc, p) => acc + p.lineas.reduce((s, l) => s + l.cantidad, 0),
    0
  );

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-historial-cliente"
    >
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <User className="h-5 w-5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <h2
                id="titulo-historial-cliente"
                className="text-lg font-semibold text-slate-900 dark:text-slate-100"
              >
                Historial del cliente
              </h2>
            </div>
            <p className="mt-1 flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
              <Mail className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{historialClienteEmail}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={cerrarHistorialCliente}
            aria-label="Cerrar historial del cliente"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {primero && (
          <div className="grid grid-cols-1 gap-4 border-b border-slate-200 bg-slate-50/70 px-6 py-4 sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-800/40">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Nombre principal</p>
              <p className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                {primero.destinatario.nombre} {primero.destinatario.apellidos}
              </p>
              {primero.destinatario.telefono && (
                <p className="mt-1 flex items-center gap-1 text-xs text-slate-600 dark:text-slate-400">
                  <Phone className="h-3 w-3" aria-hidden="true" />
                  <span className="font-mono tabular-nums">{primero.destinatario.telefono}</span>
                </p>
              )}
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Última dirección</p>
              <p className="mt-0.5 flex items-start gap-1 text-xs text-slate-700 dark:text-slate-300">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                <span>
                  {primero.destinatario.direccion}, {primero.destinatario.codigoPostal}{' '}
                  {primero.destinatario.ciudad} ({primero.destinatario.pais})
                </span>
              </p>
            </div>
            <div className="flex items-center justify-between sm:flex-col sm:items-end sm:justify-center">
              <div className="text-left sm:text-right">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {pedidosCliente.length} pedido{pedidosCliente.length === 1 ? '' : 's'} ·{' '}
                  <span className="tabular-nums">{totalUnidades}</span> uds.
                </p>
                <p className="mt-0.5 text-base font-bold text-slate-900 tabular-nums dark:text-slate-100">
                  {totalImporte.toLocaleString('es-ES', {
                    style: 'currency',
                    currency: 'EUR',
                  })}
                </p>
              </div>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-6 py-4">
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {pedidosCliente.map((p) => (
              <div key={p.id} className="py-3.5 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                      #{p.id}
                    </span>
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                      {p.referencia}
                    </span>
                    {p.fecha && (
                      <span className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
                        {p.fecha}
                      </span>
                    )}
                    <EstadoBadge estado={p.estado} compacto />
                  </div>
                  <div className="flex items-center gap-3">
                    {p.importeTotal !== undefined && (
                      <span className="text-sm font-semibold text-slate-800 tabular-nums dark:text-slate-200">
                        {p.importeTotal.toLocaleString('es-ES', {
                          style: 'currency',
                          currency: 'EUR',
                        })}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        cerrarHistorialCliente();
                        abrirDetallePedido(p.id);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <span>Abrir</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <ul className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                  {p.lineas.map((l) => (
                    <li key={l.id} className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-slate-800 tabular-nums dark:text-slate-300">
                        {l.cantidad}×
                      </span>
                      <span>{l.producto}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
