'use strict';

const createdAt = (Sequelize) => ({
  created_at: {
    type: Sequelize.DATE(3),
    allowNull: false,
    defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3)'),
  },
});
const timestamps = (Sequelize) => ({
  ...createdAt(Sequelize),
  updated_at: {
    type: Sequelize.DATE(3),
    allowNull: false,
    defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)'),
  },
});
const animalFk = (Sequelize) => ({
  type: Sequelize.INTEGER,
  allowNull: false,
  references: { model: 'animals', key: 'id' },
  onDelete: 'CASCADE',
});
const userFk = (Sequelize, allowNull = false) => ({
  type: Sequelize.INTEGER,
  allowNull,
  references: { model: 'users', key: 'id' },
  onDelete: allowNull ? 'SET NULL' : 'CASCADE',
});

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // ---- Weight history (drives the month-wise growth chart) ----
    await queryInterface.createTable('weight_records', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      animal_id: animalFk(Sequelize),
      recorded_by: userFk(Sequelize, true),
      weight_kg: { type: Sequelize.DOUBLE, allowNull: false },
      body_condition_score: { type: Sequelize.DECIMAL(3, 1), allowNull: true },
      method: {
        type: Sequelize.ENUM('SCALE', 'TAPE', 'ESTIMATE'),
        allowNull: false,
        defaultValue: 'SCALE',
      },
      recorded_at: { type: Sequelize.DATE(3), allowNull: false },
      note: { type: Sequelize.STRING(500), allowNull: true },
      ...createdAt(Sequelize),
    });
    await queryInterface.addIndex('weight_records', ['animal_id', 'recorded_at']);

    // ---- Health / medical visits ----
    await queryInterface.createTable('health_records', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      animal_id: animalFk(Sequelize),
      recorded_by: userFk(Sequelize, true),
      type: {
        type: Sequelize.ENUM(
          'CHECKUP', 'ILLNESS', 'INJURY', 'VACCINATION', 'DEWORMING',
          'SURGERY', 'LAB_TEST', 'OTHER',
        ),
        allowNull: false,
      },
      title: { type: Sequelize.STRING(191), allowNull: false },
      symptoms: { type: Sequelize.TEXT, allowNull: true },
      diagnosis: { type: Sequelize.TEXT, allowNull: true },
      treatment: { type: Sequelize.TEXT, allowNull: true },
      temperature_c: { type: Sequelize.DOUBLE, allowNull: true },
      heart_rate_bpm: { type: Sequelize.INTEGER, allowNull: true },
      respiratory_rate: { type: Sequelize.INTEGER, allowNull: true },
      severity: {
        type: Sequelize.ENUM('LOW', 'MEDIUM', 'HIGH', 'CRITICAL'),
        allowNull: true,
      },
      vet_name: { type: Sequelize.STRING(120), allowNull: true },
      cost: { type: Sequelize.DECIMAL(12, 2), allowNull: true },
      next_due_date: { type: Sequelize.DATEONLY, allowNull: true },
      recorded_at: { type: Sequelize.DATE(3), allowNull: false },
      ...timestamps(Sequelize),
    });
    await queryInterface.addIndex('health_records', ['animal_id', 'recorded_at']);
    await queryInterface.addIndex('health_records', ['next_due_date']);

    // ---- Reproduction / gynecology ----
    await queryInterface.createTable('reproduction_records', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      animal_id: animalFk(Sequelize),
      recorded_by: userFk(Sequelize, true),
      event_type: {
        type: Sequelize.ENUM(
          'HEAT', 'INSEMINATION', 'NATURAL_MATING', 'PREGNANCY_CHECK',
          'BIRTH', 'ABORTION', 'DRY_OFF', 'OTHER',
        ),
        allowNull: false,
      },
      event_date: { type: Sequelize.DATE(3), allowNull: false },
      sire_info: { type: Sequelize.STRING(191), allowNull: true },
      pregnancy_result: {
        type: Sequelize.ENUM('POSITIVE', 'NEGATIVE', 'UNCERTAIN'),
        allowNull: true,
      },
      expected_due_date: { type: Sequelize.DATEONLY, allowNull: true },
      offspring_count: { type: Sequelize.INTEGER, allowNull: true },
      complications: { type: Sequelize.TEXT, allowNull: true },
      notes: { type: Sequelize.TEXT, allowNull: true },
      ...timestamps(Sequelize),
    });
    await queryInterface.addIndex('reproduction_records', ['animal_id', 'event_date']);
    await queryInterface.addIndex('reproduction_records', ['expected_due_date']);

    // ---- Timeline / activity feed ----
    await queryInterface.createTable('activities', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      animal_id: animalFk(Sequelize),
      user_id: userFk(Sequelize, true),
      type: {
        type: Sequelize.ENUM(
          'PURCHASE', 'BIRTH', 'WEIGHT', 'HEALTH', 'MEDICATION', 'DOSE',
          'REPRODUCTION', 'PHOTO', 'FEEDING', 'NOTE', 'STATUS_CHANGE', 'AI_REPORT',
        ),
        allowNull: false,
      },
      title: { type: Sequelize.STRING(191), allowNull: false },
      description: { type: Sequelize.TEXT, allowNull: true },
      ref_type: { type: Sequelize.STRING(64), allowNull: true },
      ref_id: { type: Sequelize.INTEGER, allowNull: true },
      metadata: { type: Sequelize.JSON, allowNull: true },
      occurred_at: { type: Sequelize.DATE(3), allowNull: false },
      ...createdAt(Sequelize),
    });
    await queryInterface.addIndex('activities', ['animal_id', 'occurred_at']);
    await queryInterface.addIndex('activities', ['ref_type', 'ref_id']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('activities');
    await queryInterface.dropTable('reproduction_records');
    await queryInterface.dropTable('health_records');
    await queryInterface.dropTable('weight_records');
  },
};
