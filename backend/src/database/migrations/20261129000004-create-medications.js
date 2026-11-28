'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('medications', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      animal_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'animals', key: 'id' },
        onDelete: 'CASCADE',
      },
      created_by: {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: { model: 'users', key: 'id' },
        onDelete: 'SET NULL',
      },
      health_record_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: { model: 'health_records', key: 'id' },
        onDelete: 'SET NULL',
      },
      name: { type: Sequelize.STRING(191), allowNull: false },
      dosage: { type: Sequelize.STRING(64), allowNull: false },
      route: {
        type: Sequelize.ENUM('ORAL', 'INJECTION_IM', 'INJECTION_IV', 'INJECTION_SC', 'TOPICAL', 'POUR_ON', 'INTRAMAMMARY', 'OTHER'),
        allowNull: false,
        defaultValue: 'ORAL',
      },
      purpose: { type: Sequelize.STRING(255), allowNull: true },
      interval_hours: { type: Sequelize.INTEGER, allowNull: false },
      start_at: { type: Sequelize.DATE(3), allowNull: false },
      end_at: { type: Sequelize.DATE(3), allowNull: true },
      total_doses: { type: Sequelize.INTEGER, allowNull: true },
      withdrawal_days: { type: Sequelize.INTEGER, allowNull: true },
      prescribed_by: { type: Sequelize.STRING(120), allowNull: true },
      instructions: { type: Sequelize.TEXT, allowNull: true },
      status: {
        type: Sequelize.ENUM('ACTIVE', 'COMPLETED', 'STOPPED'),
        allowNull: false,
        defaultValue: 'ACTIVE',
      },
      alerts_enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      created_at: {
        type: Sequelize.DATE(3),
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3)'),
      },
      updated_at: {
        type: Sequelize.DATE(3),
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)'),
      },
    });
    await queryInterface.addIndex('medications', ['animal_id', 'status']);

    await queryInterface.createTable('medication_doses', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      medication_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'medications', key: 'id' },
        onDelete: 'CASCADE',
      },
      scheduled_at: { type: Sequelize.DATE(3), allowNull: false },
      status: {
        type: Sequelize.ENUM('PENDING', 'TAKEN', 'SKIPPED', 'MISSED'),
        allowNull: false,
        defaultValue: 'PENDING',
      },
      given_at: { type: Sequelize.DATE(3), allowNull: true },
      given_by: {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: { model: 'users', key: 'id' },
        onDelete: 'SET NULL',
      },
      reminder_sent_at: { type: Sequelize.DATE(3), allowNull: true },
      notes: { type: Sequelize.STRING(500), allowNull: true },
      created_at: {
        type: Sequelize.DATE(3),
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3)'),
      },
    });
    await queryInterface.addIndex('medication_doses', ['medication_id', 'scheduled_at'], {
      unique: true,
      name: 'medication_doses_med_sched_unique',
    });
    await queryInterface.addIndex('medication_doses', ['status', 'scheduled_at']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('medication_doses');
    await queryInterface.dropTable('medications');
  },
};
