'use strict';

/**
 * AI knowledge base: documents (care guides, vet manuals) the AI experts read
 * from when answering.
 * - knowledge_documents: one uploaded file. owner_id NULL = shared library
 *   (admins), otherwise one farm's own documents.
 * - knowledge_chunks: the document split into passages, each with its
 *   embedding (float32 vector, stored as bytes) for similarity search.
 * - ai_messages.sources: which passages an answer drew on (shown in the app).
 */
const SPECIES = ['COW', 'BUFFALO', 'GOAT', 'SHEEP', 'CAMEL', 'HORSE', 'DONKEY', 'DOG', 'CAT', 'POULTRY', 'RABBIT', 'OTHER'];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    const now = { type: Sequelize.DATE(3), allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3)') };
    await queryInterface.createTable('knowledge_documents', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      owner_id: { type: Sequelize.INTEGER, allowNull: true, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE' },
      title: { type: Sequelize.STRING(191), allowNull: false },
      description: { type: Sequelize.STRING(500), allowNull: true },
      species: { type: Sequelize.ENUM(...SPECIES), allowNull: true },
      language: { type: Sequelize.STRING(8), allowNull: false, defaultValue: 'en' },
      file_name: { type: Sequelize.STRING(255), allowNull: false },
      file_path: { type: Sequelize.STRING(500), allowNull: false },
      mime_type: { type: Sequelize.STRING(100), allowNull: false },
      size_bytes: { type: Sequelize.INTEGER, allowNull: false },
      status: { type: Sequelize.ENUM('PROCESSING', 'READY', 'FAILED'), allowNull: false, defaultValue: 'PROCESSING' },
      error: { type: Sequelize.STRING(500), allowNull: true },
      pages: { type: Sequelize.INTEGER, allowNull: true },
      word_count: { type: Sequelize.INTEGER, allowNull: true },
      chunk_count: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      embedding_model: { type: Sequelize.STRING(64), allowNull: true },
      created_by: { type: Sequelize.INTEGER, allowNull: true, references: { model: 'users', key: 'id' }, onDelete: 'SET NULL' },
      created_at: now,
      updated_at: now,
    });
    await queryInterface.addIndex('knowledge_documents', ['owner_id', 'status']);

    await queryInterface.createTable('knowledge_chunks', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      document_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'knowledge_documents', key: 'id' }, onDelete: 'CASCADE' },
      position: { type: Sequelize.INTEGER, allowNull: false },
      page_from: { type: Sequelize.INTEGER, allowNull: true },
      page_to: { type: Sequelize.INTEGER, allowNull: true },
      heading: { type: Sequelize.STRING(191), allowNull: true },
      content: { type: Sequelize.TEXT, allowNull: false },
      tokens: { type: Sequelize.INTEGER, allowNull: false },
      embedding: { type: Sequelize.BLOB('long'), allowNull: true },
      created_at: now,
    });
    await queryInterface.addIndex('knowledge_chunks', ['document_id', 'position']);

    await queryInterface.addColumn('ai_messages', 'sources', { type: Sequelize.JSON, allowNull: true, after: 'audio_url' });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('ai_messages', 'sources');
    await queryInterface.dropTable('knowledge_chunks');
    await queryInterface.dropTable('knowledge_documents');
  },
};
