/**
 * exporter.js — Xuất lịch thi và bảng so sánh ra file Excel .xlsx (người D).
 * Hàm trả về Blob; giao diện (E) gắn vào nút tải xuống.
 * Chỉ xuất .xlsx: định dạng này luôn lưu Unicode nên tiếng Việt không bị lỗi chữ.
 *
 * File trong core/: không dùng document, window. Blob có sẵn trong trình duyệt và Node.js 18+.
 */
import * as XLSX from 'xlsx';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const HEADER = ['Mã môn', 'Tên môn', 'Ngày thi', 'Ca', 'Giờ bắt đầu', 'Phòng', 'Số sinh viên'];

/**
 * Chuyển lịch thành bảng hai chiều (dòng đầu là tiêu đề). Nhiều phòng ghép bằng dấu phẩy.
 * @param {{course: string, name?: string, date: string, slot: number, time?: string, rooms: string[], students?: number}[]} schedule
 * @returns {(string|number)[][]}
 */
export function scheduleToRows(schedule) {
  return [
    HEADER,
    ...schedule.map((e) => [e.course, e.name ?? '', e.date, e.slot, e.time ?? '', e.rooms.join(', '), e.students ?? '']),
  ];
}

/**
 * Tạo file .xlsx một sheet từ bảng hai chiều.
 * @param {(string|number|boolean)[][]} rows  dòng đầu là tiêu đề
 * @param {string} sheetName
 * @param {number[]} [colWidths]  độ rộng cột (số ký tự)
 * @returns {Blob}
 */
export function rowsToXlsxBlob(rows, sheetName, colWidths = []) {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  if (colWidths.length) sheet['!cols'] = colWidths.map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, sheetName);
  const data = XLSX.write(wb, { type: 'array', bookType: 'xlsx', compression: true });
  return new Blob([data], { type: XLSX_MIME });
}

/**
 * Xuất lịch thi ra file Excel.
 * @param {Parameters<typeof scheduleToRows>[0]} schedule
 * @param {'xlsx'} [format]  chỉ hỗ trợ 'xlsx' (giữ tham số theo hợp đồng module)
 * @returns {Promise<Blob>}
 */
export async function exportSchedule(schedule, format = 'xlsx') {
  if (format !== 'xlsx') {
    throw new Error(`Định dạng xuất "${format}" không được hỗ trợ (chỉ xuất file Excel .xlsx).`);
  }
  return rowsToXlsxBlob(scheduleToRows(schedule), 'LichThi', [12, 28, 12, 5, 12, 24, 13]);
}
