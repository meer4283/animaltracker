'use strict';

/**
 * Weather-aware care + per-animal AI assistant.
 * - users: farm location (for the forecast) and a weather-alert switch
 * - notifications.type: + WEATHER_ALERT
 * - ai_conversations.expert: + CARETAKER (personal assistant for one animal)
 * - ai_insights: cached daily AI outputs (animal briefs, weather plans)
 * - weather_alert_log: one weather alert per herd, day and kind
 */
const NOTIFICATION_TYPES = ['DOSE_DUE', 'DOSE_MISSED', 'REMINDER', 'HEALTH_ALERT', 'AI_REPORT_READY', 'WEIGHT_ALERT', 'SYSTEM'];
const EXPERTS = ['GENERAL_VET', 'MEDICAL', 'GYNECOLOGIST', 'NUTRITIONIST', 'GROWTH_ANALYST'];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    const now = { type: Sequelize.DATE(3), allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3)') };

    await queryInterface.addColumn('users', 'farm_location', { type: Sequelize.STRING(150), allowNull: true, after: 'farm_name' });
    await queryInterface.addColumn('users', 'farm_latitude', { type: Sequelize.DECIMAL(9, 6), allowNull: true, after: 'farm_location' });
    await queryInterface.addColumn('users', 'farm_longitude', { type: Sequelize.DECIMAL(9, 6), allowNull: true, after: 'farm_latitude' });
    await queryInterface.addColumn('users', 'weather_alerts', { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true, after: 'email_alert_types' });

    await queryInterface.changeColumn('notifications', 'type', { type: Sequelize.ENUM(...NOTIFICATION_TYPES, 'WEATHER_ALERT'), allowNull: false });
    await queryInterface.changeColumn('ai_conversations', 'expert', { type: Sequelize.ENUM(...EXPERTS, 'CARETAKER'), allowNull: false });

    await queryInterface.createTable('ai_insights', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      scope: { type: Sequelize.ENUM('ANIMAL_BRIEF', 'WEATHER_PLAN'), allowNull: false },
      // animal id for ANIMAL_BRIEF, herd owner id for WEATHER_PLAN
      ref_id: { type: Sequelize.INTEGER, allowNull: false },
      insight_date: { type: Sequelize.DATEONLY, allowNull: false },
      provider: { type: Sequelize.STRING(32), allowNull: true },
      model: { type: Sequelize.STRING(64), allowNull: true },
      content: { type: Sequelize.JSON, allowNull: false },
      created_by: { type: Sequelize.INTEGER, allowNull: true, references: { model: 'users', key: 'id' }, onDelete: 'SET NULL' },
      created_at: now,
    });
    await queryInterface.addIndex('ai_insights', ['scope', 'ref_id', 'insight_date'], { unique: true, name: 'ai_insights_scope_ref_date' });

    await queryInterface.createTable('weather_alert_log', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      owner_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE' },
      alert_date: { type: Sequelize.DATEONLY, allowNull: false },
      kind: { type: Sequelize.ENUM('HEAT', 'COLD', 'STORM'), allowNull: false },
      level: { type: Sequelize.STRING(16), allowNull: false },
      created_at: now,
    });
    await queryInterface.addIndex('weather_alert_log', ['owner_id', 'alert_date', 'kind'], { unique: true, name: 'weather_alert_once' });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.dropTable('weather_alert_log');
    await queryInterface.dropTable('ai_insights');
    await queryInterface.sequelize.query("DELETE FROM notifications WHERE type = 'WEATHER_ALERT'");
    await queryInterface.sequelize.query("DELETE FROM ai_conversations WHERE expert = 'CARETAKER'");
    await queryInterface.changeColumn('ai_conversations', 'expert', { type: Sequelize.ENUM(...EXPERTS), allowNull: false });
    await queryInterface.changeColumn('notifications', 'type', { type: Sequelize.ENUM(...NOTIFICATION_TYPES), allowNull: false });
    await queryInterface.removeColumn('users', 'weather_alerts');
    await queryInterface.removeColumn('users', 'farm_longitude');
    await queryInterface.removeColumn('users', 'farm_latitude');
    await queryInterface.removeColumn('users', 'farm_location');
  },
};
