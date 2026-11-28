'use strict';

const createdAt = (Sequelize) => ({
  created_at: {
    type: Sequelize.DATE(3),
    allowNull: false,
    defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3)'),
  },
});

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // ---- Custom reminders (vaccination due, weigh-in, vet visit, etc.) ----
    await queryInterface.createTable('reminders', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      user_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      animal_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: { model: 'animals', key: 'id' },
        onDelete: 'CASCADE',
      },
      type: {
        type: Sequelize.ENUM('VACCINATION', 'DEWORMING', 'WEIGH_IN', 'VET_VISIT', 'PREGNANCY_DUE', 'HEAT_CHECK', 'CUSTOM'),
        allowNull: false,
        defaultValue: 'CUSTOM',
      },
      title: { type: Sequelize.STRING(191), allowNull: false },
      message: { type: Sequelize.STRING(500), allowNull: true },
      due_at: { type: Sequelize.DATE(3), allowNull: false },
      repeat_days: { type: Sequelize.INTEGER, allowNull: true },
      status: {
        type: Sequelize.ENUM('PENDING', 'SENT', 'DONE', 'DISMISSED'),
        allowNull: false,
        defaultValue: 'PENDING',
      },
      sent_at: { type: Sequelize.DATE(3), allowNull: true },
      ref_type: { type: Sequelize.STRING(64), allowNull: true },
      ref_id: { type: Sequelize.INTEGER, allowNull: true },
      ...createdAt(Sequelize),
    });
    await queryInterface.addIndex('reminders', ['status', 'due_at']);
    await queryInterface.addIndex('reminders', ['user_id']);

    // ---- In-app notifications (also fanned out to push) ----
    await queryInterface.createTable('notifications', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      user_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      animal_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: { model: 'animals', key: 'id' },
        onDelete: 'CASCADE',
      },
      type: {
        type: Sequelize.ENUM('DOSE_DUE', 'DOSE_MISSED', 'REMINDER', 'HEALTH_ALERT', 'AI_REPORT_READY', 'WEIGHT_ALERT', 'SYSTEM'),
        allowNull: false,
      },
      title: { type: Sequelize.STRING(191), allowNull: false },
      body: { type: Sequelize.STRING(1000), allowNull: false },
      data: { type: Sequelize.JSON, allowNull: true },
      read_at: { type: Sequelize.DATE(3), allowNull: true },
      ...createdAt(Sequelize),
    });
    await queryInterface.addIndex('notifications', ['user_id', 'read_at']);

    // ---- AI expert assistant conversations ----
    await queryInterface.createTable('ai_conversations', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      user_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      animal_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: { model: 'animals', key: 'id' },
        onDelete: 'SET NULL',
      },
      expert: {
        type: Sequelize.ENUM('GENERAL_VET', 'MEDICAL', 'GYNECOLOGIST', 'NUTRITIONIST', 'GROWTH_ANALYST'),
        allowNull: false,
      },
      title: { type: Sequelize.STRING(191), allowNull: false },
      ...createdAt(Sequelize),
      updated_at: {
        type: Sequelize.DATE(3),
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)'),
      },
    });
    await queryInterface.addIndex('ai_conversations', ['user_id', 'updated_at']);

    await queryInterface.createTable('ai_messages', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      conversation_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'ai_conversations', key: 'id' },
        onDelete: 'CASCADE',
      },
      role: { type: Sequelize.ENUM('USER', 'ASSISTANT'), allowNull: false },
      content: { type: Sequelize.TEXT('medium'), allowNull: false },
      input_tokens: { type: Sequelize.INTEGER, allowNull: true },
      output_tokens: { type: Sequelize.INTEGER, allowNull: true },
      ...createdAt(Sequelize),
    });
    await queryInterface.addIndex('ai_messages', ['conversation_id', 'created_at']);

    // ---- Async AI analysis reports (processed by RabbitMQ worker) ----
    await queryInterface.createTable('ai_reports', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      user_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      animal_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'animals', key: 'id' },
        onDelete: 'CASCADE',
      },
      type: {
        type: Sequelize.ENUM('FULL_HEALTH', 'GROWTH', 'MEDICATION_REVIEW', 'REPRODUCTION', 'PHOTO'),
        allowNull: false,
      },
      status: {
        type: Sequelize.ENUM('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED'),
        allowNull: false,
        defaultValue: 'QUEUED',
      },
      photo_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: { model: 'photos', key: 'id' },
        onDelete: 'SET NULL',
      },
      question: { type: Sequelize.TEXT, allowNull: true },
      risk_level: { type: Sequelize.ENUM('LOW', 'MEDIUM', 'HIGH', 'URGENT'), allowNull: true },
      summary: { type: Sequelize.TEXT, allowNull: true },
      result: { type: Sequelize.JSON, allowNull: true },
      error: { type: Sequelize.TEXT, allowNull: true },
      attempts: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      completed_at: { type: Sequelize.DATE(3), allowNull: true },
      ...createdAt(Sequelize),
    });
    await queryInterface.addIndex('ai_reports', ['animal_id', 'created_at']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('ai_reports');
    await queryInterface.dropTable('ai_messages');
    await queryInterface.dropTable('ai_conversations');
    await queryInterface.dropTable('notifications');
    await queryInterface.dropTable('reminders');
  },
};
