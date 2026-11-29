// Sequelize CLI configuration. Sequelize is used ONLY for schema migrations
// and seeders; all runtime queries go through Prisma (see prisma/schema.prisma).
require('dotenv').config();

// DB_* vars win; otherwise fall back to DATABASE_URL so a deployment
// (e.g. Dokploy) only has to set one connection string.
const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const fromUrl = (part) => (url && url[part] ? decodeURIComponent(url[part]) : undefined);

const base = {
  username: process.env.DB_USER || fromUrl('username'),
  password: process.env.DB_PASSWORD || fromUrl('password'),
  database: process.env.DB_NAME || (url ? url.pathname.replace(/^\//, '') : undefined),
  host: process.env.DB_HOST || fromUrl('hostname') || 'localhost',
  port: Number(process.env.DB_PORT || fromUrl('port') || 3306),
  dialect: 'mysql',
  migrationStorageTableName: 'sequelize_meta',
  seederStorage: 'sequelize',
  seederStorageTableName: 'sequelize_seeds',
  define: { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' },
  logging: false,
};

module.exports = {
  development: base,
  test: { ...base, database: process.env.DB_NAME_TEST || `${base.database}_test` },
  production: base,
};
