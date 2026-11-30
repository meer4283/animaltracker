'use strict';

/**
 * Team + admin demo data (run after the demo-data seeder).
 *   admin@animaltracker.app / Admin1234   global ADMIN (user management)
 *   ali@animaltracker.app   / Demo1234    EDITOR on the demo farm
 * The demo user's email is marked verified so email alerts work.
 */
const bcrypt = require('bcryptjs');

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    const qi = queryInterface;
    const now = new Date();
    const [[demo]] = await qi.sequelize.query("SELECT id FROM users WHERE email = 'demo@animaltracker.app'");
    if (!demo) return;
    await qi.sequelize.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?', { replacements: [now, demo.id] });

    const ensureUser = async (email, data) => {
      const [[found]] = await qi.sequelize.query('SELECT id FROM users WHERE email = ?', { replacements: [email] });
      if (found) return found.id;
      await qi.bulkInsert('users', [{ email, email_verified_at: now, timezone: 'Asia/Karachi', created_at: now, updated_at: now, ...data }]);
      const [[row]] = await qi.sequelize.query('SELECT id FROM users WHERE email = ?', { replacements: [email] });
      return row.id;
    };

    await ensureUser('admin@animaltracker.app', {
      name: 'Site Admin',
      password_hash: bcrypt.hashSync('Admin1234', 12),
      role: 'ADMIN',
    });
    const ali = await ensureUser('ali@animaltracker.app', {
      name: 'Ali Raza',
      password_hash: bcrypt.hashSync('Demo1234', 12),
      role: 'OWNER',
      phone: '+92 300 1112233',
    });

    const [[member]] = await qi.sequelize.query('SELECT id FROM team_members WHERE owner_id = ? AND member_id = ?', { replacements: [demo.id, ali] });
    if (!member) {
      await qi.bulkInsert('team_members', [{ owner_id: demo.id, member_id: ali, role: 'EDITOR', invited_by: demo.id, created_at: now, updated_at: now }]);
    }
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete('users', { email: ['admin@animaltracker.app', 'ali@animaltracker.app'] });
  },
};
