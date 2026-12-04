import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  Printer,
  RotateCcw,
  Save,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePedidos } from '../context/PedidosContext';
import {
  AnchoPapelTicket,
  ConfigTicket,
  REGLAS_REDONDEO_TICKET,
} from '../types/pedido';
import {
  CONFIG_TICKET_DEFECTO,
  normalizarTipoIgi,
  sanitizarConfigTicket,
  sanitizarReglaRedondeo,
  sanitizarSerieTicket,
} from '../utils/ticketCalculos';
import {
  generarDocumentoTicketPrueba,
  imprimirHtmlEnIframeOculto,
} from '../utils/ticketHtml';
import {
  estimarTamanoBytesDataUrl,
  procesarDataUrlImagenBlancoYNegro,
  procesarLogoBlancoYNegro,
} from '../utils/ticketLogo';

export const ConfiguracionTicketView: React.FC = () => {
  const { userProfile } = useAuth();
  const { configTicket, guardarConfigTicket, agregarToast } = usePedidos();

  const esAdmin = userProfile?.rol === 'admin';

  const [form, setForm] = useState<ConfigTicket>(configTicket);
  const [tiposIgiTexto, setTiposIgiTexto] = useState<string>(
    configTicket.tiposIgi.join(', ')
  );
  const [logoSrcOriginal, setLogoSrcOriginal] = useState<string>('');
  const [umbralLogo, setUmbralLogo] = useState<number>(160);
  const [procesandoLogo, setProcesandoLogo] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    setForm(configTicket);
    setTiposIgiTexto(configTicket.tiposIgi.join(', '));
  }, [configTicket]);

  if (!esAdmin) {
    return (
      <div className="rounded-xl border border-red-200 bg-white p-8 text-center dark:border-red-900 dark:bg-slate-900">
        <Shield className="mx-auto h-8 w-8 text-red-500" aria-hidden="true" />
        <h2 className="mt-3 text-base font-bold text-slate-900 dark:text-slate-100">
          Acceso restringido a administradores
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Solo los usuarios con rol Administrador pueden configurar los datos y diseño del ticket.
        </p>
      </div>
    );
  }

  const parsearTiposIgiDesdeTexto = (texto: string): number[] => {
    const nums = texto
      .split(',')
      .map((s) => Number(s.trim().replace(',', '.')))
      .filter((n) => Number.isFinite(n) && n >= 0 && n <= 100)
      .map(normalizarTipoIgi);
    const unicos = Array.from(new Set(nums)).sort((a, b) => a - b).slice(0, 6);
    return unicos.length > 0 ? unicos : [...CONFIG_TICKET_DEFECTO.tiposIgi];
  };

  const handleSubirLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setProcesandoLogo(true);
    setErrorMsg('');
    try {
      const res = await procesarLogoBlancoYNegro(file, umbralLogo);
      setLogoSrcOriginal(res.srcOriginal);
      setForm((prev) => ({ ...prev, logoDataUrl: res.logoDataUrl }));
      agregarToast({
        tipo: 'exito',
        titulo: 'Logotipo convertido a blanco y negro',
        descripcion: `Tamaño optimizado: ${Math.round(res.bytes / 1024)} KB`,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo procesar el logotipo.');
    } finally {
      setProcesandoLogo(false);
    }
  };

  const handleCambiarUmbralLogo = async (nuevoUmbral: number) => {
    setUmbralLogo(nuevoUmbral);
    const fuente = logoSrcOriginal || form.logoDataUrl;
    if (!fuente) return;
    setProcesandoLogo(true);
    try {
      const convertido = await procesarDataUrlImagenBlancoYNegro(fuente, nuevoUmbral);
      setForm((prev) => ({ ...prev, logoDataUrl: convertido }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al ajustar el contraste.');
    } finally {
      setProcesandoLogo(false);
    }
  };

  const handleQuitarLogo = () => {
    setLogoSrcOriginal('');
    setForm((prev) => ({ ...prev, logoDataUrl: '' }));
  };

  const construirConfigLimpia = (): ConfigTicket => {
    const tiposIgi = parsearTiposIgiDesdeTexto(tiposIgiTexto);
    const igiDef = tiposIgi.includes(form.igiPorDefecto) ? form.igiPorDefecto : tiposIgi[0];
    return sanitizarConfigTicket({
      ...form,
      serie: sanitizarSerieTicket(form.serie),
      tiposIgi,
      igiPorDefecto: igiDef,
    });
  };

  const handleGuardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (guardando) return;
    setErrorMsg('');
    const cfgLimpia = construirConfigLimpia();
    setGuardando(true);
    try {
      await guardarConfigTicket(cfgLimpia);
      setForm(cfgLimpia);
      setTiposIgiTexto(cfgLimpia.tiposIgi.join(', '));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo guardar la configuración.'
      );
    } finally {
      setGuardando(false);
    }
  };

  const handleTicketPrueba = (ancho: AnchoPapelTicket) => {
    const cfgLimpia = construirConfigLimpia();
    const docHtml = generarDocumentoTicketPrueba(cfgLimpia, ancho);
    imprimirHtmlEnIframeOculto(docHtml);
  };

  const handleRestaurarDefecto = () => {
    setForm(CONFIG_TICKET_DEFECTO);
    setTiposIgiTexto(CONFIG_TICKET_DEFECTO.tiposIgi.join(', '));
    setLogoSrcOriginal('');
    agregarToast({
      tipo: 'info',
      titulo: 'Valores por defecto cargados',
      descripcion: 'Pulsa "Guardar configuración" para aplicarlos.',
    });
  };

  const tiposIgiActuales = parsearTiposIgiDesdeTexto(tiposIgiTexto);
  const bytesLogo = estimarTamanoBytesDataUrl(form.logoDataUrl);
  const anioActual = new Date().getFullYear();

  return (
    <form onSubmit={handleGuardar} className="mx-auto max-w-4xl space-y-6" noValidate>
      {/* Cabecera */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Configuración del ticket térmico
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Ajustes para impresora Epson TM-T20IV en rollo de 80 mm o 58 mm.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleTicketPrueba(80)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Ticket de prueba 80 mm</span>
          </button>
          <button
            type="button"
            onClick={() => handleTicketPrueba(58)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Ticket de prueba 58 mm</span>
          </button>
          <button
            type="submit"
            disabled={guardando || procesandoLogo}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {guardando ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{guardando ? 'Guardando...' : 'Guardar configuración'}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 1. Datos fiscales y punto de venta */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h3 className="mb-4 text-sm font-semibold text-slate-900 dark:text-slate-100">
          Datos de tienda y serie
        </h3>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="cfg-razon"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Razón social
            </label>
            <input
              id="cfg-razon"
              type="text"
              maxLength={120}
              value={form.razonSocial}
              onChange={(e) => setForm((p) => ({ ...p, razonSocial: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-nrt"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              NRT
            </label>
            <input
              id="cfg-nrt"
              type="text"
              maxLength={40}
              value={form.nrt}
              onChange={(e) => setForm((p) => ({ ...p, nrt: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-calle"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Dirección / Calle
            </label>
            <input
              id="cfg-calle"
              type="text"
              maxLength={120}
              value={form.calle}
              onChange={(e) => setForm((p) => ({ ...p, calle: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="cfg-cp"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Código postal
              </label>
              <input
                id="cfg-cp"
                type="text"
                maxLength={20}
                value={form.codigoPostal}
                onChange={(e) => setForm((p) => ({ ...p, codigoPostal: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="cfg-pais"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                País (en negrita)
              </label>
              <input
                id="cfg-pais"
                type="text"
                maxLength={60}
                value={form.pais}
                onChange={(e) => setForm((p) => ({ ...p, pais: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="cfg-tel"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Teléfono
            </label>
            <input
              id="cfg-tel"
              type="text"
              maxLength={40}
              value={form.telefono}
              onChange={(e) => setForm((p) => ({ ...p, telefono: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-pdv"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Punto de venta (PDV)
            </label>
            <input
              id="cfg-pdv"
              type="text"
              maxLength={120}
              value={form.pdv}
              onChange={(e) => setForm((p) => ({ ...p, pdv: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-serie"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Serie de numeración
            </label>
            <input
              id="cfg-serie"
              type="text"
              maxLength={16}
              value={form.serie}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  serie: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
                }))
              }
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 uppercase focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Formato generado:{' '}
              <span className="font-mono font-semibold">
                {anioActual}-{sanitizarSerieTicket(form.serie)}-1
              </span>
            </p>
          </div>
        </div>
      </section>

      {/* 2. IGI y papel */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h3 className="mb-4 text-sm font-semibold text-slate-900 dark:text-slate-100">
          IGI y formato del papel
        </h3>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label
              htmlFor="cfg-tipos-igi"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Tipos de IGI (% separados por coma)
            </label>
            <input
              id="cfg-tipos-igi"
              type="text"
              value={tiposIgiTexto}
              onChange={(e) => setTiposIgiTexto(e.target.value)}
              placeholder="0, 1, 2.5, 4.5, 9.5"
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-igi-def"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Tipo de IGI por defecto
            </label>
            <select
              id="cfg-igi-def"
              value={
                tiposIgiActuales.includes(form.igiPorDefecto)
                  ? form.igiPorDefecto
                  : tiposIgiActuales[0]
              }
              onChange={(e) =>
                setForm((p) => ({ ...p, igiPorDefecto: Number(e.target.value) }))
              }
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              {tiposIgiActuales.map((t) => (
                <option key={t} value={t}>
                  {String(t).replace('.', ',')} %
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="cfg-ancho-def"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Ancho de papel por defecto
            </label>
            <select
              id="cfg-ancho-def"
              value={form.anchoPapelDefecto}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  anchoPapelDefecto: Number(e.target.value) === 58 ? 58 : 80,
                }))
              }
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <option value={80}>80 mm</option>
              <option value={58}>58 mm</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="cfg-imp-80"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Ancho imprimible 80 mm (mm)
            </label>
            <input
              id="cfg-imp-80"
              type="number"
              step="0.5"
              min="40"
              max="80"
              value={form.anchoImprimible80}
              onChange={(e) =>
                setForm((p) => ({ ...p, anchoImprimible80: Number(e.target.value) || 72 }))
              }
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-imp-58"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Ancho imprimible 58 mm (mm)
            </label>
            <input
              id="cfg-imp-58"
              type="number"
              step="0.5"
              min="30"
              max="58"
              value={form.anchoImprimible58}
              onChange={(e) =>
                setForm((p) => ({ ...p, anchoImprimible58: Number(e.target.value) || 52.5 }))
              }
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-regla-redondeo"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Regla de redondeo del total
            </label>
            <select
              id="cfg-regla-redondeo"
              value={form.reglaRedondeo}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  reglaRedondeo: sanitizarReglaRedondeo(e.target.value),
                }))
              }
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              {REGLAS_REDONDEO_TICKET.map((r) => (
                <option key={r.valor} value={r.valor}>
                  {r.etiqueta}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end pb-2 sm:col-span-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={form.preciosConIgi}
                onChange={(e) =>
                  setForm((p) => ({ ...p, preciosConIgi: e.target.checked }))
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Precios unitarios incluyen IGI (por defecto)</span>
            </label>
          </div>
        </div>
      </section>

      {/* 3. Textos y visibilidad */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h3 className="mb-4 text-sm font-semibold text-slate-900 dark:text-slate-100">
          Opciones de visualización y textos
        </h3>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={form.mostrarOP}
                onChange={(e) => setForm((p) => ({ ...p, mostrarOP: e.target.checked }))}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Mostrar número OP (ID del envío)</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={form.mostrarPedidoEnLinea}
                onChange={(e) =>
                  setForm((p) => ({ ...p, mostrarPedidoEnLinea: e.target.checked }))
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Mostrar pedido y bulto debajo de cada artículo</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={form.mostrarDesgloseIgi}
                onChange={(e) =>
                  setForm((p) => ({ ...p, mostrarDesgloseIgi: e.target.checked }))
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Mostrar tabla de desglose IGI al final del ticket</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={form.mostrarDocumentoNoFiscal}
                onChange={(e) =>
                  setForm((p) => ({ ...p, mostrarDocumentoNoFiscal: e.target.checked }))
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Mostrar aviso «Documento no fiscal»</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={form.mostrarCopiaEnReimpresion}
                onChange={(e) =>
                  setForm((p) => ({ ...p, mostrarCopiaEnReimpresion: e.target.checked }))
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Mostrar aviso «COPIA» al reimprimir</span>
            </label>
          </div>

          <div className="space-y-3">
            <div>
              <label
                htmlFor="cfg-texto-pie"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Texto de despedida
              </label>
              <input
                id="cfg-texto-pie"
                type="text"
                maxLength={120}
                value={form.textoPie}
                onChange={(e) => setForm((p) => ({ ...p, textoPie: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="cfg-texto-nofiscal"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Texto «Documento no fiscal»
              </label>
              <input
                id="cfg-texto-nofiscal"
                type="text"
                maxLength={120}
                value={form.textoDocumentoNoFiscal}
                onChange={(e) =>
                  setForm((p) => ({ ...p, textoDocumentoNoFiscal: e.target.value }))
                }
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="cfg-texto-copia"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Texto de reimpresión
              </label>
              <input
                id="cfg-texto-copia"
                type="text"
                maxLength={60}
                value={form.textoCopia}
                onChange={(e) => setForm((p) => ({ ...p, textoCopia: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
          </div>
        </div>
      </section>

      {/* 4. Logotipo B/N térmico */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Logotipo del ticket (blanco y negro puro)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Sube un PNG, JPG o SVG. Se convierte automáticamente a blanco y negro térmico (máx.
              576 px de ancho y 120 KB). Sin logo se mostrará «FOTO CINE COLOR».
            </p>
          </div>
          {form.logoDataUrl && (
            <button
              type="button"
              onClick={handleQuitarLogo}
              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:bg-slate-800 dark:text-red-400"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Quitar logo</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700">
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{procesandoLogo ? 'Procesando...' : 'Subir logotipo'}</span>
            <input
              type="file"
              accept=".png,.jpg,.jpeg,.svg,image/png,image/jpeg,image/svg+xml"
              disabled={procesandoLogo}
              onChange={(e) => void handleSubirLogo(e)}
              className="sr-only"
            />
          </label>

          {form.logoDataUrl && (
            <div className="flex items-center gap-3">
              <label
                htmlFor="cfg-umbral-logo"
                className="text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Umbral B/N ({umbralLogo}):
              </label>
              <input
                id="cfg-umbral-logo"
                type="range"
                min={60}
                max={230}
                value={umbralLogo}
                onChange={(e) => void handleCambiarUmbralLogo(Number(e.target.value))}
                className="w-32"
              />
              <span className="font-mono text-[11px] text-slate-500">
                {Math.round(bytesLogo / 1024)} KB
              </span>
            </div>
          )}
        </div>

        <div className="mt-4 flex min-h-20 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white p-4">
          {form.logoDataUrl ? (
            <img
              src={form.logoDataUrl}
              alt="Vista previa logotipo blanco y negro"
              className="max-h-24 max-w-full object-contain"
            />
          ) : (
            <span className="text-lg font-bold tracking-wide text-black">
              FOTO CINE COLOR
            </span>
          )}
        </div>
      </section>

      <div className="flex justify-start">
        <button
          type="button"
          onClick={handleRestaurarDefecto}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Restaurar valores por defecto</span>
        </button>
      </div>
    </form>
  );
};
