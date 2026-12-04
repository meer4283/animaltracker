'use strict';

/**
 * - users.alarm_sound: ringtone for reminders and medicine alarms on the phone.
 * - users.alarm_mode: ALARM (rings until stopped) or NOTIFICATION (one sound).
 * - reminders.source / routine_key: reminders added from the smart daily
 *   routine (so the same suggestion isn't offered twice).
 */
/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('users', 'alarm_sound', { type: Sequelize.STRING(32), allowNull: false, defaultValue: 'farm_bell', after: 'language' });
    await queryInterface.addColumn('users', 'alarm_mode', { type: Sequelize.ENUM('ALARM', 'NOTIFICATION'), allowNull: false, defaultValue: 'ALARM', after: 'alarm_sound' });
    await queryInterface.addColumn('reminders', 'source', { type: Sequelize.ENUM('USER', 'SYSTEM', 'ROUTINE'), allowNull: false, defaultValue: 'USER', after: 'ref_id' });
    await queryInterface.addColumn('reminders', 'routine_key', { type: Sequelize.STRING(64), allowNull: true, after: 'source' });
    // Reminders the app made from health / breeding records.
    await queryInterface.sequelize.query("UPDATE reminders SET source = 'SYSTEM' WHERE ref_type IS NOT NULL");
  },
  async down(queryInterface) {
    await queryInterface.removeColumn('reminders', 'routine_key');
    await queryInterface.removeColumn('reminders', 'source');
    await queryInterface.removeColumn('users', 'alarm_mode');
    await queryInterface.removeColumn('users', 'alarm_sound');
  },
};
