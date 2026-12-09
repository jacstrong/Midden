import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { addUser, as, login, testApp, testAppWith } from '../test/helpers.js';
import { loadConfig, normalizeHexColor } from '../config.js';

describe('classification banner', () => {
  let app: FastifyInstance;
  afterEach(async () => {
    await app.close();
  });

  async function signIn(env: Record<string, string> = {}): Promise<{ admin: string; ann: string }> {
    app = Object.keys(env).length ? testAppWith(env) : testApp();
    addUser(app, 'root', 'admin');
    addUser(app, 'ann');
    await app.ready();
    return { admin: await login(app, 'root'), ann: await login(app, 'ann') };
  }

  const publicBanner = async (): Promise<unknown> =>
    (await app.inject({ method: 'GET', url: '/api/banner' })).json();

  it('is off until an admin sets it, and is readable without signing in', async () => {
    const { admin } = await signIn();
    expect(await publicBanner()).toEqual({ banner: null });

    const put = await app.inject({
      method: 'PUT',
      url: '/api/admin/banner',
      ...as(admin),
      payload: { text: '  UNCLASSIFIED//FOUO ', color: '#C00' },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({
      text: 'UNCLASSIFIED//FOUO',
      color: '#cc0000',
      locked: false,
    });
    expect(await publicBanner()).toEqual({
      banner: { text: 'UNCLASSIFIED//FOUO', color: '#cc0000' },
    });

    // Empty text turns it off again.
    await app.inject({
      method: 'PUT',
      url: '/api/admin/banner',
      ...as(admin),
      payload: { text: '', color: '#cc0000' },
    });
    expect(await publicBanner()).toEqual({ banner: null });
  });

  it('only lets admins change it', async () => {
    const { ann } = await signIn();
    const get = await app.inject({ method: 'GET', url: '/api/admin/banner', ...as(ann) });
    expect(get.statusCode).toBe(403);
    const put = await app.inject({
      method: 'PUT',
      url: '/api/admin/banner',
      ...as(ann),
      payload: { text: 'SECRET', color: '#c8102e' },
    });
    expect(put.statusCode).toBe(403);
  });

  it('rejects a colour that is not hex', async () => {
    const { admin } = await signIn();
    const put = await app.inject({
      method: 'PUT',
      url: '/api/admin/banner',
      ...as(admin),
      payload: { text: 'X', color: 'red' },
    });
    expect(put.statusCode).toBe(400);
  });

  it('is locked when the environment sets it', async () => {
    const { admin } = await signIn({
      MIDDEN_BANNER_TEXT: 'SECRET',
      MIDDEN_BANNER_COLOR: '#C8102E',
    });
    expect(await publicBanner()).toEqual({ banner: { text: 'SECRET', color: '#c8102e' } });
    const get = await app.inject({ method: 'GET', url: '/api/admin/banner', ...as(admin) });
    expect(get.json()).toEqual({ text: 'SECRET', color: '#c8102e', locked: true, updatedAt: null });
    const put = await app.inject({
      method: 'PUT',
      url: '/api/admin/banner',
      ...as(admin),
      payload: { text: 'UNCLASSIFIED', color: '#007a33' },
    });
    expect(put.statusCode).toBe(409);
    expect(put.json().error.code).toBe('locked');
  });
});

describe('banner environment variables', () => {
  it('default the colour and check what they are given', () => {
    expect(loadConfig({ MIDDEN_BANNER_TEXT: 'CUI' }).banner).toEqual({
      text: 'CUI',
      color: '#007a33',
    });
    expect(loadConfig({}).banner).toBeNull();
    expect(() => loadConfig({ MIDDEN_BANNER_COLOR: '#fff' })).toThrow(/MIDDEN_BANNER_TEXT/);
    expect(() => loadConfig({ MIDDEN_BANNER_TEXT: 'X', MIDDEN_BANNER_COLOR: 'blue' })).toThrow(
      /hex/,
    );
    expect(() => loadConfig({ MIDDEN_BANNER_TEXT: 'x'.repeat(121) })).toThrow(/120/);
  });

  it('normalise hex colours', () => {
    expect(normalizeHexColor('#ABC')).toBe('#aabbcc');
    expect(normalizeHexColor(' #A1B2C3 ')).toBe('#a1b2c3');
    expect(normalizeHexColor('a1b2c3')).toBeNull();
  });
});
