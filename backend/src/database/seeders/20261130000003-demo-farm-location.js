'use strict';

/** Gives the demo farm a location so the weather features work out of the box. */
/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(
      "UPDATE users SET farm_location = 'Lahore, Punjab, Pakistan', farm_latitude = 31.558, farm_longitude = 74.35071 WHERE email = 'demo@animaltracker.app' AND farm_latitude IS NULL",
    );
  },
  async down(queryInterface) {
    await queryInterface.sequelize.query("UPDATE users SET farm_location = NULL, farm_latitude = NULL, farm_longitude = NULL WHERE email = 'demo@animaltracker.app'");
  },
};
