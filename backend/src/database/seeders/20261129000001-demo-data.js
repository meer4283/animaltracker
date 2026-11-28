'use strict';

/**
 * Demo data: one owner with a few animals, 9 months of weights, health,
 * medication and reproduction history.
 * Login: demo@animaltracker.app / Demo1234
 */
const bcrypt = require('bcryptjs');

const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY);
const dateOnly = (d) => d.toISOString().slice(0, 10);

module.exports = {
  async up(queryInterface) {
    const qi = queryInterface;
    const [existing] = await qi.sequelize.query("SELECT id FROM users WHERE email = 'demo@animaltracker.app'");
    if (existing.length) return;

    await qi.bulkInsert('users', [{
      name: 'Demo Farmer',
      email: 'demo@animaltracker.app',
      password_hash: bcrypt.hashSync('Demo1234', 12),
      role: 'OWNER',
      farm_name: 'Green Valley Farm',
      timezone: 'UTC',
    }]);
    const [[user]] = await qi.sequelize.query("SELECT id FROM users WHERE email = 'demo@animaltracker.app'");

    const animals = [
      { name: 'Bella', tag_number: 'COW-001', species: 'COW', breed: 'Holstein Friesian', gender: 'FEMALE', dob: 900, purchaseDays: 270, price: 1450, kg: 412, gain: 0.55, color: 'Black & white' },
      { name: 'Raja', tag_number: 'BUF-002', species: 'BUFFALO', breed: 'Murrah', gender: 'MALE', dob: 600, purchaseDays: 240, price: 980, kg: 285, gain: 0.7, color: 'Black' },
      { name: 'Mini', tag_number: 'GT-003', species: 'GOAT', breed: 'Beetal', gender: 'FEMALE', dob: 420, purchaseDays: 200, price: 220, kg: 24, gain: 0.08, color: 'Brown' },
    ];

    for (const a of animals) {
      const purchaseDate = ago(a.purchaseDays);
      await qi.bulkInsert('animals', [{
        owner_id: user.id,
        name: a.name,
        tag_number: a.tag_number,
        species: a.species,
        breed: a.breed,
        gender: a.gender,
        color: a.color,
        date_of_birth: dateOnly(ago(a.dob)),
        acquisition_type: 'PURCHASED',
        purchase_date: dateOnly(purchaseDate),
        purchase_price: a.price,
        purchase_currency: 'USD',
        purchase_source: 'Local livestock market',
        purchase_weight_kg: a.kg,
        current_weight_kg: a.kg,
      }]);
      const [[row]] = await qi.sequelize.query(`SELECT id FROM animals WHERE owner_id = ${user.id} AND tag_number = '${a.tag_number}'`);
      const animalId = row.id;

      // Weigh-ins roughly every 3 weeks with some noise.
      const weights = [];
      let kg = a.kg;
      for (let d = a.purchaseDays; d >= 0; d -= 21) {
        weights.push({ animal_id: animalId, recorded_by: user.id, weight_kg: +kg.toFixed(1), method: 'SCALE', recorded_at: ago(d), note: d === a.purchaseDays ? 'Initial weight' : null });
        kg += a.gain * 21 * (0.7 + Math.random() * 0.6);
      }
      await qi.bulkInsert('weight_records', weights);
      const latest = weights[weights.length - 1].weight_kg;
      await qi.bulkUpdate('animals', { current_weight_kg: latest }, { id: animalId });

      const acts = [
        { animal_id: animalId, user_id: user.id, type: 'PURCHASE', title: `Purchased ${a.name}`, description: `From Local livestock market · Price ${a.price} USD · Weight ${a.kg} kg`, ref_type: 'animal', ref_id: animalId, occurred_at: purchaseDate },
        ...weights.slice(1).map((w) => ({ animal_id: animalId, user_id: user.id, type: 'WEIGHT', title: `Weighed ${w.weight_kg} kg`, occurred_at: w.recorded_at, ref_type: 'weight_record' })),
      ];

      await qi.bulkInsert('health_records', [
        { animal_id: animalId, recorded_by: user.id, type: 'VACCINATION', title: 'FMD vaccination', treatment: 'FMD vaccine 2 ml SC', vet_name: 'Dr. Khan', recorded_at: ago(a.purchaseDays - 10), next_due_date: dateOnly(new Date(Date.now() + 20 * DAY)) },
        { animal_id: animalId, recorded_by: user.id, type: 'DEWORMING', title: 'Routine deworming', treatment: 'Albendazole oral', recorded_at: ago(60) },
      ]);
      acts.push(
        { animal_id: animalId, user_id: user.id, type: 'HEALTH', title: 'FMD vaccination', occurred_at: ago(a.purchaseDays - 10) },
        { animal_id: animalId, user_id: user.id, type: 'HEALTH', title: 'Routine deworming', occurred_at: ago(60) },
      );
      await qi.bulkInsert('reminders', [{
        user_id: user.id, animal_id: animalId, type: 'VACCINATION', title: `FMD booster due for ${a.name}`, message: 'Six-monthly FMD booster', due_at: new Date(Date.now() + 20 * DAY),
      }]);

      if (a.name === 'Bella') {
        // Active 5-day antibiotic course started 2 days ago, every 24h.
        await qi.bulkInsert('health_records', [{
          animal_id: animalId, recorded_by: user.id, type: 'ILLNESS', title: 'Mild mastitis (front left quarter)', symptoms: 'Clots in milk, warm quarter', diagnosis: 'Clinical mastitis, mild', severity: 'MEDIUM', temperature_c: 39.4, vet_name: 'Dr. Khan', recorded_at: ago(2),
        }]);
        await qi.bulkInsert('medications', [{
          animal_id: animalId, created_by: user.id, name: 'Ceftiofur', dosage: '1 mg/kg', route: 'INJECTION_IM', purpose: 'Mastitis', interval_hours: 24, start_at: ago(2), total_doses: 5, withdrawal_days: 3, prescribed_by: 'Dr. Khan', status: 'ACTIVE',
        }]);
        const [[med]] = await qi.sequelize.query(`SELECT id FROM medications WHERE animal_id = ${animalId} ORDER BY id DESC LIMIT 1`);
        const start = ago(2).getTime();
        await qi.bulkInsert('medication_doses', [0, 1, 2, 3, 4].map((i) => ({
          medication_id: med.id,
          scheduled_at: new Date(start + i * DAY),
          status: i < 2 ? 'TAKEN' : 'PENDING',
          given_at: i < 2 ? new Date(start + i * DAY + 15 * 60000) : null,
          given_by: i < 2 ? user.id : null,
        })));
        await qi.bulkInsert('reproduction_records', [
          { animal_id: animalId, recorded_by: user.id, event_type: 'BIRTH', event_date: ago(400), offspring_count: 1, notes: 'Normal calving, female calf' },
          { animal_id: animalId, recorded_by: user.id, event_type: 'HEAT', event_date: ago(140) },
          { animal_id: animalId, recorded_by: user.id, event_type: 'INSEMINATION', event_date: ago(120), sire_info: 'HF bull semen #A2231', expected_due_date: dateOnly(new Date(Date.now() + 163 * DAY)) },
          { animal_id: animalId, recorded_by: user.id, event_type: 'PREGNANCY_CHECK', event_date: ago(80), pregnancy_result: 'POSITIVE', expected_due_date: dateOnly(new Date(Date.now() + 163 * DAY)) },
        ]);
        acts.push(
          { animal_id: animalId, user_id: user.id, type: 'HEALTH', title: 'Mild mastitis (front left quarter)', occurred_at: ago(2) },
          { animal_id: animalId, user_id: user.id, type: 'MEDICATION', title: 'Started Ceftiofur (1 mg/kg)', description: 'Every 24h × 5 doses · Mastitis', occurred_at: ago(2) },
          { animal_id: animalId, user_id: user.id, type: 'REPRODUCTION', title: 'Insemination', description: 'Sire: HF bull semen #A2231', occurred_at: ago(120) },
          { animal_id: animalId, user_id: user.id, type: 'REPRODUCTION', title: 'Pregnancy check: positive', occurred_at: ago(80) },
        );
      }
      await qi.bulkInsert('activities', acts);
    }
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete('users', { email: 'demo@animaltracker.app' });
  },
};
