'use strict';

/**
 * Farm cost tracker.
 * - inventory_items: what the farm has in stock (feed, medicine, dewormer, fuel...)
 *   with quantity in a base unit (ml, kg, L, dose...) and a running average cost
 * - stock_movements: every purchase, use (optionally per animal), adjustment or waste
 * - expenses: money spent (feed, vet, fuel, labour...), optionally for one animal
 * - medications: optional link to a stock item + amount per dose (auto-deducted)
 * - users.currency, notifications.type + STOCK_ALERT
 */
const NOTIFICATION_TYPES = ['DOSE_DUE', 'DOSE_MISSED', 'REMINDER', 'HEALTH_ALERT', 'AI_REPORT_READY', 'WEIGHT_ALERT', 'SYSTEM', 'WEATHER_ALERT'];
const ITEM_CATEGORIES = ['FEED', 'MEDICINE', 'DEWORMER', 'VACCINE', 'SUPPLEMENT', 'FUEL', 'EQUIPMENT', 'BEDDING', 'CLEANING', 'OTHER'];
const EXPENSE_CATEGORIES = ['FEED', 'MEDICINE', 'VET', 'FUEL', 'LABOR', 'EQUIPMENT', 'SUPPLIES', 'UTILITIES', 'TRANSPORT', 'MAINTENANCE', 'ANIMAL_PURCHASE', 'OTHER'];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    const now = { type: Sequelize.DATE(3), allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3)') };
    const updated = { type: Sequelize.DATE(3), allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)') };
    const fk = (model, { nullable = true, onDelete } = {}) => ({
      type: Sequelize.INTEGER,
      allowNull: nullable,
      references: { model, key: 'id' },
      onDelete: onDelete || (nullable ? 'SET NULL' : 'CASCADE'),
    });

    await queryInterface.addColumn('users', 'currency', { type: Sequelize.STRING(8), allowNull: false, defaultValue: 'USD', after: 'timezone' });
    await queryInterface.changeColumn('notifications', 'type', { type: Sequelize.ENUM(...NOTIFICATION_TYPES, 'STOCK_ALERT'), allowNull: false });

    await queryInterface.createTable('inventory_items', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      owner_id: fk('users', { nullable: false }),
      name: { type: Sequelize.STRING(150), allowNull: false },
      category: { type: Sequelize.ENUM(...ITEM_CATEGORIES), allowNull: false, defaultValue: 'OTHER' },
      unit: { type: Sequelize.STRING(16), allowNull: false },
      pack_label: { type: Sequelize.STRING(32), allowNull: true },
      pack_size: { type: Sequelize.DECIMAL(14, 3), allowNull: true },
      quantity: { type: Sequelize.DECIMAL(14, 3), allowNull: false, defaultValue: 0 },
      avg_unit_cost: { type: Sequelize.DECIMAL(14, 4), allowNull: false, defaultValue: 0 },
      low_stock_threshold: { type: Sequelize.DECIMAL(14, 3), allowNull: true },
      expiry_date: { type: Sequelize.DATEONLY, allowNull: true },
      supplier: { type: Sequelize.STRING(120), allowNull: true },
      notes: { type: Sequelize.STRING(1000), allowNull: true },
      archived: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      low_stock_alerted_at: { type: Sequelize.DATE(3), allowNull: true },
      expiry_alerted_at: { type: Sequelize.DATE(3), allowNull: true },
      created_by: fk('users'),
      created_at: now,
      updated_at: updated,
    });
    await queryInterface.addIndex('inventory_items', ['owner_id', 'archived']);

    await queryInterface.createTable('expenses', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      owner_id: fk('users', { nullable: false }),
      category: { type: Sequelize.ENUM(...EXPENSE_CATEGORIES), allowNull: false, defaultValue: 'OTHER' },
      amount: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
      currency: { type: Sequelize.STRING(8), allowNull: false },
      spent_at: { type: Sequelize.DATE(3), allowNull: false },
      description: { type: Sequelize.STRING(255), allowNull: false },
      vendor: { type: Sequelize.STRING(120), allowNull: true },
      animal_id: fk('animals'),
      item_id: fk('inventory_items'),
      created_by: fk('users'),
      created_at: now,
      updated_at: updated,
    });
    await queryInterface.addIndex('expenses', ['owner_id', 'spent_at']);
    await queryInterface.addIndex('expenses', ['animal_id']);

    await queryInterface.createTable('stock_movements', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      item_id: fk('inventory_items', { nullable: false }),
      owner_id: fk('users', { nullable: false }),
      type: { type: Sequelize.ENUM('OPENING', 'PURCHASE', 'USAGE', 'ADJUSTMENT', 'WASTE'), allowNull: false },
      // Signed change in the item's base unit: + in, - out.
      quantity: { type: Sequelize.DECIMAL(14, 3), allowNull: false },
      unit_cost: { type: Sequelize.DECIMAL(14, 4), allowNull: false, defaultValue: 0 },
      total_cost: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      animal_id: fk('animals'),
      batch_id: { type: Sequelize.STRING(36), allowNull: true },
      expense_id: fk('expenses'),
      health_record_id: fk('health_records'),
      ref_type: { type: Sequelize.STRING(32), allowNull: true },
      ref_id: { type: Sequelize.INTEGER, allowNull: true },
      note: { type: Sequelize.STRING(500), allowNull: true },
      occurred_at: { type: Sequelize.DATE(3), allowNull: false },
      created_by: fk('users'),
      created_at: now,
    });
    await queryInterface.addIndex('stock_movements', ['item_id', 'occurred_at']);
    await queryInterface.addIndex('stock_movements', ['owner_id', 'occurred_at']);
    await queryInterface.addIndex('stock_movements', ['animal_id']);
    await queryInterface.addIndex('stock_movements', ['batch_id']);
    await queryInterface.addIndex('stock_movements', ['ref_type', 'ref_id']);

    await queryInterface.addColumn('medications', 'inventory_item_id', { ...fk('inventory_items'), after: 'health_record_id' });
    await queryInterface.addColumn('medications', 'dose_amount', { type: Sequelize.DECIMAL(12, 3), allowNull: true, after: 'inventory_item_id' });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.removeColumn('medications', 'dose_amount');
    await queryInterface.removeColumn('medications', 'inventory_item_id');
    await queryInterface.dropTable('stock_movements');
    await queryInterface.dropTable('expenses');
    await queryInterface.dropTable('inventory_items');
    await queryInterface.sequelize.query("DELETE FROM notifications WHERE type = 'STOCK_ALERT'");
    await queryInterface.changeColumn('notifications', 'type', { type: Sequelize.ENUM(...NOTIFICATION_TYPES), allowNull: false });
    await queryInterface.removeColumn('users', 'currency');
  },
};
