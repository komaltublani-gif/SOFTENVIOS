import JsBarcode from 'jsbarcode';
import {
  AnchoPapelTicket,
  ConfigTicket,
  DesgloseIgiTicket,
  FormaPagoTicket,
  LineaTicketEnvio,
  ReglaRedondeoTicket,
} from '../types/pedido';
import {
  calcularTotalesTicket,
  formatearCantidadTicket,
  formatearDescuentoCorto,
  formatearFechaHoraAndorra,
  formatearImporteTicket,
  formatearPorcentajeTicket,
  formatearRedondeoTicket,
  formatearTipoIgiEtiqueta,
  sanitizarAnchoPapel,
  sanitizarConfigTicket,
  sanitizarReglaRedondeo,
} from './ticketCalculos';

export interface DatosRenderTicket {
  envioId?: number;
  numero: string;
  fecha?: unknown;
  lineas: LineaTicketEnvio[];
  formaPago: FormaPagoTicket;
  anchoPapel: AnchoPapelTicket;
  preciosConIgi?: boolean;
  reglaRedondeo?: ReglaRedondeoTicket;
  baseTotalCent?: number;
  igiTotalCent?: number;
  totalAntesRedondeoCent?: number;
  redondeoCent?: number;
  totalCent?: number;
  desgloseIgi?: DesgloseIgiTicket[];
  atendidoPor: string;
}

export interface OpcionesRenderTicket {
  esProvisional?: boolean;
  esCopia?: boolean;
  anchoPapelOverride?: AnchoPapelTicket;
}

function escaparHtml(valor: unknown): string {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function obtenerAnchoImprimibleMm(
  config: ConfigTicket,
  anchoPapel: AnchoPapelTicket
): number {
  const cfg = sanitizarConfigTicket(config);
  return anchoPapel === 58 ? cfg.anchoImprimible58 : cfg.anchoImprimible80;
}

export function generarBarcodeSvgCode128(valor: string): string {
  const texto = String(valor || '').trim() || 'PROVISIONAL';
  if (typeof document === 'undefined') {
    return `<div class="ticket-barcode-fallback">${escaparHtml(texto)}</div>`;
  }

  try {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    JsBarcode(svg, texto, {
      format: 'CODE128',
      lineColor: '#000000',
      background: '#FFFFFF',
      width: 2,
      height: 46,
      displayValue: false,
      margin: 0,
    });
    svg.removeAttribute('width');
    svg.removeAttribute('height');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute(
      'style',
      'width:100%;height:11.5mm;display:block;shape-rendering:crispEdges;'
    );
    return svg.outerHTML;
  } catch {
    return `<div class="ticket-barcode-fallback">${escaparHtml(texto)}</div>`;
  }
}

export function generarEstilosCssTicket(
  anchoPapel: AnchoPapelTicket,
  anchoImprimibleMm: number
): string {
  const es58 = anchoPapel === 58;
  const fontBase = es58 ? '7.8pt' : '8.8pt';
  const fontSmall = es58 ? '6.8pt' : '7.5pt';
  const fontTotal = es58 ? '12.5pt' : '14.5pt';
  const fontLogoFallback = es58 ? '11pt' : '13pt';

  return `
    @page {
      size: ${anchoPapel}mm auto;
      margin: 0;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      width: ${anchoPapel}mm;
      background: #ffffff !important;
      color: #000000 !important;
      font-family: Arial, Helvetica, sans-serif;
      font-weight: 400;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    .ticket-sheet {
      width: ${anchoPapel}mm;
      margin: 0 auto;
      padding: 2.5mm 0 10mm 0;
      background: #ffffff;
      color: #000000;
    }

    .ticket-printable {
      width: ${anchoImprimibleMm}mm;
      margin: 0 auto;
      font-family: Arial, Helvetica, sans-serif;
      font-size: ${fontBase};
      line-height: 1.28;
      color: #000000;
      background: #ffffff;
    }

    .t-center { text-align: center; }
    .t-left { text-align: left; }
    .t-right { text-align: right; }
    .t-bold { font-weight: 700; }

    .t-copia {
      text-align: center;
      font-weight: 700;
      font-size: ${fontBase};
      letter-spacing: 0.04em;
      border-top: 1px dashed #000000;
      border-bottom: 1px dashed #000000;
      padding: 1mm 0;
      margin-bottom: 2.2mm;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .t-logo-wrap {
      text-align: center;
      margin-bottom: 1.8mm;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .t-logo-img {
      display: block;
      margin: 0 auto;
      max-width: 100%;
      max-height: ${es58 ? '18mm' : '22mm'};
      width: auto;
      height: auto;
      image-rendering: pixelated;
    }

    .t-logo-fallback {
      text-align: center;
      font-weight: 700;
      font-size: ${fontLogoFallback};
      letter-spacing: 0.03em;
      margin-bottom: 1mm;
    }

    .t-empresa {
      text-align: center;
      margin-bottom: 2.8mm;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .t-empresa-linea {
      margin: 0.25mm 0;
    }

    .t-meta {
      text-align: left;
      margin-bottom: 2.4mm;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .t-meta-linea {
      margin: 0.35mm 0;
    }

    .t-meta-fecha-hora {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 2mm;
      margin: 0.35mm 0;
      white-space: nowrap;
    }

    .t-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: ${fontBase};
      margin-bottom: 1.5mm;
    }

    .t-table th {
      font-weight: 400;
      text-align: left;
      padding: 0.8mm 0.4mm;
      border-top: 1px dashed #000000;
      border-bottom: 1px dashed #000000;
      vertical-align: bottom;
    }

    .t-table th.t-right,
    .t-table td.t-right {
      text-align: right;
    }

    .t-table td {
      padding: 0.9mm 0.4mm;
      vertical-align: top;
      word-break: break-word;
    }

    .t-row-item {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .t-col-art { width: ${es58 ? '38%' : '42%'}; }
    .t-col-ud { width: ${es58 ? '15%' : '14%'}; white-space: nowrap; }
    .t-col-pre { width: ${es58 ? '25%' : '24%'}; white-space: nowrap; }
    .t-col-imp { width: ${es58 ? '22%' : '20%'}; white-space: nowrap; }

    .t-sublinea {
      font-size: ${fontSmall};
      margin-top: 0.25mm;
    }

    .t-desc-inline {
      display: block;
      font-size: ${fontSmall};
    }

    .t-rule {
      border: 0;
      border-top: 1px dashed #000000;
      margin: 1.4mm 0 1.4mm 0;
    }

    .t-totales-resumen {
      font-weight: 400;
      font-size: ${fontBase};
      margin: 0.8mm 0;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .t-totales-fila {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 2mm;
      margin: 0.45mm 0;
      font-weight: 400;
    }

    .t-total-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      font-weight: 700;
      font-size: ${fontTotal};
      margin: 1.2mm 0 1.8mm 0;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .t-pago {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 2mm;
      margin: 1.2mm 0 2.2mm 0;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .t-igi-table {
      width: 100%;
      border-collapse: collapse;
      font-size: ${fontSmall};
      margin: 1.6mm 0 2.4mm 0;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .t-igi-table th {
      font-weight: 400;
      border-top: 1px dashed #000000;
      border-bottom: 1px dashed #000000;
      padding: 0.7mm 0.4mm;
      text-align: right;
    }

    .t-igi-table th:first-child {
      text-align: left;
    }

    .t-igi-table td {
      padding: 0.65mm 0.4mm;
      text-align: right;
      white-space: nowrap;
    }

    .t-igi-table td:first-child {
      text-align: left;
    }

    .t-igi-total-row td {
      border-top: 1px dashed #000000;
      padding-top: 0.8mm;
    }

    .t-atendido {
      text-align: left;
      margin: 1.4mm 0 2.6mm 0;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .t-atendido-linea {
      margin: 0.35mm 0;
    }

    .t-barcode-block {
      text-align: center;
      margin: 2mm 0 2.4mm 0;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .t-barcode-num {
      margin-top: 0.8mm;
      font-size: ${fontBase};
      letter-spacing: 0.05em;
    }

    .ticket-barcode-fallback {
      border: 1px solid #000000;
      padding: 1.5mm;
      font-size: ${fontSmall};
      text-align: center;
    }

    .t-pie {
      text-align: center;
      margin: 2mm 0 0.8mm 0;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .t-no-fiscal {
      text-align: center;
      font-size: ${fontSmall};
      margin-top: 0.8mm;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .t-ruler-box {
      border: 1px solid #000000;
      padding: 2mm;
      margin: 2mm 0;
      break-inside: avoid;
    }

    .t-ruler-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-top: 2px solid #000000;
      border-left: 2px solid #000000;
      border-right: 2px solid #000000;
      height: 5mm;
      padding: 0 1mm;
      font-size: ${fontSmall};
      margin-top: 1.5mm;
    }
  `;
}

export function generarHtmlCuerpoTicket(
  ticket: DatosRenderTicket,
  configRaw: ConfigTicket,
  opciones: OpcionesRenderTicket = {}
): string {
  const cfg = sanitizarConfigTicket(configRaw);
  const anchoPapel = sanitizarAnchoPapel(opciones.anchoPapelOverride ?? ticket.anchoPapel);
  const esProvisional = Boolean(opciones.esProvisional);
  const esCopia = Boolean(opciones.esCopia);

  const preciosConIgiUsado =
    typeof ticket.preciosConIgi === 'boolean' ? ticket.preciosConIgi : cfg.preciosConIgi;
  const reglaRedondeoUsada = sanitizarReglaRedondeo(
    ticket.reglaRedondeo ?? cfg.reglaRedondeo
  );

  const calculo = calcularTotalesTicket(ticket.lineas, preciosConIgiUsado, reglaRedondeoUsada);
  const desgloseIgi: DesgloseIgiTicket[] =
    ticket.desgloseIgi && ticket.desgloseIgi.length > 0
      ? ticket.desgloseIgi.map((item) => ({
          tipoIgi:
            typeof item.tipoIgi === 'number'
              ? item.tipoIgi
              : Number((item as unknown as { tipo?: number }).tipo ?? 0),
          baseCent: item.baseCent,
          cuotaCent: item.cuotaCent,
        }))
      : calculo.desgloseIgi;

  const baseTotalCent =
    typeof ticket.baseTotalCent === 'number' && Number.isFinite(ticket.baseTotalCent)
      ? ticket.baseTotalCent
      : desgloseIgi.reduce((acc, row) => acc + row.baseCent, 0);
  const igiTotalCent =
    typeof ticket.igiTotalCent === 'number' && Number.isFinite(ticket.igiTotalCent)
      ? ticket.igiTotalCent
      : desgloseIgi.reduce((acc, row) => acc + row.cuotaCent, 0);
  const totalAntesRedondeoCent =
    typeof ticket.totalAntesRedondeoCent === 'number' &&
    Number.isFinite(ticket.totalAntesRedondeoCent)
      ? ticket.totalAntesRedondeoCent
      : baseTotalCent + igiTotalCent;
  const totalCent =
    typeof ticket.totalCent === 'number' && Number.isFinite(ticket.totalCent)
      ? ticket.totalCent
      : calculo.totalCent;
  const redondeoCent =
    typeof ticket.redondeoCent === 'number' && Number.isFinite(ticket.redondeoCent)
      ? ticket.redondeoCent
      : totalCent - totalAntesRedondeoCent;

  const { fecha, hora } = formatearFechaHoraAndorra(ticket.fecha);
  const numeroVisible = esProvisional ? '(provisional)' : ticket.numero;
  const codigoBarrasValor = esProvisional ? 'PROVISIONAL' : ticket.numero;
  const opTexto =
    typeof ticket.envioId === 'number' && ticket.envioId > 0
      ? String(ticket.envioId)
      : '(provisional)';

  const logoHtml = cfg.logoDataUrl
    ? `<div class="t-logo-wrap"><img class="t-logo-img" src="${escaparHtml(cfg.logoDataUrl)}" alt="${escaparHtml(cfg.razonSocial)}" /></div>`
    : `<div class="t-logo-wrap"><div class="t-logo-fallback">FOTO CINE COLOR</div></div>`;

  const copiaHtml =
    esCopia && cfg.mostrarCopiaEnReimpresion
      ? `<div class="t-copia">${escaparHtml(cfg.textoCopia)}</div>`
      : '';

  const filasProductosHtml = calculo.lineas
    .map((linea) => {
      const descExtra =
        cfg.mostrarPedidoEnLinea && !linea.manual && linea.pedidoId
          ? `<div class="t-sublinea">Ped. #${escaparHtml(linea.pedidoId)}${
              linea.numeroBultoPedido && linea.totalBultosPedido
                ? ` · Bulto ${escaparHtml(linea.numeroBultoPedido)}/${escaparHtml(linea.totalBultosPedido)}`
                : ''
            }</div>`
          : '';

      const descuentoCorto = formatearDescuentoCorto(linea.descuento);
      const precioHtml = `${escaparHtml(formatearImporteTicket(linea.precioCent))}${
        descuentoCorto
          ? `<span class="t-desc-inline">${escaparHtml(descuentoCorto)}</span>`
          : ''
      }`;

      return `
        <tr class="t-row-item">
          <td class="t-col-art">
            <div>${escaparHtml(linea.descripcion)}</div>
            ${descExtra}
          </td>
          <td class="t-col-ud t-right">${escaparHtml(formatearCantidadTicket(linea.unidades))}</td>
          <td class="t-col-pre t-right">${precioHtml}</td>
          <td class="t-col-imp t-right">${escaparHtml(formatearImporteTicket(linea.importeCent))}</td>
        </tr>
      `;
    })
    .join('');

  const filasIgiResumenHtml = desgloseIgi
    .filter((item) => item.baseCent > 0)
    .map(
      (item) => `
        <div class="t-totales-fila">
          <span>IGI ${escaparHtml(formatearTipoIgiEtiqueta(item.tipoIgi))} %</span>
          <span>${escaparHtml(formatearImporteTicket(item.cuotaCent))}</span>
        </div>
      `
    )
    .join('');

  const filaRedondeoHtml =
    redondeoCent !== 0
      ? `
        <div class="t-totales-fila">
          <span>Redondeo</span>
          <span>${escaparHtml(formatearRedondeoTicket(redondeoCent))}</span>
        </div>
      `
      : '';

  const pagoHtml = ticket.formaPago
    ? `
      <div class="t-pago">
        <span>Entregado en: ${escaparHtml(ticket.formaPago)}</span>
        <span>${escaparHtml(formatearImporteTicket(totalCent))} €</span>
      </div>
    `
    : '';

  const filasIgiHtml = desgloseIgi
    .map(
      (item) => `
        <tr>
          <td>${escaparHtml(formatearPorcentajeTicket(item.tipoIgi))}</td>
          <td>${escaparHtml(formatearImporteTicket(item.baseCent))}</td>
          <td>${escaparHtml(formatearImporteTicket(item.cuotaCent))}</td>
        </tr>
      `
    )
    .join('');

  const tablaDesgloseIgiHtml = cfg.mostrarDesgloseIgi
    ? `
        <table class="t-igi-table">
          <thead>
            <tr>
              <th>%IGI</th>
              <th>Base Imponible (€)</th>
              <th>Cuota IGI (€)</th>
            </tr>
          </thead>
          <tbody>
            ${filasIgiHtml}
            <tr class="t-igi-total-row">
              <td>Total</td>
              <td>${escaparHtml(formatearImporteTicket(baseTotalCent))}</td>
              <td>${escaparHtml(formatearImporteTicket(igiTotalCent))}</td>
            </tr>
          </tbody>
        </table>
      `
    : '';

  const barcodeSvg = generarBarcodeSvgCode128(codigoBarrasValor);

  return `
    <div class="ticket-sheet" data-ancho="${anchoPapel}">
      <div class="ticket-printable">
        ${copiaHtml}
        ${logoHtml}

        <div class="t-empresa">
          <div class="t-empresa-linea t-bold">${escaparHtml(cfg.razonSocial)}</div>
          <div class="t-empresa-linea">${escaparHtml(cfg.nrt)}</div>
          <div class="t-empresa-linea">${escaparHtml(cfg.calle)}</div>
          <div class="t-empresa-linea">${escaparHtml(cfg.codigoPostal)} <span class="t-bold">${escaparHtml(cfg.pais)}</span></div>
          <div class="t-empresa-linea">Teléfono: ${escaparHtml(cfg.telefono)}</div>
        </div>

        <div class="t-meta">
          ${cfg.mostrarOP ? `<div class="t-meta-linea">OP: ${escaparHtml(opTexto)}</div>` : ''}
          <div class="t-meta-fecha-hora">
            <span>Fecha: ${escaparHtml(fecha)}</span>
            <span>Hora: ${escaparHtml(hora)}</span>
          </div>
          <div class="t-meta-linea">Ticket Nº: ${escaparHtml(numeroVisible)}</div>
        </div>

        <table class="t-table">
          <thead>
            <tr>
              <th class="t-col-art">Artículos</th>
              <th class="t-col-ud t-right">Ud.</th>
              <th class="t-col-pre t-right">Precio %D</th>
              <th class="t-col-imp t-right">Importe</th>
            </tr>
          </thead>
          <tbody>
            ${filasProductosHtml}
          </tbody>
        </table>

        <hr class="t-rule" />

        <div class="t-totales-resumen">
          <div class="t-totales-fila">
            <span>Base imponible</span>
            <span>${escaparHtml(formatearImporteTicket(baseTotalCent))}</span>
          </div>
          ${filasIgiResumenHtml}
          ${filaRedondeoHtml}
        </div>

        <hr class="t-rule" />

        <div class="t-total-row">
          <span>TOTAL</span>
          <span>${escaparHtml(formatearImporteTicket(totalCent))} €</span>
        </div>

        ${pagoHtml}

        ${tablaDesgloseIgiHtml}

        <div class="t-atendido">
          <div class="t-atendido-linea">Le ha atendido: ${escaparHtml(ticket.atendidoPor)}</div>
          <div class="t-atendido-linea">PDV: ${escaparHtml(cfg.pdv)}</div>
        </div>

        <div class="t-barcode-block">
          ${barcodeSvg}
          <div class="t-barcode-num">${escaparHtml(codigoBarrasValor)}</div>
        </div>

        <div class="t-pie">${escaparHtml(cfg.textoPie)}</div>
        ${
          cfg.mostrarDocumentoNoFiscal
            ? `<div class="t-no-fiscal">${escaparHtml(cfg.textoDocumentoNoFiscal)}</div>`
            : ''
        }
      </div>
    </div>
  `;
}

export function generarDocumentoImpresionTicket(
  ticket: DatosRenderTicket,
  config: ConfigTicket,
  opciones: OpcionesRenderTicket = {}
): string {
  const cfg = sanitizarConfigTicket(config);
  const anchoPapel = sanitizarAnchoPapel(opciones.anchoPapelOverride ?? ticket.anchoPapel);
  const anchoImprimible = obtenerAnchoImprimibleMm(cfg, anchoPapel);
  const css = generarEstilosCssTicket(anchoPapel, anchoImprimible);
  const cuerpo = generarHtmlCuerpoTicket(ticket, cfg, opciones);

  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <title>Ticket ${escaparHtml(ticket.numero)}</title>
    <style>${css}</style>
  </head>
  <body>
    ${cuerpo}
  </body>
</html>`;
}

export function generarDocumentoTicketPrueba(
  config: ConfigTicket,
  anchoPapel: AnchoPapelTicket
): string {
  const cfg = sanitizarConfigTicket(config);
  const ancho = sanitizarAnchoPapel(anchoPapel);
  const anchoImprimible = obtenerAnchoImprimibleMm(cfg, ancho);
  const css = generarEstilosCssTicket(ancho, anchoImprimible);
  const { fecha, hora } = formatearFechaHoraAndorra(new Date());

  const marcas =
    ancho === 80
      ? '<span>0 mm</span><span>18</span><span>36</span><span>54</span><span>' + anchoImprimible + ' mm</span>'
      : '<span>0 mm</span><span>26</span><span>' + anchoImprimible + ' mm</span>';

  const calcEjemplo = calcularTotalesTicket(
    [
      {
        descripcion: 'Artículo de prueba Epson TM-T20IV',
        pedidoId: 101,
        numeroBultoPedido: 1,
        totalBultosPedido: 2,
        unidades: 1,
        precioCent: 40000,
        descuento: 0,
        tipoIgi: cfg.igiPorDefecto,
        manual: false,
      },
      {
        descripcion: 'Segundo artículo (prueba)',
        unidades: 1,
        precioCent: 37850,
        descuento: 0,
        tipoIgi: cfg.igiPorDefecto,
        manual: true,
      },
    ],
    cfg.preciosConIgi,
    cfg.reglaRedondeo
  );

  const ejemploTicket: DatosRenderTicket = {
    envioId: 999,
    numero: `PRUEBA-${ancho}MM`,
    fecha: new Date(),
    lineas: calcEjemplo.lineas,
    formaPago: 'Tarjeta',
    anchoPapel: ancho,
    preciosConIgi: calcEjemplo.preciosConIgi,
    reglaRedondeo: calcEjemplo.reglaRedondeo,
    baseTotalCent: calcEjemplo.baseTotalCent,
    igiTotalCent: calcEjemplo.igiTotalCent,
    totalAntesRedondeoCent: calcEjemplo.totalAntesRedondeoCent,
    redondeoCent: calcEjemplo.redondeoCent,
    totalCent: calcEjemplo.totalCent,
    desgloseIgi: calcEjemplo.desgloseIgi,
    atendidoPor: 'Prueba Configuración',
  };

  const cuerpoEjemplo = generarHtmlCuerpoTicket(ejemploTicket, cfg, {
    anchoPapelOverride: ancho,
  });

  const bloqueRegla = `
    <div class="ticket-printable" style="padding-top:2mm;">
      <div class="t-ruler-box">
        <div class="t-center t-bold">TICKET DE PRUEBA (${ancho} mm)</div>
        <div class="t-center t-sublinea">Ancho imprimible: ${anchoImprimible} mm · ${fecha} ${hora}</div>
        <div class="t-ruler-bar">${marcas}</div>
        <div class="t-center t-sublinea" style="margin-top:1mm;">Verifica que los bordes izquierdo y derecho no queden cortados.</div>
      </div>
    </div>
  `;

  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <title>Ticket de prueba ${ancho} mm</title>
    <style>${css}</style>
  </head>
  <body>
    ${bloqueRegla}
    ${cuerpoEjemplo}
  </body>
</html>`;
}

export function imprimirHtmlEnIframeOculto(documentoHtml: string): void {
  if (typeof document === 'undefined') return;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  iframe.setAttribute('aria-hidden', 'true');

  let limpiado = false;
  const limpiar = () => {
    if (limpiado) return;
    limpiado = true;
    try {
      iframe.parentNode?.removeChild(iframe);
    } catch {
      // Sin acción
    }
  };

  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  const win = iframe.contentWindow;
  if (!doc || !win) {
    limpiar();
    return;
  }

  doc.open();
  doc.write(documentoHtml);
  doc.close();

  const lanzarImpresion = () => {
    try {
      win.focus();
      win.onafterprint = () => {
        setTimeout(limpiar, 250);
      };
      win.print();
    } finally {
      setTimeout(limpiar, 60000);
    }
  };

  const imgs = Array.from(doc.querySelectorAll('img'));
  if (imgs.length === 0) {
    requestAnimationFrame(() => requestAnimationFrame(lanzarImpresion));
    return;
  }

  let pendientes = imgs.length;
  let yaImpreso = false;
  const onAssetListo = () => {
    pendientes -= 1;
    if (pendientes <= 0 && !yaImpreso) {
      yaImpreso = true;
      requestAnimationFrame(() => requestAnimationFrame(lanzarImpresion));
    }
  };

  for (const img of imgs) {
    if (img.complete) {
      onAssetListo();
    } else {
      img.addEventListener('load', onAssetListo, { once: true });
      img.addEventListener('error', onAssetListo, { once: true });
    }
  }

  setTimeout(() => {
    if (!yaImpreso) {
      yaImpreso = true;
      lanzarImpresion();
    }
  }, 1500);
}
