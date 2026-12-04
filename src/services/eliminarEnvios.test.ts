import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EstadoPlanSnapshot,
  OperacionEscrituraLote,
  calcularPlanEliminacionEnvios,
  calcularResumenEliminacionEnvios,
  construirPayloadsRegistroEliminacion,
  simularLoteEliminacion,
} from './eliminarEnviosPlan';
import { EntregaNacex, Envio, Pedido, TicketEnvio } from '../types/pedido';
import { construirFilasCopiaSeguridadEnvios } from '../utils/excel';

function crearDestinatarioBase() {
  return {
    nombre: 'Laura',
    apellidos: 'Gómez',
    email: 'laura@ejemplo.com',
    telefono: '600111222',
    direccion: 'Calle Mayor 1',
    codigoPostal: 'AD500',
    ciudad: 'Andorra la Vella',
    pais: 'AD',
  };
}

function crearPedidoBase(
  id: number,
  referencia: string,
  lineas: Pedido['lineas'],
  overrides: Partial<Pedido> = {}
): Pedido {
  return {
    id,
    referencia,
    fecha: '2026-10-01',
    estado: 'Enviado',
    notas: '',
    destinatario: crearDestinatarioBase(),
    lineas,
    imputacionesEnvio: [],
    imputacionesManuales: [],
    historialEstados: [{ estado: 'Pendiente', fecha: '2026-10-01 09:00' }],
    ...overrides,
  };
}

function crearEnvioBase(
  id: number,
  referencia: string,
  bultos: Envio['bultos'],
  overrides: Partial<Envio> = {}
): Envio {
  return {
    id,
    referencia,
    fecha: '2026-10-02',
    importe: 50,
    personaEnvio: 'Ana',
    estado: 'Enviado',
    bultos,
    historialEstados: [{ estado: 'Pendiente', fecha: '2026-10-02 10:00', usuario: 'Admin' }],
    ...overrides,
  };
}

function aplicarPlanEnMemoria(
  snapshotInicial: EstadoPlanSnapshot,
  operaciones: OperacionEscrituraLote[]
): EstadoPlanSnapshot {
  const enviosVivosMap = new Map(snapshotInicial.enviosVivosMap);
  const pedidosVivosMap = new Map(snapshotInicial.pedidosVivosMap);
  const ticketsVivosSet = new Set(snapshotInicial.ticketsVivosSet);
  const entregasVivosMap = new Map(snapshotInicial.entregasVivosMap);

  for (const op of operaciones) {
    if (op.coleccion === 'envios') {
      const id = Number(op.docId);
      if (op.tipo === 'delete') {
        enviosVivosMap.delete(id);
      } else if (op.tipo === 'update' && op.data) {
        const prev = enviosVivosMap.get(id);
        if (prev) {
          enviosVivosMap.set(id, { ...prev, ...(op.data as Partial<Envio>) });
        }
      }
    } else if (op.coleccion === 'pedidos') {
      const id = Number(op.docId);
      if (op.tipo === 'update' && op.data) {
        const prev = pedidosVivosMap.get(id);
        if (prev) {
          pedidosVivosMap.set(id, { ...prev, ...(op.data as Partial<Pedido>) });
        }
      }
    } else if (op.coleccion === 'ticketsEnvio') {
      const id = Number(op.docId);
      if (op.tipo === 'delete') {
        ticketsVivosSet.delete(id);
      }
    } else if (op.coleccion === 'entregasNacex') {
      if (op.tipo === 'delete') {
        entregasVivosMap.delete(op.docId);
      } else if (op.tipo === 'set' && op.data) {
        entregasVivosMap.set(op.docId, {
          ...(op.data as unknown as Omit<EntregaNacex, 'id'>),
          id: op.docId,
        });
      } else if (op.tipo === 'update' && op.data) {
        const prev = entregasVivosMap.get(op.docId);
        if (prev) {
          entregasVivosMap.set(op.docId, {
            ...prev,
            ...(op.data as Partial<EntregaNacex>),
          });
        }
      }
    }
  }

  return {
    enviosVivosMap,
    pedidosVivosMap,
    ticketsVivosSet,
    entregasVivosMap,
  };
}

test('Escenario 1: eliminar 3 envíos mixtos con pedido repartido recalcula líneas, importes, envíos vivos, tickets y entregasNacex sin tocar no relacionados', () => {
  const pedidoCompartido = crearPedidoBase(
    101,
    'PED101',
    [
      { id: 'L1', producto: 'Cámara A', cantidad: 1, numeroBultoPedido: 1, envioId: 10 },
      { id: 'L2', producto: 'Objetivo B', cantidad: 1, numeroBultoPedido: 2, envioId: 20 },
      { id: 'L3', producto: 'Trípode C', cantidad: 2, numeroBultoPedido: 3, envioId: 40 },
    ],
    {
      importeTotal: 150,
      personaEnvio: 'Ana, Luis',
      imputacionesEnvio: [
        {
          envioId: 10,
          envioReferencia: 'ENV10',
          persona: 'Ana',
          importe: 60,
          fecha: '2026-10-02',
          estado: 'Pendiente',
          bultos: [{ numeroBulto: 1, producto: 'Cámara A', cantidad: 1 }],
        },
        {
          envioId: 20,
          envioReferencia: 'ENV20',
          persona: 'Luis',
          importe: 40,
          fecha: '2026-10-02',
          estado: 'Enviado',
          bultos: [{ numeroBulto: 1, producto: 'Objetivo B', cantidad: 1 }],
        },
        {
          envioId: 40,
          envioReferencia: 'ENV40',
          persona: 'Ana',
          importe: 50,
          fecha: '2026-10-02',
          estado: 'Preparado',
          bultos: [{ numeroBulto: 1, producto: 'Trípode C', cantidad: 2 }],
        },
      ],
    }
  );

  const pedidoSoloEnvio30 = crearPedidoBase(102, 'PED102', [
    {
      id: 'L4',
      producto: 'Flash D',
      cantidad: 1,
      numeroBultoPedido: 1,
      envioId: 30,
      entregado: false,
    },
  ]);

  const pedidoNoRelacionado = crearPedidoBase(
    999,
    'PED999',
    [{ id: 'L9', producto: 'Mochila Z', cantidad: 1, numeroBultoPedido: 1, envioId: 90 }],
    { importeTotal: 80, personaEnvio: 'Pedro' }
  );

  const envio10 = crearEnvioBase(
    10,
    'ENV10',
    [
      {
        numeroBulto: 1,
        pedidoId: 101,
        pedidoReferencia: 'PED101',
        producto: 'Cámara A',
        cantidad: 1,
        lineaId: 'L1',
        numeroBultoPedido: 1,
        totalBultosPedido: 3,
      },
    ],
    { estado: 'Pendiente', importe: 60, personaEnvio: 'Ana' }
  );

  const envio20 = crearEnvioBase(
    20,
    'ENV20',
    [
      {
        numeroBulto: 1,
        pedidoId: 101,
        pedidoReferencia: 'PED101',
        producto: 'Objetivo B',
        cantidad: 1,
        lineaId: 'L2',
        numeroBultoPedido: 2,
        totalBultosPedido: 3,
      },
    ],
    { estado: 'Enviado', importe: 40, personaEnvio: 'Luis' }
  );

  const envio30 = crearEnvioBase(
    30,
    'ENV30',
    [
      {
        numeroBulto: 1,
        pedidoId: 102,
        pedidoReferencia: 'PED102',
        producto: 'Flash D',
        cantidad: 1,
        lineaId: 'L4',
        numeroBultoPedido: 1,
        totalBultosPedido: 1,
      },
    ],
    { estado: 'Preparado', importe: 35, personaEnvio: 'Ana' }
  );

  // Envío superviviente que comparte pedido 101
  const envio40 = crearEnvioBase(
    40,
    'ENV40',
    [
      {
        numeroBulto: 1,
        pedidoId: 101,
        pedidoReferencia: 'PED101',
        producto: 'Trípode C',
        cantidad: 2,
        lineaId: 'L3',
        numeroBultoPedido: 3,
        totalBultosPedido: 3,
      },
    ],
    {
      estado: 'Preparado',
      importe: 50,
      personaEnvio: 'Ana',
      resumenPedidos: [
        {
          pedidoId: 101,
          pedidoReferencia: 'PED101',
          total: 3,
          enEsteEnvio: 1,
          faltan: 2,
          faltantes: [
            { producto: 'Cámara A', envioId: 10 },
            { producto: 'Objetivo B', envioId: 20 },
          ],
          completo: false,
        },
      ],
    }
  );

  const envioNoRelacionado = crearEnvioBase(
    90,
    'ENV90',
    [
      {
        numeroBulto: 1,
        pedidoId: 999,
        pedidoReferencia: 'PED999',
        producto: 'Mochila Z',
        cantidad: 1,
        lineaId: 'L9',
        numeroBultoPedido: 1,
        totalBultosPedido: 1,
      },
    ],
    { estado: 'Enviado', importe: 80, personaEnvio: 'Pedro' }
  );

  const entregaPendiente: EntregaNacex = {
    id: '10__ana__101',
    envioId: 10,
    envioReferencia: 'ENV10',
    personaEnvio: 'Ana',
    personaClave: 'ana',
    pedidoId: 101,
    pedidoReferencia: 'PED101',
    bultos: [{ numeroBultoPedido: 1, totalBultosPedido: 3, producto: 'Cámara A', cantidad: 1 }],
    estado: 'Pendiente',
    modificadoTrasEntrega: false,
    creadoEn: '2026-10-02',
    actualizadoEn: '2026-10-02',
  };

  const entregaAnulada: EntregaNacex = {
    id: '30__ana__102',
    envioId: 30,
    envioReferencia: 'ENV30',
    personaEnvio: 'Ana',
    personaClave: 'ana',
    pedidoId: 102,
    pedidoReferencia: 'PED102',
    bultos: [{ numeroBultoPedido: 1, totalBultosPedido: 1, producto: 'Flash D', cantidad: 1 }],
    estado: 'Anulado',
    modificadoTrasEntrega: false,
    creadoEn: '2026-10-02',
    actualizadoEn: '2026-10-02',
  };

  const entregaConservada: EntregaNacex = {
    id: '20__luis__101',
    envioId: 20,
    envioReferencia: 'ENV20',
    personaEnvio: 'Luis',
    personaClave: 'luis',
    pedidoId: 101,
    pedidoReferencia: 'PED101',
    bultos: [{ numeroBultoPedido: 2, totalBultosPedido: 3, producto: 'Objetivo B', cantidad: 1 }],
    estado: 'Entregado',
    modificadoTrasEntrega: false,
    entregadoANacexPor: 'Luis',
    entregadoANacexEn: '2026-10-02 12:00',
    creadoEn: '2026-10-02',
    actualizadoEn: '2026-10-02',
  };

  const ticketsSet = new Set<number>([10, 20, 90]);
  const resumen = calcularResumenEliminacionEnvios(
    [envio10, envio20, envio30],
    [pedidoCompartido, pedidoSoloEnvio30, pedidoNoRelacionado],
    ticketsSet,
    [entregaPendiente, entregaAnulada, entregaConservada],
    false
  );

  assert.equal(resumen.enviosAEliminar.length, 3);
  assert.equal(resumen.bultosLiberados, 3);
  assert.deepEqual(resumen.pedidosAfectadosIds, [101, 102]);
  assert.equal(resumen.ticketsAEliminarCount, 2);
  assert.equal(resumen.constanciasNacexAConservarCount, 1);

  const plan = calcularPlanEliminacionEnvios({
    envioIdsSeleccionados: [10, 20, 30],
    incluirEntregados: false,
    rol: 'admin',
    nombreUsuario: 'Admin Principal',
    enviosIniciales: [envio10, envio20, envio30, envio40, envioNoRelacionado],
    pedidosIniciales: [pedidoCompartido, pedidoSoloEnvio30, pedidoNoRelacionado],
    ticketsExistentesIds: ticketsSet,
    entregasNacexIniciales: [entregaPendiente, entregaAnulada, entregaConservada],
    ahoraFecha: '2026-10-05 11:00',
  });

  assert.equal(plan.lotes.length, 1);
  const ops = plan.lotes[0].operaciones;

  // Pedido 101 debe actualizarse una sola vez en el lote
  const opsPedido101 = ops.filter((o) => o.coleccion === 'pedidos' && o.docId === '101');
  assert.equal(opsPedido101.length, 1);

  // Envío 90 y Pedido 999 NO se tocan en absoluto
  assert.equal(ops.some((o) => o.coleccion === 'envios' && o.docId === '90'), false);
  assert.equal(ops.some((o) => o.coleccion === 'pedidos' && o.docId === '999'), false);
  assert.equal(ops.some((o) => o.coleccion === 'ticketsEnvio' && o.docId === '90'), false);

  const estadoFinal = aplicarPlanEnMemoria(
    {
      enviosVivosMap: new Map(
        [envio10, envio20, envio30, envio40, envioNoRelacionado].map((e) => [e.id, e])
      ),
      pedidosVivosMap: new Map(
        [pedidoCompartido, pedidoSoloEnvio30, pedidoNoRelacionado].map((p) => [p.id, p])
      ),
      ticketsVivosSet: ticketsSet,
      entregasVivosMap: new Map(
        [entregaPendiente, entregaAnulada, entregaConservada].map((ent) => [ent.id, ent])
      ),
    },
    ops
  );

  assert.equal(estadoFinal.enviosVivosMap.has(10), false);
  assert.equal(estadoFinal.enviosVivosMap.has(20), false);
  assert.equal(estadoFinal.enviosVivosMap.has(30), false);
  assert.equal(estadoFinal.enviosVivosMap.has(40), true);
  assert.equal(estadoFinal.enviosVivosMap.has(90), true);

  // Líneas liberadas sin envioId, entregado ni entregadoEn
  const ped101Final = estadoFinal.pedidosVivosMap.get(101)!;
  const l1 = ped101Final.lineas.find((l) => l.id === 'L1')!;
  const l2 = ped101Final.lineas.find((l) => l.id === 'L2')!;
  const l3 = ped101Final.lineas.find((l) => l.id === 'L3')!;
  assert.equal('envioId' in l1, false);
  assert.equal('entregado' in l1, false);
  assert.equal('entregadoEn' in l1, false);
  assert.equal('envioId' in l2, false);
  assert.equal(l3.envioId, 40);
  assert.equal(ped101Final.importeTotal, 50);
  assert.equal(ped101Final.personaEnvio, 'Ana');

  // Envío 40 superviviente recalcula resumenPedidos: faltantes pasan a envioId: null ("aún sin preparar")
  const env40Final = estadoFinal.enviosVivosMap.get(40)!;
  const res101 = env40Final.resumenPedidos!.find((r) => r.pedidoId === 101)!;
  assert.equal(res101.faltan, 2);
  assert.deepEqual(res101.faltantes, [
    { producto: 'Cámara A', envioId: null },
    { producto: 'Objetivo B', envioId: null },
  ]);

  // Tickets 10 y 20 eliminados; 90 intacto
  assert.equal(estadoFinal.ticketsVivosSet.has(10), false);
  assert.equal(estadoFinal.ticketsVivosSet.has(20), false);
  assert.equal(estadoFinal.ticketsVivosSet.has(90), true);

  // entregasNacex Pendiente y Anulado borradas; Entregado conservado con envioEliminado: true
  assert.equal(estadoFinal.entregasVivosMap.has('10__ana__101'), false);
  assert.equal(estadoFinal.entregasVivosMap.has('30__ana__102'), false);
  const entCons = estadoFinal.entregasVivosMap.get('20__luis__101')!;
  assert.equal(entCons.estado, 'Entregado');
  assert.equal(entCons.envioEliminado, true);
});

test('Escenario 2: excluir Entregado por defecto y revertir pedido Entregado a Enviado cuando incluirEntregados=true', () => {
  const pedidoEntregado = crearPedidoBase(
    201,
    'PED201',
    [
      {
        id: 'L1',
        producto: 'Cámara Pro',
        cantidad: 1,
        numeroBultoPedido: 1,
        envioId: 21,
        entregado: true,
        entregadoEn: '2026-10-03 16:00',
      },
    ],
    {
      estado: 'Entregado',
      importeTotal: 90,
      personaEnvio: 'Carlos',
      imputacionesEnvio: [
        {
          envioId: 21,
          envioReferencia: 'ENV21',
          persona: 'Carlos',
          importe: 90,
          fecha: '2026-10-02',
          estado: 'Entregado',
          bultos: [{ numeroBulto: 1, producto: 'Cámara Pro', cantidad: 1 }],
        },
      ],
    }
  );

  const envioPendiente = crearEnvioBase(20, 'ENV20', [], { estado: 'Pendiente' });
  const envioEntregado = crearEnvioBase(
    21,
    'ENV21',
    [
      {
        numeroBulto: 1,
        pedidoId: 201,
        pedidoReferencia: 'PED201',
        producto: 'Cámara Pro',
        cantidad: 1,
        lineaId: 'L1',
        numeroBultoPedido: 1,
        totalBultosPedido: 1,
        entregado: true,
        entregadoEn: '2026-10-03 16:00',
      },
    ],
    { estado: 'Entregado', importe: 90, personaEnvio: 'Carlos' }
  );

  // Con incluirEntregados = false: se omite el envío 21
  const planSinEntregados = calcularPlanEliminacionEnvios({
    envioIdsSeleccionados: [20, 21],
    incluirEntregados: false,
    rol: 'admin',
    nombreUsuario: 'Elena Admin',
    enviosIniciales: [envioPendiente, envioEntregado],
    pedidosIniciales: [pedidoEntregado],
    ticketsExistentesIds: new Set(),
    entregasNacexIniciales: [],
  });
  assert.deepEqual(planSinEntregados.enviosAEliminarIds, [20]);
  assert.deepEqual(planSinEntregados.omitidosIds, [21]);

  // Con incluirEntregados = true: se elimina 21 y el pedido 201 vuelve a 'Enviado'
  const planConEntregados = calcularPlanEliminacionEnvios({
    envioIdsSeleccionados: [21],
    incluirEntregados: true,
    rol: 'admin',
    nombreUsuario: 'Elena Admin',
    enviosIniciales: [envioPendiente, envioEntregado],
    pedidosIniciales: [pedidoEntregado],
    ticketsExistentesIds: new Set(),
    entregasNacexIniciales: [],
    ahoraFecha: '2026-10-05 14:20',
  });

  assert.deepEqual(planConEntregados.enviosAEliminarIds, [21]);
  assert.deepEqual(planConEntregados.omitidosIds, []);
  const opPed201 = planConEntregados.lotes[0].operaciones.find(
    (o) => o.coleccion === 'pedidos' && o.docId === '201'
  )!;
  assert.equal(opPed201.data?.estado, 'Enviado');
  const hist = opPed201.data?.historialEstados as Array<{ estado: string; nota?: string }>;
  assert.equal(hist[hist.length - 1].estado, 'Enviado');
  assert.equal(hist[hist.length - 1].nota, 'Envío #21 eliminado por Elena Admin');
  const lineas = opPed201.data?.lineas as Array<Record<string, unknown>>;
  assert.equal('envioId' in lineas[0], false);
  assert.equal('entregado' in lineas[0], false);
  assert.equal('entregadoEn' in lineas[0], false);
});

test('Escenario 3: detener tras el lote 1 con límite de lote reducido deja la BD en estado consistente respetando el lote 2 superviviente', () => {
  const pedidos: Pedido[] = [];
  const envios: Envio[] = [];

  // 6 envíos conectados de 2 en 2 con pedidos independientes para forzar múltiples lotes con maxWritesPerBatch=10
  for (let i = 1; i <= 6; i++) {
    const pid = 300 + i;
    const eid = 500 + i;
    pedidos.push(
      crearPedidoBase(
        pid,
        `PED${pid}`,
        [{ id: `L${i}`, producto: `Prod ${i}`, cantidad: 1, numeroBultoPedido: 1, envioId: eid }],
        {
          importeTotal: 25,
          personaEnvio: 'Ana',
          imputacionesEnvio: [
            {
              envioId: eid,
              envioReferencia: `ENV${eid}`,
              persona: 'Ana',
              importe: 25,
              fecha: '2026-10-02',
              estado: 'Pendiente',
              bultos: [{ numeroBulto: 1, producto: `Prod ${i}`, cantidad: 1 }],
            },
          ],
        }
      )
    );
    envios.push(
      crearEnvioBase(
        eid,
        `ENV${eid}`,
        [
          {
            numeroBulto: 1,
            pedidoId: pid,
            pedidoReferencia: `PED${pid}`,
            producto: `Prod ${i}`,
            cantidad: 1,
            lineaId: `L${i}`,
            numeroBultoPedido: 1,
            totalBultosPedido: 1,
          },
        ],
        { estado: 'Pendiente', importe: 25 }
      )
    );
  }

  const plan = calcularPlanEliminacionEnvios({
    envioIdsSeleccionados: envios.map((e) => e.id),
    incluirEntregados: false,
    rol: 'admin',
    nombreUsuario: 'Admin',
    enviosIniciales: envios,
    pedidosIniciales: pedidos,
    ticketsExistentesIds: new Set(envios.map((e) => e.id)),
    entregasNacexIniciales: [],
    maxWritesPerBatch: 10,
  });

  assert.ok(plan.lotes.length >= 2, 'Debe generar más de 1 lote');
  for (const l of plan.lotes) {
    assert.ok(l.operaciones.length <= 10, 'Cada lote debe respetar maxWritesPerBatch');
  }

  // Simular ejecución ÚNICAMENTE del lote 1 y detención limpia después
  const lote1 = plan.lotes[0];
  const simLote1 = simularLoteEliminacion(
    envios.filter((e) => lote1.envioIds.includes(e.id)),
    {
      enviosVivosMap: new Map(envios.map((e) => [e.id, e])),
      pedidosVivosMap: new Map(pedidos.map((p) => [p.id, p])),
      ticketsVivosSet: new Set(envios.map((e) => e.id)),
      entregasVivosMap: new Map(),
    },
    'Admin',
    '2026-10-05 15:00'
  );

  // Los envíos del lote 1 desaparecen y sus pedidos quedan limpios
  for (const eidEliminado of lote1.envioIds) {
    assert.equal(simLote1.siguienteEstado.enviosVivosMap.has(eidEliminado), false);
    assert.equal(simLote1.siguienteEstado.ticketsVivosSet.has(eidEliminado), false);
  }
  // Los envíos de los lotes posteriores siguen íntegros con sus pedidos intactos
  for (const lotePosterior of plan.lotes.slice(1)) {
    for (const eidVivo of lotePosterior.envioIds) {
      assert.equal(simLote1.siguienteEstado.enviosVivosMap.has(eidVivo), true);
      assert.equal(simLote1.siguienteEstado.ticketsVivosSet.has(eidVivo), true);
    }
  }
});

test('Escenario 4: guard de rol bloquea operador/nacex/persona_envio, auditoría divide >1000 IDs y respaldo Excel cubre bultos y envíos vacíos', () => {
  const envio = crearEnvioBase(
    1,
    'ENV1',
    [
      {
        numeroBulto: 1,
        pedidoId: 10,
        pedidoReferencia: 'PED10',
        producto: 'Trípode',
        cantidad: 2,
      },
    ],
    { importe: 40 }
  );
  const envioVacio = crearEnvioBase(2, 'ENV2', [], { importe: 0, estado: 'Pendiente' });

  for (const rol of ['operador', 'nacex', 'persona_envio', null, undefined] as const) {
    assert.throws(
      () =>
        calcularPlanEliminacionEnvios({
          envioIdsSeleccionados: [1],
          incluirEntregados: false,
          rol,
          nombreUsuario: 'Usuario',
          enviosIniciales: [envio],
          pedidosIniciales: [],
          ticketsExistentesIds: new Set(),
          entregasNacexIniciales: [],
        }),
      /Solo un administrador puede eliminar envíos/
    );
  }

  // División de registroEliminaciones en chunks de máx 1000 IDs
  const muchosIds = Array.from({ length: 1250 }, (_, idx) => idx + 1);
  const payloads = construirPayloadsRegistroEliminacion({
    usuario: 'Admin',
    uid: 'uid-admin-1',
    envioIds: muchosIds,
    incluyeEntregados: true,
    copiaDescargada: true,
    omitidos: 5,
    fallidos: 2,
  });
  assert.equal(payloads.length, 2);
  assert.equal(payloads[0].cantidadEliminada, 1000);
  assert.equal(payloads[0].envioIds.length, 1000);
  assert.equal(payloads[0].omitidos, 5);
  assert.equal(payloads[0].fallidos, 2);
  assert.equal(payloads[1].cantidadEliminada, 250);
  assert.equal(payloads[1].envioIds.length, 250);
  assert.equal(payloads[1].omitidos, 0);
  assert.equal(payloads[1].fallidos, 0);

  // Filas de copia de seguridad Excel: incluye tickets y entregasNacex
  const ticketsMap = new Map<number, TicketEnvio>([
    [
      1,
      {
        envioId: 1,
        envioReferencia: 'ENV1',
        numero: '2026-FC-0001',
        serie: 'FC',
        anio: 2026,
        correlativo: 1,
        fecha: '2026-10-02 10:00',
        lineas: [],
        formaPago: 'Tarjeta',
        anchoPapel: 80,
        preciosConIgi: false,
        reglaRedondeo: '0.10',
        baseTotalCent: 3828,
        igiTotalCent: 172,
        totalAntesRedondeoCent: 4000,
        redondeoCent: 0,
        totalCent: 4000,
        desgloseIgi: [],
        atendidoPor: 'Admin',
        creadoPor: 'uid-admin-1',
        creadoEn: '2026-10-02',
        actualizadoEn: '2026-10-02',
        impresiones: [],
      },
    ],
  ]);
  const entrega: EntregaNacex = {
    id: '1__ana__10',
    envioId: 1,
    envioReferencia: 'ENV1',
    personaEnvio: 'Ana',
    personaClave: 'ana',
    pedidoId: 10,
    pedidoReferencia: 'PED10',
    bultos: [{ numeroBultoPedido: 1, totalBultosPedido: 1, producto: 'Trípode', cantidad: 2 }],
    estado: 'Entregado',
    modificadoTrasEntrega: false,
    entregadoANacexPor: 'Ana',
    entregadoANacexEn: '2026-10-02 11:30',
    creadoEn: '2026-10-02',
    actualizadoEn: '2026-10-02',
  };

  const filasExcel = construirFilasCopiaSeguridadEnvios([envio, envioVacio], ticketsMap, [
    entrega,
  ]);
  assert.equal(filasExcel.length, 2);
  assert.equal(filasExcel[0].ID_Envio, 1);
  assert.equal(filasExcel[0].Numero_Ticket, '2026-FC-0001');
  assert.equal(filasExcel[0].Total_Ticket_EUR, 40);
  assert.equal(filasExcel[0].Entregado_a_Nacex_Por, 'Ana');
  assert.equal(filasExcel[1].ID_Envio, 2);
  assert.equal(filasExcel[1].Total_Bultos_Envio, 0);
});
