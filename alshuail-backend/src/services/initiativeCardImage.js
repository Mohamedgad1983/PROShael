// Initiative card image (1200x628 PNG) used as the IMAGE header of the
// WhatsApp initiative template, and served publicly at /i/card/<id>.<sig>.png.
// The URL is signed with a key derived from the JWT secret so the endpoint
// only renders cards for links the backend itself produced. The card shows the
// collected amount only: contributions are open with no ceiling, so there is
// deliberately no target amount and no progress bar.
import { createHmac, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config/env.js';
import { PUBLIC_SHARE_ORIGIN } from '../routes/publicInitiativeShare.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** Checked-in OFL font with Arabic glyphs (same file as the marriage PDF). */
export const INITIATIVE_CARD_FONT_PATH = path.resolve(__dirname, '../../assets/fonts/NotoNaskhArabic-Regular.ttf');
const FONT_FAMILY = 'AlShuail Card Naskh';

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 628;
const SIGNATURE_HEX_LENGTH = 24;
const KEY_CONTEXT = 'initiative-card-v1';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILE_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([0-9a-f]{24})\.png$/;

export const isInitiativeUuid = (value) => typeof value === 'string' && UUID_RE.test(value);

function signingKey(secret) {
  const jwtSecret = typeof secret === 'string' ? secret : config.jwt.secret;
  if (typeof jwtSecret !== 'string' || !jwtSecret) { return null; }
  return createHmac('sha256', jwtSecret).update(KEY_CONTEXT).digest();
}

/** First 24 hex chars of HMAC-SHA256(initiativeUuid); null without a secret or valid id. */
export function signInitiativeCard(initiativeId, secret) {
  if (!isInitiativeUuid(initiativeId)) { return null; }
  const key = signingKey(secret);
  if (!key) { return null; }
  return createHmac('sha256', key).update(initiativeId.toLowerCase()).digest('hex').slice(0, SIGNATURE_HEX_LENGTH);
}

/** Public https URL of the card, or null when it cannot be signed. */
export function buildInitiativeCardUrl(initiativeId, secret) {
  const signature = signInitiativeCard(initiativeId, secret);
  if (!signature) { return null; }
  return `${PUBLIC_SHARE_ORIGIN}/i/card/${initiativeId.toLowerCase()}.${signature}.png`;
}

/** Returns the initiative id for a correctly signed '<uuid>.<sig>.png', otherwise null. */
export function verifyInitiativeCardFile(file, secret) {
  const match = typeof file === 'string' ? FILE_RE.exec(file) : null;
  if (!match) { return null; }
  const expected = signInitiativeCard(match[1], secret);
  if (!expected) { return null; }
  const given = Buffer.from(match[2], 'utf8');
  const wanted = Buffer.from(expected, 'utf8');
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) { return null; }
  return match[1];
}

export const formatCardAmount = (value) => {
  const amount = Number(value);
  return Number.isFinite(amount)
    ? new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(amount)
    : '—';
};

let canvasModulePromise = null;
// canvas is loaded lazily so a missing native build never breaks server start.
function loadCanvas() {
  if (!canvasModulePromise) {
    canvasModulePromise = import('canvas').then((mod) => {
      const canvas = mod.default && mod.default.createCanvas ? mod.default : mod;
      canvas.registerFont(INITIATIVE_CARD_FONT_PATH, { family: FONT_FAMILY });
      return canvas;
    }).catch((error) => {
      canvasModulePromise = null;
      throw error;
    });
  }
  return canvasModulePromise;
}

const font = (size) => `${size}px "${FONT_FAMILY}"`;

// Word wrap for RTL text, at most maxLines lines; the last line gets an
// ellipsis when the text does not fit.
export function wrapText(ctx, text, maxWidth, maxLines) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = [];
  let current = '';
  let index = 0;
  for (; index < words.length; index++) {
    const candidate = current ? `${current} ${words[index]}` : words[index];
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
      continue;
    }
    lines.push(current);
    current = words[index];
    if (lines.length === maxLines) { break; }
  }
  const truncated = lines.length === maxLines && index < words.length;
  if (!truncated && current) { lines.push(current); }
  const fitWithEllipsis = (line) => {
    let chars = Array.from(line);
    while (chars.length > 1 && ctx.measureText(`${chars.join('').trim()}…`).width > maxWidth) { chars = chars.slice(0, -1); }
    return `${chars.join('').trim()}…`;
  };
  const finalLines = lines.slice(0, maxLines);
  const last = finalLines.length - 1;
  if (last >= 0 && (truncated || ctx.measureText(finalLines[last]).width > maxWidth)) {
    finalLines[last] = fitWithEllipsis(finalLines[last]);
  }
  return finalLines;
}

function roundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}

/** Renders the card PNG for { name, collectedAmount }. */
export async function renderInitiativeCard({ name, collectedAmount }) {
  const { createCanvas } = await loadCanvas();
  const canvas = createCanvas(CARD_WIDTH, CARD_HEIGHT);
  const ctx = canvas.getContext('2d');
  const right = CARD_WIDTH - 64;
  ctx.direction = 'rtl';
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  // Top band: blue (right, where RTL reading starts) to purple.
  const bandHeight = 300;
  const gradient = ctx.createLinearGradient(CARD_WIDTH, 0, 0, bandHeight);
  gradient.addColorStop(0, '#3b5bdb');
  gradient.addColorStop(1, '#7048e8');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, CARD_WIDTH, bandHeight);

  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
  ctx.font = font(30);
  ctx.fillText('مبادرة متاحة للمساهمة', right, 78);

  ctx.fillStyle = '#ffffff';
  ctx.font = font(58);
  const titleLines = wrapText(ctx, name || 'مبادرة صندوق الشعيل', CARD_WIDTH - 128, 2);
  const titleTop = titleLines.length === 1 ? 190 : 160;
  titleLines.forEach((line, lineIndex) => { ctx.fillText(line, right, titleTop + lineIndex * 82); });

  // Collected amount box (right side).
  const boxWidth = 520;
  const boxX = right - boxWidth;
  const boxY = 340;
  const boxHeight = 170;
  roundedRect(ctx, boxX, boxY, boxWidth, boxHeight, 28);
  ctx.fillStyle = '#f5f7ff';
  ctx.fill();
  ctx.fillStyle = '#75809a';
  ctx.font = font(30);
  ctx.fillText('تم جمع', right - 36, boxY + 54);
  ctx.fillStyle = '#243253';
  ctx.font = font(60);
  ctx.fillText(`${formatCardAmount(collectedAmount)} ر.س`, right - 36, boxY + 136, boxWidth - 72);

  // Open contribution note (left side), no target or progress bar.
  const noteWidth = 460;
  const noteX = 64;
  const noteY = 380;
  const noteHeight = 92;
  roundedRect(ctx, noteX, noteY, noteWidth, noteHeight, 46);
  ctx.fillStyle = '#ecfdf5';
  ctx.fill();
  ctx.fillStyle = '#047857';
  ctx.font = font(32);
  ctx.textAlign = 'center';
  ctx.fillText('المساهمة مفتوحة بدون سقف', noteX + noteWidth / 2, noteY + 60, noteWidth - 40);

  ctx.fillStyle = '#8490a8';
  ctx.font = font(26);
  ctx.fillText('صندوق عائلة شعيل العنزي', CARD_WIDTH / 2, CARD_HEIGHT - 40);

  return canvas.toBuffer('image/png');
}
