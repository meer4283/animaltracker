/**
 * Monthly (or any range) expense report as an Excel workbook:
 *   Sheet "Expenses"     one row per expense, with totals
 *   Sheet "By category"  spend per category
 *   Sheet "By member"    who paid how much (settling up between partners)
 *   Sheet "Stock used"   items used in the period, per animal, with cost
 */
import ExcelJS from 'exceljs';
import type { ExpenseCategory } from '@prisma/client';
import { prisma } from '../lib/prisma';
import env from '../config/env';

const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  FEED: 'Feed',
  MEDICINE: 'Medicine',
  VET: 'Vet',
  FUEL: 'Fuel',
  LABOR: 'Labour',
  EQUIPMENT: 'Equipment',
  SUPPLIES: 'Supplies',
  UTILITIES: 'Utilities',
  TRANSPORT: 'Transport',
  MAINTENANCE: 'Repairs',
  ANIMAL_PURCHASE: 'Animal purchase',
  HOUSEHOLD: 'Household',
  OTHER: 'Other',
};

export type ExportRange = { from: Date; to: Date; label: string };

/** "2026-11" -> 1 Nov 2026 .. 1 Dec 2026 (UTC). */
export function monthRange(month: string): ExportRange {
  const [y, m] = month.split('-').map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1));
  const to = new Date(Date.UTC(y, m, 1));
  return { from, to, label: from.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) };
}

const HEADER_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF141414' } };
const TOTAL_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF6D2' } };

function styleSheet(ws: ExcelJS.Worksheet, moneyCols: string[], currency: string) {
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = HEADER_FILL;
  header.alignment = { vertical: 'middle' };
  header.height = 22;
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  for (const key of moneyCols) ws.getColumn(key).numFmt = `#,##0.00 "${currency}"`;
}

export async function buildExpenseWorkbook(ownerId: number, range: ExportRange) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { id: ownerId }, select: { name: true, farmName: true, currency: true } });
  const currency = owner.currency;
  const where = { ownerId, spentAt: { gte: range.from, lt: range.to } };
  const [expenses, usage] = await Promise.all([
    prisma.expense.findMany({
      where,
      orderBy: [{ spentAt: 'asc' }, { id: 'asc' }],
      include: {
        animal: { select: { name: true, tagNumber: true } },
        flock: { select: { name: true } },
        item: { select: { name: true } },
        paidBy: { select: { name: true } },
        creator: { select: { name: true } },
      },
    }),
    prisma.stockMovement.findMany({
      where: { ownerId, type: 'USAGE', occurredAt: { gte: range.from, lt: range.to } },
      orderBy: { occurredAt: 'asc' },
      include: { item: { select: { name: true, unit: true } }, animal: { select: { name: true } }, creator: { select: { name: true } } },
    }),
  ]);

  const wb = new ExcelJS.Workbook();
  wb.creator = env.APP_NAME;
  wb.created = new Date();
  const title = `${owner.farmName || `${owner.name}'s farm`} - expenses ${range.label}`;

  // ---- Expenses
  const ws = wb.addWorksheet('Expenses');
  ws.columns = [
    { header: 'Date', key: 'date', width: 12, style: { numFmt: 'dd mmm yyyy' } },
    { header: 'Category', key: 'category', width: 16 },
    { header: 'For', key: 'scope', width: 8 },
    { header: 'Description', key: 'description', width: 40 },
    { header: 'Amount', key: 'amount', width: 16 },
    { header: 'Paid by', key: 'paidBy', width: 18 },
    { header: 'Paid to', key: 'vendor', width: 22 },
    { header: 'Animal / flock', key: 'animal', width: 20 },
    { header: 'Stock item', key: 'item', width: 22 },
    { header: 'Receipt', key: 'receipt', width: 12 },
    { header: 'Recorded by', key: 'createdBy', width: 18 },
  ];
  for (const e of expenses) {
    const row = ws.addRow({
      date: e.spentAt,
      category: CATEGORY_LABEL[e.category],
      scope: e.scope === 'HOUSE' ? 'House' : 'Farm',
      description: e.description,
      amount: Number(e.amount),
      paidBy: e.paidBy?.name ?? '',
      vendor: e.vendor ?? '',
      animal: e.animal ? `${e.animal.name}${e.animal.tagNumber ? ` #${e.animal.tagNumber}` : ''}` : e.flock ? `Flock: ${e.flock.name}` : '',
      item: e.item?.name ?? '',
      receipt: e.receiptUrl ? 'Open' : '',
      createdBy: e.creator?.name ?? '',
    });
    if (e.receiptUrl) row.getCell('receipt').value = { text: 'Open', hyperlink: e.receiptUrl };
  }
  const total = expenses.reduce((s, e) => s + Number(e.amount), 0);
  const totalRow = ws.addRow({ description: `Total (${expenses.length} expenses)`, amount: total });
  totalRow.font = { bold: true };
  totalRow.fill = TOTAL_FILL;
  styleSheet(ws, ['amount'], currency);
  ws.headerFooter.oddHeader = title;

  // ---- By category
  const byCat = new Map<string, number>();
  for (const e of expenses) byCat.set(CATEGORY_LABEL[e.category], (byCat.get(CATEGORY_LABEL[e.category]) || 0) + Number(e.amount));
  const wc = wb.addWorksheet('By category');
  wc.columns = [
    { header: 'Category', key: 'category', width: 20 },
    { header: 'Amount', key: 'amount', width: 16 },
    { header: 'Share', key: 'share', width: 10, style: { numFmt: '0.0%' } },
  ];
  for (const [category, amount] of [...byCat.entries()].sort((a, b) => b[1] - a[1])) {
    wc.addRow({ category, amount, share: total ? amount / total : 0 });
  }
  const catTotal = wc.addRow({ category: 'Total', amount: total, share: total ? 1 : 0 });
  catTotal.font = { bold: true };
  catTotal.fill = TOTAL_FILL;
  styleSheet(wc, ['amount'], currency);

  // ---- By member (who paid)
  const byPayer = new Map<string, { amount: number; count: number }>();
  for (const e of expenses) {
    const name = e.paidBy?.name ?? 'Not set';
    const cur = byPayer.get(name) || { amount: 0, count: 0 };
    byPayer.set(name, { amount: cur.amount + Number(e.amount), count: cur.count + 1 });
  }
  const wp = wb.addWorksheet('By member');
  wp.columns = [
    { header: 'Paid by', key: 'name', width: 22 },
    { header: 'Expenses', key: 'count', width: 10 },
    { header: 'Amount', key: 'amount', width: 16 },
  ];
  for (const [name, v] of [...byPayer.entries()].sort((a, b) => b[1].amount - a[1].amount)) wp.addRow({ name, count: v.count, amount: v.amount });
  styleSheet(wp, ['amount'], currency);

  // ---- Stock used
  const wu = wb.addWorksheet('Stock used');
  wu.columns = [
    { header: 'Date', key: 'date', width: 12, style: { numFmt: 'dd mmm yyyy' } },
    { header: 'Item', key: 'item', width: 28 },
    { header: 'Quantity', key: 'quantity', width: 12 },
    { header: 'Unit', key: 'unit', width: 8 },
    { header: 'Animal', key: 'animal', width: 18 },
    { header: 'Cost', key: 'cost', width: 14 },
    { header: 'Note', key: 'note', width: 30 },
    { header: 'By', key: 'by', width: 18 },
  ];
  for (const u of usage) {
    wu.addRow({
      date: u.occurredAt,
      item: u.item.name,
      quantity: -Number(u.quantity),
      unit: u.item.unit,
      animal: u.animal?.name ?? '',
      cost: Number(u.totalCost),
      note: u.note ?? '',
      by: u.creator?.name ?? '',
    });
  }
  const usedTotal = wu.addRow({ item: 'Total cost of stock used', cost: usage.reduce((s, u) => s + Number(u.totalCost), 0) });
  usedTotal.font = { bold: true };
  usedTotal.fill = TOTAL_FILL;
  styleSheet(wu, ['cost'], currency);

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const slug = (owner.farmName || 'farm').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'farm';
  return {
    buffer,
    fileName: `${slug}-expenses-${range.from.toISOString().slice(0, 7)}.xlsx`,
    title,
    total,
    count: expenses.length,
    currency,
  };
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
