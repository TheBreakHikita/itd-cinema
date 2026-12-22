const test = require('node:test');
const assert = require('node:assert/strict');
const { hashPassword, verifyPassword } = require('../src/auth');

test('scrypt: хеш проверяется и не принимает неверный пароль', async () => {
    const hash = await hashPassword('correct horse battery staple');
    assert.match(hash, /^scrypt\$/);
    assert.equal(await verifyPassword('correct horse battery staple', hash), true);
    assert.equal(await verifyPassword('wrong password', hash), false);
});

test('scrypt: два хеша одного пароля различаются из-за соли', async () => {
    const a = await hashPassword('same-password-123');
    const b = await hashPassword('same-password-123');
    assert.notEqual(a, b);
    assert.equal(await verifyPassword('same-password-123', a), true);
    assert.equal(await verifyPassword('same-password-123', b), true);
});

test('verifyPassword устойчив к повреждённым данным', async () => {
    assert.equal(await verifyPassword('x', ''), false);
    assert.equal(await verifyPassword('x', 'not-a-hash'), false);
    assert.equal(await verifyPassword('x', 'scrypt$0$8$1$00$00'), false);
    assert.equal(await verifyPassword('x', null), false);
});
