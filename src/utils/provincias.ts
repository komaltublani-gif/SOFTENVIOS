/**
 * Diccionario de provincias españolas (2 primeros dígitos del código postal)
 * y catálogo de países ISO frecuentes en envíos de la tienda.
 */

export const PROVINCIAS_ES: Record<string, string> = {
  '01': 'Álava',
  '02': 'Albacete',
  '03': 'Alicante',
  '04': 'Almería',
  '05': 'Ávila',
  '06': 'Badajoz',
  '07': 'Illes Balears',
  '08': 'Barcelona',
  '09': 'Burgos',
  '10': 'Cáceres',
  '11': 'Cádiz',
  '12': 'Castellón',
  '13': 'Ciudad Real',
  '14': 'Córdoba',
  '15': 'A Coruña',
  '16': 'Cuenca',
  '17': 'Girona',
  '18': 'Granada',
  '19': 'Guadalajara',
  '20': 'Gipuzkoa',
  '21': 'Huelva',
  '22': 'Huesca',
  '23': 'Jaén',
  '24': 'León',
  '25': 'Lleida',
  '26': 'La Rioja',
  '27': 'Lugo',
  '28': 'Madrid',
  '29': 'Málaga',
  '30': 'Murcia',
  '31': 'Navarra',
  '32': 'Ourense',
  '33': 'Asturias',
  '34': 'Palencia',
  '35': 'Las Palmas',
  '36': 'Pontevedra',
  '37': 'Salamanca',
  '38': 'Santa Cruz de Tenerife',
  '39': 'Cantabria',
  '40': 'Segovia',
  '41': 'Sevilla',
  '42': 'Soria',
  '43': 'Tarragona',
  '44': 'Teruel',
  '45': 'Toledo',
  '46': 'Valencia',
  '47': 'Valladolid',
  '48': 'Bizkaia',
  '49': 'Zamora',
  '50': 'Zaragoza',
  '51': 'Ceuta',
  '52': 'Melilla',
};

export const PAISES_CATALOGO: Record<string, { nombre: string; prefijo: string }> = {
  ES: { nombre: 'España', prefijo: '+34' },
  FR: { nombre: 'Francia', prefijo: '+33' },
  PT: { nombre: 'Portugal', prefijo: '+351' },
  AD: { nombre: 'Andorra', prefijo: '+376' },
  DE: { nombre: 'Alemania', prefijo: '+49' },
  IT: { nombre: 'Italia', prefijo: '+39' },
  BE: { nombre: 'Bélgica', prefijo: '+32' },
  NL: { nombre: 'Países Bajos', prefijo: '+31' },
  GB: { nombre: 'Reino Unido', prefijo: '+44' },
  CH: { nombre: 'Suiza', prefijo: '+41' },
};

export const TRANSPORTISTAS_HABITUALES = [
  'SEUR',
  'Correos Express',
  'MRW',
  'Nacex',
  'DHL Express',
  'GLS',
  'UPS',
  'Chronopost',
];

/**
 * Obtiene el nombre de la provincia a partir del código postal y el país.
 */
export function obtenerProvinciaDesdeCP(codigoPostal: string, pais: string): string {
  const paisNorm = (pais || 'ES').trim().toUpperCase();
  const cp = (codigoPostal || '').trim();

  if (paisNorm === 'ES') {
    if (cp.length >= 2) {
      const prefijo = cp.slice(0, 2);
      if (PROVINCIAS_ES[prefijo]) {
        return PROVINCIAS_ES[prefijo];
      }
    }
    return 'Sin provincia';
  }

  const infoPais = PAISES_CATALOGO[paisNorm];
  return infoPais ? `Internacional (${infoPais.nombre})` : `Internacional (${paisNorm})`;
}

/**
 * Devuelve el nombre legible del país a partir de su código ISO.
 */
export function obtenerNombrePais(codigoIso: string): string {
  const iso = (codigoIso || '').trim().toUpperCase();
  return PAISES_CATALOGO[iso]?.nombre || iso || 'Desconocido';
}
