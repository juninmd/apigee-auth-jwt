// Shows what the cache does, without an Apigee account: axios answers in this process instead of on the network.
// Run: node examples/token-cache.js
const { default: axios } = require('axios');
const { getToken, axiosAuth, getTokenMetrics } = require('..');

const host = 'https://apigee.example.com';
const credentials = ['demo-client', 'demo-secret'];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let issued = 0;
axios.defaults.adapter = async (config) => {
  const isToken = config.url.endsWith('/accesstoken');
  if (isToken) await wait(200);
  const data = isToken
    ? { access_token: `demo-token-${++issued}`, expires_in: 2 }
    : { received: config.headers.get('Authorization') };
  return { data, status: 200, statusText: 'OK', headers: {}, config };
};

async function step(label, run) {
  const before = getTokenMetrics().requests;
  const start = performance.now();
  const result = await run();
  const ms = (performance.now() - start).toFixed(1).padStart(6);
  console.log(`${label.padEnd(30)}${ms} ms   ${getTokenMetrics().requests - before} request(s)   ${result}`);
}

async function main() {
  await step('5 calls at once, empty cache', async () =>
    [...new Set(await Promise.all(Array.from({ length: 5 }, () => getToken(host, ...credentials))))].join(', '));
  await step('same credentials again', () => getToken(host, ...credentials));
  await wait(1100); // the endpoint said 2 s, the cache keeps short tokens for half of that
  await step('after the token expired', () => getToken(host, ...credentials));
  await step('API call through axiosAuth()', async () => {
    const client = await axiosAuth(host, ...credentials);
    return `sent "${(await client.get(`${host}/v1/orders`)).data.received}"`;
  });
  await getToken('http://apigee.example.com', ...credentials).catch((error) => console.log(`plain http: ${error}`));
  console.log('metrics:   ', JSON.stringify(getTokenMetrics()));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
