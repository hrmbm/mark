import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countryToLocaleTimezone,
  maskProxyUrl,
  parsePlaywrightProxy,
  validateProxyUrl,
} from './proxyManager.js';
import { buildNativeUserAgent } from './humanize.js';
import { extractViewportFromCookies } from './browserEngine.js';

test('validateProxyUrl allows public SOCKS5/HTTP proxies and blocks private SSRF hosts', () => {
  assert.equal(validateProxyUrl('socks5://103.76.149.140:1080'), 'socks5://103.76.149.140:1080');
  assert.equal(
    validateProxyUrl('http://user:secret@proxy.example.com:8080/'),
    'http://user:secret@proxy.example.com:8080'
  );
  assert.throws(() => validateProxyUrl('http://127.0.0.1:8080'));
  assert.throws(() => validateProxyUrl('http://localhost:8080'));
  assert.throws(() => validateProxyUrl('http://169.254.169.254:80'));
  assert.throws(() => validateProxyUrl('socks5://10.0.0.1:1080'));
  assert.throws(() => validateProxyUrl('http://192.168.1.5:3128'));
  assert.throws(() => validateProxyUrl('http://172.16.0.5:3128'));
});

test('maskProxyUrl and parsePlaywrightProxy handle credentials safely', () => {
  const masked = maskProxyUrl('http://alice:supersecret@103.10.20.30:8080');
  assert.equal(masked, 'http://alice:***@103.10.20.30:8080');
  const pw = parsePlaywrightProxy('http://alice:supersecret@103.10.20.30:8080');
  assert.deepEqual(pw, {
    server: 'http://103.10.20.30:8080',
    username: 'alice',
    password: 'supersecret',
  });
});

test('countryToLocaleTimezone aligns locale and timezone with proxy country', () => {
  assert.deepEqual(countryToLocaleTimezone('ID'), {
    country: 'ID',
    locale: 'id-ID',
    timezone: 'Asia/Jakarta',
  });
  assert.deepEqual(countryToLocaleTimezone('SG'), {
    country: 'SG',
    locale: 'en-SG',
    timezone: 'Asia/Singapore',
  });
});

test('extractViewportFromCookies reads wd dimension and buildNativeUserAgent omits HeadlessChrome', () => {
  assert.deepEqual(extractViewportFromCookies([{ name: 'wd', value: '1187x989' }]), {
    width: 1187,
    height: 989,
  });
  const ua = buildNativeUserAgent(160);
  assert.ok(ua.includes('Chrome/160.0.0.0'));
  assert.ok(!ua.includes('HeadlessChrome'));
});
