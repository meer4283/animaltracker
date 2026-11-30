'use strict';

/**
 * Email verification, password-reset OTPs, email alert preferences,
 * team members (shared access to an owner's herd) and invitations.
 */
/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    const now = { type: Sequelize.DATE(3), allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3)') };
    const updated = {
      type: Sequelize.DATE(3),
      allowNull: false,
      defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)'),
    };
    const userFk = (allowNull = false) => ({
      type: Sequelize.INTEGER,
      allowNull,
      references: { model: 'users', key: 'id' },
      onDelete: allowNull ? 'SET NULL' : 'CASCADE',
    });

    // ---- users: verification + alert preferences ----
    await queryInterface.addColumn('users', 'email_verified_at', { type: Sequelize.DATE(3), allowNull: true, after: 'email' });
    await queryInterface.addColumn('users', 'email_alerts', { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true, after: 'timezone' });
    // JSON array of NotificationType values to email; NULL = all types.
    await queryInterface.addColumn('users', 'email_alert_types', { type: Sequelize.JSON, allowNull: true, after: 'email_alerts' });

    // ---- one-time codes sent by email ----
    await queryInterface.createTable('email_otps', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      user_id: userFk(),
      purpose: { type: Sequelize.ENUM('PASSWORD_RESET', 'EMAIL_VERIFY'), allowNull: false },
      code_hash: { type: Sequelize.STRING(128), allowNull: false },
      attempts: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      expires_at: { type: Sequelize.DATE(3), allowNull: false },
      consumed_at: { type: Sequelize.DATE(3), allowNull: true },
      created_at: now,
    });
    await queryInterface.addIndex('email_otps', ['user_id', 'purpose']);

    // ---- team members: member gets a role on owner's herd ----
    await queryInterface.createTable('team_members', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      owner_id: userFk(),
      member_id: userFk(),
      role: { type: Sequelize.ENUM('VIEWER', 'EDITOR', 'MANAGER'), allowNull: false, defaultValue: 'VIEWER' },
      invited_by: userFk(true),
      created_at: now,
      updated_at: updated,
    });
    await queryInterface.addIndex('team_members', ['owner_id', 'member_id'], { unique: true, name: 'team_members_owner_member' });
    await queryInterface.addIndex('team_members', ['member_id']);

    // ---- invitations ----
    await queryInterface.createTable('invitations', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      owner_id: userFk(),
      invited_by: userFk(true),
      email: { type: Sequelize.STRING(191), allowNull: false },
      role: { type: Sequelize.ENUM('VIEWER', 'EDITOR', 'MANAGER'), allowNull: false, defaultValue: 'VIEWER' },
      code_hash: { type: Sequelize.STRING(128), allowNull: false, unique: true },
      status: {
        type: Sequelize.ENUM('PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED'),
        allowNull: false,
        defaultValue: 'PENDING',
      },
      message: { type: Sequelize.STRING(500), allowNull: true },
      expires_at: { type: Sequelize.DATE(3), allowNull: false },
      accepted_by: userFk(true),
      accepted_at: { type: Sequelize.DATE(3), allowNull: true },
      created_at: now,
      updated_at: updated,
    });
    await queryInterface.addIndex('invitations', ['owner_id', 'status']);
    await queryInterface.addIndex('invitations', ['email', 'status']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('invitations');
    await queryInterface.dropTable('team_members');
    await queryInterface.dropTable('email_otps');
    await queryInterface.removeColumn('users', 'email_alert_types');
    await queryInterface.removeColumn('users', 'email_alerts');
    await queryInterface.removeColumn('users', 'email_verified_at');
  },
};
