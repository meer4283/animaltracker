'use strict';

/** Shared column helpers (kept inline so each migration is self-contained). */
const timestamps = (Sequelize) => ({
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

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('users', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      name: { type: Sequelize.STRING(120), allowNull: false },
      email: { type: Sequelize.STRING(191), allowNull: false, unique: true },
      phone: { type: Sequelize.STRING(32), allowNull: true },
      password_hash: { type: Sequelize.STRING(255), allowNull: false },
      role: {
        type: Sequelize.ENUM('OWNER', 'VET', 'ADMIN'),
        allowNull: false,
        defaultValue: 'OWNER',
      },
      farm_name: { type: Sequelize.STRING(150), allowNull: true },
      timezone: { type: Sequelize.STRING(64), allowNull: false, defaultValue: 'UTC' },
      is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      last_login_at: { type: Sequelize.DATE(3), allowNull: true },
      ...timestamps(Sequelize),
    });

    await queryInterface.createTable('refresh_tokens', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      user_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      token_hash: { type: Sequelize.STRING(128), allowNull: false, unique: true },
      family_id: { type: Sequelize.STRING(64), allowNull: false },
      user_agent: { type: Sequelize.STRING(255), allowNull: true },
      ip_address: { type: Sequelize.STRING(64), allowNull: true },
      expires_at: { type: Sequelize.DATE(3), allowNull: false },
      revoked_at: { type: Sequelize.DATE(3), allowNull: true },
      replaced_by_id: { type: Sequelize.INTEGER, allowNull: true },
      created_at: {
        type: Sequelize.DATE(3),
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3)'),
      },
    });
    await queryInterface.addIndex('refresh_tokens', ['user_id']);
    await queryInterface.addIndex('refresh_tokens', ['family_id']);

    await queryInterface.createTable('device_tokens', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      user_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      token: { type: Sequelize.STRING(255), allowNull: false, unique: true },
      platform: { type: Sequelize.ENUM('IOS', 'ANDROID'), allowNull: false },
      ...timestamps(Sequelize),
    });
    await queryInterface.addIndex('device_tokens', ['user_id']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('device_tokens');
    await queryInterface.dropTable('refresh_tokens');
    await queryInterface.dropTable('users');
  },
};
