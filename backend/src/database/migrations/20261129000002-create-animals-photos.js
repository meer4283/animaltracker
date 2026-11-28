'use strict';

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
    await queryInterface.createTable('animals', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      owner_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      name: { type: Sequelize.STRING(120), allowNull: false },
      tag_number: { type: Sequelize.STRING(64), allowNull: true },
      species: {
        type: Sequelize.ENUM(
          'COW', 'BUFFALO', 'GOAT', 'SHEEP', 'CAMEL', 'HORSE', 'DONKEY',
          'DOG', 'CAT', 'POULTRY', 'RABBIT', 'OTHER',
        ),
        allowNull: false,
      },
      breed: { type: Sequelize.STRING(120), allowNull: true },
      gender: {
        type: Sequelize.ENUM('MALE', 'FEMALE', 'UNKNOWN'),
        allowNull: false,
        defaultValue: 'UNKNOWN',
      },
      date_of_birth: { type: Sequelize.DATEONLY, allowNull: true },
      color: { type: Sequelize.STRING(64), allowNull: true },
      status: {
        type: Sequelize.ENUM('ACTIVE', 'SOLD', 'DECEASED', 'TRANSFERRED'),
        allowNull: false,
        defaultValue: 'ACTIVE',
      },
      acquisition_type: {
        type: Sequelize.ENUM('PURCHASED', 'BORN_ON_FARM', 'GIFTED', 'OTHER'),
        allowNull: false,
        defaultValue: 'PURCHASED',
      },
      purchase_date: { type: Sequelize.DATEONLY, allowNull: true },
      purchase_price: { type: Sequelize.DECIMAL(12, 2), allowNull: true },
      purchase_currency: { type: Sequelize.STRING(8), allowNull: true },
      purchase_source: { type: Sequelize.STRING(191), allowNull: true },
      purchase_weight_kg: { type: Sequelize.DOUBLE, allowNull: true },
      current_weight_kg: { type: Sequelize.DOUBLE, allowNull: true },
      sold_date: { type: Sequelize.DATEONLY, allowNull: true },
      sold_price: { type: Sequelize.DECIMAL(12, 2), allowNull: true },
      dam_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: { model: 'animals', key: 'id' },
        onDelete: 'SET NULL',
      },
      sire_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: { model: 'animals', key: 'id' },
        onDelete: 'SET NULL',
      },
      profile_photo_url: { type: Sequelize.STRING(500), allowNull: true },
      notes: { type: Sequelize.TEXT, allowNull: true },
      ...timestamps(Sequelize),
    });
    await queryInterface.addIndex('animals', ['owner_id', 'status']);
    await queryInterface.addIndex('animals', ['owner_id', 'tag_number'], {
      unique: true,
      name: 'animals_owner_tag_unique',
    });

    await queryInterface.createTable('photos', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      animal_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'animals', key: 'id' },
        onDelete: 'CASCADE',
      },
      uploaded_by: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      file_name: { type: Sequelize.STRING(255), allowNull: false },
      url: { type: Sequelize.STRING(500), allowNull: false },
      mime_type: { type: Sequelize.STRING(64), allowNull: false },
      size_bytes: { type: Sequelize.INTEGER, allowNull: false },
      caption: { type: Sequelize.STRING(255), allowNull: true },
      weight_kg_at_time: { type: Sequelize.DOUBLE, allowNull: true },
      taken_at: {
        type: Sequelize.DATE(3),
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3)'),
      },
      created_at: {
        type: Sequelize.DATE(3),
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3)'),
      },
    });
    await queryInterface.addIndex('photos', ['animal_id', 'taken_at']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('photos');
    await queryInterface.dropTable('animals');
  },
};
