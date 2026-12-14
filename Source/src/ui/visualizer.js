/**
 * visualizer.js — Vẽ đồ thị tô màu bằng Canvas 2D (người E).
 *
 * Các đỉnh xếp đều trên một vòng tròn: đỉnh thứ i trong n đỉnh nằm ở góc 2πi/n.
 * Cạnh vẽ trước (lineTo), đỉnh vẽ sau (arc, fill) theo màu = ca thi.
 * Chế độ từng bước có hiệu ứng (cạnh mọc dần, đỉnh nảy màu, làm mờ đỉnh không liên quan).
 * Canvas được nhân với devicePixelRatio để nét trên màn hình độ phân giải cao.
 */
import { getVertices } from '../core/graphBuilder.js';

/** Bảng 12 màu dịu (độ bão hòa thấp) nhưng vẫn dễ phân biệt; từ màu thứ 13 sinh thêm bằng HSL với góc vàng. */
const PALETTE = [
  '#5b7a99', '#c48a5a', '#b5615f', '#6f9e99', '#6f9467', '#c9b25e',
  '#957a9a', '#d39aa1', '#8c7563', '#8fb3ae', '#b37c95', '#9bb5cc',
];
const UNCOLORED = '#eceef1';

/**
 * Màu hiển thị cho số màu c.
 * @param {number} c
 * @returns {string}
 */
export function colorFor(c) {
  if (c < PALETTE.length) return PALETTE[c];
  const hue = (c * 137.508) % 360; // góc vàng: các màu sinh thêm cách xa nhau
  return `hsl(${hue.toFixed(0)}, 32%, 58%)`;
}

/**
 * Chuẩn bị canvas theo kích thước hiển thị và devicePixelRatio.
 * @param {HTMLCanvasElement} canvas
 * @returns {{ctx: CanvasRenderingContext2D, width: number, height: number}}
 */
function setupCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 600;
  const height = canvas.clientHeight || 480;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // vẽ theo đơn vị CSS pixel
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

/** Hàm làm mượt chuyển động: chậm dần ở cuối. */
const easeOut = (x) => 1 - (1 - x) ** 3;
/** Hơi vượt quá rồi bật lại, tạo cảm giác đỉnh "nảy" khi được tô. */
const easeOutBack = (x) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;
const clamp01 = (x) => Math.max(0, Math.min(1, x));

/**
 * Vẽ đồ thị tô màu lên canvas.
 *
 * Chế độ từng bước có hiệu ứng: với đỉnh vừa tô (highlight), cạnh tới các đỉnh kề
 * "mọc" dần ra, rồi đỉnh được tô bằng vòng tròn lớn dần kèm một vòng sóng lan ra.
 * Khi focus = true, các đỉnh không liên quan bị làm mờ để dễ nhìn đỉnh đang xét và các đỉnh kề.
 *
 * @param {Map<string, Set<string>>} graph
 * @param {Map<string, number>} colors  có thể chỉ chứa một phần đỉnh (chế độ từng bước)
 * @param {HTMLCanvasElement} canvas
 * @param {{highlight?: string | null, t?: number, focus?: boolean}} [options]
 *   highlight: đỉnh vừa tô; t: tiến độ hiệu ứng từ 0 đến 1 (mặc định 1 = vẽ xong);
 *   focus: làm mờ các đỉnh không kề với đỉnh highlight
 */
export function drawGraph(graph, colors, canvas, options = {}) {
  const { ctx, width, height } = setupCanvas(canvas);
  const vertices = getVertices(graph);
  const n = vertices.length;
  if (n === 0) {
    ctx.fillStyle = '#6b7280';
    ctx.font = '14px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Chưa có dữ liệu để vẽ.', width / 2, height / 2);
    return;
  }

  const t = options.t === undefined ? 1 : clamp01(options.t);
  const showLabels = n <= 60;
  const margin = showLabels ? 48 : 16;
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.max(20, Math.min(width, height) / 2 - margin);
  const nodeR = n === 1 ? 22 : Math.max(3, Math.min(22, (Math.PI * radius) / n * 0.7));

  /** @type {Map<string, {x: number, y: number, angle: number}>} */
  const pos = new Map();
  vertices.forEach((v, i) => {
    const angle = (2 * Math.PI * i) / n - Math.PI / 2; // bắt đầu từ đỉnh trên cùng
    pos.set(v, { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle), angle });
  });

  const hl = options.highlight && pos.has(options.highlight) ? options.highlight : null;
  const neighbors = hl ? graph.get(hl) : new Set();
  const focus = Boolean(hl && options.focus);
  const isActive = (v) => !focus || v === hl || neighbors.has(v);

  // Cạnh nền: đồ thị dày thì vẽ mờ hơn để còn nhìn thấy đỉnh; khi focus thì mờ thêm.
  let edgeCount = 0;
  for (const ns of graph.values()) edgeCount += ns.size;
  edgeCount /= 2;
  let alpha = edgeCount > 3000 ? 0.04 : edgeCount > 500 ? 0.12 : 0.45;
  if (focus) alpha *= 0.35;
  ctx.lineWidth = 1;
  ctx.strokeStyle = `rgba(75, 85, 99, ${alpha})`;
  ctx.beginPath();
  for (const u of vertices) {
    const a = pos.get(u);
    for (const v of graph.get(u)) {
      if (u < v) {
        const b = pos.get(v);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
    }
  }
  ctx.stroke();

  // Cạnh của đỉnh đang xét: mọc dần từ đỉnh đó ra các đỉnh kề (nửa đầu hiệu ứng).
  if (hl) {
    const grow = easeOut(clamp01(t / 0.45));
    const a = pos.get(hl);
    ctx.save();
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.85)';
    ctx.shadowColor = 'rgba(220, 38, 38, 0.45)';
    ctx.shadowBlur = 6;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const v of neighbors) {
      const b = pos.get(v);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(a.x + (b.x - a.x) * grow, a.y + (b.y - a.y) * grow);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Đỉnh.
  for (const v of vertices) {
    if (v === hl) continue; // đỉnh đang xét vẽ sau cùng, nằm trên các đỉnh khác
    const { x, y } = pos.get(v);
    ctx.globalAlpha = isActive(v) ? 1 : 0.28;
    ctx.beginPath();
    ctx.arc(x, y, nodeR, 0, 2 * Math.PI);
    ctx.fillStyle = colors.has(v) ? colorFor(colors.get(v)) : UNCOLORED;
    ctx.fill();
    const isNb = hl && neighbors.has(v);
    ctx.lineWidth = isNb ? 2.5 : 1;
    ctx.strokeStyle = isNb ? 'rgba(220, 38, 38, 0.9)' : 'rgba(17, 24, 39, 0.55)';
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Đỉnh đang xét: quầng sáng, vòng tròn màu lớn dần và vòng sóng lan ra (nửa sau hiệu ứng).
  if (hl) {
    const { x, y } = pos.get(hl);
    const fillCss = colors.has(hl) ? colorFor(colors.get(hl)) : UNCOLORED;
    const p = clamp01((t - 0.4) / 0.6);

    ctx.beginPath(); // quầng sáng cố định quanh đỉnh
    ctx.arc(x, y, nodeR + Math.max(4, nodeR * 0.45), 0, 2 * Math.PI);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.35)';
    ctx.fill();

    ctx.beginPath(); // nền chưa tô
    ctx.arc(x, y, nodeR, 0, 2 * Math.PI);
    ctx.fillStyle = UNCOLORED;
    ctx.fill();

    if (p > 0) {
      ctx.beginPath(); // màu mới lớn dần từ tâm
      ctx.arc(x, y, Math.max(0, nodeR * easeOutBack(p)), 0, 2 * Math.PI);
      ctx.fillStyle = fillCss;
      ctx.fill();
      if (p < 1) {
        ctx.save(); // vòng sóng
        ctx.globalAlpha = 1 - p;
        ctx.strokeStyle = fillCss;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(x, y, nodeR * (1 + 1.4 * p), 0, 2 * Math.PI);
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.beginPath();
    ctx.arc(x, y, nodeR, 0, 2 * Math.PI);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#111827';
    ctx.stroke();
  }

  // Nhãn: ghi mã môn ra phía ngoài vòng tròn; đỉnh đang xét và đỉnh kề in đậm.
  if (showLabels) {
    const size = n > 30 ? 11 : 13;
    ctx.textBaseline = 'middle';
    for (const v of vertices) {
      const { angle } = pos.get(v);
      const r = radius + nodeR + 6;
      const cos = Math.cos(angle);
      const strong = hl && (v === hl || neighbors.has(v));
      ctx.font = `${strong ? 'bold ' : ''}${size}px system-ui, sans-serif`;
      ctx.fillStyle = v === hl ? '#b91c1c' : isActive(v) ? '#111827' : 'rgba(17, 24, 39, 0.3)';
      ctx.textAlign = Math.abs(cos) < 0.2 ? 'center' : cos > 0 ? 'left' : 'right';
      ctx.fillText(v, cx + r * cos, cy + r * Math.sin(angle));
    }
  }
}

/**
 * Các mục chú thích màu: mỗi màu đang dùng kèm số môn mang màu đó.
 * @param {Map<string, number>} colors
 * @returns {{color: number, css: string, count: number}[]}
 */
export function legendItems(colors) {
  const counts = new Map();
  for (const c of colors.values()) counts.set(c, (counts.get(c) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => a[0] - b[0]).map(([color, count]) => ({ color, css: colorFor(color), count }));
}
