'use strict';

/**
 * - expenses.source_type / source_id: the record an expense came from
 *   (health_record, medication, flock, flock_event, recurring_expense), so
 *   editing or deleting that record keeps its expense in step.
 * - expenses.scope + inventory_items.scope: FARM or HOUSE purchases.
 * - HOUSEHOLD added to item and expense categories.
 * - medications.cost: what the course cost (when not taken from stock).
 * - flocks + flock_events: birds kept as a group (headcount, deaths, sales,
 *   eggs, feed) instead of one record per bird.
 * - recurring_expenses: salaries and other regular bills with due reminders.
 * - Backfill: existing health records with a cost get their VET expense.
 */
const EXPENSE_CATEGORIES = ['FEED', 'MEDICINE', 'VET', 'FUEL', 'LABOR', 'EQUIPMENT', 'SUPPLIES', 'UTILITIES', 'TRANSPORT', 'MAINTENANCE', 'ANIMAL_PURCHASE', 'HOUSEHOLD', 'OTHER'];
const ITEM_CATEGORIES = ['FEED', 'MEDICINE', 'DEWORMER', 'VACCINE', 'SUPPLEMENT', 'FUEL', 'EQUIPMENT', 'BEDDING', 'CLEANING', 'HOUSEHOLD', 'OTHER'];
const SPECIES = ['COW', 'BUFFALO', 'GOAT', 'SHEEP', 'CAMEL', 'HORSE', 'DONKEY', 'DOG', 'CAT', 'POULTRY', 'RABBIT', 'OTHER'];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    const now = { type: Sequelize.DATE(3), allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3)') };
    const user = (allowNull = true) => ({ type: Sequelize.INTEGER, allowNull, references: { model: 'users', key: 'id' }, onDelete: allowNull ? 'SET NULL' : 'CASCADE' });

    // ---- categories + farm/house scope
    await queryInterface.changeColumn('expenses', 'category', { type: Sequelize.ENUM(...EXPENSE_CATEGORIES), allowNull: false, defaultValue: 'OTHER' });
    await queryInterface.changeColumn('inventory_items', 'category', { type: Sequelize.ENUM(...ITEM_CATEGORIES), allowNull: false, defaultValue: 'OTHER' });
    await queryInterface.addColumn('expenses', 'scope', { type: Sequelize.ENUM('FARM', 'HOUSE'), allowNull: false, defaultValue: 'FARM', after: 'category' });
    await queryInterface.addColumn('inventory_items', 'scope', { type: Sequelize.ENUM('FARM', 'HOUSE'), allowNull: false, defaultValue: 'FARM', after: 'category' });

    // ---- medicine cost
    await queryInterface.addColumn('medications', 'cost', { type: Sequelize.DECIMAL(12, 2), allowNull: true, after: 'dose_amount' });

    // ---- flocks
    await queryInterface.createTable('flocks', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      owner_id: user(false),
      name: { type: Sequelize.STRING(120), allowNull: false },
      species: { type: Sequelize.ENUM(...SPECIES), allowNull: false, defaultValue: 'POULTRY' },
      bird_type: { type: Sequelize.STRING(64), allowNull: true },
      purpose: { type: Sequelize.ENUM('LAYERS', 'BROILERS', 'BREEDERS', 'MIXED', 'OTHER'), allowNull: false, defaultValue: 'LAYERS' },
      housing: { type: Sequelize.STRING(120), allowNull: true },
      start_date: { type: Sequelize.DATEONLY, allowNull: false },
      start_count: { type: Sequelize.INTEGER, allowNull: false },
      current_count: { type: Sequelize.INTEGER, allowNull: false },
      age_weeks_at_start: { type: Sequelize.INTEGER, allowNull: true },
      status: { type: Sequelize.ENUM('ACTIVE', 'CLOSED'), allowNull: false, defaultValue: 'ACTIVE' },
      photo_url: { type: Sequelize.STRING(500), allowNull: true },
      notes: { type: Sequelize.TEXT, allowNull: true },
      mortality_alerted_at: { type: Sequelize.DATE(3), allowNull: true },
      created_by: user(),
      created_at: now,
      updated_at: now,
    });
    await queryInterface.addIndex('flocks', ['owner_id', 'status']);

    await queryInterface.createTable('flock_events', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      flock_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'flocks', key: 'id' }, onDelete: 'CASCADE' },
      type: { type: Sequelize.ENUM('ADDED', 'DIED', 'SOLD', 'CULLED', 'EGGS', 'FEED', 'NOTE'), allowNull: false },
      occurred_at: { type: Sequelize.DATE(3), allowNull: false },
      count: { type: Sequelize.INTEGER, allowNull: true },
      broken: { type: Sequelize.INTEGER, allowNull: true },
      cause: { type: Sequelize.STRING(191), allowNull: true },
      amount: { type: Sequelize.DECIMAL(12, 2), allowNull: true },
      item_id: { type: Sequelize.INTEGER, allowNull: true, references: { model: 'inventory_items', key: 'id' }, onDelete: 'SET NULL' },
      quantity: { type: Sequelize.DECIMAL(14, 3), allowNull: true },
      cost: { type: Sequelize.DECIMAL(12, 2), allowNull: true },
      note: { type: Sequelize.STRING(500), allowNull: true },
      created_by: user(),
      created_at: now,
    });
    await queryInterface.addIndex('flock_events', ['flock_id', 'type', 'occurred_at']);

    // ---- recurring expenses (salaries, rent, bills)
    await queryInterface.createTable('recurring_expenses', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      owner_id: user(false),
      title: { type: Sequelize.STRING(191), allowNull: false },
      category: { type: Sequelize.ENUM(...EXPENSE_CATEGORIES), allowNull: false, defaultValue: 'LABOR' },
      scope: { type: Sequelize.ENUM('FARM', 'HOUSE'), allowNull: false, defaultValue: 'FARM' },
      amount: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
      payee: { type: Sequelize.STRING(120), allowNull: true },
      paid_by_id: user(),
      frequency: { type: Sequelize.ENUM('WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'), allowNull: false, defaultValue: 'MONTHLY' },
      next_due_date: { type: Sequelize.DATEONLY, allowNull: false },
      remind_days_before: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },
      auto_record: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      reminded_for: { type: Sequelize.DATEONLY, allowNull: true },
      last_paid_at: { type: Sequelize.DATE(3), allowNull: true },
      notes: { type: Sequelize.STRING(500), allowNull: true },
      created_by: user(),
      created_at: now,
      updated_at: now,
    });
    await queryInterface.addIndex('recurring_expenses', ['active', 'next_due_date']);
    await queryInterface.addIndex('recurring_expenses', ['owner_id']);

    // ---- expense links
    await queryInterface.addColumn('expenses', 'source_type', { type: Sequelize.STRING(32), allowNull: true, after: 'item_id' });
    await queryInterface.addColumn('expenses', 'source_id', { type: Sequelize.INTEGER, allowNull: true, after: 'source_type' });
    await queryInterface.addColumn('expenses', 'flock_id', {
      type: Sequelize.INTEGER, allowNull: true, references: { model: 'flocks', key: 'id' }, onDelete: 'SET NULL', after: 'animal_id',
    });
    await queryInterface.addIndex('expenses', ['source_type', 'source_id']);

    // Health records that already had a cost never reached expenses: add them.
    await queryInterface.sequelize.query(`
      INSERT INTO expenses (owner_id, category, scope, amount, currency, spent_at, description, vendor, animal_id, source_type, source_id, paid_by_id, created_by, created_at, updated_at)
      SELECT a.owner_id, 'VET', 'FARM', h.cost, COALESCE(u.currency, 'USD'), h.recorded_at, LEFT(CONCAT(h.title, ': ', a.name), 255), h.vet_name, a.id,
             'health_record', h.id, h.recorded_by, h.recorded_by, NOW(3), NOW(3)
      FROM health_records h
      JOIN animals a ON a.id = h.animal_id
      JOIN users u ON u.id = a.owner_id
      WHERE h.cost IS NOT NULL AND h.cost > 0`);
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.sequelize.query("DELETE FROM expenses WHERE source_type IS NOT NULL AND source_type <> ''");
    await queryInterface.removeIndex('expenses', ['source_type', 'source_id']);
    await queryInterface.removeColumn('expenses', 'flock_id');
    await queryInterface.removeColumn('expenses', 'source_id');
    await queryInterface.removeColumn('expenses', 'source_type');
    await queryInterface.dropTable('recurring_expenses');
    await queryInterface.dropTable('flock_events');
    await queryInterface.dropTable('flocks');
    await queryInterface.removeColumn('medications', 'cost');
    await queryInterface.removeColumn('inventory_items', 'scope');
    await queryInterface.removeColumn('expenses', 'scope');
    await queryInterface.sequelize.query("UPDATE expenses SET category = 'OTHER' WHERE category = 'HOUSEHOLD'");
    await queryInterface.sequelize.query("UPDATE inventory_items SET category = 'OTHER' WHERE category = 'HOUSEHOLD'");
    await queryInterface.changeColumn('expenses', 'category', { type: Sequelize.ENUM(...EXPENSE_CATEGORIES.filter((c) => c !== 'HOUSEHOLD')), allowNull: false, defaultValue: 'OTHER' });
    await queryInterface.changeColumn('inventory_items', 'category', { type: Sequelize.ENUM(...ITEM_CATEGORIES.filter((c) => c !== 'HOUSEHOLD')), allowNull: false, defaultValue: 'OTHER' });
  },
};
