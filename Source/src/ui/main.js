/**
 * main.js — Điểm vào của giao diện, nối các module thành một luồng (người E).
 *
 * Luồng: dữ liệu (nhập tay hoặc file .xlsx) → buildGraph → tô màu → buildSchedule → kiểm tra → hiển thị.
 * Mọi lời gọi module đặt trong try/catch; lỗi được hiện ngay trên trang.
 * Ứng dụng KHÔNG nạp sẵn dữ liệu nào: bảng nhập để trống khi mở.
 */
import 'bootstrap/dist/css/bootstrap.min.css';
import '../../css/style.css';
import $ from 'jquery';

import { validateRegistrations, summarizeRegistrations, normalizeHeader, courseNames } from '../core/dataLoader.js';
import { buildGraph, graphStats } from '../core/graphBuilder.js';
import { welshPowell } from '../core/welshPowell.js';
import { dsatur } from '../core/dsatur.js';
import { isValidColoring, countColors, checkScheduleByStudent, checkRooms } from '../core/validator.js';
import { lookupStudent } from '../core/lookup.js';
import { buildSchedule, slotSummary } from '../core/scheduler.js';
import { defaultConfig, validateConfig, configToJson, configFromJson, configHints } from '../core/constraints.js';
import { exportSchedule } from '../core/exporter.js';
import { loadRegistrations } from './fileLoader.js';
import { drawGraph, colorFor } from './visualizer.js';
import {
  showAlert, renderSummary, renderLegend, renderSchedule, renderWarnings,
  renderSlotBalance, renderLookup, downloadBlob,
} from './statsPanel.js';

const ALGOS = {
  welshPowell: { name: 'Welsh-Powell', run: welshPowell },
  dsatur: { name: 'DSATUR', run: dsatur },
};
const CONFIG_KEY = 'lichThiToMau.config';

/** Trạng thái của trang. */
const state = {
  registrations: null,
  graph: null,
  /** @type {{algoId: string, colors: Map<string, number>, steps: object[]} | null} */
  run: null,
  schedule: null,
  step: { index: 0 },
};

/* ---------------- Tab ---------------- */
$('[data-tabs]').each(function setupTabs() {
  const $nav = $(this);
  const $panes = $nav.closest('.card').find('.tab-pane-x');
  $nav.on('click', '[data-tab]', function onTab() {
    const tab = $(this).data('tab');
    $nav.find('.nav-link').removeClass('active');
    $(this).addClass('active');
    $panes.each(function toggle() {
      // Chỉ bật/tắt các pane thuộc cùng nhóm tab với thanh tab này.
      if ($nav.find(`[data-tab="${$(this).data('pane')}"]`).length) $(this).toggleClass('d-none', $(this).data('pane') !== tab);
    });
    if (tab === 'graph') redrawGraph();
    else stopPlay();
  });
});

/* ---------------- 1. Nhập trực tiếp ---------------- */
const $manualBody = $('#manualTable tbody');

function addRow(studentId = '', courseId = '', courseName = '') {
  const $tr = $('<tr>').append(
    $('<td>').addClass('text-muted small row-idx'),
    $('<td>').append($('<input>').addClass('form-control form-control-sm in-student').val(studentId)),
    $('<td>').append($('<input>').addClass('form-control form-control-sm in-course').val(courseId)),
    $('<td>').append($('<input>').addClass('form-control form-control-sm in-name').val(courseName)),
    $('<td>').append($('<button type="button">').addClass('btn btn-sm btn-link text-danger del-row').attr('title', 'Xóa dòng').text('✕')),
  );
  $manualBody.append($tr);
  renumber();
  return $tr;
}
function renumber() {
  $manualBody.find('tr').each((i, tr) => $(tr).find('.row-idx').text(i + 1));
}
function manualRows() {
  return $manualBody.find('tr').map((_, tr) => ({
    studentId: $(tr).find('.in-student').val(),
    courseId: $(tr).find('.in-course').val(),
    courseName: $(tr).find('.in-name').val(),
  })).get();
}

for (let i = 0; i < 5; i++) addRow(); // 5 dòng trống, không có dữ liệu mẫu
$('#addRow').on('click', () => addRow().find('.in-student').trigger('focus'));
$('#addRows').on('click', () => { for (let i = 0; i < 10; i++) addRow(); });
$('#clearRows').on('click', () => {
  $manualBody.empty();
  for (let i = 0; i < 5; i++) addRow();
});
$manualBody.on('click', '.del-row', function onDelete() {
  $(this).closest('tr').remove();
  if ($manualBody.find('tr').length === 0) addRow();
  renumber();
});

// Dán nhiều dòng từ Excel (cách nhau bởi tab) hoặc từ văn bản (dấu phẩy, chấm phẩy).
$manualBody.on('paste', 'input', function onPaste(event) {
  const text = event.originalEvent.clipboardData?.getData('text') ?? '';
  if (!/[\n\t]/.test(text)) return; // dán một ô bình thường
  event.preventDefault();
  let lines = text.split(/\r\n|\n|\r/).filter((l) => l.trim() !== '');
  const split = (l) => l.split(/\t|;|,/).map((s) => s.trim());
  // Bỏ dòng tiêu đề nếu có.
  if (lines.length && ['studentid', 'mssv', 'masv', 'masinhvien'].includes(normalizeHeader(split(lines[0])[0]))) lines = lines.slice(1);
  let $tr = $(this).closest('tr');
  for (const line of lines) {
    const [s = '', c = '', n = ''] = split(line);
    if (!$tr.length) $tr = addRow();
    $tr.find('.in-student').val(s);
    $tr.find('.in-course').val(c);
    $tr.find('.in-name').val(n);
    $tr = $tr.next('tr');
  }
  renumber();
});

$('#useManual').on('click', () => {
  try {
    setData(validateRegistrations(manualRows()), 'Nhập trực tiếp');
  } catch (err) {
    failData(err);
  }
});

/* ---------------- 1. Tải file ---------------- */
$('#fileInput').on('change', async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  showAlert($('#dataMessage'), 'info', `Đang đọc ${file.name}...`);
  try {
    setData(await loadRegistrations(file), `File ${file.name}`);
  } catch (err) {
    failData(err);
  }
});

function setData(registrations, source) {
  state.registrations = registrations;
  state.graph = buildGraph(registrations);
  const summary = summarizeRegistrations(registrations);
  showAlert($('#dataMessage'), 'success', `Đã nhận ${summary.rows} dòng đăng ký hợp lệ. Bấm “Xếp lịch thi” để chạy.`);
  renderSummary($('#dataSummary'), summary, graphStats(state.graph), source);
  $('#run').prop('disabled', false);
  $('#results').addClass('d-none');
}
function failData(err) {
  state.registrations = null;
  state.graph = null;
  $('#run').prop('disabled', true);
  $('#dataSummary').empty();
  $('#results').addClass('d-none');
  showAlert($('#dataMessage'), 'danger', err.message || String(err));
}

/* ---------------- 2. Cấu hình ---------------- */
function nextMonday() {
  const d = new Date();
  d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function fillConfigForm(cfg) {
  $('#cfgStart').val(cfg.startDate);
  $('#cfgSlots').val(cfg.slotsPerDay);
  $('#cfgTimes').val(cfg.slotTimes.join(', '));
  $('#cfgMax').val(cfg.maxExamsPerDay ?? '');
  $('#cfgRooms').val(cfg.rooms.map((r) => `${r.id}, ${r.capacity}`).join('\n'));
  $('#cfgHolidays').val(cfg.holidays.join(', '));
  $('#cfgSunday').prop('checked', cfg.skipSundays);
}
/** Đọc form thành đối tượng cấu hình (chưa kiểm tra). */
function readConfigForm() {
  const rooms = String($('#cfgRooms').val())
    .split(/\r\n|\n|\r/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const parts = l.split(/[\s,;:]+/).filter(Boolean);
      return { id: parts[0], capacity: parts.length > 1 ? Number(parts[1]) : NaN };
    });
  return {
    startDate: String($('#cfgStart').val()),
    slotsPerDay: Number($('#cfgSlots').val()),
    slotTimes: String($('#cfgTimes').val()).split(/[,;\s]+/).filter(Boolean),
    rooms,
    holidays: String($('#cfgHolidays').val()).split(/[,;\s]+/).filter(Boolean),
    skipSundays: $('#cfgSunday').prop('checked'),
    maxExamsPerDay: $('#cfgMax').val() === '' ? null : Number($('#cfgMax').val()),
  };
}
/** Hiện nhắc nhở cấu hình (không chặn xếp lịch) mỗi khi người dùng sửa form. */
function updateConfigHints() {
  const hints = configHints(readConfigForm());
  if (hints.length === 0) $('#configHints').empty();
  else showAlert($('#configHints'), 'warning', hints.map((h) => `⚠ ${h}`).join('\n'));
}
$('#cfgSlots, #cfgTimes, #cfgMax').on('input change', updateConfigHints);

function saveConfigLocal(cfg) {
  try { localStorage.setItem(CONFIG_KEY, configToJson(cfg)); } catch { /* trình duyệt chặn: bỏ qua */ }
}
(function initConfig() {
  let cfg = { ...defaultConfig(), startDate: nextMonday() };
  try {
    const saved = localStorage.getItem(CONFIG_KEY);
    if (saved) cfg = configFromJson(saved);
  } catch { /* cấu hình cũ hỏng hoặc không đọc được: dùng mặc định */ }
  fillConfigForm(cfg);
  updateConfigHints();
})();

$('#saveConfig').on('click', () => {
  try {
    const cfg = validateConfig(readConfigForm());
    saveConfigLocal(cfg);
    downloadBlob(new Blob([configToJson(cfg)], { type: 'application/json' }), 'cauhinh-lichthi.json');
    showAlert($('#configMessage'), 'success', 'Đã lưu cấu hình.');
  } catch (err) {
    showAlert($('#configMessage'), 'danger', err.message);
  }
});
$('#loadConfig').on('change', async (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    const cfg = configFromJson(await file.text());
    fillConfigForm(cfg);
    updateConfigHints();
    saveConfigLocal(cfg);
    showAlert($('#configMessage'), 'success', `Đã mở cấu hình từ ${file.name}.`);
  } catch (err) {
    showAlert($('#configMessage'), 'danger', err.message);
  }
});

/* ---------------- 3. Chạy ---------------- */
$('#run').on('click', () => {
  $('#runMessage').empty();
  $('#configMessage').empty();
  if (!state.graph) return;

  let cfg;
  try {
    cfg = validateConfig(readConfigForm());
    saveConfigLocal(cfg);
  } catch (err) {
    showAlert($('#configMessage'), 'danger', err.message);
    return;
  }

  try {
    const algoId = String($('#algo').val());
    // Chạy thuật toán đã chọn với mảng steps để xem từng bước, rồi kiểm tra phép tô.
    const steps = [];
    const colors = ALGOS[algoId].run(state.graph, steps);
    if (!isValidColoring(state.graph, colors).valid) throw new Error(`${ALGOS[algoId].name} cho kết quả không hợp lệ (lỗi chương trình).`);
    const chosen = { algoId, colors, steps };
    state.run = chosen;

    const result = buildSchedule(chosen.colors, state.registrations, cfg);
    // Gắn tên môn (nếu người dùng có nhập) để hiện trên bảng lịch, tra cứu và file xuất.
    const names = courseNames(state.registrations);
    for (const e of result.schedule) e.name = names.get(e.course) ?? '';
    state.schedule = result.schedule;

    const byStudent = checkScheduleByStudent(result.schedule, state.registrations);
    const roomCheck = checkRooms(result.schedule, cfg.rooms);

    renderAll(result, chosen, byStudent, roomCheck);
    $('#results').removeClass('d-none');
    showAlert($('#runMessage'), 'success', runMessage(chosen, result));
  } catch (err) {
    $('#results').addClass('d-none');
    showAlert($('#runMessage'), 'danger', err.message || String(err));
  }
});

/** Thông báo sau khi xếp lịch: thuật toán, số màu, số ca và số ngày. */
function runMessage(chosen, result) {
  const slots = `${result.periods} ca thi trong ${result.days} ngày`;
  const extra = result.schedule.some((e) => e.extra) ? ' (có thêm ca phụ vì thiếu phòng)' : '';
  return `Xong: ${ALGOS[chosen.algoId].name} dùng ${countColors(chosen.colors)} màu → ${slots}${extra}.`;
}

function renderAll(result, chosen, byStudent, roomCheck) {
  // Kết quả kiểm tra lịch.
  const lines = [];
  if (byStudent.valid) lines.push('✔ Không sinh viên nào bị trùng ca (đã kiểm tra theo từng sinh viên).');
  else lines.push(`✘ Có ${byStudent.conflicts.length} trường hợp trùng ca, ${byStudent.missing.length} môn thiếu trong lịch.`);
  lines.push(roomCheck.valid ? '✔ Không phòng nào bị dùng trùng hoặc vượt sức chứa.' : `✘ ${roomCheck.problems.join(' ')}`);
  lines.push(`Lịch được xếp từ kết quả của ${ALGOS[chosen.algoId].name}.`);
  showAlert($('#checkResult'), byStudent.valid && roomCheck.valid ? 'success' : 'danger', lines.join('\n'));

  renderWarnings($('#warnings'), result.warnings);
  renderSchedule($('#scheduleBody'), result.schedule);
  renderSlotBalance($('#slotBalance'), slotSummary(result.schedule), result);

  // Chế độ từng bước: mặc định hiện kết quả cuối của thuật toán đã dùng cho lịch.
  $('#stepAlgo').text(ALGOS[chosen.algoId].name);
  state.step.index = chosen.steps.length;
  $('#lookupResult').empty();
  stopPlay();
  redrawGraph();
}

/* ---------------- Đồ thị và từng bước ---------------- */
const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const anim = { raf: 0, playTimer: 0 };

/**
 * Vẽ đồ thị ở bước hiện tại. animate = true: chạy hiệu ứng cho đỉnh vừa tô
 * (cạnh tới đỉnh kề mọc dần, đỉnh nảy màu); ngược lại vẽ ngay trạng thái cuối.
 * @param {boolean} [animate]
 */
function redrawGraph(animate = false) {
  const run = state.run;
  cancelAnimationFrame(anim.raf);
  if (!run || $('#graphCanvas').is(':hidden')) return;
  const k = state.step.index;
  const total = run.steps.length;
  const partial = new Map(run.steps.slice(0, k).map((s) => [s.course, s.color]));
  const last = k > 0 ? run.steps[k - 1] : null;
  const canvas = $('#graphCanvas')[0];
  const highlight = last && k < total ? last.course : null; // xem kết quả cuối: không nhấn mạnh đỉnh nào
  const draw = (t, hl) => drawGraph(state.graph, partial, canvas, { highlight: hl, t, focus: Boolean(hl) });

  const duration = reduceMotion ? 0 : Math.min(700, Number($('#stepSpeed').val()) * 0.7);
  if (animate && last && duration > 0) {
    const start = performance.now();
    const frame = (now) => {
      const t = (now - start) / duration;
      if (t < 1) {
        draw(t, last.course);
        anim.raf = requestAnimationFrame(frame);
      } else {
        draw(1, highlight);
      }
    };
    anim.raf = requestAnimationFrame(frame);
  } else {
    draw(1, highlight);
  }

  renderLegend($('#legend'), partial);
  let info = `Bước ${k}/${total}`;
  if (last) {
    info += `: tô ${last.course} màu ${last.color + 1}`; // hiển thị màu từ 1
    if (last.saturation !== undefined) info += ` (độ bão hòa ${last.saturation})`;
  } else if (k === 0) {
    info += ': chưa tô đỉnh nào';
  }
  $('#stepInfo').text(info);
  renderStepDetail(last, partial, k === total);
}

/**
 * Dòng giải thích dưới thanh nút: các môn kề đã tô và màu của chúng (màu bị cấm),
 * rồi màu được chọn cho môn vừa tô.
 */
function renderStepDetail(last, partial, done) {
  const $d = $('#stepDetail').empty();
  if (!last) {
    $d.text('Bấm “Bước tiếp” hoặc “Tự chạy” để xem thuật toán tô từng môn.');
    return;
  }
  if (done) {
    $d.text(`Hoàn tất: ${new Set(partial.values()).size} màu = ${new Set(partial.values()).size} ca thi.`);
    return;
  }
  const chip = (text, color, cls = '') => {
    const $c = $('<span class="chip">').addClass(cls);
    if (color !== null) $c.append($('<span class="legend-swatch">').css('background', colorFor(color)));
    return $c.append($('<span>').text(text));
  };
  const nbs = [...state.graph.get(last.course)].filter((v) => v !== last.course);
  const colored = nbs.filter((v) => partial.has(v));
  $d.append($('<span class="me-1">').text(`Môn kề của ${last.course} (${nbs.length} môn, ${colored.length} đã tô):`));
  if (colored.length === 0) $d.append($('<span class="me-2 text-muted">').text('chưa môn kề nào được tô.'));
  for (const v of colored) $d.append(chip(`${v}: màu ${partial.get(v) + 1}`, partial.get(v), 'forbid'));
  $d.append($('<span class="mx-1">').text('→'));
  $d.append(chip(`${last.course} nhận màu ${last.color + 1}`, last.color, 'pick'));
}

function stopPlay() {
  clearInterval(anim.playTimer);
  anim.playTimer = 0;
  $('#stepPlay').text('▶ Tự chạy');
}
function stepForward() {
  const run = state.run;
  if (!run) return false;
  if (state.step.index >= run.steps.length) return false;
  state.step.index += 1;
  redrawGraph(true);
  return true;
}
$('#stepReset').on('click', () => { stopPlay(); state.step.index = 0; redrawGraph(); });
$('#stepPrev').on('click', () => { stopPlay(); state.step.index = Math.max(0, state.step.index - 1); redrawGraph(); });
$('#stepNext').on('click', () => { stopPlay(); stepForward(); });
$('#stepEnd').on('click', () => {
  stopPlay();
  const run = state.run;
  if (run) state.step.index = run.steps.length;
  redrawGraph();
});
$('#stepPlay').on('click', () => {
  const run = state.run;
  if (!run) return;
  if (anim.playTimer) { stopPlay(); return; }
  if (state.step.index >= run.steps.length) { state.step.index = 0; redrawGraph(); } // đã xong thì chạy lại từ đầu
  $('#stepPlay').text('⏸ Dừng');
  const tick = () => { if (!stepForward()) stopPlay(); };
  tick();
  anim.playTimer = setInterval(tick, Number($('#stepSpeed').val()));
});
$('#stepSpeed').on('change', () => {
  if (!anim.playTimer) return;
  clearInterval(anim.playTimer); // đổi tốc độ khi đang chạy
  anim.playTimer = setInterval(() => { if (!stepForward()) stopPlay(); }, Number($('#stepSpeed').val()));
});
let resizeTimer = null;
$(window).on('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => redrawGraph(), 150);
});

/* ---------------- Xuất file, tra cứu ---------------- */
$('#exportXlsx').on('click', async () => {
  try {
    downloadBlob(await exportSchedule(state.schedule, 'xlsx'), 'LichThi.xlsx');
  } catch (err) {
    showAlert($('#warnings'), 'danger', err.message);
  }
});
$('#lookupForm').on('submit', (event) => {
  event.preventDefault();
  const id = String($('#lookupInput').val());
  try {
    renderLookup($('#lookupResult'), id, lookupStudent(state.schedule, state.registrations, id));
  } catch (err) {
    showAlert($('#lookupResult'), 'warning', err.message);
  }
});

/* ---------------- Lỗi ngoài dự kiến ---------------- */
window.addEventListener('error', (e) => showAlert($('#globalError'), 'danger', `Lỗi chương trình: ${e.message}`));
window.addEventListener('unhandledrejection', (e) => showAlert($('#globalError'), 'danger', `Lỗi chương trình: ${e.reason?.message ?? e.reason}`));
