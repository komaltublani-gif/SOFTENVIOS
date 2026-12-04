import * as XLSX from 'xlsx';
import {
  calcularImportesPorBulto,
  calcularTotalesPedido,
  normalizarNumeracionLineasPedido,
  normalizarPersonaEnvio,
  obtenerPersonaEfectivaBulto,
  obtenerPersonasUnicasEnvio,
  redondearImporte,
} from '../services/sincronizacionPure';
import {
  Destinatario,
  EntregaNacex,
  Envio,
  LineaPedido,
  Pedido,
  TicketEnvio,
} from '../types/pedido';
import { formatearFechaHoraHistorial } from './fechas';
import {
  formatearNombrePropio,
  generarReferenciaUnica,
  limpiarValorTexto,
  normalizarCodigoPostal,
  normalizarTelefono,
  repararMojibake,
} from './limpieza';
import { obtenerProvinciaDesdeCP } from './provincias';

/**
 * Estructura esperada de columnas exportadas desde SQL (18 columnas, sin cabecera habitual):
 * 0: ID
 * 1: REF
 * 2: DATA (fecha)
 * 3: PERSONA ENVIO
 * 4: MONTANTE (importe total €)
 * 5: Productos
 * 6: Cantidad
 * 7: Nombre
 * 8: Apellidos
 * 9: Email
 * 10: (vacía)
 * 11: Teléfono
 * 12: (extra)
 * 13: Dirección
 * 14: (vacía)
 * 15: CP
 * 16: Ciudad
 * 17: País
 */

export interface ResultadoImportacion {
  filasLeidas: number;
  pedidosAgrupados: Pedido[];
  tieneCabeceraDetectada: boolean;
  refsDuplicadasEnLote: string[];
}

function obtenerTotalesPedidoExport(p: Pedido): {
  importeTotal: number | undefined;
  personaEnvio: string;
} {
  const tieneEnvio = (p.imputacionesEnvio?.length || 0) > 0;
  const tieneManual = (p.imputacionesManuales?.length || 0) > 0;
  if (tieneEnvio || tieneManual) {
    return calcularTotalesPedido(p.imputacionesEnvio || [], p.imputacionesManuales || []);
  }
  return {
    importeTotal: p.importeTotal,
    personaEnvio: p.personaEnvio || '',
  };
}

/**
 * Convierte fechas de Excel (número serial o string DD/MM/YYYY, YYYY-MM-DD...) a YYYY-MM-DD.
 */
function parsearFechaSQL(valor: unknown): string | undefined {
  if (valor === null || valor === undefined || valor === '' || valor === 0 || valor === '0') {
    return undefined;
  }

  // Número serial de Excel (ej. 45612)
  if (typeof valor === 'number' && valor > 20000 && valor < 80000) {
    const fechaUtc = new Date(Math.round((valor - 25569) * 86400 * 1000));
    if (!isNaN(fechaUtc.getTime())) {
      return fechaUtc.toISOString().slice(0, 10);
    }
  }

  const str = String(valor).trim();
  if (!str) return undefined;

  // YYYY-MM-DD (o con hora)
  const isoMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  // DD/MM/YYYY o DD-MM-YYYY
  const esMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (esMatch) {
    return `${esMatch[3]}-${esMatch[2].padStart(2, '0')}-${esMatch[1].padStart(2, '0')}`;
  }

  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }

  return undefined;
}

/**
 * Convierte importe numérico manejando comas decimales o símbolos €.
 */
function parsearImporte(valor: unknown): number | undefined {
  if (valor === null || valor === undefined || valor === '') return undefined;
  if (typeof valor === 'number') return valor > 0 ? Math.round(valor * 100) / 100 : undefined;

  const limpio = String(valor).replace(/[€\s]/g, '').replace(',', '.');
  const num = parseFloat(limpio);
  if (isNaN(num) || num <= 0) return undefined;
  return Math.round(num * 100) / 100;
}

/**
 * Detecta si la primera fila parece una fila de encabezados textuales.
 */
export function detectarFilaCabecera(fila: unknown[]): boolean {
  if (!fila || fila.length === 0) return false;
  const col0 = String(fila[0] ?? '').trim().toUpperCase();
  const col1 = String(fila[1] ?? '').trim().toUpperCase();
  const col5 = String(fila[5] ?? '').trim().toUpperCase();
  return (
    col0 === 'ID' ||
    col0 === 'ID_PEDIDO' ||
    col1 === 'REF' ||
    col1 === 'REFERENCIA' ||
    col5.includes('PRODUCTO') ||
    isNaN(Number(col0))
  );
}

/**
 * Lee un ArrayBuffer de .xlsx/.xls/.csv con SheetJS y agrupa filas por ID de pedido.
 */
export function procesarArchivoImportacion(
  buffer: ArrayBuffer,
  forzarCabecera?: boolean,
  referenciasExistentes: Set<string> = new Set()
): ResultadoImportacion {
  const workbook = XLSX.read(buffer, { type: 'array', codepage: 65001 });
  const nombreHoja = workbook.SheetNames[0];
  const hoja = workbook.Sheets[nombreHoja];
  const matriz = XLSX.utils.sheet_to_json<unknown[]>(hoja, {
    header: 1,
    defval: '',
    raw: true,
  });

  // Filtrar filas completamente vacías
  const filasNoVacias = matriz.filter((fila) =>
    Array.isArray(fila) && fila.some((celda) => String(celda ?? '').trim() !== '')
  );

  if (filasNoVacias.length === 0) {
    return {
      filasLeidas: 0,
      pedidosAgrupados: [],
      tieneCabeceraDetectada: false,
      refsDuplicadasEnLote: [],
    };
  }

  const cabeceraAuto = detectarFilaCabecera(filasNoVacias[0]);
  const usarCabecera = forzarCabecera !== undefined ? forzarCabecera : cabeceraAuto;
  const filasDatos = usarCabecera ? filasNoVacias.slice(1) : filasNoVacias;

  return agruparFilasSQL(filasDatos, cabeceraAuto, referenciasExistentes);
}

/**
 * Agrupa una matriz de filas en formato SQL en pedidos únicos con múltiples líneas.
 */
export function agruparFilasSQL(
  filasDatos: unknown[][],
  cabeceraAuto: boolean = false,
  referenciasExistentes: Set<string> = new Set()
): ResultadoImportacion {
  const grupos = new Map<
    number,
    {
      pedidoBase: Pedido;
      firmasDestinatario: Set<string>;
      nombresDestinatarios: string[];
    }
  >();

  const refsEnLote = new Map<string, number>();
  const refsUsadas = new Set(referenciasExistentes);

  for (let i = 0; i < filasDatos.length; i++) {
    const fila = filasDatos[i];
    if (!Array.isArray(fila)) continue;

    const idBruto = Number(String(fila[0] ?? '').replace(/\D/g, ''));
    if (!idBruto || isNaN(idBruto)) continue;

    const pais = limpiarValorTexto(fila[17]).toUpperCase() || 'ES';
    const refBruta = limpiarValorTexto(fila[1]).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const fecha = parsearFechaSQL(fila[2]);
    const personaEnvio = formatearNombrePropio(String(fila[3] ?? ''));
    const importeTotal = parsearImporte(fila[4]);

    const productoBruto = repararMojibake(limpiarValorTexto(fila[5]));
    const cantidadNum = Math.max(1, parseInt(String(fila[6] ?? '1'), 10) || 1);

    const destinatario: Destinatario = {
      nombre: formatearNombrePropio(String(fila[7] ?? '')),
      apellidos: formatearNombrePropio(String(fila[8] ?? '')),
      email: limpiarValorTexto(fila[9]).toLowerCase(),
      // fila[10] vacía
      telefono: normalizarTelefono(fila[11], pais),
      // fila[12] extra (se añade a notas si aporta info distinta de 0)
      direccion: repararMojibake(limpiarValorTexto(fila[13])),
      // fila[14] vacía
      codigoPostal: normalizarCodigoPostal(fila[15], pais),
      ciudad: formatearNombrePropio(String(fila[16] ?? '')),
      pais,
    };

    const extraCol12 = limpiarValorTexto(fila[12]);

    const firmaDest = [
      destinatario.nombre.toLowerCase(),
      destinatario.apellidos.toLowerCase(),
      destinatario.email.toLowerCase(),
      destinatario.direccion.toLowerCase(),
      destinatario.codigoPostal.toLowerCase(),
    ].join('|');

    const nombreEtiqueta = `${destinatario.nombre} ${destinatario.apellidos}`.trim() || 'Sin nombre';

    const existente = grupos.get(idBruto);
    if (!existente) {
      const refFinal = refBruta || generarReferenciaUnica(refsUsadas);
      refsUsadas.add(refFinal);
      refsEnLote.set(refFinal, (refsEnLote.get(refFinal) || 0) + 1);

      const lineas: LineaPedido[] = productoBruto
        ? [
            {
              id: `imp-${idBruto}-1-${i}`,
              producto: productoBruto,
              cantidad: cantidadNum,
            },
          ]
        : [];

      const nuevoPedido: Pedido = {
        id: idBruto,
        referencia: refFinal,
        fecha,
        importeTotal,
        personaEnvio: personaEnvio || undefined,
        imputacionesEnvio: [],
        estado: 'Pendiente',
        transportista: 'Nacex',
        notas: extraCol12 ? `Info adicional SQL: ${extraCol12}` : '',
        destinatario,
        lineas,
        historialEstados: [
          {
            estado: 'Pendiente',
            fecha: new Date().toISOString().slice(0, 16).replace('T', ' '),
            nota: 'Importado desde archivo Excel/CSV',
          },
        ],
        avisosImportacion: [],
      };

      grupos.set(idBruto, {
        pedidoBase: nuevoPedido,
        firmasDestinatario: new Set([firmaDest]),
        nombresDestinatarios: [nombreEtiqueta],
      });
    } else {
      // Añadir nueva línea de producto al mismo pedido
      if (productoBruto) {
        existente.pedidoBase.lineas.push({
          id: `imp-${idBruto}-${existente.pedidoBase.lineas.length + 1}-${i}`,
          producto: productoBruto,
          cantidad: cantidadNum,
        });
      }

      // Completar campos opcionales si la primera fila no los traía
      if (!existente.pedidoBase.fecha && fecha) existente.pedidoBase.fecha = fecha;
      if (!existente.pedidoBase.importeTotal && importeTotal) {
        existente.pedidoBase.importeTotal = importeTotal;
      }
      if (!existente.pedidoBase.personaEnvio && personaEnvio) {
        existente.pedidoBase.personaEnvio = personaEnvio;
      }

      // Comprobar si hay un destinatario distinto bajo el mismo ID
      if (!existente.firmasDestinatario.has(firmaDest)) {
        existente.firmasDestinatario.add(firmaDest);
        if (!existente.nombresDestinatarios.includes(nombreEtiqueta)) {
          existente.nombresDestinatarios.push(nombreEtiqueta);
        }
      }
    }
  }

  const pedidosAgrupados: Pedido[] = [];
  for (const { pedidoBase, firmasDestinatario, nombresDestinatarios } of grupos.values()) {
    if (
      (typeof pedidoBase.importeTotal === 'number' && pedidoBase.importeTotal > 0) ||
      Boolean(pedidoBase.personaEnvio && pedidoBase.personaEnvio.trim() !== '')
    ) {
      pedidoBase.imputacionesManuales = [
        {
          id: `man-imp-${pedidoBase.id}`,
          persona: (pedidoBase.personaEnvio || '').trim().slice(0, 120),
          importe: redondearImporte(Number(pedidoBase.importeTotal) || 0),
          concepto: 'Importado desde Excel/CSV',
        },
      ];
    }

    if (firmasDestinatario.size > 1) {
      pedidoBase.avisosImportacion = [
        `Se detectaron ${firmasDestinatario.size} destinatarios distintos bajo el ID ${pedidoBase.id} (${nombresDestinatarios.join(' / ')}). Revisa si es un error de SQL o un pedido dividido.`,
      ];
    }
    pedidoBase.lineas = normalizarNumeracionLineasPedido(pedidoBase.lineas);
    pedidosAgrupados.push(pedidoBase);
  }

  const refsDuplicadasEnLote = Array.from(refsEnLote.entries())
    .filter(([, count]) => count > 1)
    .map(([ref]) => ref);

  return {
    filasLeidas: filasDatos.length,
    pedidosAgrupados,
    tieneCabeceraDetectada: cabeceraAuto,
    refsDuplicadasEnLote,
  };
}

/**
 * Descarga una plantilla Excel vacía con las 18 columnas esperadas del export SQL.
 */
export function descargarPlantillaVaciaExcel(): void {
  const cabeceras = [
    [
      'ID',
      'REF',
      'DATA',
      'PERSONA ENVIO',
      'MONTANTE',
      'Productos',
      'Cantidad',
      'Nombre',
      'Apellidos',
      'Email',
      'ColVacia1',
      'Telefono',
      'Extra',
      'Direccion',
      'ColVacia2',
      'CP',
      'Ciudad',
      'Pais',
    ],
  ];
  const ws = XLSX.utils.aoa_to_sheet(cabeceras);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'PedidosSQL');
  XLSX.writeFile(wb, 'plantilla_envios_fotocine.xlsx');
}

function construirFilasDesglosePedidos(pedidos: Pedido[]): Array<Record<string, unknown>> {
  const filasDesglose: Array<Record<string, unknown>> = [];

  for (const p of pedidos) {
    const impEnvios = p.imputacionesEnvio || [];
    const impManuales = p.imputacionesManuales || [];

    for (const imp of impEnvios) {
      filasDesglose.push({
        ID_Pedido: p.id,
        Referencia_Pedido: p.referencia,
        Fecha_Pedido: p.fecha || '',
        Estado_Pedido: p.estado,
        Origen: `Envío #${imp.envioId}`,
        ID_Envio: imp.envioId,
        Referencia_Envio: imp.envioReferencia,
        Fecha_Envio: imp.fecha || '',
        Estado_Envio: imp.estado,
        Persona_Envio: imp.persona || '',
        Importe_EUR: redondearImporte(imp.importe),
        Detalle: (imp.bultos || [])
          .map((b) => `Bulto ${b.numeroBulto}: ${b.cantidad}x ${b.producto}`)
          .join(' | '),
      });
    }

    for (const man of impManuales) {
      filasDesglose.push({
        ID_Pedido: p.id,
        Referencia_Pedido: p.referencia,
        Fecha_Pedido: p.fecha || '',
        Estado_Pedido: p.estado,
        Origen: 'Manual',
        ID_Envio: '',
        Referencia_Envio: '',
        Fecha_Envio: '',
        Estado_Envio: '',
        Persona_Envio: man.persona || '',
        Importe_EUR: redondearImporte(man.importe),
        Detalle: man.concepto || 'Línea manual',
      });
    }

    if (impEnvios.length === 0 && impManuales.length === 0) {
      const tieneLegacy =
        (typeof p.importeTotal === 'number' && p.importeTotal > 0) ||
        Boolean(p.personaEnvio && p.personaEnvio.trim() !== '');
      if (tieneLegacy) {
        filasDesglose.push({
          ID_Pedido: p.id,
          Referencia_Pedido: p.referencia,
          Fecha_Pedido: p.fecha || '',
          Estado_Pedido: p.estado,
          Origen: 'Manual',
          ID_Envio: '',
          Referencia_Envio: '',
          Fecha_Envio: '',
          Estado_Envio: '',
          Persona_Envio: p.personaEnvio || '',
          Importe_EUR: p.importeTotal ?? 0,
          Detalle: 'Sin desglose de envío',
        });
      }
    }
  }

  return filasDesglose;
}

/**
 * Exporta pedidos a CSV (UTF-8 con BOM) o Excel (.xlsx).
 * En formato .xlsx incluye la pestaña extra "Desglose" (1 fila por pedido, envío/manual y persona).
 */
export function exportarPedidosArchivo(
  pedidos: Pedido[],
  formato: 'csv' | 'xlsx',
  modo: 'por_pedido' | 'por_linea' = 'por_pedido'
): void {
  const fechaHoy = new Date().toISOString().slice(0, 10);

  if (modo === 'por_pedido') {
    const datos = pedidos.map((p) => {
      const totales = obtenerTotalesPedidoExport(p);
      return {
        ID: p.id,
        Referencia: p.referencia,
        Fecha: p.fecha || '',
        Estado: p.estado,
        Destinatario: `${p.destinatario.nombre} ${p.destinatario.apellidos}`.trim(),
        Email: p.destinatario.email,
        Telefono: p.destinatario.telefono,
        Direccion: p.destinatario.direccion,
        CodigoPostal: p.destinatario.codigoPostal,
        Ciudad: p.destinatario.ciudad,
        Provincia: obtenerProvinciaDesdeCP(p.destinatario.codigoPostal, p.destinatario.pais),
        Pais: p.destinatario.pais,
        Productos: p.lineas.map((l) => `${l.cantidad}x ${l.producto}`).join(' | '),
        UnidadesTotales: p.lineas.reduce((acc, l) => acc + l.cantidad, 0),
        ImporteEUR: totales.importeTotal ?? '',
        PersonaEnvio: totales.personaEnvio || '',
        Transportista: p.transportista || 'Nacex',
        Seguimiento: p.numeroSeguimiento || '',
        Notas: p.notas || '',
      };
    });

    const ws = XLSX.utils.json_to_sheet(datos);
    if (formato === 'xlsx') {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Pedidos');
      const wsDesglose = XLSX.utils.json_to_sheet(construirFilasDesglosePedidos(pedidos));
      XLSX.utils.book_append_sheet(wb, wsDesglose, 'Desglose');
      XLSX.writeFile(wb, `envios_fotocine_${fechaHoy}.xlsx`);
    } else {
      const csv = '\uFEFF' + XLSX.utils.sheet_to_csv(ws, { FS: ';' });
      descargarBlob(csv, `envios_fotocine_${fechaHoy}.csv`, 'text/csv;charset=utf-8;');
    }
  } else {
    // Modo 1 fila por línea de producto (compatible con SQL)
    const datos: Record<string, unknown>[] = [];
    for (const p of pedidos) {
      const totales = obtenerTotalesPedidoExport(p);
      const lineas = p.lineas.length > 0 ? p.lineas : [{ id: '0', producto: '', cantidad: 0 }];
      for (const l of lineas) {
        datos.push({
          ID: p.id,
          REF: p.referencia,
          DATA: p.fecha || '',
          PERSONA_ENVIO: totales.personaEnvio || '',
          MONTANTE: totales.importeTotal ?? '',
          Productos: l.producto,
          Cantidad: l.cantidad,
          Nombre: p.destinatario.nombre,
          Apellidos: p.destinatario.apellidos,
          Email: p.destinatario.email,
          Telefono: p.destinatario.telefono,
          Direccion: p.destinatario.direccion,
          CP: p.destinatario.codigoPostal,
          Ciudad: p.destinatario.ciudad,
          Pais: p.destinatario.pais,
          Estado: p.estado,
          Transportista: p.transportista || 'Nacex',
          Seguimiento: p.numeroSeguimiento || '',
        });
      }
    }

    const ws = XLSX.utils.json_to_sheet(datos);
    if (formato === 'xlsx') {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'LineasPedidos');
      const wsDesglose = XLSX.utils.json_to_sheet(construirFilasDesglosePedidos(pedidos));
      XLSX.utils.book_append_sheet(wb, wsDesglose, 'Desglose');
      XLSX.writeFile(wb, `envios_lineas_fotocine_${fechaHoy}.xlsx`);
    } else {
      const csv = '\uFEFF' + XLSX.utils.sheet_to_csv(ws, { FS: ';' });
      descargarBlob(csv, `envios_lineas_fotocine_${fechaHoy}.csv`, 'text/csv;charset=utf-8;');
    }
  }
}

function descargarBlob(contenido: string, nombreArchivo: string, tipoMime: string): void {
  const blob = new Blob([contenido], { type: tipoMime });
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombreArchivo;
  document.body.appendChild(enlace);
  enlace.click();
  document.body.removeChild(enlace);
  URL.revokeObjectURL(url);
}

/**
 * Exporta envíos a Excel (.xlsx) con 1 fila por bulto, incluyendo persona e importe efectivos por bulto.
 */
export function exportarEnviosExcel(envios: Envio[]): void {
  const fechaHoy = new Date().toISOString().slice(0, 10);
  const filas: Array<Record<string, unknown>> = [];

  for (const envio of envios) {
    const bultos = envio.bultos || [];
    const personasEnvioTexto = obtenerPersonasUnicasEnvio(envio).join(', ');
    const importesBulto = calcularImportesPorBulto(envio);

    if (bultos.length === 0) {
      filas.push({
        ID_Envio: envio.id,
        Referencia_Envio: envio.referencia,
        Fecha: envio.fecha,
        Persona_Envio: personasEnvioTexto,
        Importe_Total_Envio_EUR: redondearImporte(envio.importe),
        Estado_Envio: envio.estado,
        Numero_Bulto: '',
        Total_Bultos: 0,
        ID_Pedido: '',
        Referencia_Pedido: '',
        Producto: '',
        Cantidad: '',
        Persona_Bulto: '',
        Importe_Bulto_EUR: '',
      });
      continue;
    }

    for (const b of bultos) {
      filas.push({
        ID_Envio: envio.id,
        Referencia_Envio: envio.referencia,
        Fecha: envio.fecha,
        Persona_Envio: personasEnvioTexto,
        Importe_Total_Envio_EUR: redondearImporte(envio.importe),
        Estado_Envio: envio.estado,
        Numero_Bulto: b.numeroBulto,
        Total_Bultos: bultos.length,
        ID_Pedido: b.pedidoId,
        Referencia_Pedido: b.pedidoReferencia,
        Producto: b.producto,
        Cantidad: b.cantidad,
        Persona_Bulto: obtenerPersonaEfectivaBulto(b, envio),
        Importe_Bulto_EUR: importesBulto.get(b.numeroBulto) ?? 0,
      });
    }
  }

  const ws = XLSX.utils.json_to_sheet(filas);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'EnviosBultos');
  const nombre =
    envios.length === 1
      ? `envio_${envios[0].id}_bultos_${fechaHoy}.xlsx`
      : `envios_bultos_fotocine_${fechaHoy}.xlsx`;
  XLSX.writeFile(wb, nombre);
}

export function construirFilasCopiaSeguridadEnvios(
  envios: Envio[],
  ticketsPorEnvioId: Map<number, TicketEnvio>,
  entregasNacex: EntregaNacex[]
): Array<Record<string, unknown>> {
  const entregasPorClave = new Map<string, EntregaNacex>();
  const entregasPorEnvio = new Map<number, EntregaNacex[]>();

  for (const ent of entregasNacex || []) {
    const key = `${ent.envioId}__${ent.personaClave}__${ent.pedidoId}`;
    entregasPorClave.set(key, ent);
    const lista = entregasPorEnvio.get(ent.envioId) || [];
    lista.push(ent);
    entregasPorEnvio.set(ent.envioId, lista);
  }

  const filas: Array<Record<string, unknown>> = [];

  for (const envio of envios) {
    const bultos = envio.bultos || [];
    const personasEnvioTexto = obtenerPersonasUnicasEnvio(envio).join(', ') || envio.personaEnvio || '';
    const importesBulto = calcularImportesPorBulto(envio);
    const ticket = ticketsPorEnvioId.get(envio.id);
    const numeroTicket = ticket ? ticket.numero : '';
    const totalTicketEur = ticket ? Math.round(ticket.totalCent) / 100 : '';

    if (bultos.length === 0) {
      const entregadas = (entregasPorEnvio.get(envio.id) || []).filter(
        (e) => e.estado === 'Entregado'
      );
      const quienNacex = Array.from(
        new Set(
          entregadas
            .map((e) => (e.entregadoANacexPor || e.personaEnvio || '').trim())
            .filter(Boolean)
        )
      ).join(', ');
      const primeraFechaNacex = entregadas.find((e) => Boolean(e.entregadoANacexEn))?.entregadoANacexEn;

      filas.push({
        ID_Envio: envio.id,
        Referencia_Envio: envio.referencia,
        Estado_Envio: envio.estado,
        Fecha_Envio: envio.fecha || '',
        Persona_Envio: personasEnvioTexto,
        Importe_Envio_EUR: redondearImporte(envio.importe ?? 0),
        Numero_Ticket: numeroTicket,
        Total_Ticket_EUR: totalTicketEur,
        Numero_Bulto: '',
        Total_Bultos_Envio: 0,
        ID_Pedido: '',
        Referencia_Pedido: '',
        Producto: '',
        Cantidad: '',
        Importe_Bulto_EUR: '',
        Entregado_a_Nacex_Por: quienNacex,
        Entregado_a_Nacex_Fecha: primeraFechaNacex
          ? formatearFechaHoraHistorial(primeraFechaNacex)
          : '',
      });
      continue;
    }

    for (const b of bultos) {
      const personaBulto = obtenerPersonaEfectivaBulto(b, envio);
      const personaClave = normalizarPersonaEnvio(personaBulto);
      const entrega = entregasPorClave.get(`${envio.id}__${personaClave}__${b.pedidoId}`);
      const entregadaANacex = entrega?.estado === 'Entregado';

      filas.push({
        ID_Envio: envio.id,
        Referencia_Envio: envio.referencia,
        Estado_Envio: envio.estado,
        Fecha_Envio: envio.fecha || '',
        Persona_Envio: personaBulto || personasEnvioTexto,
        Importe_Envio_EUR: redondearImporte(envio.importe ?? 0),
        Numero_Ticket: numeroTicket,
        Total_Ticket_EUR: totalTicketEur,
        Numero_Bulto: b.numeroBulto,
        Total_Bultos_Envio: bultos.length,
        ID_Pedido: b.pedidoId,
        Referencia_Pedido: b.pedidoReferencia,
        Producto: b.producto,
        Cantidad: b.cantidad,
        Importe_Bulto_EUR: importesBulto.get(b.numeroBulto) ?? 0,
        Entregado_a_Nacex_Por: entregadaANacex
          ? (entrega?.entregadoANacexPor || entrega?.personaEnvio || '').trim()
          : '',
        Entregado_a_Nacex_Fecha:
          entregadaANacex && entrega?.entregadoANacexEn
            ? formatearFechaHoraHistorial(entrega.entregadoANacexEn)
            : '',
      });
    }
  }

  return filas;
}

/**
 * Descarga copia de seguridad Excel (.xlsx) antes de eliminar envíos (1 fila por bulto o 1 fila si 0 bultos).
 * Lanza un error descriptivo si la generación o descarga falla.
 */
export function exportarCopiaSeguridadEnviosExcel(
  envios: Envio[],
  ticketsPorEnvioId: Map<number, TicketEnvio>,
  entregasNacex: EntregaNacex[]
): void {
  if (!Array.isArray(envios) || envios.length === 0) {
    throw new Error('No hay envíos para incluir en la copia de seguridad.');
  }

  const filas = construirFilasCopiaSeguridadEnvios(envios, ticketsPorEnvioId, entregasNacex);
  const ws = XLSX.utils.json_to_sheet(filas);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'CopiaSeguridadEnvios');

  const ahora = new Date();
  const stamp = [
    ahora.getFullYear(),
    String(ahora.getMonth() + 1).padStart(2, '0'),
    String(ahora.getDate()).padStart(2, '0'),
    '_',
    String(ahora.getHours()).padStart(2, '0'),
    String(ahora.getMinutes()).padStart(2, '0'),
    String(ahora.getSeconds()).padStart(2, '0'),
  ].join('');

  XLSX.writeFile(wb, `copia_seguridad_envios_${stamp}.xlsx`);
}
