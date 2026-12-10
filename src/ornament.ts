// Личный орнамент в правом нижнем углу открытки. Цвет подбирается под фон этого угла.
import gold from "../assets/ornament-gold.png";
import navy from "../assets/ornament-navy.png";
import red from "../assets/ornament-red.png";
import white from "../assets/ornament-white.png";

const ORNAMENTS = { red, navy, white, gold };
export type OrnamentColor = keyof typeof ORNAMENTS;

const WIDTH_RATIO = 0.2; // ширина орнамента от ширины открытки
const MARGIN_RATIO = 0.03;
const ASPECT = 225 / 393; // пропорции PNG орнамента с подписью

const stream = (data: BufferSource) => new Blob([data]).stream();

/** Какие цвета орнамента хорошо читаются на фоне этого цвета. */
export function suitableColors([r, g, b]: [number, number, number]): OrnamentColor[] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  let hue = 0;
  if (max !== min) {
    const d = max - min;
    if (max === r) hue = ((g - b) / d + 6) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue *= 60;
  }
  const saturated = max > 0 && (max - min) / max > 0.3;

  if (lightness < 0.55) {
    // тёмный фон; на жёлтом золото сливается
    return saturated && hue >= 35 && hue < 70 ? ["white"] : ["white", "gold"];
  }
  if (saturated && (hue < 45 || hue >= 330)) return ["navy"]; // красный/оранжевый/розовый фон
  if (saturated && hue >= 190 && hue < 270) return ["red"]; // синий фон
  return ["red", "navy"];
}

/** Средний цвет маленького PNG (8 бит на канал, без чересстрочности). */
export async function averageColor(png: Uint8Array): Promise<[number, number, number] | null> {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let width = 0;
  let height = 0;
  let colorType = -1;
  let palette: Uint8Array | null = null;
  const idat: Uint8Array[] = [];

  for (let pos = 8; pos + 8 <= png.length; ) {
    const length = view.getUint32(pos);
    const type = String.fromCharCode(...png.subarray(pos + 4, pos + 8));
    const data = png.subarray(pos + 8, pos + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(pos + 8);
      height = view.getUint32(pos + 12);
      colorType = data[9];
      if (data[8] !== 8 || data[12] !== 0) return null;
    } else if (type === "PLTE") palette = data;
    else if (type === "IDAT") idat.push(data);
    pos += length + 12;
  }

  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[colorType];
  if (!channels || !width || !height) return null;

  const inflated = new Blob(idat).stream().pipeThrough(new DecompressionStream("deflate"));
  const raw = new Uint8Array(await new Response(inflated).arrayBuffer());

  const rowSize = width * channels;
  const pixels = new Uint8Array(rowSize * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (rowSize + 1)];
    for (let x = 0; x < rowSize; x++) {
      const i = y * rowSize + x;
      const a = x >= channels ? pixels[i - channels] : 0;
      const b = y > 0 ? pixels[i - rowSize] : 0;
      const c = x >= channels && y > 0 ? pixels[i - rowSize - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = a;
      else if (filter === 2) predictor = b;
      else if (filter === 3) predictor = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      pixels[i] = raw[y * (rowSize + 1) + 1 + x] + predictor;
    }
  }

  const sum = [0, 0, 0];
  for (let i = 0; i < width * height; i++) {
    const at = i * channels;
    for (let ch = 0; ch < 3; ch++) {
      if (colorType === 3) sum[ch] += palette![pixels[at] * 3 + ch];
      else sum[ch] += pixels[at + (channels >= 3 ? ch : 0)];
    }
  }
  return sum.map((v) => Math.round(v / (width * height))) as [number, number, number];
}

/** Если Cloudflare Images недоступен (например, кончился лимит), возвращает картинку без орнамента. */
export async function addOrnament(env: { IMAGES: ImagesBinding }, jpeg: Uint8Array): Promise<Uint8Array> {
  try {
    const info = (await env.IMAGES.info(stream(jpeg))) as { width: number; height: number };
    const width = Math.round(info.width * WIDTH_RATIO);
    const height = Math.round(width * ASPECT);
    const margin = Math.round(info.width * MARGIN_RATIO);

    let color: OrnamentColor = "red";
    const sample = await env.IMAGES.input(stream(jpeg))
      .transform({
        trim: { left: info.width - width - margin, top: info.height - height - margin, width, height },
      })
      .transform({ width: 8, height: 8, fit: "squeeze" })
      .output({ format: "image/png" });
    const background = await averageColor(new Uint8Array(await sample.response().arrayBuffer()));
    if (background) {
      const options = suitableColors(background);
      color = options[Math.floor(Math.random() * options.length)];
    }

    const result = await env.IMAGES.input(stream(jpeg))
      .draw(env.IMAGES.input(stream(ORNAMENTS[color])).transform({ width }), {
        bottom: margin,
        right: margin,
        opacity: 0.92,
      })
      .output({ format: "image/jpeg", quality: 90 });
    return new Uint8Array(await result.response().arrayBuffer());
  } catch (err) {
    console.error("ornament failed", err);
    return jpeg;
  }
}
