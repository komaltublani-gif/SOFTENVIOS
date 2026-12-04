import React, { useState } from 'react';
import { FileDown, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { EstadoBadge } from '../components/EstadoBadge';
import { usePedidos } from '../context/PedidosContext';
import { exportarPedidosArchivo } from '../utils/excel';
import { generarReportePedidosPDF } from '../utils/pdf';

export const ExportarView: React.FC = () => {
  const { pedidos, pedidosFiltrados, filtros, agregarToast } = usePedidos();

  const [alcance, setAlcance] = useState<'filtrados' | 'todos'>('filtrados');
  const [modoArchivo, setModoArchivo] = useState<'por_pedido' | 'por_linea'>('por_pedido');

  const listaExportar = alcance === 'filtrados' ? pedidosFiltrados : pedidos;
  const totalUnidades = listaExportar.reduce(
    (acc, p) => acc + p.lineas.reduce((s, l) => s + l.cantidad, 0),
    0
  );

  const handleDescargar = (formato: 'csv' | 'xlsx') => {
    if (listaExportar.length === 0) {
      agregarToast({
        tipo: 'aviso',
        titulo: 'No hay pedidos para exportar',
        descripcion: 'Ajusta los filtros o selecciona todos los pedidos.',
      });
      return;
    }

    exportarPedidosArchivo(listaExportar, formato, modoArchivo);
    agregarToast({
      tipo: 'exito',
      titulo: `Archivo ${formato.toUpperCase()} descargado`,
      descripcion: `${listaExportar.length} pedidos exportados`,
    });
  };

  const handleDescargarPDF = () => {
    if (listaExportar.length === 0) {
      agregarToast({
        tipo: 'aviso',
        titulo: 'No hay pedidos para generar el PDF',
        descripcion: 'Ajusta los filtros o selecciona todos los pedidos.',
      });
      return;
    }

    generarReportePedidosPDF(
      listaExportar,
      alcance === 'filtrados' ? filtros : undefined
    );
    agregarToast({
      tipo: 'exito',
      titulo: 'Reporte PDF descargado',
      descripcion: `${listaExportar.length} pedidos incluidos para imprimir`,
    });
  };

  return (
    <div className="space-y-6">
      {/* Opciones de descarga */}
      <section className="no-print rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Exportar envíos y generar hoja de ruta
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Descarga los pedidos filtrados en Excel/CSV o imprime el manifiesto de recogida para el
              transportista.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleDescargar('csv')}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FileText className="h-4 w-4" aria-hidden="true" />
              <span>Descargar CSV</span>
            </button>
            <button
              type="button"
              onClick={() => handleDescargar('xlsx')}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>Descargar Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              onClick={handleDescargarPDF}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FileDown className="h-4 w-4 text-red-600 dark:text-red-400" aria-hidden="true" />
              <span>Descargar PDF</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>Imprimir hoja de ruta</span>
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2 dark:border-slate-800">
          <div>
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Conjunto de pedidos
            </p>
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAlcance('filtrados')}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  alcance === 'filtrados'
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                Lista filtrada ({pedidosFiltrados.length})
              </button>
              <button
                type="button"
                onClick={() => setAlcance('todos')}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  alcance === 'todos'
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                Todos los pedidos ({pedidos.length})
              </button>
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Estructura de filas (Excel / CSV)
            </p>
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setModoArchivo('por_pedido')}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  modoArchivo === 'por_pedido'
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                1 fila por pedido
              </button>
              <button
                type="button"
                onClick={() => setModoArchivo('por_linea')}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  modoArchivo === 'por_linea'
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                1 fila por producto (SQL)
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Hoja de ruta imprimible */}
      <section
        id="zona-impresion"
        className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <p className="text-xs font-semibold tracking-wider text-slate-500 dark:text-slate-400">
              HOJA DE RUTA DE EXPEDICIÓN
            </p>
            <h3 className="mt-0.5 text-lg font-bold text-slate-900 dark:text-slate-100">
              FotoCine Pro — Manifiesto de Salida
            </h3>
          </div>
          <div className="text-right text-xs text-slate-600 tabular-nums dark:text-slate-400">
            <p>Fecha: {new Date().toLocaleDateString('es-ES')}</p>
            <p>
              <strong>{listaExportar.length}</strong> expediciones ·{' '}
              <strong>{totalUnidades}</strong> unidades
            </p>
          </div>
        </div>

        {listaExportar.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            No hay envíos incluidos en la selección actual.
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs dark:divide-slate-800">
              <thead className="bg-slate-50 font-semibold text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                <tr>
                  <th className="w-8 px-2 py-2.5 text-center">OK</th>
                  <th className="px-3 py-2.5">ID / Ref.</th>
                  <th className="px-3 py-2.5">Destinatario y Contacto</th>
                  <th className="px-3 py-2.5">Dirección de Entrega</th>
                  <th className="px-3 py-2.5">Material</th>
                  <th className="px-3 py-2.5">Agencia / Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {listaExportar.map((p) => (
                  <tr key={p.id}>
                    <td className="px-2 py-3 text-center">
                      <span
                        className="inline-block h-4 w-4 rounded border border-slate-400"
                        aria-hidden="true"
                      />
                    </td>
                    <td className="px-3 py-3 font-mono whitespace-nowrap">
                      <p className="font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                        #{p.id}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400">{p.referencia}</p>
                    </td>
                    <td className="px-3 py-3">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {p.destinatario.nombre} {p.destinatario.apellidos}
                      </p>
                      <p className="font-mono text-slate-600 tabular-nums dark:text-slate-400">
                        {p.destinatario.telefono || 'Sin teléfono'}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-slate-700 dark:text-slate-300">
                      <p>{p.destinatario.direccion}</p>
                      <p className="font-medium">
                        <span className="font-mono tabular-nums">{p.destinatario.codigoPostal}</span>{' '}
                        {p.destinatario.ciudad} ({p.destinatario.pais})
                      </p>
                    </td>
                    <td className="px-3 py-3 text-slate-700 dark:text-slate-300">
                      <ul className="space-y-0.5">
                        {p.lineas.map((l) => (
                          <li key={l.id}>
                            <span className="font-mono font-semibold">{l.cantidad}×</span>{' '}
                            {l.producto}
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <div className="space-y-1">
                        <EstadoBadge estado={p.estado} compacto />
                        <p className="text-slate-600 dark:text-slate-400">
                          {p.transportista || 'Nacex'}
                        </p>
                        {p.numeroSeguimiento && (
                          <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {p.numeroSeguimiento}
                          </p>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="mt-6 hidden justify-between border-t border-slate-300 pt-4 text-xs text-slate-600 print:flex">
          <span>Firma almacén FotoCine: ________________________</span>
          <span>Firma conductor / agencia: ________________________</span>
        </div>
      </section>
    </div>
  );
};
