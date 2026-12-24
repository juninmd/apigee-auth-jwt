const axiosAuth = require('./axios');
const getToken = /** @type {any} */ (require('./token'));

module.exports = {
  axiosAuth,
  getToken,
  getTokenMetrics: getToken.getMetrics,
  resetTokenMetrics: getToken.resetMetrics
};