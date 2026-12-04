import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Clock,
  Loader2,
  LogOut,
  Moon,
  PackageCheck,
  Sun,
  UserCheck,
} from 'lucide-react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { usePedidos } from '../context/PedidosContext';
import { OperationType, db, handleFirestoreError } from '../firebase';
import { aMsSeguro, normalizarPersonaEnvio } from '../services/sincronizacion';
import { EntregaNacex, UserProfile } from '../types/pedido';
import { formatearFechaHoraHistorial } from '../utils/fechas';

export const EntregadosPersonaView: React.FC = () => {
  const { userProfile, cerrarSesion } = useAuth();
  const { setVista, tema, alternarTema } = usePedidos();

  const esStandalone = userProfile?.rol === 'persona_envio';
  const clavePersonaUsuario = useMemo(() => {
    const legacy = userProfile as (UserProfile & { personaEnvioClave?: string }) | null;
    return (
      userProfile?.personaClave ||
      legacy?.personaEnvioClave ||
      normalizarPersonaEnvio(userProfile?.personaEnvio || '')
    );
  }, [userProfile]);

  const [entregasRaw, setEntregasRaw] = useState<EntregaNacex[]>([]);
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState('');
  const [filtroPersonaAdmin, setFiltroPersonaAdmin] = useState<string>('__TODAS__');

  useEffect(() => {
    if (!userProfile) {
      setCargando(false);
      return;
    }

    if (esStandalone && !clavePersonaUsuario) {
      setEntregasRaw([]);
      setCargando(false);
      setErrorCarga(
        'Tu cuenta no tiene asignado el nombre de "Persona de envío". Pide al administrador que configure tu perfil.'
      );
      return;
    }

    setCargando(true);
    setErrorCarga('');

    const q = esStandalone
      ? query(
          collection(db, 'entregasNacex'),
          where('personaClave', '==', clavePersonaUsuario),
          where('estado', '==', 'Entregado')
        )
      : query(collection(db, 'entregasNacex'), where('estado', '==', 'Entregado'));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const lista = snapshot.docs
          .map((docSnap) => ({
            ...(docSnap.data() as Omit<EntregaNacex, 'id'>),
            id: docSnap.id,
          }))
          .filter((e) => e.estado === 'Entregado');
        lista.sort((a, b) => {
          const msA = aMsSeguro(a.entregadoANacexEn);
          const msB = aMsSeguro(b.entregadoANacexEn);
          if (msB !== msA) return msB - msA;
          return b.pedidoId - a.pedidoId;
        });
        setEntregasRaw(lista);
        setCargando(false);
      },
      (error) => {
        setCargando(false);
        const codigo =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code: unknown }).code)
            : '';
        if (codigo === 'permission-denied') {
          try {
            handleFirestoreError(error, OperationType.LIST, 'entregasNacex');
          } catch {
            // Registrado en consola para diagnóstico
          }
          setErrorCarga('No tienes permisos para consultar los pedidos entregados a Nacex.');
        } else {
          setErrorCarga(
            error instanceof Error && error.message
              ? error.message
              : 'No se pudo cargar el histórico de entregas a Nacex.'
          );
        }
      }
    );

    return () => unsubscribe();
  }, [userProfile, esStandalone, clavePersonaUsuario]);

  const personasDisponibles = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const entrega of entregasRaw) {
      const clave = entrega.personaClave || normalizarPersonaEnvio(entrega.personaEnvio);
      const nombre = (entrega.entregadoANacexPor || entrega.personaEnvio || '').trim();
      if (clave && nombre && !mapa.has(clave)) {
        mapa.set(clave, nombre);
      }
    }
    return Array.from(mapa.entries())
      .map(([clave, nombre]) => ({ clave, nombre }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }, [entregasRaw]);

  const registrosEntregados = useMemo<EntregaNacex[]>(() => {
    if (esStandalone) {
      return entregasRaw;
    }
    if (filtroPersonaAdmin === '__TODAS__') {
      return entregasRaw;
    }
    return entregasRaw.filter(
      (e) => (e.personaClave || normalizarPersonaEnvio(e.personaEnvio)) === filtroPersonaAdmin
    );
  }, [entregasRaw, esStandalone, filtroPersonaAdmin]);

  const { entregadosHoy, totalBultosEntregados } = useMemo(() => {
    const inicioHoy = new Date();
    inicioHoy.setHours(0, 0, 0, 0);
    const msHoy = inicioHoy.getTime();
    let hoyCount = 0;
    let totalBultos = 0;
    for (const r of registrosEntregados) {
      totalBultos += r.bultos.length;
      if (aMsSeguro(r.entregadoANacexEn) >= msHoy) {
        hoyCount++;
      }
    }
    return { entregadosHoy: hoyCount, totalBultosEntregados: totalBultos };
  }, [registrosEntregados]);

  const contenido = (
    <div className="space-y-5">
      {/* Cabecera y KPIs */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:flex-row sm:items-center sm:justify-between sm:p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
            <ClipboardList className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 sm:text-xl dark:text-slate-100">
              Entregados a Nacex
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Registro de pedidos entregados a Nacex (más recientes primero)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs dark:border-emerald-800/80 dark:bg-emerald-950/50">
              <span className="text-emerald-700 dark:text-emerald-300">Total: </span>
              <strong className="font-mono text-emerald-900 tabular-nums dark:text-emerald-100">
                {registrosEntregados.length}
              </strong>
              <span className="text-emerald-700/80 dark:text-emerald-400/80">
                {' '}
                ({totalBultosEntregados} {totalBultosEntregados === 1 ? 'bulto' : 'bultos'})
              </span>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
              <span className="text-slate-500 dark:text-slate-400">Hoy: </span>
              <strong className="font-mono text-slate-900 tabular-nums dark:text-slate-100">
                {entregadosHoy}
              </strong>
            </div>
          </div>

          {!esStandalone && (
            <div className="flex items-center gap-2">
              <label
                htmlFor="filtro-persona-entregados"
                className="text-xs font-semibold text-slate-600 whitespace-nowrap dark:text-slate-300"
              >
                Persona:
              </label>
              <select
                id="filtro-persona-entregados"
                value={filtroPersonaAdmin}
                onChange={(e) => setFiltroPersonaAdmin(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="__TODAS__">Todas</option>
                {personasDisponibles.map((p) => (
                  <option key={p.clave} value={p.clave}>
                    {p.nombre}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {errorCarga && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
          <span>{errorCarga}</span>
        </div>
      )}

      {cargando ? (
        <div className="flex items-center justify-center gap-2.5 rounded-2xl border border-slate-200 bg-white py-16 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          <Loader2 className="h-5 w-5 animate-spin text-emerald-600" aria-hidden="true" />
          <span>Cargando histórico de entregas a Nacex...</span>
        </div>
      ) : registrosEntregados.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center dark:border-slate-700 dark:bg-slate-900">
          <ClipboardList className="mx-auto h-12 w-12 text-slate-300 dark:text-slate-600" aria-hidden="true" />
          <h2 className="mt-3 text-base font-bold text-slate-900 dark:text-slate-100">
            Aún no hay pedidos entregados a Nacex
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Aquí aparecerán los pedidos confirmados con fecha, hora y sus bultos entregados a Nacex.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {registrosEntregados.map((entrega) => {
            const personaNombre = (entrega.entregadoANacexPor || entrega.personaEnvio || '').trim();
            return (
              <article
                key={entrega.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:p-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-lg bg-slate-900 px-2.5 py-1 font-mono text-xs font-bold text-white dark:bg-slate-700">
                        Pedido #{entrega.pedidoId}
                      </span>
                      <span className="font-mono text-sm font-bold text-slate-800 dark:text-slate-100">
                        {entrega.pedidoReferencia}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {esStandalone
                            ? 'Entregado a Nacex'
                            : `Entregado a Nacex por ${personaNombre}`}
                        </span>
                      </span>
                      {entrega.registradoPor && (
                        <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800/80 dark:bg-amber-950/60 dark:text-amber-300">
                          Registrado por {entrega.registradoPor}
                        </span>
                      )}
                      {entrega.envioEliminado === true && (
                        <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          Envío eliminado
                        </span>
                      )}
                    </div>
                  </div>

                  {Boolean(entrega.entregadoANacexEn) && (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      <Clock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                      <span>{formatearFechaHoraHistorial(entrega.entregadoANacexEn)}</span>
                    </span>
                  )}
                </div>

                <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/60 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-800/40">
                  {entrega.bultos.map((bulto, idx) => (
                    <li
                      key={`${entrega.id}-${bulto.numeroBultoPedido}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <span className="inline-block rounded bg-emerald-100/80 px-1.5 py-0.5 font-mono text-[11px] font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                          Bulto {bulto.numeroBultoPedido} de {bulto.totalBultosPedido}
                        </span>
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {bulto.producto}
                        </p>
                      </div>

                      <span className="shrink-0 rounded-md border border-slate-200 bg-white px-2.5 py-0.5 font-mono font-bold text-slate-700 tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                        {bulto.cantidad} ud{bulto.cantidad === 1 ? '' : 's'}.
                      </span>
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );

  if (!esStandalone) {
    return contenido;
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white">
              <UserCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {userProfile?.personaEnvio || userProfile?.nombre}
              </p>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Persona de envío
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={alternarTema}
              aria-label={tema === 'dark' ? 'Modo claro' : 'Modo oscuro'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              {tema === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => void cerrarSesion()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Salir</span>
            </button>
          </div>
        </div>

        {/* SOLO dos entradas en el menú del rol persona_envio */}
        <nav
          aria-label="Menú Persona de envío"
          className="mx-auto mt-3 grid max-w-4xl grid-cols-2 gap-2"
        >
          <button
            type="button"
            onClick={() => setVista('persona_envio')}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <PackageCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Por entregar a Nacex</span>
          </button>
          <button
            type="button"
            onClick={() => setVista('persona_entregados')}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-bold text-white shadow-2xs"
          >
            <ClipboardList className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Entregados a Nacex</span>
          </button>
        </nav>
      </header>

      <main className="mx-auto max-w-4xl p-4 sm:p-6">{contenido}</main>
    </div>
  );
};
