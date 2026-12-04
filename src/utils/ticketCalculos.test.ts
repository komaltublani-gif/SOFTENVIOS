import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aplicarReglaRedondeoCent,
  calcularImporteLineaCent,
  calcularTotalesTicket,
  formatearCantidadTicket,
  formatearFechaHoraAndorra,
  formatearImporteTicket,
  formatearPorcentajeTicket,
  formatearRedondeoTicket,
} from './ticketCalculos';

test('calcularImporteLineaCent redondea exactamente mitad hacia arriba en céntimos enteros', () => {
  assert.equal(calcularImporteLineaCent(1, 64500, 0), 64500);
  assert.equal(calcularImporteLineaCent(2, 1995, 10), 3591); // 3990 * 0.90 = 3591
  assert.equal(calcularImporteLineaCent(3, 3333, 15.5), 8449); // 9999 * 0.845 = 8449.155 -> 8449
  assert.equal(calcularImporteLineaCent(1, 105, 50), 53); // 52.5 -> mitad hacia arriba = 53
  assert.equal(calcularImporteLineaCent(1, 1000, 100), 0);
});

test('calcularTotalesTicket con varios tipos de IGI incluidos mantiene base + cuota == total antes de redondeo', () => {
  const res = calcularTotalesTicket(
    [
      {
        descripcion: 'Cámara Sony Alpha',
        pedidoId: 14000,
        numeroBultoPedido: 1,
        totalBultosPedido: 2,
        unidades: 1,
        precioCent: 64500,
        descuento: 0,
        tipoIgi: 4.5,
        manual: false,
      },
      {
        descripcion: 'Tarjeta SD 128GB',
        pedidoId: 14000,
        numeroBultoPedido: 2,
        totalBultosPedido: 2,
        unidades: 2,
        precioCent: 2499,
        descuento: 10,
        tipoIgi: 4.5,
        manual: false,
      },
      {
        descripcion: 'Libro fotografía',
        pedidoId: 14001,
        numeroBultoPedido: 1,
        totalBultosPedido: 1,
        unidades: 1,
        precioCent: 3500,
        descuento: 0,
        tipoIgi: 1,
        manual: false,
      },
      {
        descripcion: 'Gastos de envío',
        unidades: 1,
        precioCent: 1200,
        descuento: 0,
        tipoIgi: 0,
        manual: true,
      },
    ],
    true,
    'ninguno'
  );

  // Línea 2: 2 * 2499 * 0.9 = 4498.2 -> 4498 céntimos
  assert.equal(res.lineas[1].importeCent, 4498);
  assert.equal(res.totalAntesRedondeoCent, 64500 + 4498 + 3500 + 1200);
  assert.equal(res.totalCent, res.totalAntesRedondeoCent);
  assert.equal(res.redondeoCent, 0);

  // Suma de bases + cuotas debe igualar el total antes de redondeo exactamente
  assert.equal(res.baseTotalCent + res.igiTotalCent, res.totalAntesRedondeoCent);

  // Verificar cada fila del desglose (0%, 1%, 4.5%)
  assert.equal(res.desgloseIgi.length, 3);
  assert.deepEqual(
    res.desgloseIgi.map((g) => g.tipoIgi),
    [0, 1, 4.5]
  );

  for (const g of res.desgloseIgi) {
    const sumaGrupo = res.lineas
      .filter((l) => l.tipoIgi === g.tipoIgi)
      .reduce((acc, l) => acc + l.importeCent, 0);
    assert.equal(g.baseCent + g.cuotaCent, sumaGrupo);
  }

  // Caso concreto 645,00 € al 4,5 % -> 617,22 + 27,78
  const solo645 = calcularTotalesTicket(
    [
      {
        descripcion: 'Objetivo',
        unidades: 1,
        precioCent: 64500,
        descuento: 0,
        tipoIgi: 4.5,
        manual: false,
      },
    ],
    true,
    'ninguno'
  );
  assert.equal(solo645.desgloseIgi[0].baseCent, 61722);
  assert.equal(solo645.desgloseIgi[0].cuotaCent, 2778);
});

test('ejemplos exactos Sin IGI (4,5 %) con redondeo a 0,10 €', () => {
  // Ejemplo 1: 400,00 + 380,00 -> base 780,00, IGI 35,10, total antes 815,10, redondeo 0,00, TOTAL 815,10
  const ej1 = calcularTotalesTicket(
    [
      { descripcion: 'Art 1', unidades: 1, precioCent: 40000, descuento: 0, tipoIgi: 4.5, manual: false },
      { descripcion: 'Art 2', unidades: 1, precioCent: 38000, descuento: 0, tipoIgi: 4.5, manual: false },
    ],
    false,
    '0.10'
  );
  assert.equal(ej1.baseTotalCent, 78000);
  assert.equal(ej1.igiTotalCent, 3510);
  assert.equal(ej1.totalAntesRedondeoCent, 81510);
  assert.equal(ej1.redondeoCent, 0);
  assert.equal(ej1.totalCent, 81510);

  // Ejemplo 2: 400,00 + 378,50 -> base 778,50, IGI 35,03, total antes 813,53, redondeo -0,03, TOTAL 813,50
  const ej2 = calcularTotalesTicket(
    [
      { descripcion: 'Art 1', unidades: 1, precioCent: 40000, descuento: 0, tipoIgi: 4.5, manual: false },
      { descripcion: 'Art 2', unidades: 1, precioCent: 37850, descuento: 0, tipoIgi: 4.5, manual: false },
    ],
    false,
    '0.10'
  );
  assert.equal(ej2.baseTotalCent, 77850);
  assert.equal(ej2.igiTotalCent, 3503);
  assert.equal(ej2.totalAntesRedondeoCent, 81353);
  assert.equal(ej2.redondeoCent, -3);
  assert.equal(ej2.totalCent, 81350);
  assert.equal(ej2.desgloseIgi[0].cuotaCent, 3503);

  // Ejemplo 3: 400,00 + 379,00 -> base 779,00, IGI 35,06, total antes 814,06, redondeo +0,04, TOTAL 814,10
  const ej3 = calcularTotalesTicket(
    [
      { descripcion: 'Art 1', unidades: 1, precioCent: 40000, descuento: 0, tipoIgi: 4.5, manual: false },
      { descripcion: 'Art 2', unidades: 1, precioCent: 37900, descuento: 0, tipoIgi: 4.5, manual: false },
    ],
    false,
    '0.10'
  );
  assert.equal(ej3.baseTotalCent, 77900);
  assert.equal(ej3.igiTotalCent, 3506);
  assert.equal(ej3.totalAntesRedondeoCent, 81406);
  assert.equal(ej3.redondeoCent, 4);
  assert.equal(ej3.totalCent, 81410);
  assert.equal(ej3.desgloseIgi[0].cuotaCent, 3506);
});

test('calcularTotalesTicket calcula el IGI por grupo y no línea a línea', () => {
  // Dos líneas de 1,00 € al 4,5 % -> cada línea daría 0,05 € si fuera línea a línea (suma 0,10 €),
  // pero sobre la base agrupada 2,00 € * 4,5 % = 0,09 € exactos.
  const res = calcularTotalesTicket(
    [
      { descripcion: 'A', unidades: 1, precioCent: 100, descuento: 0, tipoIgi: 4.5, manual: false },
      { descripcion: 'B', unidades: 1, precioCent: 100, descuento: 0, tipoIgi: 4.5, manual: false },
    ],
    false,
    'ninguno'
  );
  assert.equal(res.baseTotalCent, 200);
  assert.equal(res.igiTotalCent, 9);
  assert.equal(res.totalAntesRedondeoCent, 209);
  assert.equal(res.totalCent, 209);
});

test('aplicarReglaRedondeoCent respeta las reglas 0.10, 0.05, 1.00 y ninguno', () => {
  // 0.10
  assert.deepEqual(aplicarReglaRedondeoCent(104, '0.10'), { totalCent: 100, redondeoCent: -4 });
  assert.deepEqual(aplicarReglaRedondeoCent(105, '0.10'), { totalCent: 110, redondeoCent: 5 });

  // 0.05
  assert.deepEqual(aplicarReglaRedondeoCent(102, '0.05'), { totalCent: 100, redondeoCent: -2 });
  assert.deepEqual(aplicarReglaRedondeoCent(103, '0.05'), { totalCent: 105, redondeoCent: 2 });
  assert.deepEqual(aplicarReglaRedondeoCent(107, '0.05'), { totalCent: 105, redondeoCent: -2 });
  assert.deepEqual(aplicarReglaRedondeoCent(108, '0.05'), { totalCent: 110, redondeoCent: 2 });

  // 1.00
  assert.deepEqual(aplicarReglaRedondeoCent(149, '1.00'), { totalCent: 100, redondeoCent: -49 });
  assert.deepEqual(aplicarReglaRedondeoCent(150, '1.00'), { totalCent: 200, redondeoCent: 50 });

  // ninguno
  assert.deepEqual(aplicarReglaRedondeoCent(81353, 'ninguno'), {
    totalCent: 81353,
    redondeoCent: 0,
  });
});

test('formateo español sin separador de miles, redondeo con signo y zona horaria Europe/Andorra', () => {
  assert.equal(formatearImporteTicket(64500), '645,00');
  assert.equal(formatearImporteTicket(123456), '1234,56');
  assert.equal(formatearImporteTicket(5), '0,05');
  assert.equal(formatearRedondeoTicket(-3), '-0,03');
  assert.equal(formatearRedondeoTicket(4), '+0,04');
  assert.equal(formatearRedondeoTicket(0), '0,00');
  assert.equal(formatearCantidadTicket(1), '1,00');
  assert.equal(formatearPorcentajeTicket(4.5), '4,50');

  // 2026-12-03T12:15:35Z -> en Andorra (CET, UTC+1 en diciembre) son las 13:15:35
  const fh = formatearFechaHoraAndorra(new Date('2026-12-03T12:15:35Z'));
  assert.equal(fh.fecha, '03-12-2026');
  assert.equal(fh.hora, '13:15:35');
  assert.equal(fh.anio, 2026);
});
