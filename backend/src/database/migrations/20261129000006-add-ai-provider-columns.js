'use strict';

/**
 * Track which AI provider (anthropic | openai) and model produced each answer,
 * and which provider a conversation / report should prefer.
 */
/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('ai_conversations', 'provider', {
      type: Sequelize.STRING(32),
      allowNull: true,
      after: 'expert',
    });
    await queryInterface.addColumn('ai_messages', 'provider', { type: Sequelize.STRING(32), allowNull: true, after: 'content' });
    await queryInterface.addColumn('ai_messages', 'model', { type: Sequelize.STRING(64), allowNull: true, after: 'provider' });
    await queryInterface.addColumn('ai_reports', 'provider', { type: Sequelize.STRING(32), allowNull: true, after: 'status' });
    await queryInterface.addColumn('ai_reports', 'model', { type: Sequelize.STRING(64), allowNull: true, after: 'provider' });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('ai_reports', 'model');
    await queryInterface.removeColumn('ai_reports', 'provider');
    await queryInterface.removeColumn('ai_messages', 'model');
    await queryInterface.removeColumn('ai_messages', 'provider');
    await queryInterface.removeColumn('ai_conversations', 'provider');
  },
};
