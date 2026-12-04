import { Destinatario } from '../types/pedido';

/**
 * Utilidades de limpieza, reparación de mojibake y normalización de datos
 * procedentes de exportaciones SQL o archivos Excel/CSV antiguos.
 */

type ReemplazoMojibake = [RegExp, string | ((m: string) => string)];

const REEMPLAZOS_MOJIBAKE: ReemplazoMojibake[] = [
  // Doble codificación común (UTF-8 -> Latin1 -> UTF-8)
  [/ÃƒÂ¡/g, 'á'],
  [/ÃƒÂ©/g, 'é'],
  [/ÃƒÂ­/g, 'í'],
  [/ÃƒÂ³/g, 'ó'],
  [/ÃƒÂº/g, 'ú'],
  [/ÃƒÂ±/g, 'ñ'],
  [/ÃƒÂ¼/g, 'ü'],
  [/ÃƒÂ/g, 'Á'],
  [/ÃƒÂ‰/g, 'É'],
  [/ÃƒÂ/g, 'Í'],
  [/ÃƒÂ“/g, 'Ó'],
  [/ÃƒÂš/g, 'Ú'],
  [/ÃƒÂ‘/g, 'Ñ'],

  // UTF-8 interpretado como ISO-8859-1 / Windows-1252
  [/Ã¡/g, 'á'],
  [/Ã©/g, 'é'],
  [/Ã­/g, 'í'],
  [/Ã³/g, 'ó'],
  [/Ãº/g, 'ú'],
  [/Ã±/g, 'ñ'],
  [/Ã¼/g, 'ü'],
  [/Ã§/g, 'ç'],
  [/Ã /g, 'à'],
  [/Ã¨/g, 'è'],
  [/Ã¬/g, 'ì'],
  [/Ã²/g, 'ò'],
  [/Ã¹/g, 'ù'],
  [/Ã¢/g, 'â'],
  [/Ãª/g, 'ê'],
  [/Ã®/g, 'î'],
  [/Ã´/g, 'ô'],
  [/Ã»/g, 'û'],
  [/Ã€/g, 'À'],
  [/Ã/g, 'Á'],
  [/Ã‰/g, 'É'],
  [/Ã/g, 'Í'],
  [/Ã“/g, 'Ó'],
  [/Ãš/g, 'Ú'],
  [/Ã‘/g, 'Ñ'],
  [/Ãœ/g, 'Ü'],
  [/Ã‡/g, 'Ç'],

  // Símbolos ordinales y puntuación típica en direcciones ("2ÂºB" -> "2ºB")
  [/Âº/g, 'º'],
  [/Âª/g, 'ª'],
  [/Â°/g, '°'],
  [/Â·/g, '·'],
  [/Â¿/g, '¿'],
  [/Â¡/g, '¡'],
  [/â‚¬/g, '€'],
  [/â€“/g, '–'],
  [/â€”/g, '—'],
  [/â€œ/g, '“'],
  [/â€/g, '”'],
  [/â€™/g, '’'],

  // Caracteres de control perdidos tras 'Ã' (ej. "CÃMARA", "SÃNCHEZ", "MARÃA", "GARÃA")
  [/CÃMARA/gi, (m: string) => (m === m.toUpperCase() ? 'CÁMARA' : 'Cámara')],
  [/CÃƒMARA/gi, (m: string) => (m === m.toUpperCase() ? 'CÁMARA' : 'Cámara')],
  [/ÃPTICA/gi, (m: string) => (m === m.toUpperCase() ? 'ÓPTICA' : 'Óptica')],
  [/VÃDEO/gi, (m: string) => (m === m.toUpperCase() ? 'VÍDEO' : 'Vídeo')],
  [/FOTOGRAFÃA/gi, (m: string) => (m === m.toUpperCase() ? 'FOTOGRAFÍA' : 'Fotografía')],
  [/BATERÃA/gi, (m: string) => (m === m.toUpperCase() ? 'BATERÍA' : 'Batería')],
  [/TRÃPODE/gi, (m: string) => (m === m.toUpperCase() ? 'TRÍPODE' : 'Trípode')],
  [/TELÃFONO/gi, (m: string) => (m === m.toUpperCase() ? 'TELÉFONO' : 'Teléfono')],
  [/DIRECCIÃN/gi, (m: string) => (m === m.toUpperCase() ? 'DIRECCIÓN' : 'Dirección')],
  [/ENVÃO/gi, (m: string) => (m === m.toUpperCase() ? 'ENVÍO' : 'Envío')],
  [/SÃNCHEZ/gi, (m: string) => (m === m.toUpperCase() ? 'SÁNCHEZ' : 'Sánchez')],
  [/LÃPEZ/gi, (m: string) => (m === m.toUpperCase() ? 'LÓPEZ' : 'López')],
  [/GÃMEZ/gi, (m: string) => (m === m.toUpperCase() ? 'GÓMEZ' : 'Gómez')],
  [/MARTÃN/gi, (m: string) => (m === m.toUpperCase() ? 'MARTÍN' : 'Martín')],
  [/PÃREZ/gi, (m: string) => (m === m.toUpperCase() ? 'PÉREZ' : 'Pérez')],
  [/FERNÃNDEZ/gi, (m: string) => (m === m.toUpperCase() ? 'FERNÁNDEZ' : 'Fernández')],
  [/GONZÃLEZ/gi, (m: string) => (m === m.toUpperCase() ? 'GONZÁLEZ' : 'González')],
  [/RODRÃGUEZ/gi, (m: string) => (m === m.toUpperCase() ? 'RODRÍGUEZ' : 'Rodríguez')],
  [/HERNÃNDEZ/gi, (m: string) => (m === m.toUpperCase() ? 'HERNÁNDEZ' : 'Hernández')],
  [/GARCÃA/gi, (m: string) => (m === m.toUpperCase() ? 'GARCÍA' : 'García')],
  [/DÃAZ/gi, (m: string) => (m === m.toUpperCase() ? 'DÍAZ' : 'Díaz')],
  [/ÃLVAREZ/gi, (m: string) => (m === m.toUpperCase() ? 'ÁLVAREZ' : 'Álvarez')],
  [/MARÃA/gi, (m: string) => (m === m.toUpperCase() ? 'MARÍA' : 'María')],
  [/JOSÃ(?=\b|\s)/gi, (m: string) => (m === m.toUpperCase() ? 'JOSÉ' : 'José')],
  [/PEÃA/gi, (m: string) => (m === m.toUpperCase() ? 'PEÑA' : 'Peña')],
  [/MUÃOZ/gi, (m: string) => (m === m.toUpperCase() ? 'MUÑOZ' : 'Muñoz')],
  [/NÃÑEZ/gi, (m: string) => (m === m.toUpperCase() ? 'NÚÑEZ' : 'Núñez')],
  [/RAMÃREZ/gi, (m: string) => (m === m.toUpperCase() ? 'RAMÍREZ' : 'Ramírez')],
  [/JIMÃNEZ/gi, (m: string) => (m === m.toUpperCase() ? 'JIMÉNEZ' : 'Jiménez')],
  [/MÃLAGA/gi, (m: string) => (m === m.toUpperCase() ? 'MÁLAGA' : 'Málaga')],
  [/CÃDIZ/gi, (m: string) => (m === m.toUpperCase() ? 'CÁDIZ' : 'Cádiz')],
  [/CÃRDOBA/gi, (m: string) => (m === m.toUpperCase() ? 'CÓRDOBA' : 'Córdoba')],
  [/ALMERÃA/gi, (m: string) => (m === m.toUpperCase() ? 'ALMERÍA' : 'Almería')],
  [/JAÃN/gi, (m: string) => (m === m.toUpperCase() ? 'JAÉN' : 'Jaén')],
  [/LEÃN/gi, (m: string) => (m === m.toUpperCase() ? 'LEÓN' : 'León')],
  [/ÁVILA|ÃVILA/gi, (m: string) => (m === m.toUpperCase() ? 'ÁVILA' : 'Ávila')],
  [/CÃCERES/gi, (m: string) => (m === m.toUpperCase() ? 'CÁCERES' : 'Cáceres')],
  // Respaldo genérico para 'Ã' suelta seguida de consonante o final
  [/Ã[\u0080-\u009f]/g, 'Á'],
  [/Â(?=[ºª°])/g, ''],
];

/**
 * Repara problemas de codificación rota (mojibake) en textos importados de SQL/Excel.
 */
export function repararMojibake(texto: string): string {
  if (!texto) return '';
  let resultado = String(texto);

  // Primero aplicamos reglas específicas de mojibake
  for (const [patron, reemplazo] of REEMPLAZOS_MOJIBAKE) {
    if (typeof reemplazo === 'function') {
      resultado = resultado.replace(patron, reemplazo);
    } else {
      resultado = resultado.replace(patron, reemplazo);
    }
  }

  // Intentar decodificación UTF-8 si aún quedan secuencias Ã + carácter extendido
  if (/Ã[\x80-\xBF]/.test(resultado)) {
    try {
      const bytes = new Uint8Array(
        Array.from(resultado).map((c) => c.charCodeAt(0) & 0xff)
      );
      const decodificado = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (decodificado && !decodificado.includes('\uFFFD')) {
        resultado = decodificado;
      }
    } catch {
      // Si no es UTF-8 puro válido, mantenemos los reemplazos ya aplicados
    }
  }

  return resultado.replace(/\s+/g, ' ').trim();
}

/**
 * Ignora columnas vacías o con el valor "0" sin significado en campos de texto.
 */
export function limpiarValorTexto(valor: unknown): string {
  if (valor === null || valor === undefined) return '';
  const str = String(valor).trim();
  if (str === '' || str === '0' || str.toLowerCase() === 'null' || str === '-') {
    return '';
  }
  return repararMojibake(str);
}

const PARTICULAS_NOMBRE = new Set([
  'de',
  'del',
  'la',
  'las',
  'el',
  'los',
  'y',
  'e',
  'i',
  'en',
  'da',
  'do',
  'dos',
  'das',
  'du',
  'des',
  'le',
  'van',
  'von',
]);

/**
 * Convierte nombres propios a formato Título ("GREGORIO" -> "Gregorio")
 * respetando partículas (de, del, la, los...).
 */
export function formatearNombrePropio(texto: string): string {
  const limpio = limpiarValorTexto(texto);
  if (!limpio) return '';

  const palabras = limpio.toLowerCase().split(/\s+/);
  return palabras
    .map((palabra, idx) => {
      if (idx > 0 && PARTICULAS_NOMBRE.has(palabra)) {
        return palabra;
      }
      // Soporte para nombres compuestos con guion o apóstrofo (ej. García-López, L'Hospitalet)
      if (palabra.includes('-')) {
        return palabra
          .split('-')
          .map((parte) => capitalizarPalabra(parte))
          .join('-');
      }
      if (palabra.includes("'")) {
        const [antes, despues] = palabra.split("'");
        return `${capitalizarPalabra(antes)}'${capitalizarPalabra(despues || '')}`;
      }
      return capitalizarPalabra(palabra);
    })
    .join(' ');
}

function capitalizarPalabra(p: string): string {
  if (!p) return '';
  return p.charAt(0).toUpperCase() + p.slice(1);
}

/**
 * Normaliza códigos postales: en España rellena con ceros a la izquierda hasta 5 dígitos
 * (ej. "3502" -> "03502").
 */
export function normalizarCodigoPostal(cp: unknown, pais: string = 'ES'): string {
  const limpio = limpiarValorTexto(cp).toUpperCase().replace(/\s+/g, '');
  if (!limpio) return '';

  const paisNorm = (pais || 'ES').trim().toUpperCase();

  if (paisNorm === 'ES' || paisNorm === 'FR' || paisNorm === 'DE' || paisNorm === 'IT') {
    if (/^\d+$/.test(limpio) && limpio.length < 5) {
      return limpio.padStart(5, '0');
    }
  }

  return limpio;
}

/**
 * Normaliza teléfonos a formato internacional legible (ej. "+34 615 57 92 60").
 * Si no incluye prefijo y el país es ES, asume +34.
 */
export function normalizarTelefono(telefono: unknown, pais: string = 'ES'): string {
  const limpio = limpiarValorTexto(telefono);
  if (!limpio) return '';

  const paisNorm = (pais || 'ES').trim().toUpperCase();
  // Eliminar espacios, guiones, paréntesis y puntos
  let compacto = limpio.replace(/[\s\-().]/g, '');

  // Convertir prefijo internacional 00 a +
  if (compacto.startsWith('00')) {
    compacto = '+' + compacto.slice(2);
  }

  // Si empieza por 34 seguido de 9 dígitos sin '+'
  if (!compacto.startsWith('+') && /^34[6789]\d{8}$/.test(compacto)) {
    compacto = '+' + compacto;
  }

  // Si no trae prefijo y es España (9 dígitos empezando por 6, 7, 8 o 9)
  if (!compacto.startsWith('+') && paisNorm === 'ES' && /^[6789]\d{8}$/.test(compacto)) {
    compacto = '+34' + compacto;
  }

  // Si no trae prefijo y es Francia (10 dígitos empezando por 0)
  if (!compacto.startsWith('+') && paisNorm === 'FR' && /^0[1-9]\d{8}$/.test(compacto)) {
    compacto = '+33' + compacto.slice(1);
  }

  // Si no trae prefijo y es Portugal (9 dígitos empezando por 9 o 2)
  if (!compacto.startsWith('+') && paisNorm === 'PT' && /^[29]\d{8}$/.test(compacto)) {
    compacto = '+351' + compacto;
  }

  // Formateo visual limpio para +34 (ej. "+34 615 57 92 60")
  if (/^\+34\d{9}$/.test(compacto)) {
    const n = compacto.slice(3);
    return `+34 ${n.slice(0, 3)} ${n.slice(3, 5)} ${n.slice(5, 7)} ${n.slice(7, 9)}`;
  }

  // Formateo visual para +33 (ej. "+33 6 12 34 56 78")
  if (/^\+33\d{9}$/.test(compacto)) {
    const n = compacto.slice(3);
    return `+33 ${n.slice(0, 1)} ${n.slice(1, 3)} ${n.slice(3, 5)} ${n.slice(5, 7)} ${n.slice(7, 9)}`;
  }

  // Formateo visual para +351 (ej. "+351 912 345 678")
  if (/^\+351\d{9}$/.test(compacto)) {
    const n = compacto.slice(4);
    return `+351 ${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6, 9)}`;
  }

  return compacto;
}

/**
 * Normaliza un destinatario completo aplicando todas las reglas de limpieza.
 */
export function normalizarDestinatario(dest: Destinatario): Destinatario {
  const paisNorm = limpiarValorTexto(dest.pais).toUpperCase() || 'ES';
  return {
    nombre: formatearNombrePropio(dest.nombre),
    apellidos: formatearNombrePropio(dest.apellidos),
    email: limpiarValorTexto(dest.email).toLowerCase(),
    telefono: normalizarTelefono(dest.telefono, paisNorm),
    direccion: repararMojibake(limpiarValorTexto(dest.direccion)),
    codigoPostal: normalizarCodigoPostal(dest.codigoPostal, paisNorm),
    ciudad: formatearNombrePropio(dest.ciudad),
    pais: paisNorm,
  };
}

/**
 * Genera una referencia única de 9 letras mayúsculas.
 */
export function generarReferenciaUnica(existentes: Set<string>): string {
  const letras = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (let intento = 0; intento < 50; intento++) {
    let ref = '';
    for (let i = 0; i < 9; i++) {
      ref += letras.charAt(Math.floor(Math.random() * letras.length));
    }
    if (!existentes.has(ref)) return ref;
  }
  return 'REF' + Date.now().toString(36).toUpperCase().slice(-6).padStart(6, 'X');
}
