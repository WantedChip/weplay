import { formatPaiseToRupees } from '../shared/constants';
import type { VibeCardData } from '../shared/vibeCard';

export const VIBE_CARD_WIDTH = 1080;
export const VIBE_CARD_HEIGHT = 1920;

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

/**
 * Draws a crisp 1080x1920 (9:16 Instagram Story) "Tonight's Vibe" share card
 * directly onto an HTML5 Canvas using WePlay's warm dark editorial palette.
 */
export function renderVibeCardCanvas(canvas: HTMLCanvasElement, data: VibeCardData): void {
  canvas.width = VIBE_CARD_WIDTH;
  canvas.height = VIBE_CARD_HEIGHT;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const W = VIBE_CARD_WIDTH;
  const H = VIBE_CARD_HEIGHT;

  // Base dark studio canvas
  ctx.fillStyle = '#1E2022';
  ctx.fillRect(0, 0, W, H);

  // Subtle warm terracotta glow (top-right) & pacific cyan glow (bottom-left)
  const topGlow = ctx.createRadialGradient(W * 0.86, H * 0.12, 40, W * 0.86, H * 0.12, 560);
  topGlow.addColorStop(0, 'rgba(233, 79, 55, 0.28)');
  topGlow.addColorStop(1, 'rgba(233, 79, 55, 0)');
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, W, H);

  const bottomGlow = ctx.createRadialGradient(W * 0.15, H * 0.85, 40, W * 0.15, H * 0.85, 580);
  bottomGlow.addColorStop(0, 'rgba(6, 141, 157, 0.24)');
  bottomGlow.addColorStop(1, 'rgba(6, 141, 157, 0)');
  ctx.fillStyle = bottomGlow;
  ctx.fillRect(0, 0, W, H);

  // Outer editorial hairline frame
  drawRoundedRect(ctx, 48, 48, W - 96, H - 96, 44);
  ctx.strokeStyle = 'rgba(246, 247, 235, 0.14)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Top Header Row: Geometric Vinyl Emblem + Venue Meta
  const cx = 140;
  const cy = 148;
  ctx.beginPath();
  ctx.arc(cx, cy, 42, 0, Math.PI * 2);
  ctx.fillStyle = '#111214';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#E94F37';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 24, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(246, 247, 235, 0.28)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 11, 0, Math.PI * 2);
  ctx.fillStyle = '#E94F37';
  ctx.fill();

  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#F6F7EB';
  ctx.font = '800 40px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('WePlay', 206, 134);

  ctx.fillStyle = '#A9ACA6';
  ctx.font = '600 22px "DM Sans", system-ui, sans-serif';
  ctx.fillText(truncateText(ctx, `${data.venueName} · ${data.venueCity}`, 620), 206, 174);

  // Date label (right aligned)
  ctx.textAlign = 'right';
  ctx.fillStyle = '#87C38F';
  ctx.font = '700 22px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(data.dateLabel.toUpperCase(), W - 96, 148);
  ctx.textAlign = 'left';

  // Kicker + Oversized Editorial Headline
  ctx.fillStyle = '#E94F37';
  ctx.font = '700 24px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(
    data.tableCode ? `TONIGHT'S VIBE · TABLE ${data.tableCode}` : "TONIGHT'S VIBE RECAP",
    96,
    280
  );

  ctx.fillStyle = '#F6F7EB';
  ctx.font = '800 76px "Plus Jakarta Sans", system-ui, sans-serif';
  const headlineWords = data.headline.split(' ');
  const lines: string[] = [];
  let currentLine = '';
  for (const word of headlineWords) {
    const test = currentLine ? `${currentLine} ${word}` : word;
    if (ctx.measureText(test).width > W - 192 && currentLine) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = test;
    }
  }
  if (currentLine) lines.push(currentLine);

  lines.slice(0, 2).forEach((line, idx) => {
    ctx.fillText(line, 96, 366 + idx * 88);
  });

  // 3-Column Metrics Bar (Dominant Vibe, Peak Stock Ticker, Session Tracks)
  const metricsY = 534;
  const metricW = (W - 192 - 40) / 3;
  const metrics = [
    { label: 'TOP VIBE', value: data.dominantVibe, accent: '#87C38F' },
    { label: 'PEAK TICKER', value: formatPaiseToRupees(data.peakTickerPaise), accent: '#28B8C9' },
    {
      label: data.tableCode ? 'TABLE BILL' : 'LIVE TRACKS',
      value: data.tableCode
        ? formatPaiseToRupees(data.totalSpentPaise)
        : String(Math.max(data.totalTracksPlayed, data.topTracks.length)),
      accent: '#E94F37',
    },
  ];

  metrics.forEach((m, i) => {
    const mx = 96 + i * (metricW + 20);
    drawRoundedRect(ctx, mx, metricsY, metricW, 134, 24);
    ctx.fillStyle = '#282B2E';
    ctx.fill();
    ctx.strokeStyle = 'rgba(246, 247, 235, 0.1)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#A9ACA6';
    ctx.font = '700 20px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(m.label, mx + 26, metricsY + 42);

    ctx.fillStyle = m.accent;
    ctx.font = '800 34px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(truncateText(ctx, m.value, metricW - 52), mx + 26, metricsY + 92);
  });

  // Top 5 Tracks Section Header
  ctx.fillStyle = '#A9ACA6';
  ctx.font = '700 22px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText('TOP 5 TRACKS OF THE NIGHT', 96, 738);

  // Ranked Track List Cards
  const listStartY = 782;
  const rowH = 166;
  const rowGap = 24;

  data.topTracks.slice(0, 5).forEach((track, idx) => {
    const ry = listStartY + idx * (rowH + rowGap);
    drawRoundedRect(ctx, 96, ry, W - 192, rowH, 28);
    ctx.fillStyle = idx === 0 ? '#2D2726' : '#26292C';
    ctx.fill();
    ctx.strokeStyle = idx === 0 ? 'rgba(233, 79, 55, 0.55)' : 'rgba(246, 247, 235, 0.1)';
    ctx.lineWidth = idx === 0 ? 3 : 2;
    ctx.stroke();

    // Rank Number
    ctx.fillStyle = idx === 0 ? '#E94F37' : '#8E928C';
    ctx.font = '800 42px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(String(idx + 1).padStart(2, '0'), 132, ry + rowH / 2);

    // Geometric Track Vinyl Tile
    const tileX = 212;
    const tileY = ry + 35;
    drawRoundedRect(ctx, tileX, tileY, 96, 96, 22);
    ctx.fillStyle = track.accentHue || '#068D9D';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(tileX + 48, tileY + 48, 18, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(246, 247, 235, 0.92)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(tileX + 48, tileY + 48, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#1E2022';
    ctx.fill();

    // Title & Artist
    const textX = 338;
    const textMaxW = 470;
    ctx.fillStyle = '#F6F7EB';
    ctx.font = '800 34px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(truncateText(ctx, track.title, textMaxW), textX, ry + 62);

    ctx.fillStyle = '#B5B8AF';
    ctx.font = '500 25px "DM Sans", system-ui, sans-serif';
    ctx.fillText(
      truncateText(ctx, `${track.artist} · ${track.vibeTag}`, textMaxW),
      textX,
      ry + 108
    );

    // Right-Side Badge (Priority Bid or Table Tag)
    ctx.textAlign = 'right';
    if (track.tier === 'PRIORITY' && track.bidPaise > 0) {
      ctx.fillStyle = '#28B8C9';
      ctx.font = '800 30px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillText(formatPaiseToRupees(track.bidPaise), W - 134, ry + 66);
      ctx.fillStyle = '#A9ACA6';
      ctx.font = '600 20px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillText(`TABLE ${track.tableCode}`, W - 134, ry + 106);
    } else {
      ctx.fillStyle = '#87C38F';
      ctx.font = '700 24px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillText(
        track.tableCode === 'HOUSE' ? 'HOUSE MIX' : `TABLE ${track.tableCode}`,
        W - 134,
        ry + rowH / 2
      );
    }
    ctx.textAlign = 'left';
  });

  // Bottom Signature Footer
  const footerY = H - 140;
  ctx.strokeStyle = 'rgba(246, 247, 235, 0.14)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(96, footerY - 36);
  ctx.lineTo(W - 96, footerY - 36);
  ctx.stroke();

  ctx.fillStyle = '#F6F7EB';
  ctx.font = '700 26px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('WePlay — The Social Jukebox', 96, footerY + 12);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#28B8C9';
  ctx.font = '700 22px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(`weplay.live/${data.venueSlug}`, W - 96, footerY + 12);
  ctx.textAlign = 'left';
}
