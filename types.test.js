const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const api = require('./index');

const TSC = require.resolve('typescript/package.json').replace(/package\.json$/, 'bin/tsc');

/** Type-checks `source` as a project that depends on this package. */
function compile(source) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apigee-types-'));
  try {
    const modules = path.join(dir, 'node_modules');
    fs.mkdirSync(modules);
    fs.symlinkSync(__dirname, path.join(modules, 'apigee-auth-jwt'), 'junction');
    fs.writeFileSync(path.join(dir, 'app.ts'), source);
    const args = [TSC, '--noEmit', '--strict', '--target', 'es2022', '--module', 'nodenext', '--types', '', 'app.ts'];
    const run = spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8' });
    return { ok: run.status === 0, output: run.stdout + run.stderr };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('index.d.ts', () => {
  it('types the public API and rejects wrong calls', () => {
    const result = compile(`
      import { axiosAuth, getToken, getTokenMetrics, resetTokenMetrics, type ApigeeAuthError } from 'apigee-auth-jwt';
      export async function run(): Promise<number> {
        const token: string = await getToken('https://x.example.com', 'id', 'secret');
        const client = await axiosAuth('https://x.example.com', 'id', 'secret');
        const { status } = await client.get<{ ok: boolean }>('https://x.example.com/v1', { params: { token } });
        // @ts-expect-error clientSecret is required
        await getToken('https://x.example.com', 'id');
        // @ts-expect-error the token is a string, not an object
        (await getToken('https://x.example.com', 'id', 'secret')).access_token;
        resetTokenMetrics();
        const hitRate: number = getTokenMetrics().hitRate;
        // @ts-expect-error there is no such counter
        getTokenMetrics().errors;
        return status + hitRate;
      }
      export const waitMs = (error: ApigeeAuthError): number => (error.statusCode === 429 ? error.retryAfterMs ?? 0 : 0);
    `);
    expect(result.output).toBe('');
    expect(result.ok).toBe(true);
  }, 30000);

  it('declares exactly the functions that index.js exports', () => {
    const types = fs.readFileSync(path.join(__dirname, 'index.d.ts'), 'utf8');
    const declared = [...types.matchAll(/^export function (\w+)/gm)].map((match) => match[1]);
    expect(declared.sort()).toEqual(Object.keys(api).sort());
  });

  it('is published with the package', () => {
    const pkg = require('./package.json');
    expect(pkg.types).toBe('index.d.ts');
    expect(pkg.files).toContain('index.d.ts');
  });
});
