import 'reflect-metadata';
import express from 'express';
import request from 'supertest';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  checkTarget,
  isMetadataAddress,
  isPrivateAddress,
  targetGuard,
} from '@flowtest/server-kit';
import { apiHeaders, csrfGuard } from '../src/common/csrf.js';
import { RateLimit, RateLimitGuard } from '../src/common/rate-limit.guard.js';

describe('test targets (SSRF)', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe',
  ])('%s counts as private', (ip) => expect(isPrivateAddress(ip)).toBe(true));

  it.each(['8.8.8.8', '93.184.216.34', '2606:4700::1111', '172.32.0.1'])(
    '%s counts as public',
    (ip) => expect(isPrivateAddress(ip)).toBe(false),
  );

  it('recognizes cloud metadata addresses, including the IPv6 and mapped forms', () => {
    expect(isMetadataAddress('169.254.169.254')).toBe(true);
    expect(isMetadataAddress('::ffff:a9fe:a9fe')).toBe(true);
    expect(isMetadataAddress('fd00:ec2::254')).toBe(true);
    expect(isMetadataAddress('10.0.0.5')).toBe(false);
  });

  it('refuses other schemes, embedded passwords and metadata hosts in every mode', async () => {
    for (const bad of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'ftp://example.com',
      'http://user:pw@example.com',
      'http://169.254.169.254/latest/meta-data',
      'http://[::ffff:169.254.169.254]/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'not a url',
    ]) {
      const r = await checkTarget(bad, { blockPrivate: false, resolve: false });
      expect(r.ok, bad).toBe(false);
    }
  });

  it('allows private targets by default and refuses them when the install blocks them', async () => {
    const open = { blockPrivate: false, resolve: false };
    const closed = { blockPrivate: true, resolve: false };
    for (const url of [
      'http://localhost:3000',
      'http://10.0.0.8',
      'http://127.0.0.1',
      'http://[::1]:80',
    ]) {
      expect((await checkTarget(url, open)).ok, url).toBe(true);
      expect((await checkTarget(url, closed)).ok, url).toBe(false);
    }
    expect((await checkTarget('https://example.com', closed)).ok).toBe(true);
  });

  it('lets an explicit allow list through, but never cloud metadata', async () => {
    const policy = {
      blockPrivate: true,
      allowHosts: ['staging.corp.test', 'localhost'],
      resolve: false,
    };
    expect((await checkTarget('http://app.staging.corp.test', policy)).ok).toBe(true);
    expect((await checkTarget('http://localhost:3000', policy)).ok).toBe(true);
    expect((await checkTarget('http://169.254.169.254', policy)).ok).toBe(false);
  });

  it('checks the addresses a name resolves to', async () => {
    const r = await checkTarget('http://localtest.me', { blockPrivate: true });
    // Resolves to 127.0.0.1 when DNS is available; without DNS it fails to resolve. Either way it is refused.
    expect(r.ok).toBe(false);
  });

  it('guard answers null for allowed and a reason for refused addresses', async () => {
    const guard = targetGuard({ blockPrivate: true, resolve: false });
    expect(await guard('http://192.168.0.9/x')).toMatch(/private network/);
    expect(await guard('https://example.com/x')).toBeNull();
  });
});

describe('CSRF origin check', () => {
  function app() {
    const a = express();
    a.use(csrfGuard(['https://flowtest.example.com']));
    a.all('/api/v1/{*rest}', (_req, res) => {
      res.json({ ok: true });
    });
    return a;
  }

  it('lets reads through without an origin', async () => {
    await request(app()).get('/api/v1/projects').expect(200);
  });
  it('blocks a change that comes from another website', async () => {
    const res = await request(app())
      .post('/api/v1/projects')
      .set('Origin', 'https://evil.example')
      .expect(403);
    expect(res.body.error.message).toMatch(/another website/);
    await request(app()).delete('/api/v1/projects/1').set('Origin', 'null').expect(403);
  });
  it('blocks a cross-site request that has no origin header', async () => {
    await request(app()).post('/api/v1/projects').set('Sec-Fetch-Site', 'cross-site').expect(403);
  });
  it('accepts the install own address, the request host and API-token calls', async () => {
    await request(app())
      .post('/api/v1/projects')
      .set('Origin', 'https://flowtest.example.com')
      .expect(200);
    await request(app())
      .post('/api/v1/projects')
      .set('Host', 'localhost:8080')
      .set('Origin', 'http://localhost:8080')
      .expect(200);
    await request(app())
      .post('/api/v1/tests/1/runs')
      .set('Origin', 'https://ci.example')
      .set('Authorization', 'Bearer ft_abc')
      .expect(200);
    await request(app()).post('/api/v1/projects').expect(200); // curl and similar: no browser, no cookie ride-along
  });
  it('accepts the recorder extension only on the recording routes', async () => {
    const ext = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
    await request(app()).post('/api/v1/recordings/r1/events').set('Origin', ext).expect(200);
    await request(app()).post('/api/v1/projects/p1/recordings').set('Origin', ext).expect(200);
    await request(app()).post('/api/v1/projects').set('Origin', ext).expect(403);
    await request(app()).delete('/api/v1/members/m1').set('Origin', ext).expect(403);
  });
});

describe('API response headers', () => {
  it('forbids sniffing, framing and caching of API responses', async () => {
    const a = express();
    a.use(apiHeaders);
    a.get('/api/v1/me', (_q, r) => {
      r.json({});
    });
    const res = await request(a).get('/api/v1/me');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
  });
});

describe('rate limiting', () => {
  class Handler {
    @RateLimit(3)
    limited() {}
    open() {}
  }
  const ctx = (who: string | undefined, ip: string, fn: () => void): ExecutionContext =>
    ({
      getHandler: () => fn,
      getClass: () => Handler,
      switchToHttp: () => ({
        getRequest: () => ({
          ip,
          method: 'POST',
          path: '/x',
          route: { path: '/x' },
          authUser: who ? { id: who } : undefined,
        }),
      }),
    }) as unknown as ExecutionContext;

  it('stops the fourth call in a minute with a plain message, per person', () => {
    const guard = new RateLimitGuard(new Reflector());
    guard.reset();
    const h = new Handler();
    for (let i = 0; i < 3; i++)
      expect(guard.canActivate(ctx('a', '1.1.1.1', h.limited))).toBe(true);
    expect(() => guard.canActivate(ctx('a', '1.1.1.1', h.limited))).toThrow(/Too many attempts/);
    // Another person behind the same address is not affected.
    expect(guard.canActivate(ctx('b', '1.1.1.1', h.limited))).toBe(true);
    // Routes without a limit are never counted.
    for (let i = 0; i < 50; i++) expect(guard.canActivate(ctx('a', '1.1.1.1', h.open))).toBe(true);
  });
});
