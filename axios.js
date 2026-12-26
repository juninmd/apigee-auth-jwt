// @ts-check
const { default: axios } = require('axios');

const getToken = require('./token');
const {
  validateCredentials,
  validateHost
} = require('./security');

const bearer = (token) => `Bearer ${token}`;
// Node streams have pipe(), web streams have getReader(). Either way the body is gone after one send.
const isStream = (data) => typeof data?.pipe === 'function' || typeof data?.getReader === 'function';

/**
 * Axios instance that sends the Bearer token and keeps it valid for as long as the instance lives.
 *
 * @param {String} host
 * @param {String} clientId
 * @param {String} clientSecret
 */
async function axiosAuth(host, clientId, clientSecret) {
  validateHost(host);
  validateCredentials(clientId, clientSecret);

  const initial = bearer(await getToken(host, clientId, clientSecret));
  const instance = axios.create({
    headers: {
      'Authorization': initial,
    }
  });

  /**
   * Token that this module put in each request, and the body before axios transformed it.
   * @type {WeakMap<object, { token: string, data: any }>}
   */
  const sent = new WeakMap();

  // The token expires, the instance does not: take the current one from the cache on every request.
  instance.interceptors.request.use(async (config) => {
    // Anything else in the header was put there by the caller, for this request or as a new default.
    if (config.headers.get('Authorization') === initial) {
      const token = await getToken(host, clientId, clientSecret);
      config.headers.set('Authorization', bearer(token));
      sent.set(config, { token, data: config.data });
    }
    return config;
  });

  /** A renewed token that the API refused too: asking for yet another one would not help. */
  let refusedAfterRenewal;
  instance.interceptors.response.use(undefined, async (error) => {
    const { config } = error;
    const { token, data } = sent.get(config) ?? {};
    if (error.response?.status !== 401 || !token || token === refusedAfterRenewal || isStream(data)) {
      throw error;
    }
    const fresh = await getToken.renewToken(host, clientId, clientSecret, token).catch(() => token);
    if (fresh === token) {
      throw error;
    }
    config.headers.set('Authorization', bearer(fresh));
    config.data = data;
    try {
      // A bare instance: the interceptors of this one already ran for this request.
      return await axios.create().request(config);
    } catch (retryError) {
      if (retryError.response?.status === 401) {
        refusedAfterRenewal = fresh;
      }
      throw retryError;
    }
  });
  return instance;
}

module.exports = axiosAuth;
