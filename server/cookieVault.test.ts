import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptCookiesPayload,
  encryptCookiesPayload,
  parseFacebookCookies,
} from './cookieVault.js';

test('parseFacebookCookies parses Cookie-Editor JSON array and normalizes sameSite/domain', () => {
  const jsonInput = JSON.stringify([
    {
      name: 'c_user',
      value: '1000123456789',
      domain: '.facebook.com',
      path: '/',
      secure: true,
      httpOnly: false,
      sameSite: 'no_restriction',
      expirationDate: 1893456000.5,
    },
    {
      name: 'xs',
      value: '42%3Aabc%3A2%3A1700000000',
      domain: '.facebook.com',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
    },
    {
      name: 'unrelated',
      value: 'ignored',
      domain: '.evil.example.com',
      path: '/',
    },
  ]);

  const cookies = parseFacebookCookies(jsonInput);
  assert.equal(cookies.length, 2);
  assert.equal(cookies[0].name, 'c_user');
  assert.equal(cookies[0].sameSite, 'None');
  assert.equal(cookies[0].expires, 1893456000);
  assert.equal(cookies[1].name, 'xs');
  assert.equal(cookies[1].sameSite, 'Lax');
});

test('parseFacebookCookies parses Netscape cookies.txt and #HttpOnly_ lines', () => {
  const netscape = [
    '# Netscape HTTP Cookie File',
    '.facebook.com\tTRUE\t/\tTRUE\t1893456000\tc_user\t1000999888',
    '#HttpOnly_.facebook.com\tTRUE\t/\tTRUE\t1893456000\txs\tsecret_xs_token',
  ].join('\n');

  const cookies = parseFacebookCookies(netscape);
  assert.equal(cookies.length, 2);
  assert.equal(cookies[1].name, 'xs');
  assert.equal(cookies[1].httpOnly, true);
  assert.equal(cookies[1].value, 'secret_xs_token');
});

test('parseFacebookCookies parses raw Cookie header string and rejects missing xs/c_user', () => {
  const header = 'Cookie: c_user=1000555; xs=token123; fr=abc; datr=xyz';
  const cookies = parseFacebookCookies(header);
  assert.equal(cookies.length, 4);
  assert.equal(cookies.find((c) => c.name === 'c_user')?.value, '1000555');

  assert.throws(() => parseFacebookCookies('fr=abc; datr=xyz'), /wajib memiliki "c_user" dan "xs"/i);
});

test('encryptCookiesPayload and decryptCookiesPayload round-trip safely with AES-256-GCM', () => {
  process.env.COOKIE_ENCRYPTION_KEY = 'test-unit-encryption-secret-value';
  const sample = parseFacebookCookies('c_user=1000111; xs=secret_val');
  const encrypted = encryptCookiesPayload(sample);
  assert.ok(encrypted.startsWith('v1.'));
  assert.equal(encrypted.includes('secret_val'), false);

  const decrypted = decryptCookiesPayload(encrypted);
  assert.equal(decrypted.length, 2);
  assert.equal(decrypted[1].value, 'secret_val');
});

test('parseFacebookCookies parses Chrome DevTools TSV table format with ISO dates and checkmarks', () => {
  const devtoolsTsv = [
    'c_user\t100057297716674\t.facebook.com\t/\t2027-12-13T08:43:21.334Z\t21\t\t✓\tNone\t\t\tMedium',
    'presence\tC%7B%7D\t.facebook.com\t/\tSession\t75\t\t✓\t\t\t\tMedium',
    'ps_l\t1\t.facebook.com\t/\t2028-01-17T08:43:19.033Z\t5\t✓\t✓\tLax\t\t\tMedium',
    'xs\t26%3Atoken\t.facebook.com\t/\t2027-12-13T08:43:21.334Z\t96\t✓\t✓\tNone\t\t\tMedium',
  ].join('\n');

  const cookies = parseFacebookCookies(devtoolsTsv);
  assert.equal(cookies.length, 4);
  const cUser = cookies.find((c) => c.name === 'c_user');
  const psL = cookies.find((c) => c.name === 'ps_l');
  const xs = cookies.find((c) => c.name === 'xs');
  assert.equal(cUser?.value, '100057297716674');
  assert.equal(cUser?.httpOnly, false);
  assert.equal(cUser?.secure, true);
  assert.equal(cUser?.sameSite, 'None');
  assert.ok((cUser?.expires ?? 0) > 1790000000);
  assert.equal(psL?.httpOnly, true);
  assert.equal(psL?.sameSite, 'Lax');
  assert.equal(xs?.httpOnly, true);
  assert.equal(xs?.secure, true);
});

