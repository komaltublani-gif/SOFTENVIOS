import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import { usePedidos } from '../context/PedidosContext';
import { Pedido } from '../types/pedido';
import {
  ResultadoImportacion,
  descargarPlantillaVaciaExcel,
  procesarArchivoImportacion,
} from '../utils/excel';
import { calcularAvisosCalidad } from '../utils/validacion';

export const ImportarView: React.FC = () => {
  const { pedidos, importarPedidosLote, setVista, agregarToast } = usePedidos();

  const inputRef = useRef<HTMLInputElement | null>(null);
  const [bufferArchivo, setBufferArchivo] = useState<ArrayBuffer | null>(null);
  const [nombreArchivo, setNombreArchivo] = useState<string>('');
  const [conCabecera, setConCabecera] = useState<boolean | undefined>(undefined);
  const [estrategiaDuplicados, setEstrategiaDuplicados] = useState<'omitir' | 'reemplazar'>('omitir');
  const [resultado, setResultado] = useState<ResultadoImportacion | null>(null);
  const [expandidos, setExpandidos] = useState<Set<number>>(new Set());
  const [errorLectura, setErrorLectura] = useState<string>('');

  const referenciasExistentes = useMemo(
    () => new Set(pedidos.map((p) => p.referencia.toUpperCase())),
    [pedidos]
  );

  const idsExistentes = useMemo(() => new Set(pedidos.map((p) => p.id)), [pedidos]);

  const procesarBuffer = (buf: ArrayBuffer, nombre: string, cabeceraForzada?: boolean) => {
    try {
      setErrorLectura('');
      const res = procesarArchivoImportacion(buf, cabeceraForzada, referenciasExistentes);
      setBufferArchivo(buf);
      setNombreArchivo(nombre);
      setConCabecera(cabeceraForzada !== undefined ? cabeceraForzada : res.tieneCabeceraDetectada);
      setResultado(res);

      if (res.pedidosAgrupados.length === 0) {
        setErrorLectura('No se encontraron filas con un ID de pedido válido en el archivo.');
      }
    } catch {
      setErrorLectura(
        'No se pudo leer el archivo. Asegúrate de que es un .xlsx, .xls o .csv válido.'
      );
      setResultado(null);
    }
  };

  const handleArchivoSeleccionado = async (file: File | undefined) => {
    if (!file) return;
    const buf = await file.arrayBuffer();
    procesarBuffer(buf, file.name, undefined);
  };

  const toggleCabecera = (valor: boolean) => {
    setConCabecera(valor);
    if (bufferArchivo) {
      procesarBuffer(bufferArchivo, nombreArchivo, valor);
    }
  };

  const calidadLote = useMemo(() => {
    if (!resultado) return null;
    return calcularAvisosCalidad(resultado.pedidosAgrupados);
  }, [resultado]);

  const idsYaEnSistema = useMemo(() => {
    if (!resultado) return 0;
    return resultado.pedidosAgrupados.filter((p) => idsExistentes.has(p.id)).length;
  }, [resultado, idsExistentes]);

  const [importando, setImportando] = useState(false);

  const confirmarImportacion = async () => {
    if (!resultado || resultado.pedidosAgrupados.length === 0 || importando) return;

    setImportando(true);
    try {
      const { agregados, actualizados, omitidos } = await importarPedidosLote(
        resultado.pedidosAgrupados,
        estrategiaDuplicados
      );

      agregarToast({
        tipo: 'exito',
        titulo: 'Importación completada en Firestore',
        descripcion: `${agregados} añadidos · ${actualizados} actualizados · ${omitidos} omitidos`,
      });

      setResultado(null);
      setBufferArchivo(null);
      setNombreArchivo('');
      setVista('pedidos');
    } finally {
      setImportando(false);
    }
  };

  const toggleExpandir = (id: number) => {
    setExpandidos((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-6">
      {/* Zona de carga y explicación de columnas SQL */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-2 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Subir exportación SQL (.xlsx, .xls o .csv)
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Las filas con el mismo ID se agrupan automáticamente en un único pedido y se reparan
            mojibake, CPs, teléfonos y nombres.
          </p>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleArchivoSeleccionado(e.dataTransfer.files?.[0]);
            }}
            className="mt-4 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center transition-colors hover:border-blue-400 dark:border-slate-700 dark:bg-slate-800/40"
          >
            <Upload className="h-9 w-9 text-slate-400" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-slate-800 dark:text-slate-200">
              Arrastra aquí tu archivo Excel o CSV
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Compatible con archivos sin cabecera exportados directamente desde SQL
            </p>
            <input
              ref={inputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="sr-only"
              onChange={(e) => handleArchivoSeleccionado(e.target.files?.[0])}
            />
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                <span>Seleccionar archivo</span>
              </button>
              <button
                type="button"
                onClick={descargarPlantillaVaciaExcel}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Descargar plantilla .xlsx</span>
              </button>
            </div>
          </div>

          {errorLectura && (
            <div
              role="alert"
              className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorLectura}</span>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Orden de columnas esperado (SQL)
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Se ignoran columnas vacías o con valor <span className="font-mono">0</span>:
          </p>
          <ol className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
            <li>1. ID</li>
            <li>10. Email</li>
            <li>2. REF</li>
            <li className="text-slate-400">11. (vacía)</li>
            <li>3. DATA (fecha)</li>
            <li>12. Teléfono</li>
            <li>4. PERSONA ENVIO</li>
            <li className="text-slate-400">13. (extra)</li>
            <li>5. MONTANTE (€)</li>
            <li>14. Dirección</li>
            <li>6. Productos</li>
            <li className="text-slate-400">15. (vacía)</li>
            <li>7. Cantidad</li>
            <li>16. CP</li>
            <li>8. Nombre</li>
            <li>17. Ciudad</li>
            <li>9. Apellidos</li>
            <li>18. País (ISO)</li>
          </ol>
        </section>
      </div>

      {/* Vista previa de importación */}
      {resultado && resultado.pedidosAgrupados.length > 0 && calidadLote && (
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Vista previa: {nombreArchivo}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                {resultado.filasLeidas} filas leídas ·{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {resultado.pedidosAgrupados.length} pedidos agrupados
                </strong>{' '}
                · {calidadLote.avisos.length} avisos de validación
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {bufferArchivo && (
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={Boolean(conCabecera)}
                    onChange={(e) => toggleCabecera(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>Primera fila es cabecera</span>
                </label>
              )}

              {idsYaEnSistema > 0 && (
                <select
                  aria-label="Cómo tratar IDs existentes"
                  value={estrategiaDuplicados}
                  onChange={(e) =>
                    setEstrategiaDuplicados(e.target.value as 'omitir' | 'reemplazar')
                  }
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <option value="omitir">
                    Omitir {idsYaEnSistema} ID ya existente{idsYaEnSistema === 1 ? '' : 's'}
                  </option>
                  <option value="reemplazar">
                    Reemplazar {idsYaEnSistema} ID existente{idsYaEnSistema === 1 ? '' : 's'}
                  </option>
                </select>
              )}

              <button
                type="button"
                disabled={importando}
                onClick={() => void confirmarImportacion()}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-emerald-600 disabled:opacity-60"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>{importando ? 'Guardando en Firestore...' : 'Confirmar importación'}</span>
              </button>
            </div>
          </div>

          {calidadLote.avisos.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
              <p className="font-semibold">
                Se detectaron {calidadLote.avisos.length} avisos tras la limpieza automática:
              </p>
              <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                Puedes confirmar la importación igualmente y corregir cada aviso después desde el
                panel «Calidad de datos» o en la ficha del pedido.
              </p>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs dark:divide-slate-800">
              <thead className="bg-slate-50 font-semibold text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                <tr>
                  <th className="w-8 px-2 py-2.5" />
                  <th className="px-3 py-2.5">ID</th>
                  <th className="px-3 py-2.5">REF</th>
                  <th className="px-3 py-2.5">Destinatario (limpio)</th>
                  <th className="px-3 py-2.5">Teléfono</th>
                  <th className="px-3 py-2.5">Dirección / CP / Ciudad</th>
                  <th className="px-3 py-2.5 text-right">Líneas</th>
                  <th className="px-3 py-2.5">Avisos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {resultado.pedidosAgrupados.map((p: Pedido) => {
                  const avisosPedido = calidadLote.avisosPorPedido.get(p.id) || [];
                  const yaExiste = idsExistentes.has(p.id);
                  const abierto = expandidos.has(p.id);

                  return (
                    <React.Fragment key={p.id}>
                      <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-2 py-2.5">
                          <button
                            type="button"
                            onClick={() => toggleExpandir(p.id)}
                            aria-label={`Ver líneas del pedido ${p.id}`}
                            className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          >
                            {abierto ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                          #{p.id}
                          {yaExiste && (
                            <span className="ml-1.5 text-[11px] font-normal text-blue-600 dark:text-blue-400">
                              (existe)
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                          {p.referencia}
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-slate-900 dark:text-slate-100">
                            {p.destinatario.nombre} {p.destinatario.apellidos}
                          </p>
                          <p className="text-slate-500 dark:text-slate-400">
                            {p.destinatario.email || 'Sin email'}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-700 tabular-nums dark:text-slate-300">
                          {p.destinatario.telefono || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">
                          <p>{p.destinatario.direccion}</p>
                          <p className="text-slate-500 dark:text-slate-400">
                            <span className="font-mono">{p.destinatario.codigoPostal}</span> ·{' '}
                            {p.destinatario.ciudad} ({p.destinatario.pais})
                          </p>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                          {p.lineas.length} ({p.lineas.reduce((s, l) => s + l.cantidad, 0)} uds.)
                        </td>
                        <td className="px-3 py-2.5">
                          {avisosPedido.length > 0 ? (
                            <div className="space-y-1 text-amber-700 dark:text-amber-300">
                              {avisosPedido.map((a, idx) => (
                                <p key={idx} className="flex items-start gap-1">
                                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                  <span>{a.mensaje}</span>
                                </p>
                              ))}
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>Válido</span>
                            </span>
                          )}
                        </td>
                      </tr>
                      {abierto && (
                        <tr className="bg-slate-50 dark:bg-slate-800/30">
                          <td colSpan={8} className="px-8 py-2.5">
                            <ul className="space-y-1">
                              {p.lineas.map((l) => (
                                <li
                                  key={l.id}
                                  className="flex items-center justify-between text-slate-700 dark:text-slate-300"
                                >
                                  <span>{l.producto}</span>
                                  <span className="font-mono font-semibold tabular-nums">
                                    {l.cantidad}×
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
