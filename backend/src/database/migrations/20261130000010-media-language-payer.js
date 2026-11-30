'use strict';

/**
 * - users.language: language the assistant speaks / replies in (ISO-639-1)
 * - inventory_items.photo_url: picture of the product / pack
 * - expenses.receipt_url + receipt_mime: photo or PDF of the slip
 * - expenses.paid_by_id: which team member paid (owner or a member)
 * - photos.media_type + duration_sec: animal media can now be a VIDEO
 * - ai_messages.audio_url: spoken reply of the voice assistant
 */
/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('users', 'language', { type: Sequelize.STRING(8), allowNull: false, defaultValue: 'en', after: 'currency' });

    await queryInterface.addColumn('inventory_items', 'photo_url', { type: Sequelize.STRING(500), allowNull: true, after: 'notes' });

    await queryInterface.addColumn('expenses', 'receipt_url', { type: Sequelize.STRING(500), allowNull: true, after: 'item_id' });
    await queryInterface.addColumn('expenses', 'receipt_mime', { type: Sequelize.STRING(64), allowNull: true, after: 'receipt_url' });
    await queryInterface.addColumn('expenses', 'paid_by_id', {
      type: Sequelize.INTEGER,
      allowNull: true,
      references: { model: 'users', key: 'id' },
      onDelete: 'SET NULL',
      after: 'receipt_mime',
    });
    await queryInterface.addIndex('expenses', ['owner_id', 'paid_by_id']);
    // Existing expenses were paid by whoever recorded them.
    await queryInterface.sequelize.query('UPDATE expenses SET paid_by_id = created_by WHERE paid_by_id IS NULL');

    await queryInterface.addColumn('photos', 'media_type', { type: Sequelize.ENUM('PHOTO', 'VIDEO'), allowNull: false, defaultValue: 'PHOTO', after: 'url' });
    await queryInterface.addColumn('photos', 'duration_sec', { type: Sequelize.DOUBLE, allowNull: true, after: 'size_bytes' });
    await queryInterface.changeColumn('photos', 'size_bytes', { type: Sequelize.BIGINT, allowNull: false });

    await queryInterface.addColumn('ai_messages', 'audio_url', { type: Sequelize.STRING(500), allowNull: true, after: 'content' });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.removeColumn('ai_messages', 'audio_url');
    await queryInterface.sequelize.query("DELETE FROM photos WHERE media_type = 'VIDEO'");
    await queryInterface.changeColumn('photos', 'size_bytes', { type: Sequelize.INTEGER, allowNull: false });
    await queryInterface.removeColumn('photos', 'duration_sec');
    await queryInterface.removeColumn('photos', 'media_type');
    await queryInterface.removeIndex('expenses', ['owner_id', 'paid_by_id']);
    await queryInterface.removeColumn('expenses', 'paid_by_id');
    await queryInterface.removeColumn('expenses', 'receipt_mime');
    await queryInterface.removeColumn('expenses', 'receipt_url');
    await queryInterface.removeColumn('inventory_items', 'photo_url');
    await queryInterface.removeColumn('users', 'language');
  },
};
