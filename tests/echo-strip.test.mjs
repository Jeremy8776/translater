import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const create = () => new (sourceLoader()('src/services/echoRejector.ts').EchoRejector)(8000);

test('our playback merged in front of a real speaker is cut out and the speaker kept', () => {
    const rejector = create();
    // Measured on the S24: the phone's spoken translation and the next English speaker became one phrase.
    rejector.remember('I did a braised meat today, and you said that I like the dumplings.', 0);
    const heard = 'I DID A BRAISED ME TODAY AND YOU SAID THAT I LIKE THE DUMPLINGS I LOVE DUMPLINGS DID YOUR MOM MAKE THEM BY HAND';
    assert.equal(rejector.strip(heard, 2000), 'I LOVE DUMPLINGS DID YOUR MOM MAKE THEM BY HAND');
});

test('a Chinese echo inside a longer phrase is removed without touching the rest', () => {
    const rejector = create();
    rejector.remember('我不饿', 0);
    assert.equal(rejector.strip('你好我不饿谢谢你们', 500), '你好谢谢你们');
});

test('punctuation survives: untouched phrases are returned exactly, and stripping keeps the rest', () => {
    const rejector = create();
    rejector.remember('我不饿', 0);
    assert.equal(rejector.strip('我妈包了一百多个呢！', 500), '我妈包了一百多个呢！');
    assert.equal(rejector.strip('他说十五还是五十？', 500), '他说十五还是五十？');
    assert.equal(rejector.strip('你好！我不饿，谢谢你们？', 500), '你好！，谢谢你们？');
});

test('speech unrelated to our playback passes through unchanged', () => {
    const rejector = create();
    rejector.remember('Wednesday', 0);
    rejector.remember('The train leaves at half past four', 0);
    assert.equal(rejector.strip('他说十五还是五十我没听清楚', 1000), '他说十五还是五十我没听清楚');
    assert.equal(rejector.strip('did she say fifteen or fifty', 1000), 'did she say fifteen or fifty');
});

test('a clause that is a piece of a long playback, heard while it plays, is removed', () => {
    const rejector = create();
    // S24 speaker trial: rolling recognition committed this fragment while the phone spoke the full translation.
    rejector.remember('这种茶很好。我早上在开车。早餐的限制。', 0);
    assert.equal(rejector.strip('在开车早餐的限制全额签字提出意。', 5000, 4000), '');
});

test('a person speaking the same language during playback is kept', () => {
    const rejector = create();
    rejector.remember('是的，嗨。并不太糟糕。实际上。谢谢你们接待我们。', 0);
    assert.equal(rejector.strip('饺子早上包的。', 1500, 500), '饺子早上包的。');
});

test('speech that starts after playback has ended is not judged a playback fragment', () => {
    const rejector = create();
    rejector.remember('这种茶很好。我早上在开车。早餐的限制。', 0);
    rejector.remember('这种茶很好。我早上在开车。早餐的限制。', 4000, 'end');
    assert.equal(rejector.strip('在开车早餐的限制全额签字提出意。', 6000, 4500), '在开车早餐的限制全额签字提出意。');
});

test('output that was never played is forgotten and cannot remove speech', () => {
    const rejector = create();
    rejector.remember('我不饿', 0);
    rejector.forget('我不饿');
    assert.equal(rejector.strip('你好我不饿谢谢你们', 500), '你好我不饿谢谢你们');
});

test('a transcript that is entirely our playback is still rejected, and old playback no longer counts', () => {
    const rejector = create();
    rejector.remember('After tomorrow, I will wait for him to come back and eat', 0);
    assert.equal(rejector.strip('AFTER TOMORROW I WILL WAIT FOR HIM TO COME BACK AND SAY IT', 1000), '');
    assert.equal(rejector.shouldReject('AFTER TOMORROW I WILL WAIT FOR HIM TO COME BACK AND SAY IT', 1000), true);
    assert.equal(rejector.strip('AFTER TOMORROW I WILL WAIT FOR HIM TO COME BACK AND SAY IT', 20000), 'AFTER TOMORROW I WILL WAIT FOR HIM TO COME BACK AND SAY IT');
});
