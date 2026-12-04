import { MAX_LOGO_BYTES_SUBIDA } from './ticketCalculos';

const ANCHO_MAX_LOGO_PX = 576;
const EXTENSIONES_SOPORTADAS = ['image/png', 'image/jpeg', 'image/jpg', 'image/svg+xml'];

export function estimarTamanoBytesDataUrl(dataUrl: string): number {
  if (!dataUrl || !dataUrl.startsWith('data:')) return 0;
  const coma = dataUrl.indexOf(',');
  if (coma === -1) return 0;
  const base64 = dataUrl.slice(coma + 1);
  return Math.ceil((base64.length * 3) / 4);
}

function leerArchivoComoDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('No se pudo leer el archivo de imagen.'));
      }
    };
    reader.onerror = () => reject(new Error('Error al leer el archivo de imagen.'));
    reader.readAsDataURL(file);
  });
}

function cargarImagenDesdeSrc(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo decodificar la imagen del logotipo.'));
    img.src = src;
  });
}

function renderizarABlancoYNegro(
  img: HTMLImageElement,
  anchoMaximoPx: number,
  umbral: number
): string {
  const natW = img.naturalWidth || img.width || ANCHO_MAX_LOGO_PX;
  const natH = img.naturalHeight || img.height || Math.round(ANCHO_MAX_LOGO_PX * 0.35);

  const anchoObjetivo = Math.max(1, Math.min(anchoMaximoPx, natW));
  const altoObjetivo = Math.max(1, Math.round((natH * anchoObjetivo) / natW));

  const canvas = document.createElement('canvas');
  canvas.width = anchoObjetivo;
  canvas.height = altoObjetivo;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el lienzo para procesar el logotipo.');
  }

  // Fondo blanco puro para transparencias
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, anchoObjetivo, altoObjetivo);
  ctx.drawImage(img, 0, 0, anchoObjetivo, altoObjetivo);

  const imageData = ctx.getImageData(0, 0, anchoObjetivo, altoObjetivo);
  const data = imageData.data;
  const limite = Math.max(0, Math.min(255, Math.round(umbral)));

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const luminancia = 0.299 * r + 0.587 * g + 0.114 * b;
    const valor = luminancia < limite ? 0 : 255;
    data[i] = valor;
    data[i + 1] = valor;
    data[i + 2] = valor;
    data[i + 3] = 255;
  }

  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

export async function procesarDataUrlImagenBlancoYNegro(
  src: string,
  umbral: number = 160
): Promise<string> {
  const img = await cargarImagenDesdeSrc(src);

  let ancho = ANCHO_MAX_LOGO_PX;
  let salida = renderizarABlancoYNegro(img, ancho, umbral);

  while (estimarTamanoBytesDataUrl(salida) > MAX_LOGO_BYTES_SUBIDA && ancho > 180) {
    ancho = Math.round(ancho * 0.82);
    salida = renderizarABlancoYNegro(img, ancho, umbral);
  }

  if (estimarTamanoBytesDataUrl(salida) > MAX_LOGO_BYTES_SUBIDA) {
    throw new Error(
      'El logotipo supera los 120 KB incluso tras optimizarlo. Usa una imagen más sencilla.'
    );
  }

  return salida;
}

export async function procesarLogoBlancoYNegro(
  file: File,
  umbral: number = 160
): Promise<{ srcOriginal: string; logoDataUrl: string; bytes: number }> {
  const tipo = file.type.toLowerCase();
  const nombre = file.name.toLowerCase();
  const esValido =
    EXTENSIONES_SOPORTADAS.includes(tipo) ||
    nombre.endsWith('.png') ||
    nombre.endsWith('.jpg') ||
    nombre.endsWith('.jpeg') ||
    nombre.endsWith('.svg');

  if (!esValido) {
    throw new Error('Formato no soportado. Usa PNG, JPG o SVG.');
  }

  if (file.size > 5 * 1024 * 1024) {
    throw new Error('El archivo original supera 5 MB.');
  }

  const srcOriginal = await leerArchivoComoDataUrl(file);
  const logoDataUrl = await procesarDataUrlImagenBlancoYNegro(srcOriginal, umbral);
  return {
    srcOriginal,
    logoDataUrl,
    bytes: estimarTamanoBytesDataUrl(logoDataUrl),
  };
}
