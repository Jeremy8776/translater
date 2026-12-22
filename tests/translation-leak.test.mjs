import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { repeatsEarlier } = sourceLoader()('src/services/translationLeak.ts');

test('translations that render their context are caught', () => {
    assert.equal(repeatsEarlier("It's time to eat lunch. Alright, you must be hungry now.", ['Sit down, everyone.', 'Then you must be hungry.']), true);
    assert.equal(repeatsEarlier('On the afternoon of the 18th at around 3 PM, Gao Hong Station.', ['At around 3 p.m. on the 18th,', 'Gao Hong Station.']), true);
});

test('Chinese translations are compared by character pairs, so an English-to-Chinese leak is caught', () => {
    assert.equal(repeatsEarlier('我喝茶就好，我明天早上要开车回去，你们几点走？', ['我喝茶就好，我明天早上要开车回去。']), true);
    assert.equal(repeatsEarlier('大概九点半吧，吃完早饭就走。', ['你们几点走？要不要定个闹钟？']), false, 'a reply sharing a word or two is not a leak');
});

test('ordinary lines after their context are not flagged', () => {
    assert.equal(repeatsEarlier('Where was she admitted to?', ['Well, with my cousin too.', 'My cousin was admitted to university this year.']), false);
    assert.equal(repeatsEarlier("I'll go pick him up.", ['On the 18th at around 3 p.m.,', 'That day I had a break.']), false);
    assert.equal(repeatsEarlier('Okay, okay, okay.', ['Okay,', 'Mom,']), false, 'short earlier lines never count');
    assert.equal(repeatsEarlier('Then let\'s drink tea.', []), false, 'no context, nothing to repeat');
});

test('a leak that rewords and merges two earlier lines is caught (room run 13/12/2026, 好上哪了)', () => {
    const leak = 'How is he? Everyone hasn\'t seen him in years. My cousin is in college this year.';
    assert.equal(repeatsEarlier(leak, ['He hasn\'t been back for several years. Yeah, everyone.', 'With my cousin, she got into university this year.'], '好上哪了'), true, 'passes 3 and 5');
    assert.equal(repeatsEarlier(leak, ['He hasn\'t been back for several years. Yeah, everyone.', 'My cousin is in college this year, along with her little sister.'], '好上哪了'), true, 'pass 7');
});

test('a long translation of a short line is not a leak unless it is made of the context', () => {
    assert.equal(repeatsEarlier('Where did she get in?', ['He hasn\'t been back for several years. Yeah, everyone.', 'With my cousin, she got into university this year.'], '考上哪了'), false, 'the right reply to the same context');
    assert.equal(repeatsEarlier('Is the soup ready yet, or should we wait a little longer for it?', ['He hasn\'t been back for several years.', 'My cousin is in college this year.'], '汤好了吗'), false, 'long and new');
    assert.equal(repeatsEarlier('Studying medicine at Zhengzhou University', ['With my cousin, she got into university this year.', 'How is he?'], '郑州大学学医的'), false, 'short source, ordinary length');
});

test('a translation many times longer than its source has run on', () => {
    const { runsAway } = sourceLoader()('src/services/translationLeak.ts');
    // The S24 case: four characters of masked speech came back as 49 Chinese characters.
    assert.equal(runsAway('我们今天晚上一起去吃饭然后看电影再去公园散步最后回家睡觉明天早上还要早起去上班所以不要太晚了', 'Yes.'), true);
    assert.equal(runsAway('是的。', 'Yes.'), false);
    assert.equal(runsAway('我要一杯大拿铁，两个牛角包，还有一瓶水。', 'Can I get a large latte, two croissants, and a bottle of water.'), false);
    assert.equal(runsAway('I want to buy a ticket.', '我要买票'), false);
});

test('a translation may repeat an earlier line as much as the speaker did', () => {
    assert.equal(repeatsEarlier('请给我一把叉子好吗？', ['请给我一把刀好吗？'], 'Can I have a fork, please?', ['Can I have a knife, please?']), false);
    assert.equal(repeatsEarlier('你能把酱油递给我吗？', ['你能把醋递给我吗？'], 'Could you pass me the soy sauce?', ['Could you pass me the vinegar?']), false);
    assert.equal(repeatsEarlier('He is my second brother.', ['He is my elder brother.'], '他是我二哥。', ['他是我大哥。']), false);
});

test('a translation that repeats what the speaker did not is a leak', () => {
    // Desktop, 21/12/2026: a request for water came out as one for napkins, the line before.
    assert.equal(repeatsEarlier('请给我一些餐巾纸，谢谢。', ['请给我们再一些餐巾纸好吗？'], 'Just water for me, thanks.', ['Could we have some more napkins, please?']), true);
    assert.equal(repeatsEarlier('He is my elder brother.', ['He is my elder brother.'], '他是我二哥。', ['他是我大哥。']), true, 'a whole copy of a similar line is still a leak');
});
