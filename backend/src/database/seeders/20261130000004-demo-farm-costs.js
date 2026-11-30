'use strict';

/**
 * Demo farm stock + expenses for the last 6 months, built through the real
 * stock service so quantities and average costs are consistent.
 * Skips itself if the demo farm already has stock items.
 */
require('dotenv').config();

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up() {
    const { prisma } = require('../../lib/prisma');
    const inv = require('../../services/inventory');
    const demo = await prisma.user.findUnique({ where: { email: 'demo@animaltracker.app' } });
    if (!demo) return;
    if (await prisma.inventoryItem.count({ where: { ownerId: demo.id } })) return;
    const animals = await prisma.animal.findMany({ where: { ownerId: demo.id } });
    const A = Object.fromEntries(animals.map((a) => [a.name, a]));
    const DAY = 86400000;
    const ago = (d, h = 9) => {
      const t = new Date(Date.now() - d * DAY);
      t.setUTCHours(h, 0, 0, 0);
      return t;
    };
    const ctx = { userId: demo.id, currency: demo.currency };

    async function item(data, purchases = []) {
      const it = await prisma.inventoryItem.create({ data: { ...data, ownerId: demo.id, createdBy: demo.id } });
      for (const p of purchases) {
        await prisma.$transaction((tx) => inv.addStock(tx, it.id, { ...p, userId: ctx.userId, currency: ctx.currency, supplier: data.supplier }));
      }
      return it;
    }
    const use = (it, lines, occurredAt, note) =>
      prisma.$transaction((tx) => inv.useStock(tx, it.id, { lines, occurredAt, note, userId: ctx.userId, allowNegative: true }));

    // ---- feed: weekly herd use, restocked monthly
    const feed = await item(
      { name: 'Cattle feed concentrate', category: 'FEED', unit: 'kg', packLabel: 'bag', packSize: 40, lowStockThreshold: 60, supplier: 'Al-Rehman Feeds' },
      [150, 120, 90, 60, 30].map((d) => ({ quantity: 160, totalCost: 88, occurredAt: ago(d) })),
    );
    for (let d = 147; d >= 3; d -= 7) await use(feed, [{ quantity: 30 }], ago(d, 7), 'Weekly herd ration');

    const straw = await item(
      { name: 'Wheat straw (bhusa)', category: 'FEED', unit: 'kg', packLabel: 'bale', packSize: 20, lowStockThreshold: 40, supplier: 'Village market' },
      [140, 80, 25].map((d) => ({ quantity: 400, totalCost: 36, occurredAt: ago(d) })),
    );
    for (let d = 138; d >= 2; d -= 7) await use(straw, [{ quantity: 55 }], ago(d, 7), 'Weekly roughage');

    const mineral = await item(
      { name: 'Mineral mixture', category: 'SUPPLEMENT', unit: 'kg', packLabel: 'bag', packSize: 5, lowStockThreshold: 1, supplier: 'Vet store' },
      [{ quantity: 10, totalCost: 14, occurredAt: ago(120) }],
    );
    for (let d = 118; d >= 6; d -= 14) {
      await use(mineral, [{ animalId: A.Bella?.id, quantity: 0.4 }, { animalId: A.Raja?.id, quantity: 0.4 }, { animalId: A.Mini?.id, quantity: 0.1 }].filter((l) => l.animalId), ago(d), 'Fortnightly minerals');
    }

    // ---- dewormers: the 1000 ml bottle shared across animals
    const albendazole = await item(
      { name: 'Albendazole 10% oral drench', category: 'DEWORMER', unit: 'ml', packLabel: 'bottle', packSize: 1000, lowStockThreshold: 150, supplier: 'Vet store', expiryDate: new Date(Date.now() + 400 * DAY) },
      [{ quantity: 1000, totalCost: 18, occurredAt: ago(100) }],
    );
    await use(albendazole, [{ animalId: A.Bella?.id, quantity: 57 }, { animalId: A.Raja?.id, quantity: 62 }, { animalId: A.Mini?.id, quantity: 5 }].filter((l) => l.animalId), ago(95), 'Herd deworming');
    await use(albendazole, [{ animalId: A.Bella?.id, quantity: 57 }, { animalId: A.Raja?.id, quantity: 63 }, { animalId: A.Mini?.id, quantity: 5 }].filter((l) => l.animalId), ago(5), 'Herd deworming');

    await item(
      { name: 'Ivermectin 1% injection', category: 'DEWORMER', unit: 'ml', packLabel: 'vial', packSize: 50, lowStockThreshold: 10, supplier: 'Vet store' },
      [{ quantity: 50, totalCost: 9, occurredAt: ago(70) }],
    );

    // ---- vaccine close to expiry (shows the expiring warning)
    const fmd = await item(
      { name: 'FMD vaccine', category: 'VACCINE', unit: 'dose', packLabel: 'vial', packSize: 25, lowStockThreshold: 5, supplier: 'Livestock dept.', expiryDate: new Date(Date.now() + 10 * DAY) },
      [{ quantity: 25, totalCost: 30, occurredAt: ago(40) }],
    );
    await use(fmd, [{ animalId: A.Bella?.id, quantity: 1 }, { animalId: A.Raja?.id, quantity: 1 }, { animalId: A.Mini?.id, quantity: 1 }].filter((l) => l.animalId), ago(38), 'FMD round');

    // ---- Ceftiofur linked to Bella's active course; past given doses come out of stock
    const ceftiofur = await item(
      { name: 'Ceftiofur 50 mg/ml', category: 'MEDICINE', unit: 'ml', packLabel: 'vial', packSize: 100, lowStockThreshold: 20, supplier: 'Vet store' },
      [{ quantity: 100, totalCost: 32, occurredAt: ago(6) }],
    );
    const course = A.Bella && (await prisma.medication.findFirst({ where: { animalId: A.Bella.id, status: 'ACTIVE' } }));
    if (course) {
      await prisma.medication.update({ where: { id: course.id }, data: { inventoryItemId: ceftiofur.id, doseAmount: 11.3 } });
      const given = await prisma.medicationDose.findMany({ where: { medicationId: course.id, status: 'TAKEN' } });
      for (const d of given) {
        await prisma.$transaction((tx) =>
          inv.useStock(tx, ceftiofur.id, { lines: [{ animalId: course.animalId, quantity: 11.3 }], occurredAt: d.givenAt || d.scheduledAt, note: `${course.name} dose`, userId: ctx.userId, allowNegative: true, refType: 'medication_dose', refId: d.id }),
        );
      }
    }

    // ---- diesel for the tractor / generator (not tied to animals)
    const diesel = await item(
      { name: 'Diesel', category: 'FUEL', unit: 'L', lowStockThreshold: 20, supplier: 'PSO pump' },
      [150, 105, 60, 20].map((d) => ({ quantity: 60, totalCost: 66, occurredAt: ago(d) })),
    );
    for (let d = 148; d >= 4; d -= 10) await use(diesel, [{ quantity: 14 }], ago(d, 16), 'Tractor + generator');

    // ---- other expenses
    const exp = [];
    for (let m = 0; m < 6; m += 1) {
      exp.push({ category: 'LABOR', amount: 150, description: 'Farm helper wages', spentAt: ago(m * 30 + 2) });
      exp.push({ category: 'UTILITIES', amount: 28 + m * 2, description: 'Electricity (tube well + shed fans)', spentAt: ago(m * 30 + 8) });
    }
    exp.push({ category: 'VET', amount: 25, description: 'Vet visit: mastitis check', vendor: 'Dr. Imran (vet)', spentAt: ago(6), animalId: A.Bella?.id });
    exp.push({ category: 'VET', amount: 15, description: 'Pregnancy check (rectal)', vendor: 'Dr. Imran (vet)', spentAt: ago(55), animalId: A.Bella?.id });
    exp.push({ category: 'MAINTENANCE', amount: 40, description: 'Shed roof repair', spentAt: ago(75) });
    exp.push({ category: 'TRANSPORT', amount: 20, description: 'Feed delivery', spentAt: ago(30) });
    exp.push({ category: 'EQUIPMENT', amount: 35, description: 'Milking bucket + teat dip cup', spentAt: ago(110) });
    exp.push({ category: 'VET', amount: 10, description: 'Hoof trimming', vendor: 'Farrier', spentAt: ago(20), animalId: A.Raja?.id });
    await prisma.expense.createMany({ data: exp.map((e) => ({ ...e, ownerId: demo.id, currency: demo.currency, createdBy: demo.id, animalId: e.animalId ?? null })) });
    await prisma.$disconnect();
  },

  async down() {
    const { prisma } = require('../../lib/prisma');
    const demo = await prisma.user.findUnique({ where: { email: 'demo@animaltracker.app' } });
    if (!demo) return;
    await prisma.medication.updateMany({ where: { animal: { ownerId: demo.id } }, data: { inventoryItemId: null, doseAmount: null } });
    await prisma.expense.deleteMany({ where: { ownerId: demo.id } });
    await prisma.inventoryItem.deleteMany({ where: { ownerId: demo.id } });
    await prisma.$disconnect();
  },
};
