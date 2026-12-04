import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  calcularImportesPorBulto,
  calcularTotalesPedido,
  formatearImporteEUR,
  obtenerPersonaEfectivaBulto,
  obtenerPersonasUnicasEnvio,
} from '../services/sincronizacion';
import { Envio, EstadoPedido, FiltrosPedidos, Pedido } from '../types/pedido';

const COLORES_ESTADO_RGB: Record<EstadoPedido, [number, number, number]> = {
  Pendiente: [71, 85, 105],
  Preparado: [29, 78, 216],
  Enviado: [109, 40, 217],
  Entregado: [4, 120, 87],
  Incidencia: [185, 28, 28],
};

function obtenerTotalesPedidoPDF(p: Pedido): {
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

function describirFiltrosActivos(filtros?: FiltrosPedidos): string {
  if (!filtros) return 'Selección completa';

  const partes: string[] = [];
  if (filtros.busqueda.trim()) {
    partes.push(`Búsqueda: "${filtros.busqueda.trim()}"`);
  }
  if (filtros.estado !== 'Todos') {
    partes.push(`Estado: ${filtros.estado}`);
  }
  if (filtros.pais !== 'Todos') {
    partes.push(`País: ${filtros.pais}`);
  }
  if (filtros.provincia !== 'Todas') {
    partes.push(`Provincia: ${filtros.provincia}`);
  }
  if (filtros.soloConAvisos) {
    partes.push('Solo pedidos con avisos');
  }

  return partes.length > 0 ? `Filtros: ${partes.join(' · ')}` : 'Sin filtros activos (todos los pedidos)';
}

/**
 * Genera y descarga un reporte PDF en formato A4 apaisado listo para imprimir
 * con los pedidos filtrados actualmente.
 */
export function generarReportePedidosPDF(
  pedidos: Pedido[],
  filtros?: FiltrosPedidos,
  tituloDocumento: string = 'FotoCine Envíos — Reporte de Pedidos'
): void {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const ahora = new Date();
  const fechaArchivo = ahora.toISOString().slice(0, 10);
  const fechaLegible = ahora.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const horaLegible = ahora.toLocaleTimeString('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
  });

  const totalUnidades = pedidos.reduce(
    (acc, p) => acc + p.lineas.reduce((s, l) => s + l.cantidad, 0),
    0
  );
  const totalImporte = pedidos.reduce(
    (acc, p) => acc + (obtenerTotalesPedidoPDF(p).importeTotal || 0),
    0
  );

  // Cabecera del reporte
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text(tituloDocumento, 14, 15);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(`Emitido: ${fechaLegible} ${horaLegible}`, 283, 15, { align: 'right' });

  const resumenTexto = [
    `Pedidos: ${pedidos.length}`,
    `Unidades totales: ${totalUnidades}`,
    totalImporte > 0 ? `Importe total: ${formatearImporteEUR(totalImporte)}` : null,
  ]
    .filter(Boolean)
    .join('   |   ');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  doc.text(resumenTexto, 14, 21.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(describirFiltrosActivos(filtros), 14, 26.5, { maxWidth: 268 });

  // Línea separadora
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(14, 29, 283, 29);

  // Filas de la tabla
  const filas = pedidos.map((p) => {
    const productosTxt =
      p.lineas.length > 0
        ? p.lineas.map((l) => `${l.cantidad}x ${l.producto}`).join('\n')
        : 'Sin líneas';

    const totales = obtenerTotalesPedidoPDF(p);
    const impEnvio = p.imputacionesEnvio || [];
    const impManual = p.imputacionesManuales || [];
    const totalEntradasDesglose = impEnvio.length + impManual.length;

    let personaTxt = totales.personaEnvio || '—';
    let importeTxt =
      totales.importeTotal !== undefined && totales.importeTotal !== null
        ? formatearImporteEUR(totales.importeTotal)
        : '—';

    if (totalEntradasDesglose > 1) {
      const lineasPersonas = [
        ...impEnvio.map((i) => `${i.persona || 'Sin persona'} (E#${i.envioId})`),
        ...impManual.map((m) => `${m.persona || 'Sin persona'} (Manual)`),
      ];
      const lineasImportes = [
        ...impEnvio.map((i) => formatearImporteEUR(i.importe)),
        ...impManual.map((m) => formatearImporteEUR(m.importe)),
      ];
      personaTxt = lineasPersonas.join('\n');
      importeTxt = `${lineasImportes.join('\n')}\nTotal: ${formatearImporteEUR(totales.importeTotal)}`;
    } else if (personaTxt.includes(',')) {
      personaTxt = personaTxt
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .join('\n');
    }

    const envioTxt = [
      p.transportista || 'Nacex',
      p.numeroSeguimiento ? `Seg: ${p.numeroSeguimiento}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    return [
      `#${p.id}\n${p.referencia}`,
      p.fecha || '—',
      personaTxt,
      envioTxt,
      productosTxt,
      importeTxt,
      p.estado,
      p.notas || '—',
    ];
  });

  autoTable(doc, {
    startY: 32,
    head: [
      [
        'ID / Ref.',
        'Fecha',
        'Persona envío',
        'Logística / Seg.',
        'Productos',
        'Importe',
        'Estado',
        'Notas',
      ],
    ],
    body: filas,
    theme: 'grid',
    margin: { top: 32, right: 14, bottom: 16, left: 14 },
    styles: {
      font: 'helvetica',
      fontSize: 7.5,
      cellPadding: 2.2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
      valign: 'top',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
      halign: 'left',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 24, fontStyle: 'bold' },
      1: { cellWidth: 22 },
      2: { cellWidth: 36 },
      3: { cellWidth: 40 },
      4: { cellWidth: 64 },
      5: { cellWidth: 26, halign: 'right', fontStyle: 'bold' },
      6: { cellWidth: 22, fontStyle: 'bold' },
      7: { cellWidth: 35 },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 6) {
        const estado = String(data.cell.raw) as EstadoPedido;
        const color = COLORES_ESTADO_RGB[estado];
        if (color) {
          data.cell.styles.textColor = color;
        }
      }
    },
  });

  // Numeración de páginas en todas las hojas
  const totalPaginas = doc.getNumberOfPages();
  for (let i = 1; i <= totalPaginas; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('FotoCine Envíos · Reporte de pedidos para impresión', 14, 203);
    doc.text(`Página ${i} de ${totalPaginas}`, 283, 203, { align: 'right' });
  }

  doc.save(`reporte_pedidos_fotocine_${fechaArchivo}.pdf`);
}

/**
 * Genera y descarga un reporte PDF en formato A4 apaisado con uno o varios envíos
 * y el detalle completo de sus bultos (incluyendo persona e importe efectivos).
 */
export function generarReporteEnviosPDF(
  envios: Envio[],
  tituloDocumento: string = 'FotoCine Envíos — Reporte de Envíos y Bultos',
  subtituloFiltros: string = 'Listado completo'
): void {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const ahora = new Date();
  const fechaArchivo = ahora.toISOString().slice(0, 10);
  const fechaLegible = ahora.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const horaLegible = ahora.toLocaleTimeString('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
  });

  const totalBultos = envios.reduce((acc, e) => acc + (e.bultos?.length || 0), 0);
  const totalUnidades = envios.reduce(
    (acc, e) => acc + (e.bultos || []).reduce((s, b) => s + (b.cantidad || 0), 0),
    0
  );
  const totalImporte = envios.reduce((acc, e) => acc + (e.importe || 0), 0);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text(tituloDocumento, 14, 15);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(`Emitido: ${fechaLegible} ${horaLegible}`, 283, 15, { align: 'right' });

  const resumenTexto = [
    `Envíos: ${envios.length}`,
    `Bultos totales: ${totalBultos}`,
    `Unidades: ${totalUnidades}`,
    `Importe total: ${formatearImporteEUR(totalImporte)}`,
  ].join('   |   ');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  doc.text(resumenTexto, 14, 21.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(subtituloFiltros, 14, 26.5, { maxWidth: 268 });

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(14, 29, 283, 29);

  const filas = envios.map((e) => {
    const importesPorBulto = calcularImportesPorBulto(e);
    const personasUnicas = obtenerPersonasUnicasEnvio(e);

    const bultosTxt =
      e.bultos && e.bultos.length > 0
        ? e.bultos
            .map((b) => {
              const personaBulto = obtenerPersonaEfectivaBulto(b, e);
              const importeBulto = importesPorBulto.get(b.numeroBulto) ?? 0;
              return `Bulto ${b.numeroBulto}: Pedido #${b.pedidoId} (${b.pedidoReferencia}) · ${b.cantidad}x ${b.producto} · ${personaBulto || 'Sin persona'} · ${formatearImporteEUR(importeBulto)}`;
            })
            .join('\n')
        : 'Sin bultos asignados';

    const importeTxt = formatearImporteEUR(e.importe || 0);

    return [
      `#${e.id}\n${e.referencia}`,
      e.fecha || '—',
      personasUnicas.length > 0 ? personasUnicas.join('\n') : '—',
      importeTxt,
      String(e.bultos?.length || 0),
      e.estado,
      bultosTxt,
    ];
  });

  autoTable(doc, {
    startY: 32,
    head: [['ID / Ref.', 'Fecha', 'Persona envío', 'Importe', 'Bultos', 'Estado', 'Detalle de bultos']],
    body: filas,
    theme: 'grid',
    margin: { top: 32, right: 14, bottom: 16, left: 14 },
    styles: {
      font: 'helvetica',
      fontSize: 7.5,
      cellPadding: 2.2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
      valign: 'top',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
      halign: 'left',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 30, fontStyle: 'bold' },
      1: { cellWidth: 22 },
      2: { cellWidth: 34, fontStyle: 'bold' },
      3: { cellWidth: 22, halign: 'right', fontStyle: 'bold' },
      4: { cellWidth: 16, halign: 'center' },
      5: { cellWidth: 23, fontStyle: 'bold' },
      6: { cellWidth: 122 },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 5) {
        const estado = String(data.cell.raw) as EstadoPedido;
        const color = COLORES_ESTADO_RGB[estado];
        if (color) {
          data.cell.styles.textColor = color;
        }
      }
    },
  });

  const totalPaginas = doc.getNumberOfPages();
  for (let i = 1; i <= totalPaginas; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('FotoCine Envíos · Reporte de envíos y bultos', 14, 203);
    doc.text(`Página ${i} de ${totalPaginas}`, 283, 203, { align: 'right' });
  }

  const nombreArchivo =
    envios.length === 1
      ? `envio_${envios[0].id}_${fechaArchivo}.pdf`
      : `reporte_envios_fotocine_${fechaArchivo}.pdf`;
  doc.save(nombreArchivo);
}
